// Piezas de la página que dependen de los datos del negocio. Son funciones puras que devuelven HTML:
// _tooling/bake-balber.mjs las usa para hornear index.html (la página se ve completa sin JS ni API) y
// main.js las vuelve a usar con los datos en vivo de la API (lo que el dueño cambie en el panel).

export const DAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

export const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** «$25.000» (nunca «$25,000» ni «COP 25000»). */
export const cop = (n) => `$${Math.round(n).toLocaleString('es-CO').replace(/,/g, '.')}`;

/** «3:30 p. m.» con espacios que no se parten. */
export function clock(minutes) {
  const h = Math.floor(minutes / 60) % 24, m = minutes % 60;
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'a. m.' : 'p. m.'}`;
}

export const minutesLabel = (min) => (min >= 60 ? `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}` : `${min} min`);

/** Partes de una fecha en la hora del negocio (no en la del visitante). */
export function zoned(date, tz = 'America/Bogota') {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .formatToParts(date).map((x) => [x.type, x.value]));
  return {
    day: `${p.year}-${p.month}-${p.day}`,
    weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday),
    minutes: (Number(p.hour) % 24) * 60 + Number(p.minute),
    dayOfMonth: Number(p.day),
    month: Number(p.month),
  };
}

/** «sábado 6 de diciembre» y «hoy»/«mañana» cuando aplica. */
export function dayLabel(date, tz, now = new Date()) {
  const z = zoned(date, tz), today = zoned(now, tz).day;
  const tomorrow = zoned(new Date(now.getTime() + 86_400_000), tz).day;
  if (z.day === today) return 'hoy';
  if (z.day === tomorrow) return 'mañana';
  return `${DAYS[z.weekday]} ${z.dayOfMonth} de ${MONTHS[z.month - 1]}`;
}

export const timeLabel = (date, tz) => clock(zoned(date, tz).minutes);

// ─── Techo de hexágonos (la firma visual) ─────────────────────────────────

/**
 * Hexágonos de cara plana en anillos alrededor del centro. Cada anillo va a una de cuatro capas para que la
 * respiración anime solo la opacidad de 4 capas (compositor), no la de 90 figuras SVG. Cada hexágono
 * lleva su retraso de encendido (--d) para la entrada, que corre una sola vez.
 */
export function hexCeiling({ rings = 5, size = 72, inset = 0.9 } = {}) {
  const corner = (i, s) => `${(s * Math.cos((Math.PI / 3) * i)).toFixed(1)} ${(s * Math.sin((Math.PI / 3) * i)).toFixed(1)}`;
  const d = `M${Array.from({ length: 6 }, (_, i) => corner(i, size * inset)).join('L')}Z`;
  const layers = [[], [], [], []];
  for (let q = -rings; q <= rings; q++) {
    for (let r = Math.max(-rings, -q - rings); r <= Math.min(rings, -q + rings); r++) {
      const ring = Math.max(Math.abs(q), Math.abs(r), Math.abs(-q - r));
      const x = size * 1.5 * q, y = size * Math.sqrt(3) * (r + q / 2);
      const jitter = (((q * 7 + r * 13) % 5) + 5) % 5;
      layers[Math.min(3, Math.floor(ring / 1.5))].push(`<use href="#hx" x="${x.toFixed(1)}" y="${y.toFixed(1)}" style="--d:${ring * 150 + jitter * 40 + 120}ms"/>`);
    }
  }
  const w = size * 3 * (rings + 1), h = size * Math.sqrt(3) * (rings + 1);
  const view = `${(-w / 2).toFixed(0)} ${(-h / 2).toFixed(0)} ${w.toFixed(0)} ${h.toFixed(0)}`;
  return [
    `<svg class="techo-def" width="0" height="0" aria-hidden="true" focusable="false"><defs><g id="hx"><path d="${d}" fill="none" stroke="#D6AC52" stroke-width="7" opacity=".16"/><path d="${d}" fill="none" stroke="#F1D48A" stroke-width="1.4"/></g></defs></svg>`,
    ...layers.map((uses, i) => `<svg class="capa capa-${i}" viewBox="${view}" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">${uses.join('')}</svg>`),
  ].join('');
}

// ─── Servicios y precios ────────────────────────────────────────────────────

export function servicesHtml(profile) {
  const groups = new Map();
  for (const s of profile.services) {
    const key = s.category || 'Servicios';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }
  const allPending = profile.services.length > 0 && profile.services.every((s) => !s.priceConfirmed || !s.durationConfirmed);
  const note = allPending
    ? '<p class="carta-nota">Precios y duraciones por confirmar con la barbería.</p>'
    : profile.services.some((s) => !s.priceConfirmed || !s.durationConfirmed)
      ? '<p class="carta-nota">Los marcados con <span class="pc-marca" aria-hidden="true"></span> están por confirmar con la barbería.</p>'
      : '';
  const row = (s) => {
    const pending = !s.priceConfirmed || !s.durationConfirmed;
    return `<li><button class="srv" type="button" aria-pressed="false" data-id="${esc(s.id)}" data-precio="${s.priceCop}" data-min="${s.durationMin}" data-cat="${esc(s.category)}">`
      + `<span class="srv-marca" aria-hidden="true"></span>`
      + `<span class="srv-nombre">${esc(s.name)}</span>`
      + `<span class="srv-min">${minutesLabel(s.durationMin)}</span>`
      + `<span class="srv-precio">${cop(s.priceCop)}${pending && !allPending ? '<span class="pc-marca" aria-hidden="true"></span>' : ''}</span>`
      + (pending ? '<span class="sr">, por confirmar</span>' : '')
      + `</button></li>`;
  };
  return note + [...groups.entries()].map(([cat, list]) => `<div class="carta-grupo"><h3>${esc(cat)}</h3><ul role="list">${list.map(row).join('')}</ul></div>`).join('');
}

// ─── Horario ────────────────────────────────────────────────────────────────

export function hoursHtml(profile) {
  const order = [1, 2, 3, 4, 5, 6, 0];
  const rows = order.map((d) => {
    const ranges = profile.hours.weekly.filter((h) => h.weekday === d).sort((a, b) => a.startMin - b.startMin);
    const text = ranges.length ? ranges.map((r) => `${clock(r.startMin)}–${clock(r.endMin)}`).join(', ') : 'Cerrado';
    return `<tr data-d="${d}"><th scope="row">${DAYS[d][0].toUpperCase()}${DAYS[d].slice(1)}</th><td>${text}</td></tr>`;
  }).join('');
  return `<table class="tabla-horario" data-hours><caption class="sr">Horario de atención por día</caption><tbody>${rows}</tbody></table>`
    + (profile.hours.confirmed ? '' : '<p class="nota">Horario por confirmar con la barbería.</p>');
}

// ─── Equipo (según consentimiento) ──────────────────────────────────────────

const NUM = ['cero', 'un', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez'];
const count = (n, one, many) => `${n <= 10 ? NUM[n] : n} ${n === 1 ? one : many}`;
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

export function teamHtml(profile, photoUrl) {
  const people = profile.staff;
  const anon = profile.staffWithoutConsent ?? { barbero: 0, recepcion: 0 };
  const monogram = (letter) => `<span class="mono" aria-hidden="true"><svg viewBox="-50 -44 100 88"><path d="M-46 0L-23-40H23L46 0L23 40H-23Z"/></svg><span>${esc(letter)}</span></span>`;
  const rows = people.map((p) => `<li class="persona">${p.hasPhoto
    ? `<img class="persona-foto" src="${esc(photoUrl(p.id))}" alt="${esc(p.name)}" width="96" height="96" loading="lazy" decoding="async">`
    : monogram(p.name.charAt(0))}<div><p class="persona-nombre">${esc(p.name)}</p><p class="persona-rol">${p.role === 'recepcion' ? 'Recepción' : 'Barbero'}</p>${p.tagline ? `<p class="persona-frase">${esc(p.tagline)}</p>` : ''}</div></li>`).join('');
  const parts = [];
  if (anon.barbero) parts.push(count(anon.barbero, 'barbero', 'barberos'));
  if (anon.recepcion) parts.push(anon.recepcion === 1 ? 'recepción' : count(anon.recepcion, 'persona en recepción', 'personas en recepción'));
  const rest = parts.length ? `${people.length ? 'Y además, ' : ''}${people.length ? parts.join(' y ') : cap(parts.join(' y '))}.` : '';
  if (!people.length && !rest) return '';
  return (rows ? `<ul class="personas" role="list">${rows}</ul>` : '')
    + (rest ? `<div class="equipo-casa">${monogram('B')}<p>${esc(rest)}${people.length ? '' : '<span class="nota-linea">Equipo por confirmar con la barbería.</span>'}</p></div>` : '');
}

// ─── Datos estructurados (solo lo confirmado) ───────────────────────────────

export function jsonLd(profile, site) {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'HairSalon',
    name: profile.name,
    url: `${site}/`,
    image: `${site}/assets/img/og.jpg`,
    telephone: profile.phone.replace(/^\+57(\d{3})(\d{3})(\d{4})$/, '+57 $1 $2 $3'),
    address: { '@type': 'PostalAddress', streetAddress: profile.address, addressLocality: profile.city, addressRegion: 'Atlántico', addressCountry: 'CO' },
    geo: { '@type': 'GeoCoordinates', latitude: profile.lat, longitude: profile.lng },
    sameAs: [profile.instagram && `https://www.instagram.com/${profile.instagram}/`, profile.tiktok && `https://www.tiktok.com/@${profile.tiktok}`].filter(Boolean),
  };
  if (profile.hours.confirmed) {
    const names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    data.openingHoursSpecification = profile.hours.weekly.map((h) => ({ '@type': 'OpeningHoursSpecification', dayOfWeek: names[h.weekday], opens: hhmm(h.startMin), closes: hhmm(h.endMin) }));
  }
  return JSON.stringify(data, null, 2).replace(/</g, '\\u003c');
}

// ─── Horas del negocio en el navegador (misma regla que la API) ─────────────

export function addDays(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

function offsetMinutes(date, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(date).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour) % 24, Number(p.minute), Number(p.second));
  return Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60_000);
}

/** «AAAA-MM-DD» + minutos locales → instante (dos pasadas por si la zona cambia de hora). */
export function zonedToUtc(day, minutes, tz) {
  const [y, m, d] = day.split('-').map(Number);
  const wall = Date.UTC(y, m - 1, d, 0, minutes);
  let t = wall - offsetMinutes(new Date(wall), tz) * 60_000;
  t = wall - offsetMinutes(new Date(t), tz) * 60_000;
  return new Date(t);
}

export const weekdayOf = (day) => { const [y, m, d] = day.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };

/** Todas las horas de inicio posibles de un día según el horario semanal (libres u ocupadas). */
export function dayGrid(day, weekly, stepMin, durationMin, tz) {
  const out = [];
  for (const r of weekly.filter((h) => h.weekday === weekdayOf(day))) {
    for (let m = Math.ceil(r.startMin / stepMin) * stepMin; m + durationMin <= r.endMin; m += stepMin) out.push(zonedToUtc(day, m, tz).toISOString());
  }
  return out;
}
