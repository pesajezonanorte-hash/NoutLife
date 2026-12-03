import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addDays, availability, canTransition, clock, colombianHolidays, decodeImageDataUrl, detectImageMime, easterSunday, hashToken, isDay,
  isUndo, localDay, looksLikeToken, mergeIntervals, nearestSlots, newCode, newDemoCode, newManageToken, normalizeCode, openState,
  reminderText, spokenDateTime, subtractIntervals, toCsv, waLink, weekdayOf, workIntervals, zonedToUtc, CODE_ALPHABET,
  type AvailabilityQuery,
} from '../src/lib/booking';
import { createAppointmentSchema, hoursSchema, panelCreateSchema, consentSchema } from '../src/schemas/booking.schemas';

// Agenda (módulo booking): reglas puras. Las pruebas con base real están en booking.db.test.ts.

const TZ = 'America/Bogota';
const allWeek = (startMin: number, endMin: number) => Array.from({ length: 7 }, (_, weekday) => ({ weekday, startMin, endMin }));

function query(over: Partial<AvailabilityQuery> = {}): AvailabilityQuery {
  return {
    tz: TZ, stepMin: 15, minLeadMin: 60, maxAdvanceDays: 21, bufferMin: 0, durationMin: 30,
    now: new Date('2026-12-07T13:00:00Z'), // lunes 7 de diciembre, 8:00 a. m. en Bogotá
    from: '2026-12-07', days: 1,
    businessHours: allWeek(9 * 60, 20 * 60),
    staff: [{ id: 's1', hours: [] }],
    exceptions: [], busy: [],
    ...over,
  };
}
const startsOf = (q: AvailabilityQuery) => availability(q)[0].slots.map((s) => s.start);
const at = (day: string, hhmm: string) => zonedToUtc(day, Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)), TZ).toISOString();

test('status transitions: forward moves, same-day undo pairs, nothing after cancelling', () => {
  assert.equal(canTransition('confirmada', 'en_silla'), true);
  assert.equal(canTransition('confirmada', 'atendida'), true);
  assert.equal(canTransition('en_silla', 'atendida'), true);
  assert.equal(canTransition('confirmada', 'no_llego'), true);
  assert.equal(canTransition('cancelada', 'confirmada'), false);
  assert.equal(canTransition('atendida', 'cancelada'), false);
  assert.equal(canTransition('nope', 'confirmada'), false);
  assert.equal(isUndo('atendida', 'en_silla'), true);
  assert.equal(isUndo('no_llego', 'confirmada'), true);
  assert.equal(isUndo('confirmada', 'en_silla'), false);
});

test('Bogotá clock: local midnight and minutes map to UTC −5 whatever the server zone is', () => {
  assert.equal(zonedToUtc('2026-12-07', 9 * 60, TZ).toISOString(), '2026-12-07T14:00:00.000Z');
  assert.equal(zonedToUtc('2026-12-07', 1440, TZ).toISOString(), '2026-12-08T05:00:00.000Z');
  assert.equal(localDay(new Date('2026-12-08T04:59:00Z'), TZ), '2026-12-07', '11:59 p. m. in Bogotá is still the 7th');
  assert.equal(localDay(new Date('2026-12-08T05:00:00Z'), TZ), '2026-12-08');
  assert.equal(weekdayOf('2026-12-07'), 1);
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(isDay('2026-02-30'), false);
  assert.equal(isDay('2026-12-07'), true);
});

test('zones with daylight saving keep the local hour across the change (generic module)', () => {
  // New York pasa a horario de verano el 8 de marzo de 2026: 9:00 locales son 14:00 UTC antes y 13:00 UTC ese día.
  assert.equal(zonedToUtc('2026-03-07', 9 * 60, 'America/New_York').toISOString(), '2026-03-07T14:00:00.000Z');
  assert.equal(zonedToUtc('2026-03-08', 9 * 60, 'America/New_York').toISOString(), '2026-03-08T13:00:00.000Z');
  const slots = availability(query({ tz: 'America/New_York', from: '2026-03-08', now: new Date('2026-03-08T05:00:00Z'), businessHours: allWeek(9 * 60, 11 * 60), stepMin: 60, durationMin: 60 }))[0].slots;
  assert.deepEqual(slots.map((s) => s.start), ['2026-03-08T13:00:00.000Z', '2026-03-08T14:00:00.000Z']);
});

test('free hours: aligned to the step, inside opening hours, never past closing for the whole service', () => {
  const starts = startsOf(query());
  assert.equal(starts[0], at('2026-12-07', '09:00'));
  assert.equal(starts.at(-1), at('2026-12-07', '19:30'), 'a 30-minute cut cannot start at 19:45 when the shop closes at 20:00');
  assert.equal(starts.length, 43);
  const long = startsOf(query({ durationMin: 90 }));
  assert.equal(long.at(-1), at('2026-12-07', '18:30'));
});

test('minimum notice and days ahead are respected; the panel can ignore them', () => {
  const now = new Date(at('2026-12-07', '10:05'));
  assert.equal(startsOf(query({ now }))[0], at('2026-12-07', '11:15'), 'one hour of notice, then the next 15-minute mark');
  assert.equal(availability(query({ from: '2026-12-29' }))[0].slots.length, 0, 'beyond 21 days ahead');
  assert.equal(availability(query({ from: '2026-12-29', ignoreRules: true }))[0].slots.length, 43);
});

test('a booked appointment blocks its range (and the cleaning time), adjacent starts stay free', () => {
  const busy = [{ staffId: 's1', startsAt: new Date(at('2026-12-07', '10:00')), busyUntil: new Date(at('2026-12-07', '10:30')) }];
  const starts = startsOf(query({ busy }));
  assert.ok(!starts.includes(at('2026-12-07', '09:45')), '9:45 + 30 min would run into the 10:00 appointment');
  assert.ok(!starts.includes(at('2026-12-07', '10:15')));
  assert.ok(starts.includes(at('2026-12-07', '09:30')));
  assert.ok(starts.includes(at('2026-12-07', '10:30')), 'back-to-back is allowed');
  const withBuffer = startsOf(query({ busy, bufferMin: 10 }));
  assert.ok(!withBuffer.includes(at('2026-12-07', '09:30')), '9:30–10:00 plus 10 minutes of cleaning reaches 10:10, past the next start');
});

test('closures, openings and per-barber days off', () => {
  const holiday = { staffId: null, kind: 'cierre' as const, startsAt: new Date(at('2026-12-08', '00:00')), endsAt: new Date(at('2026-12-09', '00:00')) };
  const day = availability(query({ from: '2026-12-08', exceptions: [holiday] }))[0];
  assert.equal(day.open, false);
  assert.equal(day.slots.length, 0);
  const sundayExtra = { staffId: null, kind: 'apertura' as const, startsAt: new Date(at('2026-12-07', '20:00')), endsAt: new Date(at('2026-12-07', '21:00')) };
  assert.equal(startsOf(query({ exceptions: [sundayExtra] })).at(-1), at('2026-12-07', '20:30'));
  const offS1 = { staffId: 's1', kind: 'cierre' as const, startsAt: new Date(at('2026-12-07', '00:00')), endsAt: new Date(at('2026-12-08', '00:00')) };
  const two = availability(query({ staff: [{ id: 's1', hours: [] }, { id: 's2', hours: [] }], exceptions: [offS1] }))[0];
  assert.ok(two.slots.every((s) => s.staffIds.join() === 's2'), 's1 is off, s2 keeps the day');
  assert.equal(two.open, true);
  const ownHours = availability(query({ staff: [{ id: 's1', hours: [{ weekday: 1, startMin: 14 * 60, endMin: 16 * 60 }] }] }))[0];
  assert.equal(ownHours.slots[0].start, at('2026-12-07', '14:00'));
  assert.equal(workIntervals('2026-12-07', TZ, allWeek(540, 1200), { id: 's1', hours: [] }, [offS1]).length, 0);
});

test('open now, closes at, opens next', () => {
  const hours = allWeek(9 * 60, 20 * 60);
  assert.deepEqual(openState({ tz: TZ, now: new Date(at('2026-12-07', '10:00')), businessHours: hours, exceptions: [] }), { open: true, closesAt: at('2026-12-07', '20:00'), opensAt: null });
  assert.deepEqual(openState({ tz: TZ, now: new Date(at('2026-12-07', '21:00')), businessHours: hours, exceptions: [] }), { open: false, closesAt: null, opensAt: at('2026-12-08', '09:00') });
});

test('nearest free hours around the one that was taken', () => {
  const day = availability(query({ busy: [{ staffId: 's1', startsAt: new Date(at('2026-12-07', '10:00')), busyUntil: new Date(at('2026-12-07', '10:30')) }] }));
  assert.deepEqual(nearestSlots(day, at('2026-12-07', '10:00')), [at('2026-12-07', '09:15'), at('2026-12-07', '09:30'), at('2026-12-07', '10:30')]);
});

test('interval helpers merge and cut', () => {
  assert.deepEqual(mergeIntervals([[5, 8], [1, 3], [2, 4], [8, 9]]), [[1, 4], [5, 9]]);
  assert.deepEqual(subtractIntervals([[0, 10]], [[2, 3], [5, 7]]), [[0, 2], [3, 5], [7, 10]]);
});

test('Colombian holidays (Ley Emiliani) for 2026 and Easter dates', () => {
  assert.equal(easterSunday(2026), '2026-04-05');
  assert.equal(easterSunday(2027), '2027-03-28');
  const dates = colombianHolidays(2026).map((h) => h.date);
  assert.equal(dates.length, 18);
  assert.deepEqual(dates, [
    '2026-01-01', '2026-01-12', '2026-03-23', '2026-04-02', '2026-04-03', '2026-05-01', '2026-05-18', '2026-06-08', '2026-06-15',
    '2026-06-29', '2026-07-20', '2026-08-07', '2026-08-17', '2026-10-12', '2026-11-02', '2026-11-16', '2026-12-08', '2026-12-25',
  ]);
});

test('codes avoid ambiguous characters; manage tokens are long and stored only as a hash', () => {
  const code = newCode('BV');
  assert.match(code, new RegExp(`^BV-[${CODE_ALPHABET}]{6}$`));
  assert.ok(!/[01ILO]/.test(CODE_ALPHABET));
  assert.match(newDemoCode(), new RegExp(`^PRUEBA-[${CODE_ALPHABET}]{4}$`));
  assert.equal(normalizeCode(' prueba-ab2c '), 'PRUEBA-AB2C');
  const token = newManageToken();
  assert.equal(looksLikeToken(token), true);
  assert.equal(token.length, 43);
  assert.match(hashToken(token), /^[0-9a-f]{64}$/);
  assert.notEqual(hashToken(token), hashToken(newManageToken()));
  assert.equal(looksLikeToken('abc'), false);
});

test('reference photos: real image bytes only, 2 MB at most', () => {
  const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
  assert.equal(detectImageMime(png), 'image/png');
  assert.ok(decodeImageDataUrl(`data:image/png;base64,${png.toString('base64')}`));
  assert.equal(decodeImageDataUrl(`data:image/png;base64,${Buffer.from('%PDF-1.7 not an image').toString('base64')}`), null, 'a PDF renamed as PNG is refused');
  const big = Buffer.alloc(2 * 1024 * 1024 + 10, 0xff);
  big[0] = 0xff; big[1] = 0xd8; big[2] = 0xff;
  assert.equal(decodeImageDataUrl(`data:image/jpeg;base64,${big.toString('base64')}`), null);
});

test('CSV cells never run as formulas and keep accents for Excel', () => {
  const csv = toCsv([['Cliente', 'Nota'], ['=HYPERLINK("x")', 'Corte, barba'], ['-2+3', '@SUM(A1)']]);
  assert.ok(csv.startsWith('﻿'));
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`));
  assert.ok(csv.includes('"Corte, barba"'));
  assert.ok(csv.includes("'-2+3"));
  assert.ok(csv.includes("'@SUM(A1)"));
});

test('WhatsApp reminder text is written for the client, in the shop’s time', () => {
  const startsAt = new Date(at('2026-12-12', '15:30'));
  assert.equal(clock(15 * 60 + 30), '3:30 p. m.');
  assert.equal(clock(0), '12:00 a. m.');
  assert.equal(spokenDateTime(startsAt, TZ), 'sábado 12 de diciembre, 3:30 p. m.');
  const text = reminderText({ businessName: 'Barbería', customerName: 'Juan Pérez', startsAt, tz: TZ, services: ['Corte', 'Barba'] });
  assert.equal(text, 'Hola Juan, te recordamos tu cita en Barbería el sábado 12 de diciembre, 3:30 p. m. (Corte + Barba). Si necesitas cambiarla, respóndenos por aquí.');
  assert.equal(waLink('+573013303739', 'hola tú'), 'https://wa.me/573013303739?text=hola%20t%C3%BA');
});

test('booking bodies are strict: consent required, unknown fields refused, hours must not overlap', () => {
  const base = { services: ['a'], staffId: 'any', start: '2026-12-07T14:00:00.000Z', name: 'Ana', whatsapp: '3001234567', consent: true, elapsedMs: 4000, idempotencyKey: '7c9e6679-7425-40de-944b-e07fc1f90ae7' };
  assert.equal(createAppointmentSchema.safeParse(base).success, true);
  assert.equal(createAppointmentSchema.safeParse({ ...base, consent: false }).success, false);
  assert.equal(createAppointmentSchema.safeParse({ ...base, price: 1 }).success, false, 'the price is never taken from the client');
  assert.equal(hoursSchema.safeParse({ staffId: null, hours: [{ weekday: 1, startMin: 540, endMin: 780 }, { weekday: 1, startMin: 720, endMin: 1200 }] }).success, false);
  assert.equal(hoursSchema.safeParse({ staffId: null, hours: [{ weekday: 1, startMin: 540, endMin: 780 }, { weekday: 1, startMin: 840, endMin: 1200 }] }).success, true);
  assert.equal(panelCreateSchema.safeParse({ services: ['a'], staffId: 's', start: 'now' }).success, false, 'needs a client');
  assert.equal(consentSchema.safeParse({ consent: true, note: '' }).success, false, 'consent needs a note of how it was given');
});
