// Open/closed status on Barranquilla's clock (America/Bogota), whatever the visitor's own time zone.
// schedule: { 0..6 (Sunday = 0): [openMinute, closeMinute] | null }

const DAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

export function bogotaNow(date = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: 'America/Bogota', weekday: 'short', hour: 'numeric', minute: 'numeric', hour12: false })
      .formatToParts(date)
      .map((p) => [p.type, p.value]),
  );
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday);
  const hour = Number(parts.hour) % 24;
  const minute = Number(parts.minute);
  return { day, hour, minute, minutes: hour * 60 + minute };
}

export function clock(minutes) {
  const h = Math.floor(minutes / 60), m = minutes % 60;
  const h12 = ((h + 11) % 12) + 1;
  return `${h12}:${String(m).padStart(2, '0')} ${h < 12 ? 'a. m.' : 'p. m.'}`; // never split «5:00 p. m.»
}

/** { open, text, day } — text like «Abierto ahora · cierra a las 5:00 p. m.» */
export function status(schedule, now = bogotaNow()) {
  const today = schedule[now.day];
  if (today && now.minutes >= today[0] && now.minutes < today[1]) {
    return { open: true, day: now.day, text: `Abierto ahora. Cierra a las ${clock(today[1])}` };
  }
  if (today && now.minutes < today[0]) {
    return { open: false, day: now.day, text: `Cerrado. Abre hoy a las ${clock(today[0])}` };
  }
  for (let i = 1; i <= 7; i++) {
    const d = (now.day + i) % 7;
    if (schedule[d]) {
      const when = i === 1 ? 'mañana' : `el ${DAYS[d]}`;
      return { open: false, day: now.day, text: `Cerrado. Abre ${when} a las ${clock(schedule[d][0])}` };
    }
  }
  return { open: false, day: now.day, text: 'Cerrado' };
}

/** Fills [data-status] elements and marks today's row in [data-hours] tables (rows carry data-d). */
export function paintStatus(schedule) {
  const s = status(schedule);
  for (const el of document.querySelectorAll('[data-status]')) {
    el.classList.toggle('is-open', s.open);
    const t = el.querySelector('[data-status-text]') || el;
    t.textContent = s.text;
  }
  for (const row of document.querySelectorAll(`[data-hours] [data-d="${s.day}"]`)) row.classList.add('is-today');
  return s;
}
