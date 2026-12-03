import { z } from 'zod';
import { APPOINTMENT_STATUSES } from '../lib/booking';

// Agenda (módulo booking). Todo cuerpo es estricto: un campo de más se rechaza.

const id = z.string().trim().min(1).max(40);
const isoDateTime = z.string().datetime({ offset: true });
const text = (max: number) => z.string().trim().max(max);
const photo = z.string().max(2_900_000).regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/, 'La foto debe ser JPG, PNG o WebP.');

// ─── Público ────────────────────────────────────────────────────────────────

export const createAppointmentSchema = z.object({
  services: z.array(id).min(1).max(6),
  staffId: id,
  start: isoDateTime,
  name: z.string().trim().min(2, 'Escribe tu nombre.').max(60),
  whatsapp: z.string().trim().min(7).max(20),
  note: text(280).optional().default(''),
  consent: z.literal(true, { errorMap: () => ({ message: 'Para reservar, acepta el tratamiento de tus datos.' }) }),
  /** Campo trampa: las personas no lo ven y llega vacío. */
  website: z.string().max(200).optional().default(''),
  elapsedMs: z.number().int().min(0).max(86_400_000),
  idempotencyKey: z.string().uuid(),
  demoCode: text(32).optional(),
}).strict();

export const rescheduleSchema = z.object({ start: isoDateTime }).strict();
export const cancelSchema = z.object({ reason: text(200).optional().default('') }).strict();
export const photoSchema = z.object({ photo }).strict();

// ─── Entrada al panel ───────────────────────────────────────────────────────

export const handoffSchema = z.object({ business: z.string().regex(/^[a-z0-9-]{2,60}$/) }).strict();
export const sessionSchema = z.object({ token: z.string().min(20).max(2000) }).strict();

// ─── Panel ──────────────────────────────────────────────────────────────────

export const panelCreateSchema = z.object({
  customerId: id.optional(),
  customer: z.object({ name: z.string().trim().min(2).max(60), whatsapp: z.string().trim().min(7).max(20) }).strict().optional(),
  services: z.array(id).min(1).max(6),
  staffId: id,
  start: z.union([isoDateTime, z.literal('now')]),
  note: text(280).optional().default(''),
}).strict().refine((v) => Boolean(v.customerId) !== Boolean(v.customer), { message: 'Elige un cliente o escribe uno nuevo.', path: ['customer'] });

export const panelPatchSchema = z.object({
  start: isoDateTime.optional(),
  staffId: id.optional(),
  services: z.array(id).min(1).max(6).optional(),
  note: text(280).optional(),
}).strict().refine((v) => Object.keys(v).length > 0, { message: 'No hay cambios.' });

export const transitionSchema = z.object({
  to: z.enum(APPOINTMENT_STATUSES),
  reason: text(200).optional().default(''),
}).strict();

export const customerPatchSchema = z.object({
  name: z.string().trim().min(2).max(60).optional(),
  notes: text(1000).optional(),
}).strict().refine((v) => Object.keys(v).length > 0, { message: 'No hay cambios.' });

const money = z.number().int().min(0).max(10_000_000);
const duration = z.number().int().min(5).max(600).refine((n) => n % 5 === 0, 'La duración va de 5 en 5 minutos.');

export const serviceSchema = z.object({
  name: z.string().trim().min(2).max(60),
  category: text(30).optional().default(''),
  description: text(200).optional().default(''),
  priceCop: money,
  durationMin: duration,
  priceConfirmed: z.boolean().optional().default(false),
  durationConfirmed: z.boolean().optional().default(false),
  sortOrder: z.number().int().min(0).max(999).optional(),
  active: z.boolean().optional().default(true),
}).strict();

export const servicePatchSchema = z.object({
  name: z.string().trim().min(2).max(60).optional(),
  category: text(30).optional(),
  description: text(200).optional(),
  priceCop: money.optional(),
  durationMin: duration.optional(),
  priceConfirmed: z.boolean().optional(),
  durationConfirmed: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(999).optional(),
  active: z.boolean().optional(),
}).strict().refine((v) => Object.keys(v).length > 0, { message: 'No hay cambios.' });

const range = z.object({
  weekday: z.number().int().min(0).max(6),
  startMin: z.number().int().min(0).max(1435),
  endMin: z.number().int().min(5).max(1440),
}).strict().refine((r) => r.startMin < r.endMin, { message: 'La hora de cierre va después de la de apertura.' });

export const hoursSchema = z.object({
  staffId: id.nullable(),
  hours: z.array(range).max(28),
}).strict().refine((v) => {
  for (let d = 0; d <= 6; d++) {
    const day = v.hours.filter((r) => r.weekday === d).sort((a, b) => a.startMin - b.startMin);
    for (let i = 1; i < day.length; i++) if (day[i].startMin < day[i - 1].endMin) return false;
  }
  return true;
}, { message: 'Dos franjas del mismo día se cruzan.' });

export const exceptionSchema = z.object({
  staffId: id.nullable(),
  kind: z.enum(['cierre', 'apertura']),
  reason: z.enum(['festivo', 'vacaciones', 'dia_libre', 'bloqueo', 'otro']).default('bloqueo'),
  note: text(120).optional().default(''),
  startsAt: isoDateTime,
  endsAt: isoDateTime,
}).strict().refine((v) => Date.parse(v.endsAt) > Date.parse(v.startsAt), { message: 'El fin va después del inicio.' })
  .refine((v) => Date.parse(v.endsAt) - Date.parse(v.startsAt) <= 120 * 86_400_000, { message: 'Máximo 120 días por bloqueo.' });

export const staffSchema = z.object({
  displayName: z.string().trim().min(1).max(40),
  role: z.enum(['barbero', 'recepcion']).default('barbero'),
  tagline: text(80).optional().default(''),
  bookable: z.boolean().optional(),
  active: z.boolean().optional().default(true),
  sortOrder: z.number().int().min(0).max(999).optional(),
  serviceIds: z.array(id).max(60).optional(),
}).strict();

export const staffPatchSchema = z.object({
  displayName: z.string().trim().min(1).max(40).optional(),
  role: z.enum(['barbero', 'recepcion']).optional(),
  tagline: text(80).optional(),
  bookable: z.boolean().optional(),
  active: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(999).optional(),
  serviceIds: z.array(id).max(60).optional(),
}).strict().refine((v) => Object.keys(v).length > 0, { message: 'No hay cambios.' });

export const consentSchema = z.object({
  consent: z.boolean(),
  note: text(200).optional().default(''),
}).strict().refine((v) => !v.consent || v.note.length >= 3, { message: 'Anota cómo y cuándo dio su permiso.', path: ['note'] });

export const settingsSchema = z.object({
  name: z.string().trim().min(2).max(60).optional(),
  phone: text(20).optional(),
  whatsappUrl: z.string().trim().max(200).regex(/^(https:\/\/(wa\.me|api\.whatsapp\.com)\/\S*)?$/, 'Pega un enlace de wa.me.').optional(),
  address: text(120).optional(),
  area: text(60).optional(),
  city: text(60).optional(),
  instagram: z.string().trim().max(40).regex(/^[A-Za-z0-9._]*$/, 'Solo el usuario, sin @.').optional(),
  tiktok: z.string().trim().max(40).regex(/^[A-Za-z0-9._]*$/, 'Solo el usuario, sin @.').optional(),
  slotStepMin: z.union([z.literal(5), z.literal(10), z.literal(15), z.literal(20), z.literal(30), z.literal(60)]).optional(),
  minLeadMin: z.number().int().min(0).max(10_080).optional(),
  maxAdvanceDays: z.number().int().min(1).max(365).optional(),
  cancelCutoffMin: z.number().int().min(0).max(10_080).optional(),
  maxActivePerPhone: z.number().int().min(1).max(20).optional(),
  bufferMin: z.number().int().min(0).max(120).optional(),
  hoursConfirmed: z.boolean().optional(),
  rulesConfirmed: z.boolean().optional(),
  privacyOwner: text(120).optional(),
  privacyContact: text(120).optional(),
}).strict().refine((v) => Object.keys(v).length > 0, { message: 'No hay cambios.' });

export const bookingsOpenSchema = z.object({ open: z.boolean() }).strict();

export const memberSchema = z.object({
  who: z.string().trim().min(2).max(120),
  role: z.enum(['barbero', 'dueno']).default('barbero'),
  staffId: id.nullable().optional(),
}).strict();
