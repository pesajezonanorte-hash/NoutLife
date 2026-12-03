import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { randomUUID } from 'node:crypto';

/**
 * Agenda (módulo booking) contra un Postgres real y desechable. Solo corre con
 * BOOKING_TEST_DATABASE_URL apuntando a localhost (nunca a producción); sin ella se salta.
 * La base debe tener el esquema de Prisma (`prisma db push`); este archivo aplica BOOKING_SQL
 * (exclusión con btree_gist, CHECK y RLS) y vacía las tablas booking_* antes de cada prueba.
 */

const url = process.env.BOOKING_TEST_DATABASE_URL ?? '';
const isLocal = /@(127\.0\.0\.1|localhost)(:\d+)?\//.test(url);
const skip = isLocal ? false : 'BOOKING_TEST_DATABASE_URL (Postgres local desechable) no está definida';
if (isLocal) process.env.DATABASE_URL = url;
process.env.JWT_SECRET = 'test-jwt-secret-booking';

type Svc = typeof import('../src/services/booking.service');
type Prisma = typeof import('../src/lib/prisma')['prisma'];
let svc: Svc;
let prisma: Prisma;

const TZ = 'America/Bogota';
// Lunes 7 de diciembre de 2026, 8:00 a. m. en Bogotá.
const NOW = new Date('2026-12-07T13:00:00Z');
const T = (hhmm: string, day = '2026-12-07') => {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(Date.parse(`${day}T00:00:00-05:00`) + (h * 60 + m) * 60_000).toISOString();
};

interface Fixture { businessId: string; slug: string; cut: string; beard: string; s1: string; s2: string }
let fx: Fixture;

async function seed(opts: { open?: boolean } = {}): Promise<Fixture> {
  const b = await prisma.bookingBusiness.create({
    data: {
      slug: 'prueba-barberia', name: 'Barbería de Prueba', codePrefix: 'PB', phone: '+573000000000', siteUrl: 'https://prueba.example',
      bookingsOpen: opts.open ?? true, demoCode: 'PRUEBA-2345', minLeadMin: 60, maxAdvanceDays: 21, cancelCutoffMin: 120, maxActivePerPhone: 2,
    },
  });
  const cut = await prisma.bookingService.create({ data: { businessId: b.id, name: 'Corte', priceCop: 20000, durationMin: 30, sortOrder: 1 } });
  const beard = await prisma.bookingService.create({ data: { businessId: b.id, name: 'Barba', priceCop: 13000, durationMin: 30, sortOrder: 2 } });
  const s1 = await prisma.bookingStaff.create({ data: { businessId: b.id, displayName: 'Barbero Uno', consent: true, consentAt: NOW, consentNote: 'prueba', sortOrder: 1 } });
  const s2 = await prisma.bookingStaff.create({ data: { businessId: b.id, displayName: 'Barbero Reservado', sortOrder: 2 } });
  await prisma.bookingHours.createMany({ data: Array.from({ length: 7 }, (_, weekday) => ({ businessId: b.id, weekday, startMin: 540, endMin: 1200 })) });
  return { businessId: b.id, slug: b.slug, cut: cut.id, beard: beard.id, s1: s1.id, s2: s2.id };
}

const input = (over: Partial<import('../src/services/booking.service').CreateAppointmentInput> = {}) => ({
  services: [fx.cut], staffId: fx.s1, start: T('10:00'), name: 'Cliente Prueba', whatsapp: '3001234567', note: '', consent: true as const,
  website: '', elapsedMs: 5000, idempotencyKey: randomUUID(), ...over,
});

async function rejectsWith(promise: Promise<unknown>, code: string, status?: number) {
  await assert.rejects(promise, (err: { code?: string; status?: number }) => {
    assert.equal(err.code, code);
    if (status) assert.equal(err.status, status);
    return true;
  });
}

before(async () => {
  if (skip) return;
  ({ prisma } = await import('../src/lib/prisma'));
  svc = await import('../src/services/booking.service');
  const { BOOKING_SQL } = await import('../src/lib/booking-migrations');
  for (const sql of BOOKING_SQL) await prisma.$executeRawUnsafe(sql);
});

beforeEach(async () => {
  if (skip) return;
  await prisma.$executeRawUnsafe(`TRUNCATE "booking_businesses", "booking_staff", "booking_services", "booking_staff_services", "booking_hours", "booking_exceptions", "booking_customers", "booking_appointments", "booking_appointment_services", "booking_appointment_events", "booking_files", "booking_members" CASCADE`);
  await prisma.user.deleteMany({ where: { email: { endsWith: '@booking.test' } } });
  delete process.env.BOOKING_PANEL_USER_IDS;
  fx = await seed();
});

after(async () => { if (!skip) await prisma.$disconnect(); });

test('two people booking the same barber at the same time: exactly one gets it', { skip }, async () => {
  const results = await Promise.allSettled([
    svc.createAppointment(fx.slug, input({ whatsapp: '3001000001', name: 'Primera' }), '10.0.0.1', NOW),
    svc.createAppointment(fx.slug, input({ whatsapp: '3001000002', name: 'Segunda' }), '10.0.0.2', NOW),
  ]);
  const ok = results.filter((r) => r.status === 'fulfilled');
  const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
  assert.equal(ok.length, 1);
  assert.equal(failed.length, 1);
  assert.equal(failed[0].reason.code, 'SLOT_TAKEN');
  assert.equal(failed[0].reason.status, 409);
  assert.ok((failed[0].reason.extra.alternatives as string[]).length > 0, 'the loser gets the nearest free hours');
  assert.equal(await prisma.bookingAppointment.count({ where: { startsAt: new Date(T('10:00')), status: 'confirmada' } }), 1);
});

test('the database itself refuses overlapping rows, even without the service and its lock', { skip }, async () => {
  const customer = await prisma.bookingCustomer.create({ data: { businessId: fx.businessId, name: 'X', whatsapp: '+573009990000' } });
  const insert = (code: string) => prisma.$transaction(async (tx) => {
    await tx.$executeRaw`INSERT INTO "booking_appointments" ("id", "businessId", "code", "staffId", "customerId", "customerName", "startsAt", "endsAt", "busyUntil", "status", "source", "totalPriceCop", "totalDurationMin", "updatedAt")
      VALUES (${randomUUID()}, ${fx.businessId}, ${code}, ${fx.s1}, ${customer.id}, 'X', CAST('2026-12-07 20:00:00' AS timestamp), CAST('2026-12-07 20:30:00' AS timestamp), CAST('2026-12-07 20:30:00' AS timestamp), 'confirmada', 'panel', 1, 30, now())`;
    await new Promise((r) => setTimeout(r, 300));
  });
  const results = await Promise.allSettled([insert('PB-RAW001'), insert('PB-RAW002')]);
  const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
  assert.equal(failed.length, 1);
  assert.match(String(failed[0].reason?.message), /23P01|exclusion|no_overlap/);
  // Contiguas y canceladas sí entran.
  await prisma.$executeRaw`INSERT INTO "booking_appointments" ("id", "businessId", "code", "staffId", "customerId", "customerName", "startsAt", "endsAt", "busyUntil", "status", "source", "totalPriceCop", "totalDurationMin", "updatedAt")
    VALUES (${randomUUID()}, ${fx.businessId}, 'PB-RAW003', ${fx.s1}, ${customer.id}, 'X', CAST('2026-12-07 20:30:00' AS timestamp), CAST('2026-12-07 21:00:00' AS timestamp), CAST('2026-12-07 21:00:00' AS timestamp), 'confirmada', 'panel', 1, 30, now())`;
  await prisma.$executeRaw`INSERT INTO "booking_appointments" ("id", "businessId", "code", "staffId", "customerId", "customerName", "startsAt", "endsAt", "busyUntil", "status", "source", "totalPriceCop", "totalDurationMin", "updatedAt")
    VALUES (${randomUUID()}, ${fx.businessId}, 'PB-RAW004', ${fx.s1}, ${customer.id}, 'X', CAST('2026-12-07 20:10:00' AS timestamp), CAST('2026-12-07 20:40:00' AS timestamp), CAST('2026-12-07 20:40:00' AS timestamp), 'cancelada', 'panel', 1, 30, now())`;
});

test('duration overlaps are refused; back-to-back fits; price and duration are copied into the appointment', { skip }, async () => {
  const first = await svc.createAppointment(fx.slug, input({ services: [fx.cut, fx.beard] }), '10.0.1.1', NOW);
  assert.equal(first.appointment.durationMin, 60);
  assert.equal(first.appointment.priceCop, 33000);
  await rejectsWith(svc.createAppointment(fx.slug, input({ start: T('10:30'), whatsapp: '3002000000' }), '10.0.1.2', NOW), 'SLOT_TAKEN', 409);
  await svc.createAppointment(fx.slug, input({ start: T('11:00'), whatsapp: '3002000001' }), '10.0.1.3', NOW);
  await prisma.bookingService.update({ where: { id: fx.cut }, data: { priceCop: 99000 } });
  const stored = await prisma.bookingAppointment.findFirstOrThrow({ where: { startsAt: new Date(T('11:00')) }, include: { services: true } });
  assert.equal(stored.totalPriceCop, 20000, 'a later price change does not touch existing appointments');
  assert.equal(stored.services[0].priceCop, 20000);
});

test('closing time, closed days and per-barber days off decide what can be booked', { skip }, async () => {
  const day = await svc.publicAvailability(fx.slug, { services: [fx.cut], staffId: fx.s1 }, NOW);
  assert.equal(day.days[0].slots.at(-1), T('19:30'));
  await rejectsWith(svc.createAppointment(fx.slug, input({ start: T('19:45') }), '10.0.2.1', NOW), 'SLOT_TAKEN');
  await prisma.bookingException.create({ data: { businessId: fx.businessId, kind: 'cierre', reason: 'festivo', startsAt: new Date(T('00:00', '2026-12-08')), endsAt: new Date(T('00:00', '2026-12-09')) } });
  const holiday = await svc.publicAvailability(fx.slug, { services: [fx.cut], staffId: 'any', from: '2026-12-08', days: 1 }, NOW);
  assert.equal(holiday.days[0].open, false);
  assert.equal(holiday.days[0].slots.length, 0);
  await rejectsWith(svc.createAppointment(fx.slug, input({ start: T('10:00', '2026-12-08') }), '10.0.2.2', NOW), 'SLOT_TAKEN');
  await prisma.bookingException.create({ data: { businessId: fx.businessId, staffId: fx.s1, kind: 'cierre', reason: 'dia_libre', startsAt: new Date(T('00:00', '2026-12-09')), endsAt: new Date(T('00:00', '2026-12-10')) } });
  await rejectsWith(svc.createAppointment(fx.slug, input({ start: T('10:00', '2026-12-09') }), '10.0.2.3', NOW), 'SLOT_TAKEN');
  const any = await svc.createAppointment(fx.slug, input({ staffId: 'any', start: T('10:00', '2026-12-09') }), '10.0.2.4', NOW);
  assert.equal(any.appointment.staffName, null, 'the other barber has no consent: no name in public');
});

test('the shop clock is Bogotá: a 9:00 a. m. booking is 14:00 UTC and the minimum notice counts from now', { skip }, async () => {
  const res = await svc.createAppointment(fx.slug, input({ start: T('09:00') }), '10.0.3.1', NOW);
  assert.equal(res.appointment.startsAt, '2026-12-07T14:00:00.000Z');
  const late = new Date(T('09:30'));
  await rejectsWith(svc.createAppointment(fx.slug, input({ start: T('10:00'), whatsapp: '3003000000' }), '10.0.3.2', late), 'SLOT_TAKEN');
});

test('private link: own data only, change and cancel before the cutoff, invalid tokens get nothing', { skip }, async () => {
  const other = await svc.panelCreate({ userId: 'u', businessId: fx.businessId, role: 'dueno', staffId: null }, {
    customer: { name: 'Zulema Testigo', whatsapp: '3001112233' }, services: [fx.cut], staffId: fx.s1, start: T('12:00'), note: 'nota privada de Zulema',
  }, NOW);
  assert.ok(other.id);
  const mine = await svc.createAppointment(fx.slug, input({ name: 'Ana Gómez', whatsapp: '3104445566', start: T('11:00') }), '10.0.4.1', NOW);
  const view = await svc.getManaged(mine.manageToken, NOW);
  assert.equal(view.customerFirstName, 'Ana');
  assert.equal(view.whatsappMasked.includes('445566'), false);
  assert.equal(view.canChange, true);
  const moved = await svc.rescheduleManaged(mine.manageToken, T('15:00'), NOW);
  assert.equal(moved.startsAt, T('15:00'));
  await rejectsWith(svc.rescheduleManaged(mine.manageToken, T('12:00'), NOW), 'SLOT_TAKEN', 409);
  const cancelled = await svc.cancelManaged(mine.manageToken, 'No puedo ir', NOW);
  assert.equal(cancelled.status, 'cancelada');
  await svc.createAppointment(fx.slug, input({ start: T('15:00'), whatsapp: '3107778899' }), '10.0.4.2', NOW);
  await rejectsWith(svc.getManaged('x'.repeat(43), NOW), 'TOKEN', 404);
  await rejectsWith(svc.getManaged('bad', NOW), 'TOKEN', 404);
  const soon = await svc.createAppointment(fx.slug, input({ start: T('16:00'), whatsapp: '3150000001' }), '10.0.4.3', NOW);
  await rejectsWith(svc.cancelManaged(soon.manageToken, '', new Date(T('15:00'))), 'TOO_LATE', 409);
});

test('limits: two active appointments per number, eight bookings per connection per hour', { skip }, async () => {
  await svc.createAppointment(fx.slug, input({ start: T('10:00') }), '10.0.5.1', NOW);
  await svc.createAppointment(fx.slug, input({ start: T('11:00') }), '10.0.5.1', NOW);
  await rejectsWith(svc.createAppointment(fx.slug, input({ start: T('12:00') }), '10.0.5.1', NOW), 'TOO_MANY_ACTIVE', 429);
  for (let i = 0; i < 6; i++) await svc.createAppointment(fx.slug, input({ start: T(`${13 + i}:00`), whatsapp: `30060000${10 + i}` }), '10.0.5.1', NOW);
  await rejectsWith(svc.createAppointment(fx.slug, input({ start: T('19:00'), whatsapp: '3006000099' }), '10.0.5.1', NOW), 'TOO_MANY', 429);
});

test('retrying the same request returns the same appointment with a fresh link (no duplicates)', { skip }, async () => {
  const body = input();
  const first = await svc.createAppointment(fx.slug, body, '10.0.6.1', NOW);
  const again = await svc.createAppointment(fx.slug, body, '10.0.6.1', NOW);
  assert.equal(again.replay, true);
  assert.equal(again.appointment.code, first.appointment.code);
  assert.equal(await prisma.bookingAppointment.count(), 1);
  await rejectsWith(svc.getManaged(first.manageToken, NOW), 'TOKEN');
  assert.equal((await svc.getManaged(again.manageToken, NOW)).code, first.appointment.code);
});

test('bots and rushed submissions are turned away', { skip }, async () => {
  await rejectsWith(svc.createAppointment(fx.slug, input({ website: 'https://spam.example' }), '10.0.7.1', NOW), 'SPAM', 400);
  await rejectsWith(svc.createAppointment(fx.slug, input({ elapsedMs: 300 }), '10.0.7.1', NOW), 'TOO_FAST', 400);
  await rejectsWith(svc.createAppointment(fx.slug, input({ whatsapp: '6051234567' }), '10.0.7.1', NOW), 'WHATSAPP', 400);
  await rejectsWith(svc.createAppointment(fx.slug, input({ staffId: fx.s2 }), '10.0.7.1', NOW), 'STAFF', 400);
});

test('demo mode: closed bookings need the test code, are marked demo and never block a real client', { skip }, async () => {
  await prisma.bookingBusiness.update({ where: { id: fx.businessId }, data: { bookingsOpen: false } });
  await rejectsWith(svc.createAppointment(fx.slug, input(), '10.0.8.1', NOW), 'BOOKINGS_CLOSED', 403);
  await rejectsWith(svc.createAppointment(fx.slug, input({ demoCode: 'PRUEBA-ZZZZ' }), '10.0.8.1', NOW), 'DEMO_CODE', 403);
  const demo = await svc.createAppointment(fx.slug, input({ demoCode: ' prueba-2345 ' }), '10.0.8.1', NOW);
  assert.equal(demo.appointment.demo, true);
  await rejectsWith(svc.createAppointment(fx.slug, input({ demoCode: 'PRUEBA-2345', whatsapp: '3008880000' }), '10.0.8.2', NOW), 'SLOT_TAKEN', 409);
  const owner = { userId: 'u', businessId: fx.businessId, role: 'dueno' as const, staffId: null };
  const real = await svc.panelCreate(owner, { customer: { name: 'Real', whatsapp: '3008881111' }, services: [fx.cut], staffId: fx.s1, start: T('10:00'), note: '' }, NOW);
  assert.equal(real.demo, false, 'a real appointment takes the same time: demos live in their own lane');
  const status = await svc.publicStatus(fx.slug, NOW);
  assert.equal(status.nextSlot, null, 'no «next free hour» is announced while bookings are closed');
  assert.equal((await svc.panelDeleteDemo(owner)).deleted, 1);
  assert.equal(await prisma.bookingAppointment.count({ where: { demo: true } }), 0);
});

test('no public response carries other clients’ names, numbers or notes', { skip }, async () => {
  const owner = { userId: 'u', businessId: fx.businessId, role: 'dueno' as const, staffId: null };
  await svc.panelCreate(owner, { customer: { name: 'Zulema Testigo', whatsapp: '3001112233' }, services: [fx.cut], staffId: fx.s1, start: T('12:00'), note: 'secreto de Zulema' }, NOW);
  const mine = await svc.createAppointment(fx.slug, input({ name: 'Otra Persona', whatsapp: '3209998877', start: T('11:00') }), '10.0.9.1', NOW);
  const outputs = [
    await svc.publicProfile(fx.slug),
    await svc.publicStatus(fx.slug, NOW),
    await svc.publicAvailability(fx.slug, { services: [fx.cut], staffId: 'any', days: 3 }, NOW),
    mine,
    await svc.getManaged(mine.manageToken, NOW),
    await svc.managedAvailability(mine.manageToken, {}, NOW),
  ].map((o) => JSON.stringify(o));
  for (const json of outputs) {
    assert.ok(!json.includes('Zulema'), 'other client name');
    assert.ok(!json.includes('3001112233'), 'other client number');
    assert.ok(!json.includes('secreto'), 'other client note');
    assert.ok(!json.includes('Barbero Reservado'), 'name without consent');
    assert.ok(!json.includes('demoCode') && !json.includes('PRUEBA-2345'), 'demo code');
    assert.ok(!json.includes('ipHash') && !json.includes('manageTokenHash'));
  }
  assert.ok(!outputs[4].includes('3209998877'), 'even the own number is masked');
});

test('panel entry: owners need the env list and a membership; barbers only a membership; removal is immediate', { skip }, async () => {
  const ownerUser = await prisma.user.create({ data: { email: 'dueno@booking.test', username: 'dueno_booking' } });
  const barberUser = await prisma.user.create({ data: { email: 'barbero@booking.test', username: 'barbero_booking' } });
  await prisma.bookingMember.create({ data: { businessId: fx.businessId, userId: ownerUser.id, role: 'dueno' } });
  const barberMember = await prisma.bookingMember.create({ data: { businessId: fx.businessId, userId: barberUser.id, role: 'barbero', staffId: fx.s2 } });
  await rejectsWith(svc.createHandoff(ownerUser.id, fx.slug), 'FORBIDDEN', 403);
  process.env.BOOKING_PANEL_USER_IDS = ownerUser.id;
  const { url } = await svc.createHandoff(ownerUser.id, fx.slug);
  assert.match(url, /^https:\/\/prueba\.example\/panel\/#t=/);
  const session = await svc.exchangeHandoff(url.split('#t=')[1]);
  assert.equal(session.role, 'dueno');
  const ctx = await svc.panelContext(session.token);
  assert.equal(ctx.role, 'dueno');
  await rejectsWith(svc.exchangeHandoff(session.token), 'SESSION', 401);
  await rejectsWith(svc.panelContext(url.split('#t=')[1]), 'SESSION', 401);
  const barberUrl = (await svc.createHandoff(barberUser.id, fx.slug)).url;
  const barberSession = await svc.exchangeHandoff(barberUrl.split('#t=')[1]);
  assert.equal(barberSession.role, 'barbero');
  await prisma.bookingMember.delete({ where: { id: barberMember.id } });
  await rejectsWith(svc.panelContext(barberSession.token), 'SESSION', 401);
  const stranger = await prisma.user.create({ data: { email: 'otro@booking.test', username: 'otro_booking' } });
  await rejectsWith(svc.createHandoff(stranger.id, fx.slug), 'FORBIDDEN', 403);
});

test('barbers see and change only their own agenda; owner-only areas stay closed to them', { skip }, async () => {
  const owner = { userId: 'o', businessId: fx.businessId, role: 'dueno' as const, staffId: null };
  const barber = { userId: 'b', businessId: fx.businessId, role: 'barbero' as const, staffId: fx.s2 };
  const forS1 = await svc.panelCreate(owner, { customer: { name: 'Cliente Uno', whatsapp: '3011111111' }, services: [fx.cut], staffId: fx.s1, start: T('10:00'), note: '' }, NOW);
  const day = await svc.panelDay(barber, '2026-12-07', NOW);
  assert.equal(day.appointments.length, 0);
  assert.deepEqual(day.staff.map((s) => s.id), [fx.s2]);
  await rejectsWith(svc.panelAppointment(barber, forS1.id), 'NOT_FOUND', 404);
  await rejectsWith(svc.panelCreate(barber, { customer: { name: 'X', whatsapp: '3012222222' }, services: [fx.cut], staffId: fx.s1, start: T('11:00'), note: '' }, NOW), 'OWN_AGENDA', 403);
  const own = await svc.panelCreate(barber, { customer: { name: 'Y', whatsapp: '3013333333' }, services: [fx.cut], staffId: fx.s2, start: T('11:00'), note: '' }, NOW);
  assert.equal(own.staffId, fx.s2);
  await rejectsWith(svc.panelCustomers(barber), 'OWNER_ONLY', 403);
  await rejectsWith(svc.panelStats(barber, '2026-12-01', '2026-12-31'), 'OWNER_ONLY', 403);
  await rejectsWith(svc.panelSetBookingsOpen(barber, true), 'OWNER_ONLY', 403);
});

test('panel: walk-ins, moves, status changes with same-day undo, and conflicts', { skip }, async () => {
  const owner = { userId: 'o', businessId: fx.businessId, role: 'dueno' as const, staffId: null };
  const at10 = new Date(T('10:00'));
  const walkIn = await svc.panelCreate(owner, { customer: { name: 'Sin Cita', whatsapp: '3021111111' }, services: [fx.cut], staffId: fx.s1, start: 'now', note: '' }, at10);
  assert.equal(walkIn.status, 'en_silla');
  assert.equal(walkIn.source, 'sin_cita');
  const later = await svc.panelCreate(owner, { customer: { name: 'Luego', whatsapp: '3022222222' }, services: [fx.cut], staffId: fx.s1, start: T('11:00'), note: '' }, at10);
  await rejectsWith(svc.panelUpdate(owner, later.id, { start: T('10:15') }), 'CONFLICT', 409);
  const moved = await svc.panelUpdate(owner, later.id, { start: T('10:30') });
  assert.equal(moved.startsAt, T('10:30'));
  await svc.panelTransition(owner, walkIn.id, 'atendida', '', at10);
  const undone = await svc.panelTransition(owner, walkIn.id, 'en_silla', '', at10);
  assert.equal(undone.status, 'en_silla');
  await svc.panelTransition(owner, later.id, 'no_llego', '', at10);
  await svc.panelCreate(owner, { customer: { name: 'Otro', whatsapp: '3023333333' }, services: [fx.cut], staffId: fx.s1, start: T('10:30'), note: '' }, at10);
  await rejectsWith(svc.panelTransition(owner, later.id, 'confirmada', '', at10), 'CONFLICT', 409);
  await rejectsWith(svc.panelTransition(owner, walkIn.id, 'confirmada', '', new Date(T('10:00', '2026-12-08'))), 'UNDO_LATE', 409);
  const reminder = await svc.panelReminder(owner, walkIn.id);
  assert.match(reminder.url, /^https:\/\/wa\.me\/573021111111\?text=/);
  const detail = await svc.panelAppointment(owner, walkIn.id);
  assert.ok(detail.events.some((e) => e.type === 'recordatorio_abierto'));
});

test('blocking hours over existing appointments is refused until they are moved', { skip }, async () => {
  const owner = { userId: 'o', businessId: fx.businessId, role: 'dueno' as const, staffId: null };
  const a = await svc.panelCreate(owner, { customer: { name: 'C', whatsapp: '3031111111' }, services: [fx.cut], staffId: fx.s1, start: T('14:00'), note: '' }, NOW);
  await rejectsWith(svc.panelCreateException(owner, { staffId: fx.s1, kind: 'cierre', reason: 'bloqueo', note: '', startsAt: T('13:00'), endsAt: T('16:00') }), 'HAS_APPOINTMENTS', 409);
  await svc.panelTransition(owner, a.id, 'cancelada', 'Mover', NOW);
  const ok = await svc.panelCreateException(owner, { staffId: fx.s1, kind: 'cierre', reason: 'bloqueo', note: '', startsAt: T('13:00'), endsAt: T('16:00') });
  assert.ok(ok.id);
  const holidays = await svc.panelHolidays(owner, 2026);
  assert.equal(holidays.length, 18);
});

test('consent rules: no photo without consent, revoking consent deletes the photo', { skip }, async () => {
  const owner = { userId: 'o', businessId: fx.businessId, role: 'dueno' as const, staffId: null };
  const png = `data:image/png;base64,${Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489', 'hex').toString('base64')}`;
  await rejectsWith(svc.panelSetStaffPhoto(owner, fx.s2, png), 'NO_CONSENT', 409);
  await svc.panelSetConsent(owner, fx.s2, { consent: true, note: 'Autorizó por escrito el 3 de diciembre' });
  await svc.panelSetStaffPhoto(owner, fx.s2, png);
  assert.equal((await svc.publicProfile(fx.slug)).staff.find((s) => s.id === fx.s2)?.hasPhoto, true);
  assert.ok(await svc.publicStaffPhoto(fx.slug, fx.s2));
  await svc.panelSetConsent(owner, fx.s2, { consent: false, note: '' });
  assert.equal(await prisma.bookingFile.count({ where: { staffId: fx.s2 } }), 0);
  await rejectsWith(svc.publicStaffPhoto(fx.slug, fx.s2), 'NOT_FOUND', 404);
  assert.equal((await svc.publicProfile(fx.slug)).staff.some((s) => s.id === fx.s2), false);
});

test('numbers and CSV count real appointments only; erasing a client removes their data', { skip }, async () => {
  const owner = { userId: 'o', businessId: fx.businessId, role: 'dueno' as const, staffId: null };
  const a = await svc.panelCreate(owner, { customer: { name: '=Cmd Cliente', whatsapp: '3041111111' }, services: [fx.cut, fx.beard], staffId: fx.s1, start: T('10:00'), note: '' }, NOW);
  await svc.panelTransition(owner, a.id, 'atendida', '', new Date(T('10:30')));
  const b = await svc.panelCreate(owner, { customer: { name: 'Faltó', whatsapp: '3042222222' }, services: [fx.cut], staffId: fx.s1, start: T('12:00'), note: '' }, NOW);
  await svc.panelTransition(owner, b.id, 'no_llego', '', new Date(T('12:30')));
  const stats = await svc.panelStats(owner, '2026-12-07', '2026-12-07');
  assert.equal(stats.estimatedRevenueCop, 33000);
  assert.equal(stats.noShowRate, 0.5);
  assert.equal(stats.byStatus.atendida, 1);
  assert.ok(stats.occupancy !== null && stats.occupancy > 0);
  const csv = await svc.panelExportCsv(owner, '2026-12-07', '2026-12-07');
  assert.ok(csv.includes("'=Cmd Cliente"));
  await svc.panelEraseCustomer(owner, a.customerId);
  const erased = await svc.panelCustomer(owner, a.customerId);
  assert.equal(erased.erased, true);
  assert.equal(erased.name, 'Cliente borrado');
  assert.equal(erased.appointments[0].customerName, 'Cliente borrado');
});
