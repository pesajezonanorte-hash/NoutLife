// BALBER VIP: comportamiento de la página. La página ya está completa sin este archivo (horneada desde la
// base); esto la pone al día con la API, anima los momentos clave, guarda la selección de servicios y abre
// la reserva. El 3D es una capa que llega después, cuando la página ya se puede usar.
import { gsap, ScrollTrigger, reduced, smoothScroll, anchors, header, stickyBar, whenIdle, lazySvg } from '../../_tooling/shared/motion.js';
import { wireWhatsApp } from '../../_tooling/shared/whatsapp.js';
import { api, SLUG } from './api.js';
import { servicesHtml, hoursHtml, teamHtml, zoned, dayLabel, timeLabel, cop, minutesLabel } from './render.js';

const PHONE = '573013303739';
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

const state = { profile: null, selected: [] };

wireWhatsApp(PHONE);

// ─── Fotos reemplazables: si falta un archivo, el marco se retira sin dejar un hueco roto ──────────
for (const img of $$('.foto img')) {
  const fail = () => img.closest('.foto')?.classList.add('sin-foto');
  if (img.complete && img.naturalWidth === 0) fail();
  img.addEventListener('error', fail, { once: true });
}
$('.logo-vista')?.addEventListener('error', (e) => e.currentTarget.remove(), { once: true });

// ─── Datos en vivo ────────────────────────────────────────────────────────
const photoUrl = (id) => `/api/v1/booking/b/${SLUG}/staff/${id}/photo`;

function paintProfile(p) {
  const carta = $('#carta');
  const html = servicesHtml(p);
  if (carta.dataset.firma !== html) {
    carta.innerHTML = html;
    carta.dataset.firma = html;
    state.selected = state.selected.filter((id) => p.services.some((s) => s.id === id));
    for (const id of state.selected) $(`.srv[data-id="${CSS.escape(id)}"]`, carta)?.setAttribute('aria-pressed', 'true');
    paintSelection();
  }
  $('#horario-tabla').innerHTML = hoursHtml(p);
  markToday();
  const team = teamHtml(p, photoUrl);
  $('#equipo-lista').innerHTML = team;
  $('#equipo').hidden = !team;
  $('[data-equipo-link]').hidden = !team;
  const hours = Math.round(p.rules.cancelCutoffMin / 60);
  $('[data-faq-reservar]').textContent = p.bookingsOpen
    ? 'Sí. Elige servicio, barbero y hora; la reserva queda confirmada al instante.'
    : 'Por ahora la barbería agenda por WhatsApp. La reserva en la página está en modo demostración.';
  $('[data-faq-cambio]').textContent = `Al reservar te damos un enlace privado para cambiar la hora o cancelar, hasta ${hours === 1 ? '1 hora' : `${hours} horas`} antes de la cita. Después de eso, escríbenos por WhatsApp.`;
}

function markToday() {
  const today = zoned(new Date()).weekday;
  for (const row of $$('[data-hours] tr')) row.classList.toggle('is-today', Number(row.dataset.d) === today);
}

async function paintStatus() {
  const box = $('[data-status]');
  const text = $('[data-status-text]');
  const next = $('[data-next]');
  try {
    const s = await api(`/b/${SLUG}/status`);
    const tz = state.profile?.timezone ?? 'America/Bogota';
    const now = new Date();
    let line;
    if (s.open) line = `Abierto ahora. Cierra a las ${timeLabel(new Date(s.closesAt), tz)}`;
    else if (s.opensAt) {
      const when = dayLabel(new Date(s.opensAt), tz, now);
      line = `Cerrado. Abre ${when === 'hoy' || when === 'mañana' ? when : `el ${when}`} a las ${timeLabel(new Date(s.opensAt), tz)}`;
    } else line = 'Cerrado por ahora.';
    text.textContent = s.hoursConfirmed ? line : `${line} Horario por confirmar.`;
    box.classList.toggle('is-open', s.open);
    if (s.nextSlot) {
      const d = new Date(s.nextSlot);
      next.textContent = `Próxima hora libre: ${dayLabel(d, tz, now)}, ${timeLabel(d, tz)}`;
      next.hidden = false;
    } else next.hidden = true;
  } catch {
    // Sin API se queda el texto horneado (horario por confirmar), nunca uno inventado.
  }
}

async function load() {
  markToday();
  try {
    state.profile = await api(`/b/${SLUG}`);
    paintProfile(state.profile);
  } catch { /* la versión horneada sigue en pantalla */ }
  paintStatus();
  setInterval(paintStatus, 60_000);
}
load();

// ─── Servicios: elegir uno o varios ───────────────────────────────────────
const sillon = $('#sillon');
const WARM = new Set(['Cortes', 'Corte y barba', 'Barba', 'Detalles']);

function paintSelection() {
  const rows = state.selected.map((id) => $(`.srv[data-id="${CSS.escape(id)}"]`)).filter(Boolean);
  const total = rows.reduce((n, r) => n + Number(r.dataset.precio), 0);
  const minutes = rows.reduce((n, r) => n + Number(r.dataset.min), 0);
  const full = $('.eleccion-llena');
  $('.eleccion-vacia').hidden = rows.length > 0;
  full.hidden = rows.length === 0;
  $('[data-sel-count]').textContent = rows.length === 1 ? '1 servicio' : `${rows.length} servicios`;
  $('[data-sel-min]').textContent = minutesLabel(minutes);
  $('[data-sel-total]').textContent = cop(total);
  document.body.classList.toggle('con-eleccion', rows.length > 0);
  const last = rows.at(-1);
  const light = !last ? '' : WARM.has(last.dataset.cat) ? 'calida' : 'fria';
  if (sillon) sillon.dataset.luz = light;
  document.dispatchEvent(new CustomEvent('bv:servicios', { detail: { count: rows.length, light } }));
}

$('#carta').addEventListener('click', (e) => {
  const btn = e.target.closest('.srv');
  if (!btn) return;
  const id = btn.dataset.id;
  const on = btn.getAttribute('aria-pressed') !== 'true';
  btn.setAttribute('aria-pressed', String(on));
  state.selected = on ? [...state.selected, id] : state.selected.filter((x) => x !== id);
  paintSelection();
});
$('[data-limpiar]').addEventListener('click', () => {
  for (const b of $$('.srv[aria-pressed="true"]')) b.setAttribute('aria-pressed', 'false');
  state.selected = [];
  paintSelection();
});

// ─── Reserva (se carga al primer gesto de intención) ──────────────────────
let reservaModule = null;
const loadReserva = () => (reservaModule ??= import('./reserva.jsx'));
for (const btn of $$('[data-reservar]')) {
  btn.addEventListener('pointerenter', loadReserva, { once: true, passive: true });
  btn.addEventListener('touchstart', loadReserva, { once: true, passive: true });
  btn.addEventListener('focus', loadReserva, { once: true });
}
document.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-reservar]');
  if (!btn) return;
  e.preventDefault();
  btn.setAttribute('aria-busy', 'true');
  try {
    const { openReserva } = await loadReserva();
    openReserva({ root: $('#reserva-raiz'), profile: state.profile, selected: [...state.selected], opener: btn, lenis });
  } catch {
    // Si el módulo no carga (sin conexión), WhatsApp sigue funcionando.
    window.location.href = `https://wa.me/${PHONE}?text=${encodeURIComponent('Hola BALBER VIP, quiero agendar una cita.')}`;
  } finally {
    btn.removeAttribute('aria-busy');
  }
});

// ─── Movimiento ───────────────────────────────────────────────────────────
ScrollTrigger.config({ ignoreMobileResize: true });
const lenis = smoothScroll();
anchors(84);
header($('#nav'));
stickyBar($('#barra'), $('#heroCtas'), null);

// El techo respira solo mientras se ve (las capas se pausan fuera de pantalla).
const techo = $('#techo');
new IntersectionObserver(([e]) => techo.classList.toggle('is-paused', !e.isIntersecting)).observe($('.hero'));
document.addEventListener('visibilitychange', () => techo.classList.toggle('is-paused', document.hidden));

if (!reduced) {
  // Al bajar sin 3D, el techo sube y se atenúa (el 3D, cuando carga, hace su propia bajada de cámara).
  gsap.to('#escena', { yPercent: -16, opacity: 0.35, ease: 'none', scrollTrigger: { trigger: '.hero', start: 'top top', end: 'bottom top', scrub: 0.6 } });
  // El local: parallax contenido y zoom lento dentro de cada marco.
  for (const frame of $$('.foto-marco')) {
    const img = $('img', frame);
    gsap.fromTo(img, { yPercent: -5, scale: 1.1 }, { yPercent: 5, scale: 1, ease: 'none', scrollTrigger: { trigger: frame, start: 'top bottom', end: 'bottom top', scrub: true } });
  }
}

lazySvg($('#mapa'), 'assets/img/mapa.svg');

// ─── 3D: después de que la página se puede usar, y solo si el equipo lo aguanta ───
const saveData = navigator.connection?.saveData;
const webgl = (() => { try { return !!document.createElement('canvas').getContext('webgl2'); } catch { return false; } })();
const weak = (navigator.hardwareConcurrency ?? 8) <= 2 || (navigator.deviceMemory ?? 8) <= 2;
if (webgl && !saveData && !reduced && !weak) {
  whenIdle(async () => {
    try {
      const { mountScene } = await import('./scene3d.js');
      await mountScene({ canvas: $('#lienzo3d'), escena: $('#escena'), sillon });
    } catch (err) {
      console.warn('3D apagado:', err?.message ?? err);
    }
  }, 2500);
}
