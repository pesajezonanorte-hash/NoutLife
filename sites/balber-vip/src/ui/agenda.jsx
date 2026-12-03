// Piezas de agenda compartidas por la reserva, la página de la cita y el panel:
// la tira de días, el panal de horas (las libres se encienden, las ocupadas se apagan) y el sello dorado.
import { useEffect, useRef } from 'preact/hooks';
import { zoned, clock, dayGrid } from '../render.js';

const SHORT_DAYS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const FRANJAS = [['Mañana', 0, 720], ['Tarde', 720, 1080], ['Noche', 1080, 1440]];

/** Tira de días: cada uno dice si hay horas, si está lleno o cerrado. */
export function DayStrip({ days, selected, onSelect, tz, label = 'Elige un día' }) {
  const ref = useRef(null);
  useEffect(() => {
    ref.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'instant' });
  }, [selected]);
  return (
    <div class="dias" role="group" aria-label={label} ref={ref}>
      {days.map((d) => {
        const z = zoned(new Date(`${d.date}T17:00:00Z`), 'UTC');
        const state = !d.open ? 'Cerrado' : d.slots.length ? `${d.slots.length} libres` : 'Sin horas';
        return (
          <button type="button" class={`dia${d.slots.length ? '' : ' dia-sin'}`} aria-pressed={d.date === selected ? 'true' : 'false'}
            onClick={() => onSelect(d.date)} aria-label={`${SHORT_DAYS[z.weekday]} ${z.dayOfMonth}, ${state}`}>
            <span class="dia-nombre">{SHORT_DAYS[z.weekday]}</span>
            <span class="dia-num">{z.dayOfMonth}</span>
            <span class="dia-estado" aria-hidden="true">{d.open ? (d.slots.length ? '' : 'lleno') : 'cerrado'}</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * Panal de horas: radios reales (flechas del teclado, lector de pantalla). Las horas libres son hexágonos
 * encendidos; las ocupadas, apagados y deshabilitados. `listMode` muestra lo mismo como lista.
 */
export function HexSlots({ date, free, weekly, stepMin, durationMin, tz, selected, onSelect, listMode, taken = [], highlight = [], now = new Date() }) {
  const freeSet = new Set(free);
  const all = [...new Set([...dayGrid(date, weekly, stepMin, durationMin, tz), ...free])]
    .filter((iso) => Date.parse(iso) > now.getTime())
    .sort();
  if (!all.length) return null;
  const groups = FRANJAS.map(([name, from, to]) => [name, all.filter((iso) => { const m = zoned(new Date(iso), tz).minutes; return m >= from && m < to; })]).filter(([, list]) => list.length);
  return (
    <div class={`panal-zona${listMode ? ' es-lista' : ''}`}>
      {groups.map(([name, list]) => (
        <fieldset class="franja" key={name}>
          <legend class="franja-nombre">{name}</legend>
          <div class="panal">
            {list.map((iso, i) => {
              const m = zoned(new Date(iso), tz).minutes;
              const isFree = freeSet.has(iso) && !taken.includes(iso);
              const full = clock(m);
              const short = full.replace(/ [ap]\. m\.$/, '');
              return (
                <label key={iso} class={`celda${isFree ? ' libre' : ' ocupada'}${selected === iso ? ' sel' : ''}${taken.includes(iso) ? ' recien' : ''}${highlight.includes(iso) ? ' alterna' : ''}`} style={`--i:${i}`}>
                  <input type="radio" name={`hora-${date}`} value={iso} checked={selected === iso} disabled={!isFree} onChange={() => onSelect(iso)} />
                  <svg class="hex" viewBox="0 0 56 48" aria-hidden="true"><path d="M5 24 16.5 4h23L51 24 39.5 44h-23Z" /></svg>
                  <span class="celda-hora">{listMode ? full : short}<span class="sr">{listMode ? '' : full.slice(short.length)}{isFree ? ', libre' : ', ocupada'}</span></span>
                  {listMode && <span class="celda-estado" aria-hidden="true">{isFree ? 'Libre' : 'Ocupada'}</span>}
                </label>
              );
            })}
          </div>
        </fieldset>
      ))}
    </div>
  );
}

/** Sello de confirmación: seis lados que se cierran uno tras otro y la luz que se aquieta. */
export function Seal({ demo = false }) {
  const R = 52;
  const pts = Array.from({ length: 7 }, (_, i) => [R * Math.cos((Math.PI / 3) * i - Math.PI / 2), R * Math.sin((Math.PI / 3) * i - Math.PI / 2)]);
  return (
    <div class={`sello-zona${demo ? ' sello-demo' : ''}`} aria-hidden="true">
      <span class="sello-luz" />
      <svg class="sello" viewBox="-64 -64 128 128">
        <path class="sello-fondo" d={`M${pts.slice(0, 6).map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('L')}Z`} />
        {pts.slice(0, 6).map((a, i) => {
          const b = pts[i + 1];
          const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
          const ang = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
          return (
            <g transform={`translate(${a[0].toFixed(1)} ${a[1].toFixed(1)}) rotate(${ang.toFixed(1)})`} key={i}>
              <line x1="0" y1="0" x2={len.toFixed(1)} y2="0" style={`animation-delay:${180 + i * 150}ms`} />
            </g>
          );
        })}
        <path class="sello-check" d="M-18 2 -5 15 20-12" />
      </svg>
    </div>
  );
}

/** Mantiene el foco dentro de un diálogo y lo devuelve al cerrar. */
export function useFocusTrap(ref, active, onEscape) {
  useEffect(() => {
    if (!active) return undefined;
    const el = ref.current;
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); onEscape?.(); return; }
      if (e.key !== 'Tab' || !el) return;
      const items = [...el.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), textarea, select, [tabindex]:not([tabindex="-1"])')]
        .filter((n) => n.offsetParent !== null || n === document.activeElement);
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [active]);
}

/** Celular colombiano → +573XXXXXXXXX, o null (la misma regla que la API). */
export function normalizePhone(input) {
  let digits = String(input ?? '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('57')) digits = digits.slice(2);
  return digits.length === 10 && digits.startsWith('3') ? `+57${digits}` : null;
}

/** Foto de referencia: se reduce a 1600 px en JPEG antes de subirla (la API vuelve a revisar tipo y tamaño). */
export async function compressPhoto(file) {
  if (!/^image\//.test(file.type) && !/\.(jpe?g|png|webp|heic)$/i.test(file.name)) throw new Error('Elige una imagen (JPG, PNG o WebP).');
  let bitmap;
  try { bitmap = await createImageBitmap(file); } catch { throw new Error('No pudimos abrir esa foto. Usa una JPG o PNG.'); }
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
  if (dataUrl.length > 2_700_000) throw new Error('La foto pesa demasiado. Prueba con otra.');
  return dataUrl;
}

export const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));
