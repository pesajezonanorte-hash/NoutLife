// Shared motion kit for the client sites: smooth scroll (Lenis) driving GSAP ScrollTrigger, magnetic buttons,
// a header that steps aside while reading, the mobile WhatsApp bar, and in-page links.
// Everything checks prefers-reduced-motion: with it on, the page scrolls natively and nothing moves on its own.
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';

gsap.registerPlugin(ScrollTrigger);
export { gsap, ScrollTrigger };

export const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
export const finePointer = matchMedia('(hover: hover) and (pointer: fine)').matches;

let lenis = null;
export function smoothScroll() {
  if (reduced) return null;
  lenis = new Lenis({ lerp: 0.11, smoothWheel: true, syncTouch: false });
  lenis.on('scroll', ScrollTrigger.update);
  gsap.ticker.add((t) => lenis.raf(t * 1000));
  gsap.ticker.lagSmoothing(0);
  document.documentElement.classList.add('lenis');
  return lenis;
}

/** In-page links glide (Lenis) or jump (reduced motion), leaving room for the fixed header. */
export function anchors(offset = 72) {
  for (const a of document.querySelectorAll('a[href^="#"]')) {
    a.addEventListener('click', (e) => {
      const id = a.getAttribute('href');
      const el = id.length > 1 && document.querySelector(id);
      if (!el) return;
      e.preventDefault();
      if (lenis) lenis.scrollTo(el, { offset: -offset, duration: 1.2 });
      else el.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth' });
      history.replaceState(null, '', id);
    });
  }
}

/** Buttons with [data-magnetic] lean towards the cursor; the label follows a little further. Mouse only. */
export function magnetic() {
  if (!finePointer || reduced) return;
  for (const el of document.querySelectorAll('[data-magnetic]')) {
    const label = el.querySelector('span') || el;
    const xTo = gsap.quickTo(el, 'x', { duration: 0.5, ease: 'power3.out' });
    const yTo = gsap.quickTo(el, 'y', { duration: 0.5, ease: 'power3.out' });
    const lx = gsap.quickTo(label, 'x', { duration: 0.5, ease: 'power3.out' });
    const ly = gsap.quickTo(label, 'y', { duration: 0.5, ease: 'power3.out' });
    el.addEventListener('pointermove', (e) => {
      const r = el.getBoundingClientRect();
      const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
      xTo(dx * 0.22); yTo(dy * 0.3); lx(dx * 0.1); ly(dy * 0.12);
    });
    el.addEventListener('pointerleave', () => { xTo(0); yTo(0); lx(0); ly(0); });
  }
}

/** Header: glass once the hero is gone, hides while scrolling down, comes back on the way up. */
export function header(el) {
  if (!el) return;
  // glass as soon as the page moves, so text never slides under a transparent bar
  ScrollTrigger.create({
    start: 40,
    end: 'max',
    onEnter: () => el.classList.add('is-solid'),
    onLeaveBack: () => el.classList.remove('is-solid'),
  });
  let last = 0;
  ScrollTrigger.create({
    start: 0,
    end: 'max',
    onUpdate: (self) => {
      const y = self.scroll();
      if (Math.abs(y - last) < 6) return;
      el.classList.toggle('is-hidden', y > last && y > window.innerHeight * 0.9);
      last = y;
    },
  });
}

/** Mobile WhatsApp bar: shows once the hero buttons are off screen, hides again over the closing call. */
export function stickyBar(bar, heroCtas, finalCta) {
  if (!bar) return;
  let pastHero = false, atFinal = false;
  const paint = () => bar.classList.toggle('is-shown', pastHero && !atFinal);
  new IntersectionObserver(([e]) => { pastHero = !e.isIntersecting && e.boundingClientRect.top < 0; paint(); }).observe(heroCtas);
  if (finalCta) new IntersectionObserver(([e]) => { atFinal = e.isIntersecting; paint(); }, { rootMargin: '0px 0px -10% 0px' }).observe(finalCta);
}

/** Splits an element's text into words wrapped twice (mask + inner) so lines can rise into view. */
export function splitWords(el) {
  if (el.dataset.split) return el.querySelectorAll('.w > span');
  const walk = (node) => {
    for (const child of [...node.childNodes]) {
      if (child.nodeType === 3) {
        const frag = document.createDocumentFragment();
        for (const part of child.textContent.split(/(\s+)/)) {
          if (!part) continue;
          if (/^\s+$/.test(part)) { frag.append(part); continue; }
          const w = document.createElement('span');
          w.className = 'w';
          const inner = document.createElement('span');
          inner.textContent = part;
          w.append(inner);
          frag.append(w);
        }
        child.replaceWith(frag);
      } else if (child.nodeType === 1 && child.tagName !== 'BR') walk(child);
    }
  };
  walk(el);
  el.dataset.split = '1';
  return el.querySelectorAll('.w > span');
}

/** Section titles: words rise out of their masks once, when the title comes into view. */
export function titles(selector) {
  if (reduced) return;
  for (const el of document.querySelectorAll(selector)) {
    const words = splitWords(el);
    gsap.from(words, {
      yPercent: 110,
      duration: 0.9,
      ease: 'power4.out',
      stagger: 0.04,
      scrollTrigger: { trigger: el, start: 'top 86%', once: true },
    });
  }
}

/** Generic «arrives into place» for blocks below the fold (never hides anything already on screen). */
export function arrive(selector, vars = {}) {
  if (reduced) return;
  ScrollTrigger.batch(selector, {
    start: 'top 88%',
    once: true,
    onEnter: (els) => gsap.fromTo(els, { y: vars.y ?? 36, opacity: 0 }, { y: 0, opacity: 1, duration: vars.duration ?? 0.9, ease: 'power3.out', stagger: vars.stagger ?? 0.08, overwrite: true }),
  });
}

/** Runs fn after the page is idle (or after load), so heavy extras never compete with first paint. */
export function whenIdle(fn, timeout = 1800) {
  const go = () => ('requestIdleCallback' in window ? requestIdleCallback(fn, { timeout }) : setTimeout(fn, 200));
  if (document.readyState === 'complete') go();
  else addEventListener('load', go, { once: true });
}

/** Lazy SVG: fetches an inline-able SVG into the container when it nears the viewport. */
export function lazySvg(container, url, onReady) {
  if (!container) return;
  const io = new IntersectionObserver(async ([e]) => {
    if (!e.isIntersecting) return;
    io.disconnect();
    const res = await fetch(url);
    container.insertAdjacentHTML('afterbegin', await res.text());
    onReady?.(container.querySelector('svg'));
  }, { rootMargin: '600px 0px' });
  io.observe(container);
}
