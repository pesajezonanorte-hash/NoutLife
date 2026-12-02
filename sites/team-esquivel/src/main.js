// Team Esquivel Fitness Center: page behaviour.
// Content works without this file (links, hours and the bag image are in the HTML); this adds the live clock,
// the 3D bag, scroll motion and the WhatsApp messages.
import { gsap, ScrollTrigger, reduced, finePointer, smoothScroll, anchors, magnetic, header, stickyBar, titles, arrive, whenIdle, lazySvg } from '../../_tooling/shared/motion.js';
import { wireWhatsApp } from '../../_tooling/shared/whatsapp.js';
import { paintStatus, bogotaNow } from '../../_tooling/shared/hours.js';
import { ledRender, ledSet } from './led.js';

const PHONE = '573008839249';
const SCHEDULE = { 1: [360, 1020], 2: [360, 1020], 3: [360, 1020], 4: [360, 1020], 5: [360, 1020] };

wireWhatsApp(PHONE);
paintStatus(SCHEDULE);

// ---------------------------------------------------------------- LED readouts
for (const el of document.querySelectorAll('[data-led]')) ledRender(el);
for (const plan of document.querySelectorAll('.plan[data-precio]')) {
  const price = plan.dataset.precio.trim();
  if (!price) continue;
  ledRender(plan.querySelector('.led-price'), price);
  plan.querySelector('.price-note').textContent = 'Pesos colombianos';
}

// Live clock on Barranquilla time; the colon blinks like the gym timer
const clockEl = document.querySelector('[data-clock]');
const hhmm = () => { const n = bogotaNow(); return `${String(n.hour).padStart(2, '0')}:${String(n.minute).padStart(2, '0')}`; };
if (clockEl) {
  ledRender(clockEl, hhmm());
  setInterval(() => {
    ledSet(clockEl, hhmm());
    if (!reduced) clockEl.classList.toggle('blink');
  }, 1000);
  setInterval(() => paintStatus(SCHEDULE), 60_000);
}

// ---------------------------------------------------------------- motion
smoothScroll();
anchors();
magnetic();
header(document.getElementById('nav'));
stickyBar(document.getElementById('stickyWa'), document.getElementById('heroCtas'), document.getElementById('final'));
titles('.title, .final-title');

if (!reduced) {
  // Hero leaves: copy drifts up slower than the page, the lamp dims
  if (matchMedia('(min-width: 900px)').matches) gsap.to('.hero-copy', { yPercent: -8, opacity: 0.35, ease: 'none', scrollTrigger: { trigger: '.hero', start: 'top top', end: 'bottom top', scrub: true } });
  gsap.to('.hero-lamp', { opacity: 0, ease: 'none', scrollTrigger: { trigger: '.hero', start: 'top top', end: 'bottom top', scrub: true } });

  // Marquee: always moving, faster and leaning while you scroll
  const track = document.getElementById('marquee');
  if (track) {
    const loop = gsap.to(track, { xPercent: -50, ease: 'none', duration: 26, repeat: -1 });
    const skew = gsap.quickTo(track, 'skewX', { duration: 0.4, ease: 'power3.out' });
    let settle = null;
    ScrollTrigger.create({
      trigger: '.marquee',
      start: 'top bottom',
      end: 'bottom top',
      onUpdate: (self) => {
        const v = self.getVelocity();
        loop.timeScale(1 + Math.min(4, Math.abs(v) / 600));
        skew(Math.max(-8, Math.min(8, v / -260)));
        settle?.kill();
        settle = gsap.delayedCall(0.15, () => { loop.timeScale(1); skew(0); });
      },
    });
  }

  // Discipline cards: each new card rises over the last one, which steps back and darkens
  const cards = gsap.utils.toArray('.card');
  cards.forEach((card, i) => {
    const art = card.querySelector('.card-art img');
    gsap.fromTo(art, { yPercent: 10, rotate: -6, scale: 0.92 }, { yPercent: -6, rotate: 3, scale: 1, ease: 'none', scrollTrigger: { trigger: card, start: 'top bottom', end: 'bottom top', scrub: true } });
    const next = cards[i + 1];
    if (!next) return;
    gsap.timeline({ scrollTrigger: { trigger: next, start: 'top bottom', end: 'top top+=120', scrub: true } })
      .to(card.querySelector('.card-inner'), { scale: 0.92, ease: 'none' }, 0)
      .to(card.querySelector('.card-dim'), { opacity: 0.42, ease: 'none' }, 0);
  });
  // Each card lands with a little lift (the «elevation» moment)
  cards.forEach((card) => {
    gsap.fromTo(card.querySelector('.card-inner'), { y: 70 }, { y: 0, ease: 'power2.out', scrollTrigger: { trigger: card, start: 'top bottom', end: 'top 55%', scrub: true } });
  });

  // Mouse tilt on the cards
  if (finePointer) {
    for (const el of document.querySelectorAll('[data-tilt]')) {
      const art = el.querySelector('.card-art img');
      const rx = gsap.quickTo(el, 'rotationX', { duration: 0.6, ease: 'power3.out' });
      const ry = gsap.quickTo(el, 'rotationY', { duration: 0.6, ease: 'power3.out' });
      const ax = gsap.quickTo(art, 'x', { duration: 0.6, ease: 'power3.out' });
      const ay = gsap.quickTo(art, 'y', { duration: 0.6, ease: 'power3.out' });
      el.addEventListener('pointermove', (e) => {
        const r = el.getBoundingClientRect();
        const px = (e.clientX - r.left) / r.width - 0.5, py = (e.clientY - r.top) / r.height - 0.5;
        rx(-py * 5); ry(px * 6); ax(px * 26); ay(py * 20);
      });
      el.addEventListener('pointerleave', () => { rx(0); ry(0); ax(0); ay(0); });
    }
  }

  // Reviews: the glow drifts with the scroll so the glass has something to blur
  gsap.utils.toArray('.glow i').forEach((g, i) => {
    gsap.fromTo(g, { yPercent: [-10, 15, 0][i], xPercent: [0, 0, -10][i] }, { yPercent: [25, -20, -15][i], xPercent: [12, -10, 10][i], ease: 'none', scrollTrigger: { trigger: '.opiniones', start: 'top bottom', end: 'bottom top', scrub: true } });
  });
  arrive('.review', { y: 50, stagger: 0.12 });

  // The rating counts up on the LED board
  const score = document.querySelector('.led-score');
  if (score) {
    const n = { v: 0 };
    ledSet(score, '0,0');
    ScrollTrigger.create({
      trigger: score,
      start: 'top 85%',
      once: true,
      onEnter: () => gsap.to(n, { v: 4.6, duration: 1.4, ease: 'power3.out', onUpdate: () => ledSet(score, n.v.toFixed(1).replace('.', ',')) }),
    });
  }

  // Price board rows wipe in; unlit LEDs flicker once
  ScrollTrigger.batch('.plan', {
    start: 'top 88%',
    once: true,
    onEnter: (rows) => {
      gsap.fromTo(rows, { clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0% 0 0)', duration: 1.1, ease: 'power4.inOut', stagger: 0.12, clearProps: 'clipPath' });
      rows.forEach((r, i) => gsap.fromTo(r.querySelectorAll('.led-price .s.on'), { opacity: 0.1 }, { opacity: 1, duration: 0.06, repeat: 4, yoyo: true, delay: 0.5 + i * 0.12, clearProps: 'opacity' }));
    },
  });

  arrive('.info > *', { y: 24, stagger: 0.06 });

  // Closing title grows into place
  gsap.fromTo('.final-title', { y: 80, opacity: 0.4 }, { y: 0, opacity: 1, ease: 'none', scrollTrigger: { trigger: '.final', start: 'top bottom', end: 'center center', scrub: true } });
}

// ---------------------------------------------------------------- map: streets draw in, then the pin lands
lazySvg(document.getElementById('map'), 'assets/img/mapa.svg', (svg) => {
  if (!svg || reduced) return;
  const roads = svg.querySelectorAll('.roads path');
  gsap.set(roads, { strokeDasharray: 1, strokeDashoffset: 1 });
  gsap.set(svg.querySelectorAll('.lbl'), { opacity: 0 });
  gsap.set('.map .pin', { opacity: 0, y: -24 });
  gsap.set('.map .map-tag', { opacity: 0 }); // opacity only: its CSS transform places it above the pin
  ScrollTrigger.create({
    trigger: '#map',
    start: 'top 80%',
    once: true,
    onEnter: () => {
      const tl = gsap.timeline();
      tl.to([...roads].reverse(), { strokeDashoffset: 0, duration: 1.4, ease: 'power2.inOut', stagger: { amount: 0.9 } })
        .to(svg.querySelectorAll('.lbl'), { opacity: 1, duration: 0.5, stagger: 0.05 }, '-=0.6')
        .to('.map .pin', { opacity: 1, y: 0, duration: 0.7, ease: 'bounce.out' }, '-=0.5')
        .to('.map .map-tag', { opacity: 1, duration: 0.5, ease: 'power3.out' }, '-=0.35');
    },
  });
});

// ---------------------------------------------------------------- 3D bag (lazy, only when it can run smoothly)
const heroBag = document.getElementById('heroBag');
const canvas = document.getElementById('bag');
const saveData = navigator.connection?.saveData;
const gl2 = (() => { try { return !!document.createElement('canvas').getContext('webgl2'); } catch { return false; } })();
if (canvas && gl2 && !reduced && !saveData) {
  whenIdle(async () => {
    const { mountBag } = await import('./bag.js');
    const count = document.getElementById('bagCount');
    const toast = document.getElementById('toast');
    let toastShown = false;
    const bag = await mountBag(canvas, {
      onHit: (n) => {
        heroBag.classList.add('was-hit');
        count.textContent = n === 1 ? '1 golpe' : `${n} golpes`;
        if (n === 6 && !toastShown) {
          toastShown = true;
          toast.hidden = false;
          gsap.fromTo(toast, { y: 30, opacity: 0 }, { y: 0, opacity: 1, duration: 0.6, ease: 'power3.out' });
        }
      },
    });
    heroBag.classList.add('is-live');
    bag.drop();
    ScrollTrigger.create({ trigger: '.hero', start: 'top top', end: 'bottom top', onUpdate: (self) => bag.nudge(self.getVelocity()) });
    toast.querySelector('.toast-close').addEventListener('click', () => { toast.hidden = true; });
  });
}

window.__ready = true;
