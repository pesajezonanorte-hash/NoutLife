// Fray Bray: page behaviour.
// The page is complete without this file; this adds the living hair, the scroll story, the chat, the
// before/after comparison and the WhatsApp messages.
import { gsap, ScrollTrigger, reduced, smoothScroll, anchors, magnetic, header, stickyBar, titles, arrive, whenIdle, lazySvg } from '../../_tooling/shared/motion.js';
import { wireWhatsApp } from '../../_tooling/shared/whatsapp.js';
import { paintStatus } from '../../_tooling/shared/hours.js';

const PHONE = '573108748141';
const SCHEDULE = { 1: [540, 1080], 2: [540, 1080], 3: [540, 1080], 4: [540, 1080], 5: [540, 1080], 6: [540, 1080] };

wireWhatsApp(PHONE);
paintStatus(SCHEDULE);
setInterval(() => paintStatus(SCHEDULE), 60_000);

ScrollTrigger.config({ ignoreMobileResize: true });
smoothScroll();
anchors();
magnetic();
header(document.getElementById('nav'));
stickyBar(document.getElementById('stickyWa'), document.getElementById('heroCtas'), document.getElementById('final'));
titles('.title, .final-title');

// ---------------------------------------------------------------- hero: the scroll grows the hair
const field = document.querySelector('.field');
const canvas = document.getElementById('hair');
const meter = document.getElementById('meterBar');
const START = 0.32; // sparse at the top of the page, full by the end of the story
let hair = null;
let progress = 0;
const densityAt = (p) => START + (1 - START) * Math.min(1, p / 0.8);

const saveData = navigator.connection?.saveData;
const gl2 = (() => { try { return !!document.createElement('canvas').getContext('webgl2'); } catch { return false; } })();
if (canvas && gl2 && !reduced && !saveData) {
  whenIdle(async () => {
    const { mountHair } = await import('./hair.js');
    try {
      hair = mountHair(canvas, { density: 0.08 });
      field.classList.add('is-live');
      // first breath: the hair grows in from almost nothing to where the scroll says
      requestAnimationFrame(() => hair.setDensity(densityAt(progress)));
    } catch (err) {
      console.warn('hair field off:', err.message);
    }
  }, 900);
}

if (!reduced) {
  const claims = gsap.utils.toArray('.claims li');
  const tl = gsap.timeline({
    defaults: { ease: 'none' },
    scrollTrigger: {
      trigger: '.hero',
      start: 'top top',
      end: 'bottom bottom',
      scrub: 0.6,
      onUpdate: (self) => {
        progress = self.progress;
        hair?.setDensity(densityAt(progress));
        if (meter) meter.style.transform = `scaleX(${densityAt(progress)})`;
      },
    },
  });
  tl.to('#heroCopy', { opacity: 0, y: -50, duration: 0.14 }, 0.06)
    .to('.hint', { opacity: 0, duration: 0.06 }, 0.02);
  claims.forEach((li, i) => {
    const at = 0.22 + i * 0.24;
    tl.fromTo(li, { opacity: 0, y: 40, scale: 0.96 }, { opacity: 1, y: 0, scale: 1, duration: 0.09 }, at);
    if (i < claims.length - 1) tl.to(li, { opacity: 0, y: -40, scale: 1.02, duration: 0.08 }, at + 0.16);
  });
  tl.to({}, { duration: 0.05 }, 0.95);
}
if (meter) meter.style.transform = `scaleX(${densityAt(0)})`;

// ---------------------------------------------------------------- process: steps light up the chat
const steps = gsap.utils.toArray('.step');
const msgs = gsap.utils.toArray('.chat .msg');
const showUpTo = (n) => {
  steps.forEach((s, i) => s.classList.toggle('is-on', i <= n));
  msgs.forEach((m) => {
    const on = Number(m.dataset.at) <= n;
    if (on === m.classList.contains('shown')) return;
    m.classList.toggle('shown', on);
    if (!reduced) gsap.to(m, { opacity: on ? 1 : 0, y: on ? 0 : 14, scale: on ? 1 : 0.96, duration: on ? 0.5 : 0.25, ease: on ? 'back.out(1.6)' : 'power2.in', delay: on ? (Number(m.dataset.order) || 0) * 0.35 : 0 });
  });
};
// messages that arrive in the same step come one after another
const perStep = {};
msgs.forEach((m) => { const k = m.dataset.at; perStep[k] = (perStep[k] ?? -1) + 1; m.dataset.order = perStep[k]; });

if (reduced) {
  showUpTo(2);
} else {
  gsap.set(msgs, { opacity: 0, y: 14, scale: 0.96 });
  const desktop = matchMedia('(min-width: 900px)').matches;
  if (desktop) {
    document.querySelector('.proceso').classList.add('is-scrubbed');
    steps.forEach((step, i) => ScrollTrigger.create({ trigger: step, start: 'top 62%', onEnter: () => showUpTo(i), onLeaveBack: () => showUpTo(i - 1) }));
  } else {
    // phones: the phone sits below the steps, so the conversation plays once when it comes into view
    ScrollTrigger.create({ trigger: '#phone', start: 'top 70%', once: true, onEnter: () => { showUpTo(0); gsap.delayedCall(1.1, () => showUpTo(1)); gsap.delayedCall(2.2, () => showUpTo(2)); } });
    steps.forEach((s) => s.classList.add('is-on'));
  }
  arrive('.step', { y: 30, stagger: 0.1 });
  gsap.fromTo('.phone', { y: 60, rotate: -3 }, { y: -20, rotate: 2, ease: 'none', scrollTrigger: { trigger: '.proceso', start: 'top bottom', end: 'bottom top', scrub: true } });
}

// ---------------------------------------------------------------- before / after
const compare = document.getElementById('compare');
if (compare) {
  const range = compare.querySelector('.compare-range');
  const setPos = (v) => { compare.style.setProperty('--pos', `${v}%`); range.value = v; };
  range.addEventListener('input', () => setPos(Number(range.value)));
  // drag anywhere on the picture (the range input covers it; this keeps it smooth on touch)
  let dragging = false;
  const fromEvent = (e) => { const r = compare.getBoundingClientRect(); setPos(Math.max(0, Math.min(100, ((e.clientX - r.left) / r.width) * 100))); };
  compare.addEventListener('pointerdown', (e) => { dragging = true; fromEvent(e); });
  addEventListener('pointermove', (e) => { if (dragging) fromEvent(e); });
  addEventListener('pointerup', () => { dragging = false; });

  // tabs: entradas / coronilla
  const tabs = document.querySelectorAll('.compare-tabs [role="tab"]');
  const before = compare.querySelector('.compare-before img'), after = compare.querySelector('.compare-after');
  const ALT = {
    front: ['Simulación antes: maniquí con entradas pronunciadas', 'Simulación después: maniquí con la línea frontal completa'],
    crown: ['Simulación antes: maniquí con la coronilla despoblada', 'Simulación después: maniquí con la coronilla completa'],
  };
  for (const tab of tabs) {
    tab.addEventListener('click', () => {
      const view = tab.dataset.view;
      tabs.forEach((t) => t.setAttribute('aria-selected', String(t === tab)));
      for (const img of [before, after]) img.style.opacity = '0';
      setTimeout(() => {
        before.src = before.dataset[view]; after.src = after.dataset[view];
        before.alt = ALT[view][0]; after.alt = ALT[view][1];
        for (const img of [before, after]) img.style.opacity = '1';
      }, reduced ? 0 : 220);
    });
  }

  if (!reduced) {
    // once, when it comes into view: the line sweeps to show both sides, then waits for the visitor
    const demo = { v: 50 };
    ScrollTrigger.create({
      trigger: compare,
      start: 'top 70%',
      once: true,
      onEnter: () => gsap.timeline({ onUpdate: () => !dragging && setPos(demo.v) })
        .to(demo, { v: 82, duration: 0.9, ease: 'power2.inOut' })
        .to(demo, { v: 22, duration: 1.1, ease: 'power2.inOut' })
        .to(demo, { v: 50, duration: 0.8, ease: 'power2.inOut' }),
    });
  }
}

// ---------------------------------------------------------------- gallery: zoom into place
if (!reduced) {
  for (const tile of document.querySelectorAll('.tile')) {
    const img = tile.querySelector('img');
    gsap.fromTo(tile, { clipPath: 'inset(18% 0% 0% 0% round 20px)' }, { clipPath: 'inset(0% 0% 0% 0% round 20px)', ease: 'power2.out', scrollTrigger: { trigger: tile, start: 'top 95%', end: 'top 55%', scrub: true } });
    if (img) gsap.fromTo(img, { scale: 1.22 }, { scale: 1, ease: 'none', scrollTrigger: { trigger: tile, start: 'top bottom', end: 'bottom top', scrub: true } });
  }
  const tones = gsap.utils.toArray('.tones span');
  if (tones.length) gsap.fromTo('.tones', { '--fan': 0 }, { '--fan': 1, duration: 1.3, ease: 'power3.out', clearProps: '--fan', scrollTrigger: { trigger: '.tile-tones', start: 'top 85%', once: true } });

  arrive('.service', { y: 40, stagger: 0.1 });
  arrive('.review', { y: 50, stagger: 0.12 });
  gsap.fromTo('.op-bg', { yPercent: -8 }, { yPercent: 8, ease: 'none', scrollTrigger: { trigger: '.opiniones', start: 'top bottom', end: 'bottom top', scrub: true } });
  arrive('.info > *', { y: 24, stagger: 0.06 });
  gsap.fromTo('.final-title', { y: 70, opacity: 0.4 }, { y: 0, opacity: 1, ease: 'none', scrollTrigger: { trigger: '.final', start: 'top bottom', end: 'center center', scrub: true } });
}

// ---------------------------------------------------------------- map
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
    onEnter: () => gsap.timeline()
      .to([...roads].reverse(), { strokeDashoffset: 0, duration: 1.4, ease: 'power2.inOut', stagger: { amount: 0.9 } })
      .to(svg.querySelectorAll('.lbl'), { opacity: 1, duration: 0.5, stagger: 0.05 }, '-=0.6')
      .to('.map .pin', { opacity: 1, y: 0, duration: 0.7, ease: 'bounce.out' }, '-=0.5')
      .to('.map .map-tag', { opacity: 1, duration: 0.5, ease: 'power3.out' }, '-=0.35'),
  });
});

window.__ready = true;
