import { createHash, randomBytes, randomInt } from 'crypto';

/**
 * Reglas puras de la agenda (módulo booking): horas en la zona del negocio, franjas libres,
 * estados de la cita, códigos, tokens, festivos de Colombia y CSV. Sin base de datos, para
 * probarlas sin nada más (tests/booking.test.ts). El servicio las usa dentro de sus transacciones.
 */

// ─── Estados ────────────────────────────────────────────────────────────────

export const APPOINTMENT_STATUSES = ['confirmada', 'en_silla', 'atendida', 'no_llego', 'cancelada'] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];

/** Estados que ocupan la silla (los mismos de la restricción de exclusión en la base). */
export const BLOCKING_STATUSES: AppointmentStatus[] = ['confirmada', 'en_silla', 'atendida'];

export const STATUS_LABEL: Record<AppointmentStatus, string> = {
  confirmada: 'Confirmada',
  en_silla: 'En la silla',
  atendida: 'Atendida',
  no_llego: 'No llegó',
  cancelada: 'Cancelada',
};

const NEXT: Record<AppointmentStatus, AppointmentStatus[]> = {
  confirmada: ['en_silla', 'atendida', 'no_llego', 'cancelada'],
  en_silla: ['atendida', 'confirmada', 'cancelada'],
  atendida: ['en_silla'],
  no_llego: ['confirmada'],
  cancelada: [],
};

/** Vueltas atrás para corregir un toque equivocado: solo el mismo día de la cita. */
export const UNDO_TRANSITIONS: ReadonlyArray<readonly [AppointmentStatus, AppointmentStatus]> = [
  ['en_silla', 'confirmada'],
  ['atendida', 'en_silla'],
  ['no_llego', 'confirmada'],
];

export const isAppointmentStatus = (value: string): value is AppointmentStatus =>
  (APPOINTMENT_STATUSES as readonly string[]).includes(value);

export const canTransition = (from: string, to: string): boolean =>
  isAppointmentStatus(from) && isAppointmentStatus(to) && NEXT[from].includes(to);

export const isUndo = (from: string, to: string): boolean => UNDO_TRANSITIONS.some(([a, b]) => a === from && b === to);

export const nextStatuses = (from: string): AppointmentStatus[] => (isAppointmentStatus(from) ? [...NEXT[from]] : []);

// ─── Horas en la zona del negocio ───────────────────────────────────────────

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', weekday: 'short',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    formatters.set(tz, f);
  }
  return f;
}

export const isValidTimeZone = (tz: string): boolean => {
  try { formatter(tz); return true; } catch { return false; }
};

export interface ZonedParts { year: number; month: number; day: number; hour: number; minute: number; second: number; weekday: number }

export function zonedParts(date: Date, tz: string): ZonedParts {
  const p: Record<string, string> = {};
  for (const part of formatter(tz).formatToParts(date)) p[part.type] = part.value;
  return {
    year: Number(p.year), month: Number(p.month), day: Number(p.day),
    hour: Number(p.hour) % 24, minute: Number(p.minute), second: Number(p.second),
    weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday),
  };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Minutos que la zona va por delante de UTC en ese instante (Bogotá: -300). */
export function offsetMinutes(date: Date, tz: string): number {
  const z = zonedParts(date, tz);
  const asUtc = Date.UTC(z.year, z.month - 1, z.day, z.hour, z.minute, z.second);
  return Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60_000);
}

/** «AAAA-MM-DD» + minutos desde la medianoche local → instante UTC (dos pasadas por si hay cambio de hora). */
export function zonedToUtc(day: string, minutes: number, tz: string): Date {
  const [y, m, d] = day.split('-').map(Number);
  const wall = Date.UTC(y, m - 1, d, 0, minutes);
  let t = wall - offsetMinutes(new Date(wall), tz) * 60_000;
  t = wall - offsetMinutes(new Date(t), tz) * 60_000;
  return new Date(t);
}

export const localDay = (date: Date, tz: string): string => {
  const z = zonedParts(date, tz);
  return `${z.year}-${pad(z.month)}-${pad(z.day)}`;
};

export const localMinutes = (date: Date, tz: string): number => {
  const z = zonedParts(date, tz);
  return z.hour * 60 + z.minute;
};

export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export const weekdayOf = (day: string): number => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
};

export const isDay = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
  new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

/** «3:30 p. m.» (nunca «15:30» ni «3:30 PM»). */
export function clock(minutes: number): string {
  const h = Math.floor(minutes / 60) % 24;
  const m = minutes % 60;
  return `${((h + 11) % 12) + 1}:${pad(m)} ${h < 12 ? 'a. m.' : 'p. m.'}`;
}

const DAY_NAMES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MONTH_NAMES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** «sábado 6 de diciembre, 3:30 p. m.» en la hora del negocio. */
export function spokenDateTime(date: Date, tz: string): string {
  const z = zonedParts(date, tz);
  return `${DAY_NAMES[z.weekday]} ${z.day} de ${MONTH_NAMES[z.month - 1]}, ${clock(z.hour * 60 + z.minute)}`;
}

// ─── Intervalos [inicio, fin) en milisegundos ──────────────────────────────

export type Interval = [number, number];

export function mergeIntervals(list: Interval[]): Interval[] {
  const sorted = list.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  const out: Interval[] = [];
  for (const [a, b] of sorted) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

export function subtractIntervals(base: Interval[], cuts: Interval[]): Interval[] {
  let result = mergeIntervals(base);
  for (const [c0, c1] of mergeIntervals(cuts)) {
    const next: Interval[] = [];
    for (const [a, b] of result) {
      if (c1 <= a || c0 >= b) { next.push([a, b]); continue; }
      if (c0 > a) next.push([a, c0]);
      if (c1 < b) next.push([c1, b]);
    }
    result = next;
  }
  return result;
}

export function intersectIntervals(a: Interval[], b: Interval[]): Interval[] {
  const out: Interval[] = [];
  for (const [a0, a1] of mergeIntervals(a)) {
    for (const [b0, b1] of mergeIntervals(b)) {
      const s = Math.max(a0, b0), e = Math.min(a1, b1);
      if (e > s) out.push([s, e]);
    }
  }
  return mergeIntervals(out);
}

// ─── Franjas libres ─────────────────────────────────────────────────────────

export interface WeeklyRange { weekday: number; startMin: number; endMin: number }
export interface ExceptionWindow { staffId: string | null; kind: 'cierre' | 'apertura'; startsAt: Date; endsAt: Date }
export interface BusyWindow { staffId: string; startsAt: Date; busyUntil: Date }
/** `hours` vacío = trabaja el horario del local. */
export interface StaffSchedule { id: string; hours: WeeklyRange[] }

export interface AvailabilityQuery {
  tz: string;
  stepMin: number;
  minLeadMin: number;
  maxAdvanceDays: number;
  bufferMin: number;
  durationMin: number;
  now: Date;
  from: string;
  days: number;
  businessHours: WeeklyRange[];
  staff: StaffSchedule[];
  exceptions: ExceptionWindow[];
  busy: BusyWindow[];
  /** El panel agenda fuera de la anticipación mínima y del límite de días. */
  ignoreRules?: boolean;
}

export interface DayAvailability { date: string; open: boolean; slots: { start: string; staffIds: string[] }[] }

function weeklyIntervals(day: string, ranges: WeeklyRange[], tz: string): Interval[] {
  const wd = weekdayOf(day);
  return ranges
    .filter((r) => r.weekday === wd)
    .map((r) => [zonedToUtc(day, r.startMin, tz).getTime(), zonedToUtc(day, r.endMin, tz).getTime()] as Interval);
}

const windows = (list: ExceptionWindow[], kind: ExceptionWindow['kind'], applies: (e: ExceptionWindow) => boolean): Interval[] =>
  list.filter((e) => e.kind === kind && applies(e)).map((e) => [e.startsAt.getTime(), e.endsAt.getTime()] as Interval);

/** Horario del local ese día, con aperturas y cierres del local (no de un barbero). */
export function businessOpenIntervals(day: string, tz: string, businessHours: WeeklyRange[], exceptions: ExceptionWindow[]): Interval[] {
  const dayStart = zonedToUtc(day, 0, tz).getTime();
  const dayEnd = zonedToUtc(addDays(day, 1), 0, tz).getTime();
  const local = (e: ExceptionWindow) => e.staffId === null;
  const base = intersectIntervals([...weeklyIntervals(day, businessHours, tz), ...windows(exceptions, 'apertura', local)], [[dayStart, dayEnd]]);
  return subtractIntervals(base, windows(exceptions, 'cierre', local));
}

/** Turno de un barbero ese día: su horario (o el del local) + aperturas − cierres que le aplican. */
export function workIntervals(day: string, tz: string, businessHours: WeeklyRange[], staff: StaffSchedule, exceptions: ExceptionWindow[]): Interval[] {
  const dayStart = zonedToUtc(day, 0, tz).getTime();
  const dayEnd = zonedToUtc(addDays(day, 1), 0, tz).getTime();
  const applies = (e: ExceptionWindow) => e.staffId === null || e.staffId === staff.id;
  const base = weeklyIntervals(day, staff.hours.length ? staff.hours : businessHours, tz);
  return subtractIntervals(
    intersectIntervals([...base, ...windows(exceptions, 'apertura', applies)], [[dayStart, dayEnd]]),
    windows(exceptions, 'cierre', applies),
  );
}

/**
 * Horas de inicio libres por día. Una cita cabe si dura `durationMin` dentro del turno del barbero
 * (horario + aperturas − cierres) sin tocar otra cita ni su tiempo de limpieza. Las horas salen
 * alineadas al paso de la agenda desde la medianoche local.
 */
export function availability(q: AvailabilityQuery): DayAvailability[] {
  const step = q.stepMin * 60_000;
  const duration = q.durationMin * 60_000;
  const buffer = q.bufferMin * 60_000;
  const today = localDay(q.now, q.tz);
  const lastDay = addDays(today, q.maxAdvanceDays);
  const earliest = q.now.getTime() + q.minLeadMin * 60_000;
  const out: DayAvailability[] = [];

  for (let i = 0; i < q.days; i++) {
    const day = addDays(q.from, i);
    const dayStart = zonedToUtc(day, 0, q.tz).getTime();
    const open = businessOpenIntervals(day, q.tz, q.businessHours, q.exceptions);
    const slots = new Map<number, string[]>();
    const outOfRange = !q.ignoreRules && (day > lastDay || day < today);

    if (!outOfRange) {
      for (const s of q.staff) {
        const work = workIntervals(day, q.tz, q.businessHours, s, q.exceptions);
        const busy = q.busy
          .filter((b) => b.staffId === s.id)
          .map((b) => [b.startsAt.getTime() - buffer, b.busyUntil.getTime()] as Interval);
        for (const [a, b] of subtractIntervals(work, busy)) {
          for (let t = dayStart + Math.ceil((a - dayStart) / step) * step; t + duration <= b; t += step) {
            if (!q.ignoreRules && t < earliest) continue;
            const ids = slots.get(t);
            if (ids) ids.push(s.id);
            else slots.set(t, [s.id]);
          }
        }
      }
    }

    out.push({
      date: day,
      open: open.length > 0,
      slots: [...slots.entries()].sort((x, y) => x[0] - y[0]).map(([t, staffIds]) => ({ start: new Date(t).toISOString(), staffIds })),
    });
  }
  return out;
}

/** Abierto ahora (con excepciones) y cuándo cierra o abre, mirando hasta 8 días adelante. */
export function openState(q: { tz: string; now: Date; businessHours: WeeklyRange[]; exceptions: ExceptionWindow[] }): { open: boolean; closesAt: string | null; opensAt: string | null } {
  const today = localDay(q.now, q.tz);
  const intervals = mergeIntervals(
    Array.from({ length: 9 }, (_, i) => businessOpenIntervals(addDays(today, i - 1), q.tz, q.businessHours, q.exceptions)).flat(),
  );
  const now = q.now.getTime();
  const current = intervals.find(([a, b]) => a <= now && now < b);
  if (current) return { open: true, closesAt: new Date(current[1]).toISOString(), opensAt: null };
  const next = intervals.find(([a]) => a > now);
  return { open: false, closesAt: null, opensAt: next ? new Date(next[0]).toISOString() : null };
}

/** Las horas libres más cercanas a la pedida (para cuando alguien la tomó primero). */
export function nearestSlots(day: DayAvailability[], wanted: string, count = 3): string[] {
  const target = Date.parse(wanted);
  return day
    .flatMap((d) => d.slots.map((s) => s.start))
    .filter((s) => s !== wanted)
    .sort((a, b) => Math.abs(Date.parse(a) - target) - Math.abs(Date.parse(b) - target) || Date.parse(a) - Date.parse(b))
    .slice(0, count)
    .sort();
}

// ─── Códigos, tokens y huellas ─────────────────────────────────────────────

/** Sin 0, 1, I, L ni O, para dictarlo sin errores. */
export const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

export function newCode(prefix: string, pick: (max: number) => number = randomInt, length = 6): string {
  let code = `${prefix}-`;
  for (let i = 0; i < length; i++) code += CODE_ALPHABET[pick(CODE_ALPHABET.length)];
  return code;
}

/** Código de prueba para el modo demostración (se escribe a mano: corto y sin caracteres ambiguos). */
export const newDemoCode = (pick: (max: number) => number = randomInt): string => newCode('PRUEBA', pick, 4);

export const normalizeCode = (input: string): string => String(input ?? '').trim().toUpperCase().replace(/\s+/g, '');

/** Enlace privado para cambiar o cancelar: 32 bytes al azar; la base guarda solo su SHA-256. */
export const newManageToken = (): string => randomBytes(32).toString('base64url');
export const hashToken = (token: string): string => createHash('sha256').update(`booking-manage:${token}`).digest('hex');
export const looksLikeToken = (token: string): boolean => /^[A-Za-z0-9_-]{43}$/.test(token);

/** Hash corto de la IP para contar reservas por red sin guardar la IP. */
export const bookingIpHash = (ip: string): string => createHash('sha256').update(`booking:${ip}`).digest('hex').slice(0, 32);

/** Tipo real de una imagen por sus primeros bytes (no por lo que dice el navegador). */
export function detectImageMime(bytes: Uint8Array): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  const b = bytes;
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a) return 'image/png';
  if (b.length >= 12 && String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP') return 'image/webp';
  return null;
}

export const MAX_PHOTO_BYTES = 2 * 1024 * 1024;

/** data:image/...;base64,... → bytes y tipo comprobado. null si no es una imagen válida o pesa demasiado. */
export function decodeImageDataUrl(dataUrl: string): { bytes: Buffer; mime: 'image/jpeg' | 'image/png' | 'image/webp' } | null {
  const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match) return null;
  const bytes = Buffer.from(match[2], 'base64');
  if (!bytes.length || bytes.length > MAX_PHOTO_BYTES) return null;
  const mime = detectImageMime(bytes);
  return mime ? { bytes, mime } : null;
}

// ─── Festivos de Colombia (Ley 51 de 1983) ─────────────────────────────────

/** Domingo de Pascua (algoritmo gregoriano anónimo). */
export function easterSunday(year: number): string {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${pad(month)}-${pad(day)}`;
}

const nextMonday = (day: string): string => {
  const wd = weekdayOf(day);
  return wd === 1 ? day : addDays(day, (8 - wd) % 7);
};

export function colombianHolidays(year: number): { date: string; name: string }[] {
  const easter = easterSunday(year);
  const fixed = (md: string, name: string) => ({ date: `${year}-${md}`, name });
  const moved = (md: string, name: string) => ({ date: nextMonday(`${year}-${md}`), name });
  const fromEaster = (days: number, name: string, move = false) => ({ date: move ? nextMonday(addDays(easter, days)) : addDays(easter, days), name });
  return [
    fixed('01-01', 'Año Nuevo'),
    moved('01-06', 'Reyes Magos'),
    moved('03-19', 'San José'),
    fromEaster(-3, 'Jueves Santo'),
    fromEaster(-2, 'Viernes Santo'),
    fixed('05-01', 'Día del Trabajo'),
    fromEaster(39, 'Ascensión del Señor', true),
    fromEaster(60, 'Corpus Christi', true),
    fromEaster(68, 'Sagrado Corazón', true),
    moved('06-29', 'San Pedro y San Pablo'),
    fixed('07-20', 'Día de la Independencia'),
    fixed('08-07', 'Batalla de Boyacá'),
    moved('08-15', 'Asunción de la Virgen'),
    moved('10-12', 'Día de la Raza'),
    moved('11-01', 'Todos los Santos'),
    moved('11-11', 'Independencia de Cartagena'),
    fixed('12-08', 'Inmaculada Concepción'),
    fixed('12-25', 'Navidad'),
  ].sort((a, b) => a.date.localeCompare(b.date));
}

// ─── CSV para el dueño ─────────────────────────────────────────────────────

/** Celdas con comillas cuando hace falta y sin fórmulas (una celda que empieza por = + - @ se abre como texto). */
export function toCsv(rows: (string | number | null | undefined)[][]): string {
  const cell = (value: string | number | null | undefined) => {
    let s = value == null ? '' : String(value);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\r\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return `﻿${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
}

// ─── WhatsApp ───────────────────────────────────────────────────────────────

export const waLink = (phoneE164: string, text: string): string =>
  `https://wa.me/${phoneE164.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;

export function reminderText(input: { businessName: string; customerName: string; startsAt: Date; tz: string; services: string[] }): string {
  const name = input.customerName.trim().split(/\s+/)[0] ?? '';
  return `Hola${name ? ` ${name}` : ''}, te recordamos tu cita en ${input.businessName} el ${spokenDateTime(input.startsAt, input.tz)} (${input.services.join(' + ')}). Si necesitas cambiarla, respóndenos por aquí.`;
}

/** Versión del aviso de privacidad aceptado en cada reserva. */
export const PRIVACY_VERSION = '2026-12-03';
