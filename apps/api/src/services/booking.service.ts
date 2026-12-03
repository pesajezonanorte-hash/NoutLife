import { createHash } from 'crypto';
import jwt from 'jsonwebtoken';
import { Prisma, type BookingBusiness, type BookingHours, type BookingMember, type BookingStaff } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { firstName, maskWhatsapp, normalizeWhatsapp } from '../lib/store';
import {
  BLOCKING_STATUSES, PRIVACY_VERSION, STATUS_LABEL, addDays, availability, bookingIpHash, canTransition, colombianHolidays,
  decodeImageDataUrl, hashToken, isDay, isUndo, localDay, looksLikeToken, nearestSlots, newCode, newDemoCode, newManageToken,
  normalizeCode, openState, reminderText, toCsv, waLink, workIntervals, zonedToUtc,
  type AppointmentStatus, type ExceptionWindow, type StaffSchedule, type WeeklyRange,
} from '../lib/booking';

/**
 * Agenda (módulo booking): reservas de una barbería sobre esta API y esta base.
 * - Toda escritura que mueve el calendario de un negocio toma primero su candado de transacción
 *   (pg_advisory_xact_lock), y la base además rechaza dos citas activas del mismo barbero que se
 *   crucen (restricciones de exclusión con btree_gist).
 * - Las respuestas públicas nunca llevan nombres, teléfonos ni notas de otros clientes.
 * - Con las reservas cerradas, la página funciona en modo demostración: cada cita exige el código de
 *   prueba, queda marcada como `demo` y vive en su propio carril (nunca bloquea a un cliente real).
 */

export class BookingError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly extra?: Record<string, unknown>) {
    super(message);
    this.name = 'BookingError';
  }
}

type Tx = Prisma.TransactionClient;
type Db = Tx | typeof prisma;
const TX = { maxWait: 10_000, timeout: 20_000 };
export const BOOKING_LIMITS = { perIpHour: 8, perPhoneDay: 6, photoRetentionDays: 30, tokenDaysAfterEnd: 30 };
const DAY_MS = 86_400_000;

// ─── Negocio, servicios y barberos ──────────────────────────────────────────

async function businessBySlug(slug: string): Promise<BookingBusiness> {
  const b = await prisma.bookingBusiness.findUnique({ where: { slug } });
  if (!b || !b.active) throw new BookingError(404, 'NOT_FOUND', 'No encontramos ese negocio.');
  return b;
}

async function businessById(id: string): Promise<BookingBusiness> {
  const b = await prisma.bookingBusiness.findUnique({ where: { id } });
  if (!b) throw new BookingError(404, 'NOT_FOUND', 'No encontramos ese negocio.');
  return b;
}

const rulesOf = (b: BookingBusiness) => ({ tz: b.timezone, stepMin: b.slotStepMin, minLeadMin: b.minLeadMin, maxAdvanceDays: b.maxAdvanceDays, bufferMin: b.bufferMin });

const lockBusiness = (tx: Tx, businessId: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${businessId}, 0))`;

async function resolveServices(db: Db, businessId: string, ids: string[]) {
  const unique = [...new Set(ids)];
  const rows = await db.bookingService.findMany({ where: { businessId, id: { in: unique }, active: true } });
  if (rows.length !== unique.length) throw new BookingError(400, 'SERVICES', 'Uno de los servicios ya no está disponible. Vuelve a elegir.');
  return unique.map((id) => rows.find((r) => r.id === id)!);
}

type StaffWithSchedule = BookingStaff & { services: { serviceId: string }[]; hours: BookingHours[] };
const offersAll = (s: StaffWithSchedule, serviceIds: string[]) => s.services.length === 0 || serviceIds.every((id) => s.services.some((x) => x.serviceId === id));
const scheduleOf = (s: StaffWithSchedule): StaffSchedule => ({ id: s.id, hours: s.hours.map(({ weekday, startMin, endMin }) => ({ weekday, startMin, endMin })) });

async function eligibleStaff(db: Db, businessId: string, serviceIds: string[], opts: { staffId: string; publicOnly: boolean }): Promise<StaffWithSchedule[]> {
  const staff = await db.bookingStaff.findMany({
    where: { businessId, active: true, bookable: true },
    include: { services: { select: { serviceId: true } }, hours: true },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  });
  if (opts.staffId === 'any') return staff.filter((s) => offersAll(s, serviceIds));
  const one = staff.find((s) => s.id === opts.staffId);
  if (!one || (opts.publicOnly && !one.consent)) throw new BookingError(400, 'STAFF', 'Ese barbero no está disponible. Elige otro o «el primero disponible».');
  if (!offersAll(one, serviceIds)) throw new BookingError(400, 'STAFF_SERVICE', 'Ese barbero no hace uno de los servicios elegidos.');
  return [one];
}

async function scheduleData(db: Db, b: BookingBusiness, fromDay: string, days: number, opts: { staffIds: string[]; demo: boolean; excludeId?: string }) {
  const start = zonedToUtc(fromDay, 0, b.timezone);
  const end = zonedToUtc(addDays(fromDay, days), 0, b.timezone);
  const pad = b.bufferMin * 60_000;
  const hours = await db.bookingHours.findMany({ where: { businessId: b.id, staffId: null } });
  const exceptions = await db.bookingException.findMany({ where: { businessId: b.id, startsAt: { lt: end }, endsAt: { gt: start } } });
  const busy = opts.staffIds.length
    ? await db.bookingAppointment.findMany({
      where: {
        businessId: b.id, staffId: { in: opts.staffIds }, status: { in: BLOCKING_STATUSES },
        startsAt: { lt: new Date(end.getTime() + pad) }, busyUntil: { gt: new Date(start.getTime() - pad) },
        ...(opts.demo ? {} : { demo: false }),
        ...(opts.excludeId ? { id: { not: opts.excludeId } } : {}),
      },
      select: { staffId: true, startsAt: true, busyUntil: true },
    })
    : [];
  return {
    businessHours: hours.map(({ weekday, startMin, endMin }): WeeklyRange => ({ weekday, startMin, endMin })),
    exceptions: exceptions.map((e): ExceptionWindow => ({ staffId: e.staffId, kind: e.kind as ExceptionWindow['kind'], startsAt: e.startsAt, endsAt: e.endsAt })),
    busy,
  };
}

const sum = (list: { priceCop: number; durationMin: number }[]) => ({
  priceCop: list.reduce((n, s) => n + s.priceCop, 0),
  durationMin: list.reduce((n, s) => n + s.durationMin, 0),
});

const isExclusionViolation = (err: unknown) => /23P01|exclusion constraint|_no_overlap/.test(String((err as Error)?.message ?? ''));

async function uniqueCode(db: Db, prefix: string): Promise<string> {
  for (let i = 0; i < 8; i++) {
    const code = newCode(prefix);
    if (!(await db.bookingAppointment.findUnique({ where: { code }, select: { id: true } }))) return code;
  }
  throw new BookingError(503, 'CODE', 'No pudimos crear la reserva. Intenta otra vez.');
}

/** Borra las fotos de referencia de citas que terminaron hace más de 30 días. */
async function purgeExpiredFiles(businessId: string, now: Date): Promise<void> {
  await prisma.bookingFile.deleteMany({
    where: { businessId, kind: 'referencia', appointment: { endsAt: { lt: new Date(now.getTime() - BOOKING_LIMITS.photoRetentionDays * DAY_MS) } } },
  }).catch(() => null);
}

// ─── Vistas públicas ────────────────────────────────────────────────────────

export async function publicProfile(slug: string) {
  const b = await businessBySlug(slug);
  const [services, staff, hours] = await Promise.all([
    prisma.bookingService.findMany({ where: { businessId: b.id, active: true }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }),
    prisma.bookingStaff.findMany({
      where: { businessId: b.id, active: true },
      include: { files: { where: { kind: 'foto_equipo' }, select: { id: true }, take: 1 } },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    }),
    prisma.bookingHours.findMany({ where: { businessId: b.id, staffId: null }, orderBy: [{ weekday: 'asc' }, { startMin: 'asc' }] }),
  ]);
  const withConsent = staff.filter((s) => s.consent);
  const withoutConsent = staff.filter((s) => !s.consent);
  return {
    slug: b.slug,
    name: b.name,
    timezone: b.timezone,
    currency: b.currency,
    phone: b.phone,
    whatsappUrl: b.whatsappUrl,
    address: b.address,
    area: b.area,
    city: b.city,
    lat: b.lat,
    lng: b.lng,
    instagram: b.instagram,
    tiktok: b.tiktok,
    siteUrl: b.siteUrl,
    bookingsOpen: b.bookingsOpen,
    rules: {
      slotStepMin: b.slotStepMin, minLeadMin: b.minLeadMin, maxAdvanceDays: b.maxAdvanceDays,
      cancelCutoffMin: b.cancelCutoffMin, maxActivePerPhone: b.maxActivePerPhone, confirmed: b.rulesConfirmed,
    },
    hours: { confirmed: b.hoursConfirmed, weekly: hours.map(({ weekday, startMin, endMin }) => ({ weekday, startMin, endMin })) },
    services: services.map((s) => ({
      id: s.id, name: s.name, category: s.category, description: s.description, priceCop: s.priceCop, durationMin: s.durationMin,
      priceConfirmed: s.priceConfirmed, durationConfirmed: s.durationConfirmed,
    })),
    // Solo quien dio su permiso sale con nombre, frase y foto.
    staff: withConsent.map((s) => ({ id: s.id, name: s.displayName, role: s.role, tagline: s.tagline, bookable: s.bookable, hasPhoto: s.files.length > 0 })),
    // De los demás solo se sabe cuántos hay por rol (monograma de la casa, sin nombre).
    staffWithoutConsent: {
      barbero: withoutConsent.filter((s) => s.role === 'barbero').length,
      recepcion: withoutConsent.filter((s) => s.role === 'recepcion').length,
    },
    privacy: { owner: b.privacyOwner, contact: b.privacyContact, version: PRIVACY_VERSION },
  };
}

export async function publicStatus(slug: string, now = new Date()) {
  const b = await businessBySlug(slug);
  const today = localDay(now, b.timezone);
  const data = await scheduleData(prisma, b, addDays(today, -1), 10, { staffIds: [], demo: false });
  const state = openState({ tz: b.timezone, now, businessHours: data.businessHours, exceptions: data.exceptions });
  // Con las reservas cerradas la agenda del sistema no es la real: no se anuncia «próxima hora libre».
  let nextSlot: string | null = null;
  if (b.bookingsOpen) {
    const first = await prisma.bookingService.findFirst({ where: { businessId: b.id, active: true }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
    if (first) {
      const staff = await eligibleStaff(prisma, b.id, [first.id], { staffId: 'any', publicOnly: true });
      const sched = await scheduleData(prisma, b, today, 8, { staffIds: staff.map((s) => s.id), demo: false });
      const days = availability({ ...rulesOf(b), durationMin: first.durationMin, now, from: today, days: 8, staff: staff.map(scheduleOf), ...sched });
      nextSlot = days.flatMap((d) => d.slots)[0]?.start ?? null;
    }
  }
  return { ...state, hoursConfirmed: b.hoursConfirmed, bookingsOpen: b.bookingsOpen, nextSlot };
}

export async function publicAvailability(slug: string, q: { services: string[]; staffId: string; from?: string; days?: number }, now = new Date()) {
  const b = await businessBySlug(slug);
  if (!q.services.length) throw new BookingError(400, 'SERVICES', 'Elige al menos un servicio.');
  const services = await resolveServices(prisma, b.id, q.services);
  const total = sum(services);
  const staff = await eligibleStaff(prisma, b.id, services.map((s) => s.id), { staffId: q.staffId, publicOnly: true });
  const today = localDay(now, b.timezone);
  const from = q.from && isDay(q.from) && q.from >= today ? q.from : today;
  const days = Math.min(Math.max(Math.trunc(q.days ?? 7), 1), 31);
  const demo = !b.bookingsOpen;
  const sched = await scheduleData(prisma, b, from, days, { staffIds: staff.map((s) => s.id), demo });
  const result = availability({ ...rulesOf(b), durationMin: total.durationMin, now, from, days, staff: staff.map(scheduleOf), ...sched });
  return {
    demo,
    durationMin: total.durationMin,
    priceCop: total.priceCop,
    lastDay: addDays(today, b.maxAdvanceDays),
    days: result.map((d) => ({ date: d.date, open: d.open, slots: d.slots.map((s) => s.start) })),
  };
}

export async function publicStaffPhoto(slug: string, staffId: string) {
  const b = await businessBySlug(slug);
  const staff = await prisma.bookingStaff.findFirst({ where: { id: staffId, businessId: b.id, active: true, consent: true } });
  const file = staff ? await prisma.bookingFile.findFirst({ where: { staffId: staff.id, kind: 'foto_equipo' }, orderBy: { createdAt: 'desc' } }) : null;
  if (!file) throw new BookingError(404, 'NOT_FOUND', 'Sin foto.');
  return { mime: file.mime, bytes: file.bytes };
}

// ─── Reservar ───────────────────────────────────────────────────────────────

const appointmentInclude = {
  services: { orderBy: { sortOrder: 'asc' } },
  staff: true,
  customer: true,
  business: true,
  _count: { select: { files: true } },
} satisfies Prisma.BookingAppointmentInclude;
type FullAppointment = Prisma.BookingAppointmentGetPayload<{ include: typeof appointmentInclude }>;

export function publicAppointmentView(a: FullAppointment, now = new Date()) {
  const cutoff = a.startsAt.getTime() - a.business.cancelCutoffMin * 60_000;
  return {
    code: a.code,
    status: a.status,
    statusLabel: STATUS_LABEL[a.status as AppointmentStatus] ?? a.status,
    demo: a.demo,
    startsAt: a.startsAt.toISOString(),
    endsAt: a.endsAt.toISOString(),
    durationMin: a.totalDurationMin,
    priceCop: a.totalPriceCop,
    services: a.services.map((s) => ({ name: s.name, priceCop: s.priceCop, durationMin: s.durationMin })),
    staffName: a.staff.consent ? a.staff.displayName : null,
    anyStaff: a.anyStaff,
    customerFirstName: firstName(a.customerName),
    whatsappMasked: maskWhatsapp(a.customer.whatsapp),
    note: a.note,
    hasPhoto: a._count.files > 0,
    canChange: a.status === 'confirmada' && now.getTime() < cutoff,
    changeUntil: new Date(cutoff).toISOString(),
    business: {
      slug: a.business.slug, name: a.business.name, phone: a.business.phone, whatsappUrl: a.business.whatsappUrl,
      address: a.business.address, area: a.business.area, city: a.business.city, timezone: a.business.timezone,
      siteUrl: a.business.siteUrl, lat: a.business.lat, lng: a.business.lng,
    },
  };
}

export interface CreateAppointmentInput {
  services: string[];
  staffId: string;
  start: string;
  name: string;
  whatsapp: string;
  note: string;
  consent: true;
  website: string;
  elapsedMs: number;
  idempotencyKey: string;
  demoCode?: string;
}

export async function createAppointment(slug: string, input: CreateAppointmentInput, ip: string, now = new Date()) {
  const b = await businessBySlug(slug);
  if (input.website) throw new BookingError(400, 'SPAM', 'No pudimos procesar la reserva.');
  if (input.elapsedMs < 1500) throw new BookingError(400, 'TOO_FAST', 'Revisa tus datos y vuelve a confirmar.');
  let demo = false;
  if (!b.bookingsOpen) {
    const code = normalizeCode(input.demoCode ?? '');
    if (!code) throw new BookingError(403, 'BOOKINGS_CLOSED', `${b.name} todavía no recibe reservas por la página. Escríbenos por WhatsApp.`);
    if (!b.demoCode || code !== normalizeCode(b.demoCode)) throw new BookingError(403, 'DEMO_CODE', 'El código de prueba no es válido.');
    demo = true;
  }
  const whatsapp = normalizeWhatsapp(input.whatsapp);
  if (!whatsapp) throw new BookingError(400, 'WHATSAPP', 'Escribe un celular colombiano de 10 dígitos (empieza por 3).');
  const startsAt = new Date(input.start);
  if (Number.isNaN(startsAt.getTime())) throw new BookingError(400, 'START', 'Elige una hora.');
  const services = await resolveServices(prisma, b.id, input.services);
  const total = sum(services);
  const ipHash = bookingIpHash(ip);
  const day = localDay(startsAt, b.timezone);

  try {
    const result = await prisma.$transaction(async (tx) => {
      await lockBusiness(tx, b.id);

      // Reintento de la misma reserva (la red se cayó antes de la respuesta): la misma cita, un enlace nuevo.
      const existing = await tx.bookingAppointment.findUnique({
        where: { businessId_idempotencyKey: { businessId: b.id, idempotencyKey: input.idempotencyKey } },
        include: { customer: true },
      });
      if (existing) {
        if (existing.customer.whatsapp !== whatsapp) throw new BookingError(409, 'IDEMPOTENCY', 'Esta reserva ya se envió con otros datos.');
        const token = newManageToken();
        await tx.bookingAppointment.update({ where: { id: existing.id }, data: { manageTokenHash: hashToken(token) } });
        return { id: existing.id, token, replay: true };
      }

      const active = await tx.bookingAppointment.count({
        where: { businessId: b.id, demo, status: 'confirmada', startsAt: { gt: now }, customer: { whatsapp } },
      });
      if (active >= b.maxActivePerPhone) {
        throw new BookingError(429, 'TOO_MANY_ACTIVE', `Ya tienes ${active} ${active === 1 ? 'cita activa' : 'citas activas'} con este número. Usa el enlace de una de ellas para cambiarla o escríbenos por WhatsApp.`);
      }
      const byIp = await tx.bookingAppointment.count({ where: { businessId: b.id, ipHash, createdAt: { gte: new Date(now.getTime() - 3_600_000) } } });
      if (byIp >= BOOKING_LIMITS.perIpHour) throw new BookingError(429, 'TOO_MANY', 'Demasiadas reservas desde esta conexión. Intenta en una hora o escríbenos por WhatsApp.');
      const byPhone = await tx.bookingAppointment.count({ where: { businessId: b.id, customer: { whatsapp }, createdAt: { gte: new Date(now.getTime() - DAY_MS) } } });
      if (byPhone >= BOOKING_LIMITS.perPhoneDay) throw new BookingError(429, 'TOO_MANY_PHONE', 'Hiciste muchas reservas hoy con este número. Escríbenos por WhatsApp.');

      // La hora se vuelve a comprobar aquí, con el candado puesto: horario, excepciones, anticipación y citas.
      const staff = await eligibleStaff(tx, b.id, services.map((s) => s.id), { staffId: input.staffId, publicOnly: true });
      const sched = await scheduleData(tx, b, day, 1, { staffIds: staff.map((s) => s.id), demo });
      const days = availability({ ...rulesOf(b), durationMin: total.durationMin, now, from: day, days: 1, staff: staff.map(scheduleOf), ...sched });
      const slot = days[0]?.slots.find((s) => s.start === startsAt.toISOString());
      if (!slot) throw new BookingError(409, 'SLOT_TAKEN', 'Esa hora ya no está libre.', { alternatives: nearestSlots(days, startsAt.toISOString()) });

      let candidates = staff.filter((s) => slot.staffIds.includes(s.id));
      if (input.staffId === 'any' && candidates.length > 1) {
        // Reparte: primero quien tiene menos minutos ocupados ese día.
        const load = await tx.bookingAppointment.groupBy({
          by: ['staffId'],
          where: { businessId: b.id, demo, staffId: { in: candidates.map((c) => c.id) }, status: { in: BLOCKING_STATUSES }, startsAt: { gte: zonedToUtc(day, 0, b.timezone), lt: zonedToUtc(addDays(day, 1), 0, b.timezone) } },
          _sum: { totalDurationMin: true },
        });
        const minutes = (id: string) => load.find((l) => l.staffId === id)?._sum.totalDurationMin ?? 0;
        candidates = [...candidates].sort((x, y) => minutes(x.id) - minutes(y.id));
      }
      const chosen = candidates[0];

      let customer = await tx.bookingCustomer.findUnique({ where: { businessId_whatsapp: { businessId: b.id, whatsapp } } });
      if (!customer) customer = await tx.bookingCustomer.create({ data: { businessId: b.id, name: input.name.trim(), whatsapp, consentAt: now } });
      else if (!customer.consentAt) customer = await tx.bookingCustomer.update({ where: { id: customer.id }, data: { consentAt: now } });

      const token = newManageToken();
      const endsAt = new Date(startsAt.getTime() + total.durationMin * 60_000);
      const created = await tx.bookingAppointment.create({
        data: {
          businessId: b.id,
          code: await uniqueCode(tx, b.codePrefix),
          staffId: chosen.id,
          customerId: customer.id,
          customerName: input.name.trim(),
          startsAt,
          endsAt,
          busyUntil: new Date(endsAt.getTime() + b.bufferMin * 60_000),
          status: 'confirmada',
          source: 'web',
          anyStaff: input.staffId === 'any',
          demo,
          totalPriceCop: total.priceCop,
          totalDurationMin: total.durationMin,
          note: input.note,
          manageTokenHash: hashToken(token),
          idempotencyKey: input.idempotencyKey,
          consentAt: now,
          policyVersion: PRIVACY_VERSION,
          ipHash,
          createdAt: now,
          services: { create: services.map((s, i) => ({ serviceId: s.id, name: s.name, priceCop: s.priceCop, durationMin: s.durationMin, sortOrder: i })) },
          events: { create: { type: 'creada', toStatus: 'confirmada', toStartsAt: startsAt, actor: 'cliente', note: demo ? 'Reserva de demostración.' : '' } },
        },
        select: { id: true },
      });
      return { id: created.id, token, replay: false };
    }, TX);

    purgeExpiredFiles(b.id, now).catch(() => null);
    const appointment = await prisma.bookingAppointment.findUniqueOrThrow({ where: { id: result.id }, include: appointmentInclude });
    return { appointment: publicAppointmentView(appointment, now), manageToken: result.token, replay: result.replay };
  } catch (err) {
    if (isExclusionViolation(err)) {
      // Red de seguridad: si la base rechazó un cruce, ofrecemos las horas libres más cercanas.
      const alt = await publicAvailability(slug, { services: input.services, staffId: input.staffId, from: day, days: 1 }, now).catch(() => null);
      throw new BookingError(409, 'SLOT_TAKEN', 'Esa hora ya no está libre.', { alternatives: alt ? nearestSlots(alt.days.map((d) => ({ date: d.date, open: d.open, slots: d.slots.map((start) => ({ start, staffIds: [] })) })), startsAt.toISOString()) : [] });
    }
    throw err;
  }
}

// ─── Cambiar o cancelar con el enlace privado ───────────────────────────────

async function byToken(token: string, now: Date): Promise<FullAppointment> {
  const invalid = new BookingError(404, 'TOKEN', 'Este enlace no es válido o ya venció.');
  if (!looksLikeToken(token)) throw invalid;
  const a = await prisma.bookingAppointment.findUnique({ where: { manageTokenHash: hashToken(token) }, include: appointmentInclude });
  if (!a || a.endsAt.getTime() < now.getTime() - BOOKING_LIMITS.tokenDaysAfterEnd * DAY_MS) throw invalid;
  return a;
}

function assertCanChange(a: FullAppointment, now: Date) {
  if (a.status !== 'confirmada') throw new BookingError(409, 'NOT_CHANGEABLE', 'Esta cita ya no se puede cambiar desde aquí.');
  if (now.getTime() >= a.startsAt.getTime() - a.business.cancelCutoffMin * 60_000) {
    throw new BookingError(409, 'TOO_LATE', 'Falta muy poco para tu cita: para cambiarla, escríbenos por WhatsApp.');
  }
}

export async function getManaged(token: string, now = new Date()) {
  return publicAppointmentView(await byToken(token, now), now);
}

export async function managedAvailability(token: string, q: { from?: string; days?: number }, now = new Date()) {
  const a = await byToken(token, now);
  assertCanChange(a, now);
  const b = a.business;
  const serviceIds = a.services.map((s) => s.serviceId).filter((id): id is string => Boolean(id));
  // Con «el primero disponible» puede pasar a otro barbero; si eligió a alguien, se queda con esa persona.
  const staff = await eligibleStaff(prisma, b.id, serviceIds, { staffId: a.anyStaff ? 'any' : a.staffId, publicOnly: false });
  const today = localDay(now, b.timezone);
  const from = q.from && isDay(q.from) && q.from >= today ? q.from : today;
  const days = Math.min(Math.max(Math.trunc(q.days ?? 7), 1), 31);
  const sched = await scheduleData(prisma, b, from, days, { staffIds: staff.map((s) => s.id), demo: a.demo, excludeId: a.id });
  const result = availability({ ...rulesOf(b), durationMin: a.totalDurationMin, now, from, days, staff: staff.map(scheduleOf), ...sched });
  return { demo: a.demo, durationMin: a.totalDurationMin, lastDay: addDays(today, b.maxAdvanceDays), days: result.map((d) => ({ date: d.date, open: d.open, slots: d.slots.map((s) => s.start) })) };
}

export async function rescheduleManaged(token: string, start: string, now = new Date()) {
  const a = await byToken(token, now);
  assertCanChange(a, now);
  const startsAt = new Date(start);
  const b = a.business;
  const day = localDay(startsAt, b.timezone);
  const serviceIds = a.services.map((s) => s.serviceId).filter((id): id is string => Boolean(id));
  try {
    await prisma.$transaction(async (tx) => {
      await lockBusiness(tx, b.id);
      const fresh = await tx.bookingAppointment.findUniqueOrThrow({ where: { id: a.id } });
      if (fresh.status !== 'confirmada') throw new BookingError(409, 'NOT_CHANGEABLE', 'Esta cita ya no se puede cambiar desde aquí.');
      const staff = await eligibleStaff(tx, b.id, serviceIds, { staffId: a.anyStaff ? 'any' : a.staffId, publicOnly: false });
      const pool = a.anyStaff ? staff : staff.filter((s) => s.id === a.staffId);
      const sched = await scheduleData(tx, b, day, 1, { staffIds: pool.map((s) => s.id), demo: a.demo, excludeId: a.id });
      const days = availability({ ...rulesOf(b), durationMin: a.totalDurationMin, now, from: day, days: 1, staff: pool.map(scheduleOf), ...sched });
      const slot = days[0]?.slots.find((s) => s.start === startsAt.toISOString());
      if (!slot) throw new BookingError(409, 'SLOT_TAKEN', 'Esa hora ya no está libre.', { alternatives: nearestSlots(days, startsAt.toISOString()) });
      const staffId = slot.staffIds.includes(a.staffId) ? a.staffId : slot.staffIds[0];
      const endsAt = new Date(startsAt.getTime() + a.totalDurationMin * 60_000);
      await tx.bookingAppointment.update({
        where: { id: a.id },
        data: {
          startsAt, endsAt, staffId, busyUntil: new Date(endsAt.getTime() + b.bufferMin * 60_000),
          events: { create: { type: 'reprogramada', fromStartsAt: a.startsAt, toStartsAt: startsAt, actor: 'cliente' } },
        },
      });
    }, TX);
  } catch (err) {
    if (isExclusionViolation(err)) throw new BookingError(409, 'SLOT_TAKEN', 'Esa hora ya no está libre.', { alternatives: [] });
    throw err;
  }
  return getManaged(token, now);
}

export async function cancelManaged(token: string, reason: string, now = new Date()) {
  const a = await byToken(token, now);
  assertCanChange(a, now);
  await prisma.$transaction(async (tx) => {
    await lockBusiness(tx, a.businessId);
    await tx.bookingAppointment.update({
      where: { id: a.id },
      data: {
        status: 'cancelada', cancelledAt: now, cancelledBy: 'cliente', cancelReason: reason,
        events: { create: { type: 'cancelada', fromStatus: a.status, toStatus: 'cancelada', actor: 'cliente', note: reason } },
      },
    });
  }, TX);
  return getManaged(token, now);
}

export async function setManagedPhoto(token: string, dataUrl: string, now = new Date()) {
  const a = await byToken(token, now);
  if (!['confirmada', 'en_silla'].includes(a.status)) throw new BookingError(409, 'NOT_CHANGEABLE', 'Esta cita ya no recibe fotos.');
  const image = decodeImageDataUrl(dataUrl);
  if (!image) throw new BookingError(400, 'PHOTO', 'La foto debe ser JPG, PNG o WebP de máximo 2 MB.');
  await prisma.$transaction([
    prisma.bookingFile.deleteMany({ where: { appointmentId: a.id, kind: 'referencia' } }),
    prisma.bookingFile.create({ data: { businessId: a.businessId, appointmentId: a.id, kind: 'referencia', mime: image.mime, size: image.bytes.length, bytes: image.bytes } }),
  ]);
  return getManaged(token, now);
}

export async function deleteManagedPhoto(token: string, now = new Date()) {
  const a = await byToken(token, now);
  await prisma.bookingFile.deleteMany({ where: { appointmentId: a.id, kind: 'referencia' } });
  return getManaged(token, now);
}

// ─── Entrada al panel ───────────────────────────────────────────────────────

export type PanelRole = 'dueno' | 'barbero';
export interface PanelCtx { userId: string; businessId: string; role: PanelRole; staffId: string | null }
interface PanelClaims { typ: 'handoff' | 'session'; userId: string; businessId: string }

const list = (value: string | undefined) => String(value ?? '').split(',').map((v) => v.trim()).filter(Boolean);
/** Dueños y soporte: BOOKING_PANEL_USER_IDS. Los barberos entran solo con su membresía. */
export const panelOwnerIds = (): string[] => list(process.env.BOOKING_PANEL_USER_IDS);
export const memberAllowed = (m: Pick<BookingMember, 'role' | 'userId'>): boolean => m.role === 'barbero' || panelOwnerIds().includes(m.userId);

/** Secreto propio: un token del panel no sirve en el resto de la API ni en la tienda. */
function panelSecret(): string {
  const base = process.env.JWT_SECRET || process.env.NEXTAUTH_SECRET;
  if (!base) throw new BookingError(503, 'AUTH_OFF', 'El panel no está configurado.');
  return createHash('sha256').update(`${base}:booking-panel`).digest('hex');
}

const SESSION_SECONDS = 16 * 3600;

function readToken(token: string, typ: PanelClaims['typ']): PanelClaims {
  let claims: PanelClaims;
  try {
    claims = jwt.verify(token, panelSecret()) as PanelClaims;
  } catch {
    throw new BookingError(401, 'SESSION', typ === 'handoff' ? 'El enlace de entrada venció. Ábrelo otra vez desde NoutLife.' : 'Tu sesión venció. Entra otra vez.');
  }
  if (claims.typ !== typ || !claims.userId || !claims.businessId) throw new BookingError(401, 'SESSION', 'Tu sesión no es válida. Entra otra vez.');
  return claims;
}

async function memberFor(userId: string, businessId: string): Promise<BookingMember> {
  const member = await prisma.bookingMember.findUnique({ where: { businessId_userId: { businessId, userId } } });
  if (!member || !memberAllowed(member)) throw new BookingError(403, 'FORBIDDEN', 'Tu cuenta no tiene acceso a este panel.');
  return member;
}

export async function createHandoff(userId: string, slug: string): Promise<{ url: string }> {
  const b = await businessBySlug(slug);
  await memberFor(userId, b.id);
  if (!b.siteUrl) throw new BookingError(503, 'SITE_URL', 'Falta la dirección del sitio del negocio.');
  const token = jwt.sign({ typ: 'handoff', userId, businessId: b.id } satisfies PanelClaims, panelSecret(), { expiresIn: '2m' });
  return { url: `${b.siteUrl.replace(/\/+$/, '')}/panel/#t=${token}` };
}

export async function exchangeHandoff(token: string) {
  const claims = readToken(token, 'handoff');
  const member = await memberFor(claims.userId, claims.businessId).catch(() => { throw new BookingError(401, 'SESSION', 'Tu cuenta ya no tiene acceso a este panel.'); });
  const b = await businessById(claims.businessId);
  return {
    token: jwt.sign({ typ: 'session', userId: claims.userId, businessId: claims.businessId } satisfies PanelClaims, panelSecret(), { expiresIn: SESSION_SECONDS }),
    expiresInSeconds: SESSION_SECONDS,
    role: member.role as PanelRole,
    business: { slug: b.slug, name: b.name },
  };
}

/** Cada petición del panel vuelve a mirar la membresía: quitar a alguien vale de inmediato. */
export async function panelContext(token: string): Promise<PanelCtx> {
  const claims = readToken(token, 'session');
  const member = await prisma.bookingMember.findUnique({ where: { businessId_userId: { businessId: claims.businessId, userId: claims.userId } } });
  if (!member || !memberAllowed(member)) throw new BookingError(401, 'SESSION', 'Tu cuenta ya no tiene acceso a este panel.');
  return { userId: claims.userId, businessId: claims.businessId, role: member.role as PanelRole, staffId: member.staffId };
}

function requireOwner(ctx: PanelCtx) {
  if (ctx.role !== 'dueno') throw new BookingError(403, 'OWNER_ONLY', 'Esto lo maneja el dueño.');
}

/** El barbero ve y toca solo su agenda. */
const staffScope = (ctx: PanelCtx) => (ctx.role === 'barbero' ? { staffId: ctx.staffId ?? '__sin_barbero__' } : {});
const actorOf = (ctx: PanelCtx) => `panel:${ctx.userId}`;

// ─── Panel: agenda ──────────────────────────────────────────────────────────

const panelInclude = {
  services: { orderBy: { sortOrder: 'asc' } },
  customer: { select: { id: true, name: true, whatsapp: true } },
  events: { where: { type: 'recordatorio_abierto' }, orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true } },
  _count: { select: { files: true } },
} satisfies Prisma.BookingAppointmentInclude;
type PanelAppointment = Prisma.BookingAppointmentGetPayload<{ include: typeof panelInclude }>;

const panelView = (a: PanelAppointment) => ({
  id: a.id,
  code: a.code,
  staffId: a.staffId,
  customerId: a.customerId,
  customerName: a.customerName,
  customerWhatsapp: a.customer.whatsapp,
  startsAt: a.startsAt.toISOString(),
  endsAt: a.endsAt.toISOString(),
  busyUntil: a.busyUntil.toISOString(),
  status: a.status,
  statusLabel: STATUS_LABEL[a.status as AppointmentStatus] ?? a.status,
  source: a.source,
  demo: a.demo,
  anyStaff: a.anyStaff,
  totalPriceCop: a.totalPriceCop,
  totalDurationMin: a.totalDurationMin,
  note: a.note,
  services: a.services.map((s) => ({ id: s.serviceId, name: s.name, priceCop: s.priceCop, durationMin: s.durationMin })),
  hasPhoto: a._count.files > 0,
  remindedAt: a.events[0]?.createdAt.toISOString() ?? null,
});

export async function panelMe(ctx: PanelCtx) {
  const b = await businessById(ctx.businessId);
  const [staff, services, member] = await Promise.all([
    prisma.bookingStaff.findMany({ where: { businessId: b.id, ...(ctx.role === 'barbero' ? { id: ctx.staffId ?? '' } : {}) }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }),
    prisma.bookingService.findMany({ where: { businessId: b.id }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }),
    prisma.bookingMember.findUnique({ where: { businessId_userId: { businessId: b.id, userId: ctx.userId } } }),
  ]);
  return {
    role: ctx.role,
    staffId: ctx.staffId,
    memberId: member?.id ?? null,
    business: {
      slug: b.slug, name: b.name, timezone: b.timezone, siteUrl: b.siteUrl, phone: b.phone, bookingsOpen: b.bookingsOpen,
      slotStepMin: b.slotStepMin, bufferMin: b.bufferMin, ...(ctx.role === 'dueno' ? { demoCode: b.demoCode } : {}),
    },
    staff: staff.map((s) => ({ id: s.id, displayName: s.displayName, role: s.role, bookable: s.bookable, active: s.active, consent: s.consent })),
    services: services.map((s) => ({ id: s.id, name: s.name, category: s.category, priceCop: s.priceCop, durationMin: s.durationMin, active: s.active })),
  };
}

export async function panelDay(ctx: PanelCtx, day: string, now = new Date()) {
  if (!isDay(day)) throw new BookingError(400, 'DAY', 'Fecha inválida.');
  const b = await businessById(ctx.businessId);
  const start = zonedToUtc(day, 0, b.timezone);
  const end = zonedToUtc(addDays(day, 1), 0, b.timezone);
  const [appointments, exceptions, hours] = await Promise.all([
    prisma.bookingAppointment.findMany({ where: { businessId: b.id, startsAt: { gte: start, lt: end }, ...staffScope(ctx) }, include: panelInclude, orderBy: { startsAt: 'asc' } }),
    prisma.bookingException.findMany({ where: { businessId: b.id, startsAt: { lt: end }, endsAt: { gt: start }, ...(ctx.role === 'barbero' ? { OR: [{ staffId: null }, { staffId: ctx.staffId ?? '' }] } : {}) }, orderBy: { startsAt: 'asc' } }),
    prisma.bookingHours.findMany({ where: { businessId: b.id, staffId: null } }),
  ]);
  // Columnas: quien atiende hoy, más quien tenga citas ese día aunque ya no esté activo.
  const staff = await prisma.bookingStaff.findMany({
    where: ctx.role === 'barbero'
      ? { businessId: b.id, id: ctx.staffId ?? '' }
      : { businessId: b.id, OR: [{ active: true, bookable: true }, { id: { in: [...new Set(appointments.map((a) => a.staffId))] } }] },
    include: { hours: true, services: { select: { serviceId: true } } },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  });
  purgeExpiredFiles(b.id, now).catch(() => null);
  const businessHours = hours.map(({ weekday, startMin, endMin }) => ({ weekday, startMin, endMin }));
  const windows = exceptions.map((e): ExceptionWindow => ({ staffId: e.staffId, kind: e.kind as ExceptionWindow['kind'], startsAt: e.startsAt, endsAt: e.endsAt }));
  return {
    date: day,
    timezone: b.timezone,
    staff: staff.map((s) => ({
      id: s.id, displayName: s.displayName, role: s.role, bookable: s.bookable,
      work: workIntervals(day, b.timezone, businessHours, scheduleOf(s), windows).map(([a, z]) => ({ start: new Date(a).toISOString(), end: new Date(z).toISOString() })),
    })),
    appointments: appointments.map(panelView),
    exceptions: exceptions.map((e) => ({ id: e.id, staffId: e.staffId, kind: e.kind, reason: e.reason, note: e.note, startsAt: e.startsAt.toISOString(), endsAt: e.endsAt.toISOString() })),
  };
}

export async function panelRange(ctx: PanelCtx, from: string, to: string) {
  if (!isDay(from) || !isDay(to) || to < from) throw new BookingError(400, 'RANGE', 'Rango inválido.');
  if (Date.parse(to) - Date.parse(from) > 62 * DAY_MS) throw new BookingError(400, 'RANGE', 'Máximo 62 días.');
  const b = await businessById(ctx.businessId);
  const appointments = await prisma.bookingAppointment.findMany({
    where: { businessId: b.id, startsAt: { gte: zonedToUtc(from, 0, b.timezone), lt: zonedToUtc(addDays(to, 1), 0, b.timezone) }, ...staffScope(ctx) },
    include: panelInclude,
    orderBy: { startsAt: 'asc' },
  });
  return { from, to, timezone: b.timezone, appointments: appointments.map(panelView) };
}

export async function panelAppointment(ctx: PanelCtx, id: string) {
  const a = await prisma.bookingAppointment.findFirst({
    where: { id, businessId: ctx.businessId, ...staffScope(ctx) },
    include: { ...panelInclude, files: { where: { kind: 'referencia' }, select: { id: true } } },
  });
  if (!a) throw new BookingError(404, 'NOT_FOUND', 'No encontramos esa cita.');
  const [events, history] = await Promise.all([
    prisma.bookingAppointmentEvent.findMany({ where: { appointmentId: a.id }, orderBy: { createdAt: 'asc' } }),
    prisma.bookingAppointment.groupBy({ by: ['status'], where: { customerId: a.customerId, demo: false }, _count: { _all: true } }),
  ]);
  const count = (status: string) => history.find((h) => h.status === status)?._count._all ?? 0;
  return {
    ...panelView(a),
    photoId: a.files[0]?.id ?? null,
    customer: { id: a.customer.id, name: a.customer.name, whatsapp: a.customer.whatsapp, visits: count('atendida'), noShows: count('no_llego'), cancelled: count('cancelada') },
    events: events.map((e) => ({
      type: e.type, fromStatus: e.fromStatus, toStatus: e.toStatus, actor: e.actor.startsWith('panel:') ? 'panel' : e.actor, note: e.note,
      fromStartsAt: e.fromStartsAt?.toISOString() ?? null, toStartsAt: e.toStartsAt?.toISOString() ?? null, createdAt: e.createdAt.toISOString(),
    })),
  };
}

export async function panelAvailability(ctx: PanelCtx, q: { services: string[]; staffId: string; from?: string; days?: number; excludeId?: string }, now = new Date()) {
  const b = await businessById(ctx.businessId);
  const services = await resolveServices(prisma, b.id, q.services);
  const total = sum(services);
  const staffId = ctx.role === 'barbero' ? ctx.staffId ?? '' : q.staffId;
  const staff = await eligibleStaff(prisma, b.id, services.map((s) => s.id), { staffId, publicOnly: false });
  const today = localDay(now, b.timezone);
  const from = q.from && isDay(q.from) ? q.from : today;
  const days = Math.min(Math.max(Math.trunc(q.days ?? 7), 1), 31);
  const sched = await scheduleData(prisma, b, from, days, { staffIds: staff.map((s) => s.id), demo: false, excludeId: q.excludeId });
  const result = availability({ ...rulesOf(b), durationMin: total.durationMin, now, from, days, staff: staff.map(scheduleOf), ...sched, minLeadMin: 0, ignoreRules: false, maxAdvanceDays: 366 });
  return { durationMin: total.durationMin, priceCop: total.priceCop, days: result.map((d) => ({ date: d.date, open: d.open, slots: d.slots })) };
}

async function assertNoOverlap(tx: Tx, input: { businessId: string; staffId: string; startsAt: Date; busyUntil: Date; demo: boolean; excludeId?: string }) {
  const clash = await tx.bookingAppointment.findFirst({
    where: {
      businessId: input.businessId, staffId: input.staffId, demo: input.demo, status: { in: BLOCKING_STATUSES },
      startsAt: { lt: input.busyUntil }, busyUntil: { gt: input.startsAt },
      ...(input.excludeId ? { id: { not: input.excludeId } } : {}),
    },
    select: { startsAt: true, customerName: true },
  });
  if (clash) throw new BookingError(409, 'CONFLICT', 'Ese barbero ya tiene una cita que se cruza con esa hora.', { conflictStartsAt: clash.startsAt.toISOString() });
}

export interface PanelCreateInput { customerId?: string; customer?: { name: string; whatsapp: string }; services: string[]; staffId: string; start: string; note: string }

export async function panelCreate(ctx: PanelCtx, input: PanelCreateInput, now = new Date()) {
  const b = await businessById(ctx.businessId);
  if (ctx.role === 'barbero' && input.staffId !== ctx.staffId) throw new BookingError(403, 'OWN_AGENDA', 'Solo puedes agendar en tu propia agenda.');
  const staff = await prisma.bookingStaff.findFirst({ where: { id: input.staffId, businessId: b.id, active: true } });
  if (!staff) throw new BookingError(400, 'STAFF', 'Elige un barbero.');
  const services = await resolveServices(prisma, b.id, input.services);
  const total = sum(services);
  const walkIn = input.start === 'now';
  const startsAt = walkIn ? new Date(Math.floor(now.getTime() / 60_000) * 60_000) : new Date(input.start);
  const endsAt = new Date(startsAt.getTime() + total.durationMin * 60_000);
  const busyUntil = new Date(endsAt.getTime() + b.bufferMin * 60_000);
  try {
    const id = await prisma.$transaction(async (tx) => {
      await lockBusiness(tx, b.id);
      let customerId = input.customerId;
      if (customerId) {
        const exists = await tx.bookingCustomer.findFirst({ where: { id: customerId, businessId: b.id }, select: { id: true } });
        if (!exists) throw new BookingError(400, 'CUSTOMER', 'No encontramos ese cliente.');
      } else {
        const whatsapp = normalizeWhatsapp(input.customer!.whatsapp);
        if (!whatsapp) throw new BookingError(400, 'WHATSAPP', 'Escribe un celular colombiano de 10 dígitos (empieza por 3).');
        const found = await tx.bookingCustomer.findUnique({ where: { businessId_whatsapp: { businessId: b.id, whatsapp } } });
        customerId = found ? found.id : (await tx.bookingCustomer.create({ data: { businessId: b.id, name: input.customer!.name.trim(), whatsapp } })).id;
      }
      const customer = await tx.bookingCustomer.findUniqueOrThrow({ where: { id: customerId } });
      await assertNoOverlap(tx, { businessId: b.id, staffId: staff.id, startsAt, busyUntil, demo: false });
      const created = await tx.bookingAppointment.create({
        data: {
          businessId: b.id, code: await uniqueCode(tx, b.codePrefix), staffId: staff.id, customerId: customer.id, customerName: customer.name,
          startsAt, endsAt, busyUntil, status: walkIn ? 'en_silla' : 'confirmada', source: walkIn ? 'sin_cita' : 'panel',
          totalPriceCop: total.priceCop, totalDurationMin: total.durationMin, note: input.note,
          createdAt: now,
          services: { create: services.map((s, i) => ({ serviceId: s.id, name: s.name, priceCop: s.priceCop, durationMin: s.durationMin, sortOrder: i })) },
          events: { create: { type: 'creada', toStatus: walkIn ? 'en_silla' : 'confirmada', toStartsAt: startsAt, actor: actorOf(ctx), note: walkIn ? 'Llegó sin cita.' : '' } },
        },
        select: { id: true },
      });
      return created.id;
    }, TX);
    return panelAppointment(ctx, id);
  } catch (err) {
    if (isExclusionViolation(err)) throw new BookingError(409, 'CONFLICT', 'Ese barbero ya tiene una cita que se cruza con esa hora.');
    throw err;
  }
}

export async function panelUpdate(ctx: PanelCtx, id: string, patch: { start?: string; staffId?: string; services?: string[]; note?: string }) {
  const b = await businessById(ctx.businessId);
  const a = await prisma.bookingAppointment.findFirst({ where: { id, businessId: b.id, ...staffScope(ctx) }, include: { services: true } });
  if (!a) throw new BookingError(404, 'NOT_FOUND', 'No encontramos esa cita.');
  const moves = patch.start !== undefined || patch.staffId !== undefined || patch.services !== undefined;
  if (moves && !['confirmada', 'en_silla'].includes(a.status)) throw new BookingError(409, 'NOT_MOVABLE', 'Solo se mueven o cambian citas confirmadas o en la silla.');
  if (ctx.role === 'barbero' && patch.staffId && patch.staffId !== ctx.staffId) throw new BookingError(403, 'OWN_AGENDA', 'Solo puedes mover citas dentro de tu agenda.');
  const staffId = patch.staffId ?? a.staffId;
  if (staffId !== a.staffId && !(await prisma.bookingStaff.findFirst({ where: { id: staffId, businessId: b.id, active: true } }))) throw new BookingError(400, 'STAFF', 'Elige un barbero.');
  const services = patch.services ? await resolveServices(prisma, b.id, patch.services) : null;
  const durationMin = services ? sum(services).durationMin : a.totalDurationMin;
  const startsAt = patch.start ? new Date(patch.start) : a.startsAt;
  const endsAt = new Date(startsAt.getTime() + durationMin * 60_000);
  const busyUntil = new Date(endsAt.getTime() + b.bufferMin * 60_000);
  try {
    await prisma.$transaction(async (tx) => {
      await lockBusiness(tx, b.id);
      if (moves) await assertNoOverlap(tx, { businessId: b.id, staffId, startsAt, busyUntil, demo: a.demo, excludeId: a.id });
      if (services) {
        await tx.bookingAppointmentService.deleteMany({ where: { appointmentId: a.id } });
        await tx.bookingAppointmentService.createMany({ data: services.map((s, i) => ({ appointmentId: a.id, serviceId: s.id, name: s.name, priceCop: s.priceCop, durationMin: s.durationMin, sortOrder: i })) });
      }
      const moved = startsAt.getTime() !== a.startsAt.getTime() || staffId !== a.staffId;
      await tx.bookingAppointment.update({
        where: { id: a.id },
        data: {
          staffId, startsAt, endsAt, busyUntil,
          ...(services ? { totalPriceCop: sum(services).priceCop, totalDurationMin: durationMin } : {}),
          ...(patch.note !== undefined ? { note: patch.note } : {}),
          ...(moved ? { events: { create: { type: 'reprogramada', fromStartsAt: a.startsAt, toStartsAt: startsAt, actor: actorOf(ctx), note: staffId !== a.staffId ? 'Cambio de barbero.' : '' } } } : {}),
        },
      });
      if (services) await tx.bookingAppointmentEvent.create({ data: { appointmentId: a.id, type: 'nota', actor: actorOf(ctx), note: `Servicios: ${services.map((s) => s.name).join(' + ')}.` } });
    }, TX);
  } catch (err) {
    if (isExclusionViolation(err)) throw new BookingError(409, 'CONFLICT', 'Ese barbero ya tiene una cita que se cruza con esa hora.');
    throw err;
  }
  return panelAppointment(ctx, id);
}

export async function panelTransition(ctx: PanelCtx, id: string, to: AppointmentStatus, reason: string, now = new Date()) {
  const b = await businessById(ctx.businessId);
  const a = await prisma.bookingAppointment.findFirst({ where: { id, businessId: b.id, ...staffScope(ctx) } });
  if (!a) throw new BookingError(404, 'NOT_FOUND', 'No encontramos esa cita.');
  if (!canTransition(a.status, to)) throw new BookingError(409, 'TRANSITION', `No se puede pasar de «${STATUS_LABEL[a.status as AppointmentStatus] ?? a.status}» a «${STATUS_LABEL[to]}».`);
  if (isUndo(a.status, to) && localDay(a.startsAt, b.timezone) !== localDay(now, b.timezone)) {
    throw new BookingError(409, 'UNDO_LATE', 'Ese cambio solo se puede deshacer el mismo día de la cita.');
  }
  try {
    await prisma.$transaction(async (tx) => {
      await lockBusiness(tx, b.id);
      await tx.bookingAppointment.update({
        where: { id: a.id },
        data: {
          status: to,
          ...(to === 'cancelada' ? { cancelledAt: now, cancelledBy: 'negocio', cancelReason: reason } : {}),
          events: { create: { type: to === 'cancelada' ? 'cancelada' : 'estado', fromStatus: a.status, toStatus: to, actor: actorOf(ctx), note: reason } },
        },
      });
    }, TX);
  } catch (err) {
    if (isExclusionViolation(err)) throw new BookingError(409, 'CONFLICT', 'Esa hora ya la ocupa otra cita.');
    throw err;
  }
  return panelAppointment(ctx, id);
}

export async function panelReminder(ctx: PanelCtx, id: string) {
  const b = await businessById(ctx.businessId);
  const a = await prisma.bookingAppointment.findFirst({ where: { id, businessId: b.id, ...staffScope(ctx) }, include: { services: { orderBy: { sortOrder: 'asc' } }, customer: true } });
  if (!a) throw new BookingError(404, 'NOT_FOUND', 'No encontramos esa cita.');
  if (a.customer.whatsapp.startsWith('borrado:')) throw new BookingError(409, 'ERASED', 'Los datos de este cliente se borraron.');
  const text = reminderText({ businessName: b.name, customerName: a.customerName, startsAt: a.startsAt, tz: b.timezone, services: a.services.map((s) => s.name) });
  await prisma.bookingAppointmentEvent.create({ data: { appointmentId: a.id, type: 'recordatorio_abierto', actor: actorOf(ctx), note: 'Se abrió el mensaje en WhatsApp (no se envía solo).' } });
  return { url: waLink(a.customer.whatsapp, text), text };
}

export async function panelDeleteDemo(ctx: PanelCtx, id?: string) {
  requireOwner(ctx);
  const result = await prisma.bookingAppointment.deleteMany({ where: { businessId: ctx.businessId, demo: true, ...(id ? { id } : {}) } });
  if (id && !result.count) throw new BookingError(404, 'NOT_FOUND', 'Esa cita de demostración ya no existe.');
  return { deleted: result.count };
}

export async function panelFile(ctx: PanelCtx, fileId: string) {
  const file = await prisma.bookingFile.findFirst({ where: { id: fileId, businessId: ctx.businessId }, include: { appointment: { select: { staffId: true } } } });
  if (!file) throw new BookingError(404, 'NOT_FOUND', 'No encontramos ese archivo.');
  if (ctx.role === 'barbero' && (file.appointment?.staffId ?? file.staffId) !== ctx.staffId) throw new BookingError(404, 'NOT_FOUND', 'No encontramos ese archivo.');
  return { id: file.id, mime: file.mime, bytes: file.bytes };
}

// ─── Panel: clientes ────────────────────────────────────────────────────────

export async function panelCustomers(ctx: PanelCtx, q?: string) {
  requireOwner(ctx);
  const term = q?.trim() ?? '';
  const digits = term.replace(/\D/g, '');
  const customers = await prisma.bookingCustomer.findMany({
    where: {
      businessId: ctx.businessId,
      NOT: { whatsapp: { startsWith: 'borrado:' } },
      ...(term ? { OR: [{ name: { contains: term, mode: 'insensitive' } }, ...(digits.length >= 3 ? [{ whatsapp: { contains: digits } }] : [])] } : {}),
    },
    include: { _count: { select: { appointments: true } }, appointments: { where: { demo: false }, orderBy: { startsAt: 'desc' }, take: 1, select: { startsAt: true } } },
    orderBy: { updatedAt: 'desc' },
    take: 60,
  });
  return customers.map((c) => ({ id: c.id, name: c.name, whatsapp: c.whatsapp, notes: c.notes, appointments: c._count.appointments, lastAt: c.appointments[0]?.startsAt.toISOString() ?? null }));
}

export async function panelCustomer(ctx: PanelCtx, id: string) {
  requireOwner(ctx);
  const c = await prisma.bookingCustomer.findFirst({ where: { id, businessId: ctx.businessId } });
  if (!c) throw new BookingError(404, 'NOT_FOUND', 'No encontramos ese cliente.');
  const appointments = await prisma.bookingAppointment.findMany({ where: { customerId: c.id }, include: panelInclude, orderBy: { startsAt: 'desc' }, take: 100 });
  const real = appointments.filter((a) => !a.demo);
  return {
    id: c.id, name: c.name, whatsapp: c.whatsapp, notes: c.notes, createdAt: c.createdAt.toISOString(),
    erased: c.whatsapp.startsWith('borrado:'),
    stats: {
      visits: real.filter((a) => a.status === 'atendida').length,
      noShows: real.filter((a) => a.status === 'no_llego').length,
      cancelled: real.filter((a) => a.status === 'cancelada').length,
      estimatedCop: real.filter((a) => a.status === 'atendida').reduce((n, a) => n + a.totalPriceCop, 0),
    },
    appointments: appointments.map(panelView),
  };
}

export async function panelUpdateCustomer(ctx: PanelCtx, id: string, patch: { name?: string; notes?: string }) {
  requireOwner(ctx);
  const c = await prisma.bookingCustomer.findFirst({ where: { id, businessId: ctx.businessId } });
  if (!c) throw new BookingError(404, 'NOT_FOUND', 'No encontramos ese cliente.');
  await prisma.bookingCustomer.update({ where: { id: c.id }, data: patch });
  return panelCustomer(ctx, id);
}

/** Borrado a pedido del cliente (Ley 1581): nombre, número, notas y fotos fuera; las citas quedan para los números. */
export async function panelEraseCustomer(ctx: PanelCtx, id: string) {
  requireOwner(ctx);
  const c = await prisma.bookingCustomer.findFirst({ where: { id, businessId: ctx.businessId } });
  if (!c) throw new BookingError(404, 'NOT_FOUND', 'No encontramos ese cliente.');
  await prisma.$transaction([
    prisma.bookingFile.deleteMany({ where: { appointment: { customerId: c.id } } }),
    prisma.bookingAppointment.updateMany({ where: { customerId: c.id }, data: { customerName: 'Cliente borrado', note: '' } }),
    prisma.bookingCustomer.update({ where: { id: c.id }, data: { name: 'Cliente borrado', whatsapp: `borrado:${c.id}`, notes: '', consentAt: null } }),
  ]);
  return { erased: true };
}

// ─── Panel: servicios, horario, bloqueos ────────────────────────────────────

const serviceView = (s: { id: string; name: string; category: string; description: string; priceCop: number; durationMin: number; priceConfirmed: boolean; durationConfirmed: boolean; sortOrder: number; active: boolean }) =>
  ({ id: s.id, name: s.name, category: s.category, description: s.description, priceCop: s.priceCop, durationMin: s.durationMin, priceConfirmed: s.priceConfirmed, durationConfirmed: s.durationConfirmed, sortOrder: s.sortOrder, active: s.active });

export async function panelServices(ctx: PanelCtx) {
  const rows = await prisma.bookingService.findMany({ where: { businessId: ctx.businessId }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
  return rows.map(serviceView);
}

export async function panelCreateService(ctx: PanelCtx, input: { name: string; category: string; description: string; priceCop: number; durationMin: number; priceConfirmed: boolean; durationConfirmed: boolean; sortOrder?: number; active: boolean }) {
  requireOwner(ctx);
  const last = await prisma.bookingService.aggregate({ where: { businessId: ctx.businessId }, _max: { sortOrder: true } });
  const s = await prisma.bookingService.create({ data: { ...input, businessId: ctx.businessId, sortOrder: input.sortOrder ?? (last._max.sortOrder ?? 0) + 1 } });
  return serviceView(s);
}

export async function panelUpdateService(ctx: PanelCtx, id: string, patch: Partial<{ name: string; category: string; description: string; priceCop: number; durationMin: number; priceConfirmed: boolean; durationConfirmed: boolean; sortOrder: number; active: boolean }>) {
  requireOwner(ctx);
  const s = await prisma.bookingService.findFirst({ where: { id, businessId: ctx.businessId } });
  if (!s) throw new BookingError(404, 'NOT_FOUND', 'No encontramos ese servicio.');
  return serviceView(await prisma.bookingService.update({ where: { id: s.id }, data: patch }));
}

export async function panelHours(ctx: PanelCtx) {
  const rows = await prisma.bookingHours.findMany({ where: { businessId: ctx.businessId }, orderBy: [{ weekday: 'asc' }, { startMin: 'asc' }] });
  const pick = (r: { weekday: number; startMin: number; endMin: number }) => ({ weekday: r.weekday, startMin: r.startMin, endMin: r.endMin });
  const staff: Record<string, ReturnType<typeof pick>[]> = {};
  for (const r of rows) if (r.staffId) (staff[r.staffId] ??= []).push(pick(r));
  const b = await businessById(ctx.businessId);
  return { confirmed: b.hoursConfirmed, business: rows.filter((r) => !r.staffId).map(pick), staff };
}

export async function panelPutHours(ctx: PanelCtx, input: { staffId: string | null; hours: WeeklyRange[] }) {
  requireOwner(ctx);
  if (input.staffId && !(await prisma.bookingStaff.findFirst({ where: { id: input.staffId, businessId: ctx.businessId } }))) throw new BookingError(400, 'STAFF', 'No encontramos ese barbero.');
  await prisma.$transaction([
    prisma.bookingHours.deleteMany({ where: { businessId: ctx.businessId, staffId: input.staffId } }),
    prisma.bookingHours.createMany({ data: input.hours.map((h) => ({ businessId: ctx.businessId, staffId: input.staffId, weekday: h.weekday, startMin: h.startMin, endMin: h.endMin })) }),
  ]);
  return panelHours(ctx);
}

export async function panelExceptions(ctx: PanelCtx, from: string, to: string) {
  if (!isDay(from) || !isDay(to) || to < from) throw new BookingError(400, 'RANGE', 'Rango inválido.');
  const b = await businessById(ctx.businessId);
  const rows = await prisma.bookingException.findMany({
    where: {
      businessId: b.id, startsAt: { lt: zonedToUtc(addDays(to, 1), 0, b.timezone) }, endsAt: { gt: zonedToUtc(from, 0, b.timezone) },
      ...(ctx.role === 'barbero' ? { OR: [{ staffId: null }, { staffId: ctx.staffId ?? '' }] } : {}),
    },
    orderBy: { startsAt: 'asc' },
  });
  return rows.map((e) => ({ id: e.id, staffId: e.staffId, kind: e.kind, reason: e.reason, note: e.note, startsAt: e.startsAt.toISOString(), endsAt: e.endsAt.toISOString() }));
}

export async function panelCreateException(ctx: PanelCtx, input: { staffId: string | null; kind: 'cierre' | 'apertura'; reason: string; note: string; startsAt: string; endsAt: string }) {
  if (ctx.role === 'barbero' && input.staffId !== ctx.staffId) throw new BookingError(403, 'OWN_AGENDA', 'Solo puedes bloquear tu propia agenda.');
  if (input.staffId && !(await prisma.bookingStaff.findFirst({ where: { id: input.staffId, businessId: ctx.businessId } }))) throw new BookingError(400, 'STAFF', 'No encontramos ese barbero.');
  const startsAt = new Date(input.startsAt);
  const endsAt = new Date(input.endsAt);
  const id = await prisma.$transaction(async (tx) => {
    await lockBusiness(tx, ctx.businessId);
    if (input.kind === 'cierre') {
      const clashes = await tx.bookingAppointment.findMany({
        where: { businessId: ctx.businessId, demo: false, status: { in: BLOCKING_STATUSES }, startsAt: { lt: endsAt }, busyUntil: { gt: startsAt }, ...(input.staffId ? { staffId: input.staffId } : {}) },
        select: { id: true, startsAt: true, customerName: true, staffId: true },
        orderBy: { startsAt: 'asc' },
        take: 20,
      });
      if (clashes.length) {
        throw new BookingError(409, 'HAS_APPOINTMENTS', `Hay ${clashes.length} ${clashes.length === 1 ? 'cita' : 'citas'} en ese rango: muévelas o cancélalas primero.`, {
          appointments: clashes.map((c) => ({ id: c.id, startsAt: c.startsAt.toISOString(), customerName: c.customerName, staffId: c.staffId })),
        });
      }
    }
    const e = await tx.bookingException.create({ data: { businessId: ctx.businessId, staffId: input.staffId, kind: input.kind, reason: input.reason, note: input.note, startsAt, endsAt } });
    return e.id;
  }, TX);
  return { id };
}

export async function panelDeleteException(ctx: PanelCtx, id: string) {
  const e = await prisma.bookingException.findFirst({ where: { id, businessId: ctx.businessId } });
  if (!e) throw new BookingError(404, 'NOT_FOUND', 'Ese bloqueo ya no existe.');
  if (ctx.role === 'barbero' && e.staffId !== ctx.staffId) throw new BookingError(403, 'OWN_AGENDA', 'Solo puedes quitar bloqueos de tu agenda.');
  await prisma.bookingException.delete({ where: { id: e.id } });
  return { deleted: true };
}

export async function panelHolidays(ctx: PanelCtx, year: number) {
  const b = await businessById(ctx.businessId);
  const holidays = colombianHolidays(year);
  const closures = await prisma.bookingException.findMany({
    where: { businessId: b.id, staffId: null, kind: 'cierre', startsAt: { lt: zonedToUtc(`${year + 1}-01-01`, 0, b.timezone) }, endsAt: { gt: zonedToUtc(`${year}-01-01`, 0, b.timezone) } },
  });
  return holidays.map((h) => {
    const start = zonedToUtc(h.date, 0, b.timezone).getTime();
    const end = zonedToUtc(addDays(h.date, 1), 0, b.timezone).getTime();
    const match = closures.find((c) => c.startsAt.getTime() <= start && c.endsAt.getTime() >= end);
    return { ...h, exceptionId: match?.id ?? null };
  });
}

// ─── Panel: equipo y consentimiento ─────────────────────────────────────────

export async function panelStaff(ctx: PanelCtx) {
  requireOwner(ctx);
  const rows = await prisma.bookingStaff.findMany({
    where: { businessId: ctx.businessId },
    include: { services: { select: { serviceId: true } }, files: { where: { kind: 'foto_equipo' }, select: { id: true }, take: 1 }, members: { select: { id: true, userId: true, role: true } } },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  });
  return rows.map((s) => ({
    id: s.id, displayName: s.displayName, role: s.role, tagline: s.tagline, bookable: s.bookable, active: s.active, sortOrder: s.sortOrder,
    consent: s.consent, consentAt: s.consentAt?.toISOString() ?? null, consentNote: s.consentNote,
    serviceIds: s.services.map((x) => x.serviceId), photoId: s.files[0]?.id ?? null, members: s.members.length,
  }));
}

async function setStaffServices(tx: Tx, staffId: string, businessId: string, serviceIds: string[]) {
  const valid = await tx.bookingService.findMany({ where: { businessId, id: { in: serviceIds } }, select: { id: true } });
  if (valid.length !== new Set(serviceIds).size) throw new BookingError(400, 'SERVICES', 'Uno de los servicios no existe.');
  await tx.bookingStaffService.deleteMany({ where: { staffId } });
  if (valid.length) await tx.bookingStaffService.createMany({ data: valid.map((s) => ({ staffId, serviceId: s.id })) });
}

export async function panelCreateStaff(ctx: PanelCtx, input: { displayName: string; role: 'barbero' | 'recepcion'; tagline: string; bookable?: boolean; active: boolean; sortOrder?: number; serviceIds?: string[] }) {
  requireOwner(ctx);
  await prisma.$transaction(async (tx) => {
    const last = await tx.bookingStaff.aggregate({ where: { businessId: ctx.businessId }, _max: { sortOrder: true } });
    const s = await tx.bookingStaff.create({
      data: {
        businessId: ctx.businessId, displayName: input.displayName, role: input.role, tagline: input.tagline,
        bookable: input.bookable ?? input.role === 'barbero', active: input.active, sortOrder: input.sortOrder ?? (last._max.sortOrder ?? 0) + 1,
      },
    });
    if (input.serviceIds?.length) await setStaffServices(tx, s.id, ctx.businessId, input.serviceIds);
  }, TX);
  return panelStaff(ctx);
}

export async function panelUpdateStaff(ctx: PanelCtx, id: string, patch: { displayName?: string; role?: 'barbero' | 'recepcion'; tagline?: string; bookable?: boolean; active?: boolean; sortOrder?: number; serviceIds?: string[] }) {
  requireOwner(ctx);
  const s = await prisma.bookingStaff.findFirst({ where: { id, businessId: ctx.businessId } });
  if (!s) throw new BookingError(404, 'NOT_FOUND', 'No encontramos a esa persona.');
  const { serviceIds, ...data } = patch;
  await prisma.$transaction(async (tx) => {
    if (Object.keys(data).length) await tx.bookingStaff.update({ where: { id: s.id }, data });
    if (serviceIds) await setStaffServices(tx, s.id, ctx.businessId, serviceIds);
  }, TX);
  return panelStaff(ctx);
}

/** Sin permiso no hay foto: retirar el consentimiento borra la foto. */
export async function panelSetConsent(ctx: PanelCtx, id: string, input: { consent: boolean; note: string }, now = new Date()) {
  requireOwner(ctx);
  const s = await prisma.bookingStaff.findFirst({ where: { id, businessId: ctx.businessId } });
  if (!s) throw new BookingError(404, 'NOT_FOUND', 'No encontramos a esa persona.');
  await prisma.$transaction([
    prisma.bookingStaff.update({ where: { id: s.id }, data: input.consent ? { consent: true, consentAt: now, consentNote: input.note } : { consent: false, consentAt: null, consentNote: '' } }),
    ...(input.consent ? [] : [prisma.bookingFile.deleteMany({ where: { staffId: s.id, kind: 'foto_equipo' } })]),
  ]);
  return panelStaff(ctx);
}

export async function panelSetStaffPhoto(ctx: PanelCtx, id: string, dataUrl: string) {
  requireOwner(ctx);
  const s = await prisma.bookingStaff.findFirst({ where: { id, businessId: ctx.businessId } });
  if (!s) throw new BookingError(404, 'NOT_FOUND', 'No encontramos a esa persona.');
  if (!s.consent) throw new BookingError(409, 'NO_CONSENT', 'Primero registra su permiso para salir en la página.');
  const image = decodeImageDataUrl(dataUrl);
  if (!image) throw new BookingError(400, 'PHOTO', 'La foto debe ser JPG, PNG o WebP de máximo 2 MB.');
  await prisma.$transaction([
    prisma.bookingFile.deleteMany({ where: { staffId: s.id, kind: 'foto_equipo' } }),
    prisma.bookingFile.create({ data: { businessId: ctx.businessId, staffId: s.id, kind: 'foto_equipo', mime: image.mime, size: image.bytes.length, bytes: image.bytes } }),
  ]);
  return panelStaff(ctx);
}

export async function panelDeleteStaffPhoto(ctx: PanelCtx, id: string) {
  requireOwner(ctx);
  await prisma.bookingFile.deleteMany({ where: { staffId: id, businessId: ctx.businessId, kind: 'foto_equipo' } });
  return panelStaff(ctx);
}

// ─── Panel: ajustes, reservas abiertas, miembros ────────────────────────────

const settingsView = (b: BookingBusiness) => ({
  slug: b.slug, name: b.name, timezone: b.timezone, phone: b.phone, whatsappUrl: b.whatsappUrl, address: b.address, area: b.area, city: b.city,
  instagram: b.instagram, tiktok: b.tiktok, siteUrl: b.siteUrl, slotStepMin: b.slotStepMin, minLeadMin: b.minLeadMin, maxAdvanceDays: b.maxAdvanceDays,
  cancelCutoffMin: b.cancelCutoffMin, maxActivePerPhone: b.maxActivePerPhone, bufferMin: b.bufferMin, hoursConfirmed: b.hoursConfirmed,
  rulesConfirmed: b.rulesConfirmed, bookingsOpen: b.bookingsOpen, demoCode: b.demoCode, privacyOwner: b.privacyOwner, privacyContact: b.privacyContact,
});

export async function panelSettings(ctx: PanelCtx) {
  requireOwner(ctx);
  return settingsView(await businessById(ctx.businessId));
}

export async function panelUpdateSettings(ctx: PanelCtx, patch: Partial<Omit<ReturnType<typeof settingsView>, 'slug' | 'timezone' | 'siteUrl' | 'bookingsOpen' | 'demoCode'>>) {
  requireOwner(ctx);
  const data: Prisma.BookingBusinessUpdateInput = { ...patch };
  if (patch.phone !== undefined && patch.phone !== '') {
    const phone = normalizeWhatsapp(patch.phone);
    if (!phone) throw new BookingError(400, 'PHONE', 'Escribe un celular colombiano de 10 dígitos.');
    data.phone = phone;
  }
  return settingsView(await prisma.bookingBusiness.update({ where: { id: ctx.businessId }, data }));
}

export async function panelSetBookingsOpen(ctx: PanelCtx, open: boolean, now = new Date()) {
  requireOwner(ctx);
  const b = await prisma.bookingBusiness.update({ where: { id: ctx.businessId }, data: { bookingsOpen: open } });
  const demoUpcoming = await prisma.bookingAppointment.count({ where: { businessId: b.id, demo: true, status: { in: BLOCKING_STATUSES }, startsAt: { gt: now } } });
  return { ...settingsView(b), demoUpcoming };
}

export async function panelRegenerateDemoCode(ctx: PanelCtx) {
  requireOwner(ctx);
  return settingsView(await prisma.bookingBusiness.update({ where: { id: ctx.businessId }, data: { demoCode: newDemoCode() } }));
}

export async function panelMembers(ctx: PanelCtx) {
  requireOwner(ctx);
  const members = await prisma.bookingMember.findMany({ where: { businessId: ctx.businessId }, orderBy: { createdAt: 'asc' } });
  const users = await prisma.user.findMany({ where: { id: { in: members.map((m) => m.userId) } }, select: { id: true, username: true, email: true, displayName: true } });
  const owners = panelOwnerIds();
  return members.map((m) => {
    const u = users.find((x) => x.id === m.userId);
    return {
      id: m.id, role: m.role, staffId: m.staffId, self: m.userId === ctx.userId,
      username: u?.username ?? null, displayName: u?.displayName ?? null, email: u?.email ?? null,
      canEnter: memberAllowed(m), needsSupport: m.role === 'dueno' && !owners.includes(m.userId),
    };
  });
}

export async function panelAddMember(ctx: PanelCtx, input: { who: string; role: PanelRole; staffId?: string | null }) {
  requireOwner(ctx);
  const who = input.who.trim().replace(/^@/, '');
  const user = await prisma.user.findFirst({
    where: who.includes('@') ? { email: { equals: who, mode: 'insensitive' } } : { username: { equals: who, mode: 'insensitive' } },
    select: { id: true },
  });
  if (!user) throw new BookingError(404, 'NO_USER', 'No encontramos esa cuenta de NoutLife. Pídele que entre una vez a noutlife.site con Google y te dé su @usuario.');
  if (input.role === 'barbero') {
    if (!input.staffId) throw new BookingError(400, 'STAFF', 'Elige de quién es esta agenda.');
    const staff = await prisma.bookingStaff.findFirst({ where: { id: input.staffId, businessId: ctx.businessId } });
    if (!staff) throw new BookingError(400, 'STAFF', 'No encontramos a esa persona en el equipo.');
  }
  const exists = await prisma.bookingMember.findUnique({ where: { businessId_userId: { businessId: ctx.businessId, userId: user.id } } });
  if (exists) throw new BookingError(409, 'MEMBER_EXISTS', 'Esa cuenta ya tiene acceso al panel.');
  await prisma.bookingMember.create({ data: { businessId: ctx.businessId, userId: user.id, role: input.role, staffId: input.role === 'barbero' ? input.staffId ?? null : null } });
  return panelMembers(ctx);
}

export async function panelRemoveMember(ctx: PanelCtx, memberId: string) {
  requireOwner(ctx);
  const m = await prisma.bookingMember.findFirst({ where: { id: memberId, businessId: ctx.businessId } });
  if (!m) throw new BookingError(404, 'NOT_FOUND', 'Ese acceso ya no existe.');
  if (m.userId === ctx.userId) throw new BookingError(409, 'SELF', 'No puedes quitarte tu propio acceso.');
  await prisma.bookingMember.delete({ where: { id: m.id } });
  return panelMembers(ctx);
}

// ─── Panel: números y CSV ───────────────────────────────────────────────────

export async function panelStats(ctx: PanelCtx, from: string, to: string) {
  requireOwner(ctx);
  if (!isDay(from) || !isDay(to) || to < from) throw new BookingError(400, 'RANGE', 'Rango inválido.');
  if (Date.parse(to) - Date.parse(from) > 366 * DAY_MS) throw new BookingError(400, 'RANGE', 'Máximo un año.');
  const b = await businessById(ctx.businessId);
  const start = zonedToUtc(from, 0, b.timezone);
  const end = zonedToUtc(addDays(to, 1), 0, b.timezone);
  const [appointments, staff, hours, exceptions] = await Promise.all([
    prisma.bookingAppointment.findMany({ where: { businessId: b.id, demo: false, startsAt: { gte: start, lt: end } }, include: { services: true } }),
    prisma.bookingStaff.findMany({ where: { businessId: b.id, active: true, bookable: true }, include: { hours: true, services: { select: { serviceId: true } } } }),
    prisma.bookingHours.findMany({ where: { businessId: b.id, staffId: null } }),
    prisma.bookingException.findMany({ where: { businessId: b.id, startsAt: { lt: end }, endsAt: { gt: start } } }),
  ]);
  const byStatus = (s: string) => appointments.filter((a) => a.status === s);
  const attended = byStatus('atendida');
  const noShow = byStatus('no_llego');
  const businessHours = hours.map(({ weekday, startMin, endMin }) => ({ weekday, startMin, endMin }));
  const windows = exceptions.map((e): ExceptionWindow => ({ staffId: e.staffId, kind: e.kind as ExceptionWindow['kind'], startsAt: e.startsAt, endsAt: e.endsAt }));
  let availableMin = 0;
  for (let day = from; day <= to; day = addDays(day, 1)) {
    for (const s of staff) availableMin += workIntervals(day, b.timezone, businessHours, scheduleOf(s), windows).reduce((n, [x, y]) => n + (y - x) / 60_000, 0);
  }
  const bookedMin = appointments.filter((a) => BLOCKING_STATUSES.includes(a.status as AppointmentStatus)).reduce((n, a) => n + a.totalDurationMin, 0);
  const serviceCounts = new Map<string, number>();
  for (const a of appointments.filter((x) => x.status !== 'cancelada')) for (const s of a.services) serviceCounts.set(s.name, (serviceCounts.get(s.name) ?? 0) + 1);
  return {
    from, to,
    appointments: appointments.length,
    byStatus: Object.fromEntries((['confirmada', 'en_silla', 'atendida', 'no_llego', 'cancelada'] as const).map((s) => [s, byStatus(s).length])),
    estimatedRevenueCop: attended.reduce((n, a) => n + a.totalPriceCop, 0),
    scheduledValueCop: appointments.filter((a) => a.status === 'confirmada' || a.status === 'en_silla').reduce((n, a) => n + a.totalPriceCop, 0),
    occupancy: availableMin ? Math.min(1, bookedMin / availableMin) : null,
    bookedMinutes: bookedMin,
    availableMinutes: Math.round(availableMin),
    noShowRate: attended.length + noShow.length ? noShow.length / (attended.length + noShow.length) : null,
    topServices: [...serviceCounts.entries()].sort((x, y) => y[1] - x[1]).slice(0, 6).map(([name, count]) => ({ name, count })),
    perStaff: staff.map((s) => {
      const mine = appointments.filter((a) => a.staffId === s.id);
      return { staffId: s.id, name: s.displayName, appointments: mine.length, attended: mine.filter((a) => a.status === 'atendida').length, estimatedRevenueCop: mine.filter((a) => a.status === 'atendida').reduce((n, a) => n + a.totalPriceCop, 0) };
    }),
  };
}

export async function panelExportCsv(ctx: PanelCtx, from: string, to: string): Promise<string> {
  requireOwner(ctx);
  if (!isDay(from) || !isDay(to) || to < from) throw new BookingError(400, 'RANGE', 'Rango inválido.');
  const b = await businessById(ctx.businessId);
  const rows = await prisma.bookingAppointment.findMany({
    where: { businessId: b.id, demo: false, startsAt: { gte: zonedToUtc(from, 0, b.timezone), lt: zonedToUtc(addDays(to, 1), 0, b.timezone) } },
    include: { services: { orderBy: { sortOrder: 'asc' } }, staff: true, customer: true },
    orderBy: { startsAt: 'asc' },
  });
  const time = new Intl.DateTimeFormat('es-CO', { timeZone: b.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return toCsv([
    ['Fecha', 'Hora', 'Barbero', 'Cliente', 'WhatsApp', 'Servicios', 'Duración (min)', 'Precio estimado (COP)', 'Estado', 'Origen', 'Código', 'Nota'],
    ...rows.map((a) => [
      localDay(a.startsAt, b.timezone), time.format(a.startsAt), a.staff.displayName, a.customerName,
      a.customer.whatsapp.startsWith('borrado:') ? '' : a.customer.whatsapp, a.services.map((s) => s.name).join(' + '),
      a.totalDurationMin, a.totalPriceCop, STATUS_LABEL[a.status as AppointmentStatus] ?? a.status,
      a.source === 'web' ? 'Página' : a.source === 'sin_cita' ? 'Sin cita' : 'Panel', a.code, a.note,
    ]),
  ]);
}
