// Archivo .ics para «Agregar a mi calendario» (RFC 5545: escapes, líneas plegadas a 75 octetos, CRLF).
const stamp = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const BACKSLASH = String.fromCharCode(92);
const escapeText = (s) => String(s)
  .split(BACKSLASH).join(BACKSLASH + BACKSLASH)
  .replace(/;/g, `${BACKSLASH};`)
  .replace(/,/g, `${BACKSLASH},`)
  .replace(/\r?\n/g, `${BACKSLASH}n`);

const encoder = new TextEncoder();
function fold(line) {
  if (encoder.encode(line).length <= 75) return line;
  const parts = [];
  let current = '';
  for (const ch of line) {
    if (encoder.encode(current + ch).length > (parts.length ? 74 : 75)) { parts.push(current); current = ''; }
    current += ch;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

export function buildIcs({ uid, start, end, summary, location, description, url }) {
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Voltio//Agenda BALBER VIP//ES', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT', `UID:${uid}`, `DTSTAMP:${stamp(new Date())}`, `DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`,
    `SUMMARY:${escapeText(summary)}`, `LOCATION:${escapeText(location)}`, `DESCRIPTION:${escapeText(description)}`,
    ...(url ? [`URL:${url}`] : []),
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Cita en la barbería', 'TRIGGER:-PT2H', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR',
  ];
  return `${lines.map(fold).join('\r\n')}\r\n`;
}

export function downloadIcs(name, text) {
  const blob = new Blob([text], { type: 'text/calendar;charset=utf-8' });
  const href = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 4000);
}
