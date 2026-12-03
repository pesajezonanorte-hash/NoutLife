import { Router, type NextFunction, type Request, type Response } from 'express';
import { requireAuth, type AuthRequest } from '../middleware/auth.middleware';
import { validate } from '../middleware/validate.middleware';
import { buildLimiter, clientIp } from '../middleware/rate-limit.middleware';
import * as booking from '../services/booking.service';
import { BookingError } from '../services/booking.service';
import {
  bookingsOpenSchema, cancelSchema, consentSchema, createAppointmentSchema, customerPatchSchema, exceptionSchema, handoffSchema, hoursSchema,
  memberSchema, panelCreateSchema, panelPatchSchema, photoSchema, rescheduleSchema, serviceSchema, servicePatchSchema, sessionSchema,
  settingsSchema, staffPatchSchema, staffSchema, transitionSchema,
} from '../schemas/booking.schemas';

// Agenda (módulo booking). Lo público lo usa el sitio de cada negocio a través de su propio
// dominio (reescritura de Vercel); el panel entra con un token propio pedido desde una sesión
// de NoutLife. Ninguna respuesta pública lleva datos de otros clientes.
const router = Router();

const sendError = (res: Response, next: NextFunction) => (err: unknown) => {
  if (err instanceof BookingError) { res.status(err.status).json({ error: err.message, code: err.code, ...(err.extra ?? {}) }); return; }
  next(err);
};

const handle = (fn: (req: Request, res: Response) => Promise<unknown> | unknown) => (req: Request, res: Response, next: NextFunction) => {
  res.setHeader('Cache-Control', 'no-store');
  Promise.resolve()
    .then(() => fn(req, res))
    .then((data) => { if (!res.headersSent) res.json(data); }, sendError(res, next));
};

const sendFile = (res: Response, file: { mime: string; bytes: Uint8Array }, name: string) => {
  res.setHeader('Content-Type', file.mime);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `inline; filename="${name}"`);
  res.send(Buffer.from(file.bytes));
};

const limit = (name: string, max: number, windowMs = 10 * 60_000) => buildLimiter({ windowMs, max, key: (r) => `booking-${name}:${clientIp(r)}` });
const readLimit = limit('read', 240, 60_000);

const slug = (req: Request) => {
  const s = String(req.params.slug ?? '');
  if (!/^[a-z0-9-]{2,60}$/.test(s)) throw new BookingError(404, 'NOT_FOUND', 'No encontramos ese negocio.');
  return s;
};
const param = (req: Request, name: string) => String(req.params[name]);
const str = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : undefined);
const ids = (value: unknown) => (str(value) ?? '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 6);
const num = (value: unknown) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : undefined);
const bearer = (req: Request) => {
  const header = req.headers.authorization ?? '';
  return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
};

// ─── Público ────────────────────────────────────────────────────────────────

router.get('/b/:slug', readLimit, handle((req) => booking.publicProfile(slug(req))));
router.get('/b/:slug/status', readLimit, handle((req) => booking.publicStatus(slug(req))));
router.get('/b/:slug/availability', readLimit, handle((req) => booking.publicAvailability(slug(req), {
  services: ids(req.query.services), staffId: str(req.query.staff) ?? 'any', from: str(req.query.from), days: num(req.query.days),
})));
router.get('/b/:slug/staff/:id/photo', readLimit, (req, res, next) => {
  Promise.resolve().then(() => booking.publicStaffPhoto(slug(req), param(req, 'id'))).then((file) => sendFile(res, file, 'equipo'), sendError(res, next));
});
router.post('/b/:slug/appointments', limit('create', 12), validate(createAppointmentSchema), handle(async (req, res) => {
  const result = await booking.createAppointment(slug(req), req.body, clientIp(req));
  res.status(result.replay ? 200 : 201);
  return result;
}));

// ─── Cambiar o cancelar con el enlace privado (token en Authorization) ─────

const manage = Router();
manage.use(limit('manage', 120));
manage.get('/', handle((req) => booking.getManaged(bearer(req))));
manage.get('/availability', handle((req) => booking.managedAvailability(bearer(req), { from: str(req.query.from), days: num(req.query.days) })));
manage.post('/reschedule', validate(rescheduleSchema), handle((req) => booking.rescheduleManaged(bearer(req), req.body.start)));
manage.post('/cancel', validate(cancelSchema), handle((req) => booking.cancelManaged(bearer(req), req.body.reason)));
manage.post('/photo', limit('photo', 10), validate(photoSchema), handle((req) => booking.setManagedPhoto(bearer(req), req.body.photo)));
manage.delete('/photo', handle((req) => booking.deleteManagedPhoto(bearer(req))));
router.use('/manage', manage);

// ─── Entrada al panel ───────────────────────────────────────────────────────

router.post('/panel/handoff', requireAuth, limit('handoff', 20, 60_000), validate(handoffSchema), handle((req) => booking.createHandoff((req as AuthRequest).userId!, req.body.business)));
router.post('/panel/session', limit('session', 20, 60_000), validate(sessionSchema), handle((req) => booking.exchangeHandoff(req.body.token)));

// ─── Panel ──────────────────────────────────────────────────────────────────

interface PanelRequest extends Request { panel?: booking.PanelCtx }

function requirePanel(req: PanelRequest, res: Response, next: NextFunction): void {
  booking.panelContext(bearer(req)).then((ctx) => { req.panel = ctx; next(); }, sendError(res, next));
}

const panel = Router();
panel.use(requirePanel, buildLimiter({ windowMs: 60_000, max: 600, key: (r) => `booking-panel:${(r as PanelRequest).panel?.userId ?? clientIp(r)}` }));
const ctx = (req: Request) => (req as PanelRequest).panel!;

panel.get('/me', handle((req) => booking.panelMe(ctx(req))));
panel.get('/day', handle((req) => booking.panelDay(ctx(req), str(req.query.date) ?? '')));
panel.get('/range', handle((req) => booking.panelRange(ctx(req), str(req.query.from) ?? '', str(req.query.to) ?? '')));
panel.get('/availability', handle((req) => booking.panelAvailability(ctx(req), {
  services: ids(req.query.services), staffId: str(req.query.staff) ?? 'any', from: str(req.query.from), days: num(req.query.days), excludeId: str(req.query.exclude),
})));
panel.post('/appointments', validate(panelCreateSchema), handle(async (req, res) => {
  const result = await booking.panelCreate(ctx(req), req.body);
  res.status(201);
  return result;
}));
panel.get('/appointments/:id', handle((req) => booking.panelAppointment(ctx(req), param(req, 'id'))));
panel.patch('/appointments/:id', validate(panelPatchSchema), handle((req) => booking.panelUpdate(ctx(req), param(req, 'id'), req.body)));
panel.post('/appointments/:id/status', validate(transitionSchema), handle((req) => booking.panelTransition(ctx(req), param(req, 'id'), req.body.to, req.body.reason)));
panel.post('/appointments/:id/reminder', handle((req) => booking.panelReminder(ctx(req), param(req, 'id'))));
panel.delete('/demo', handle((req) => booking.panelDeleteDemo(ctx(req))));
panel.delete('/demo/:id', handle((req) => booking.panelDeleteDemo(ctx(req), param(req, 'id'))));
panel.get('/files/:id', (req, res, next) => {
  booking.panelFile(ctx(req), param(req, 'id')).then((file) => sendFile(res, file, `foto-${file.id}`), sendError(res, next));
});

panel.get('/customers', handle((req) => booking.panelCustomers(ctx(req), str(req.query.q))));
panel.get('/customers/:id', handle((req) => booking.panelCustomer(ctx(req), param(req, 'id'))));
panel.patch('/customers/:id', validate(customerPatchSchema), handle((req) => booking.panelUpdateCustomer(ctx(req), param(req, 'id'), req.body)));
panel.delete('/customers/:id/data', handle((req) => booking.panelEraseCustomer(ctx(req), param(req, 'id'))));

panel.get('/services', handle((req) => booking.panelServices(ctx(req))));
panel.post('/services', validate(serviceSchema), handle((req) => booking.panelCreateService(ctx(req), req.body)));
panel.patch('/services/:id', validate(servicePatchSchema), handle((req) => booking.panelUpdateService(ctx(req), param(req, 'id'), req.body)));

panel.get('/hours', handle((req) => booking.panelHours(ctx(req))));
panel.put('/hours', validate(hoursSchema), handle((req) => booking.panelPutHours(ctx(req), req.body)));

panel.get('/exceptions', handle((req) => booking.panelExceptions(ctx(req), str(req.query.from) ?? '', str(req.query.to) ?? '')));
panel.post('/exceptions', validate(exceptionSchema), handle(async (req, res) => {
  const result = await booking.panelCreateException(ctx(req), req.body);
  res.status(201);
  return result;
}));
panel.delete('/exceptions/:id', handle((req) => booking.panelDeleteException(ctx(req), param(req, 'id'))));
panel.get('/holidays', handle((req) => booking.panelHolidays(ctx(req), Math.min(Math.max(num(req.query.year) ?? new Date().getFullYear(), 2020), 2100))));

panel.get('/staff', handle((req) => booking.panelStaff(ctx(req))));
panel.post('/staff', validate(staffSchema), handle((req) => booking.panelCreateStaff(ctx(req), req.body)));
panel.patch('/staff/:id', validate(staffPatchSchema), handle((req) => booking.panelUpdateStaff(ctx(req), param(req, 'id'), req.body)));
panel.put('/staff/:id/consent', validate(consentSchema), handle((req) => booking.panelSetConsent(ctx(req), param(req, 'id'), req.body)));
panel.put('/staff/:id/photo', validate(photoSchema), handle((req) => booking.panelSetStaffPhoto(ctx(req), param(req, 'id'), req.body.photo)));
panel.delete('/staff/:id/photo', handle((req) => booking.panelDeleteStaffPhoto(ctx(req), param(req, 'id'))));

panel.get('/settings', handle((req) => booking.panelSettings(ctx(req))));
panel.patch('/settings', validate(settingsSchema), handle((req) => booking.panelUpdateSettings(ctx(req), req.body)));
panel.put('/settings/bookings-open', validate(bookingsOpenSchema), handle((req) => booking.panelSetBookingsOpen(ctx(req), req.body.open)));
panel.post('/settings/demo-code', handle((req) => booking.panelRegenerateDemoCode(ctx(req))));

panel.get('/members', handle((req) => booking.panelMembers(ctx(req))));
panel.post('/members', validate(memberSchema), handle((req) => booking.panelAddMember(ctx(req), req.body)));
panel.delete('/members/:id', handle((req) => booking.panelRemoveMember(ctx(req), param(req, 'id'))));

panel.get('/stats', handle((req) => booking.panelStats(ctx(req), str(req.query.from) ?? '', str(req.query.to) ?? '')));
panel.get('/export.csv', (req, res, next) => {
  const from = str(req.query.from) ?? '';
  const to = str(req.query.to) ?? '';
  booking.panelExportCsv(ctx(req), from, to).then((csv) => {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Disposition', `attachment; filename="citas-${from}-a-${to}.csv"`);
    res.send(csv);
  }, sendError(res, next));
});

router.use('/panel', panel);

export default router;
