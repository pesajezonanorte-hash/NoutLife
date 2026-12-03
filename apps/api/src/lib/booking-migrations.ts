/**
 * Espejo idempotente de prisma/migrations/20261203120000_booking: tablas de la agenda (módulo
 * booking), reglas que Prisma no expresa, las dos restricciones de exclusión y RLS. migrate-db.ts lo
 * corre en cada build, así que cada sentencia puede repetirse sin cambiar nada.
 */

/** Activa btree_gist (en el esquema `extensions` si existe, como en Supabase). Necesaria para la exclusión por barbero. */
const BTREE_GIST = `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'btree_gist') THEN IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'extensions') THEN CREATE EXTENSION btree_gist WITH SCHEMA extensions; ELSE CREATE EXTENSION btree_gist; END IF; END IF; END $$`;

const check = (table: string, name: string, expr: string) =>
  `DO $$ BEGIN ALTER TABLE "${table}" ADD CONSTRAINT "${name}" CHECK (${expr}); EXCEPTION WHEN duplicate_object THEN NULL; END $$`;

/**
 * Cero dobles reservas: dos citas activas del mismo barbero no pueden cruzarse en [inicio, fin + limpieza).
 * Las de demostración van en su propio carril: se cruzan entre ellas, nunca con las reales.
 */
const exclusion = (name: string, demo: boolean) =>
  `DO $$ BEGIN ALTER TABLE "booking_appointments" ADD CONSTRAINT "${name}" EXCLUDE USING gist ("staffId" WITH =, tsrange("startsAt", "busyUntil", '[)') WITH &&) WHERE ("status" IN ('confirmada', 'en_silla', 'atendida') AND "demo" = ${demo}); EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL; END $$`;

export const BOOKING_TABLES = [
  'booking_businesses', 'booking_staff', 'booking_services', 'booking_staff_services', 'booking_hours', 'booking_exceptions',
  'booking_customers', 'booking_appointments', 'booking_appointment_services', 'booking_appointment_events', 'booking_files', 'booking_members',
] as const;

export const BOOKING_SQL: string[] = [
  BTREE_GIST,
  `CREATE TABLE IF NOT EXISTS "booking_businesses" ("id" TEXT NOT NULL, "slug" TEXT NOT NULL, "name" TEXT NOT NULL, "timezone" TEXT NOT NULL DEFAULT 'America/Bogota', "currency" TEXT NOT NULL DEFAULT 'COP', "codePrefix" TEXT NOT NULL DEFAULT 'CT', "phone" TEXT NOT NULL DEFAULT '', "whatsappUrl" TEXT NOT NULL DEFAULT '', "address" TEXT NOT NULL DEFAULT '', "area" TEXT NOT NULL DEFAULT '', "city" TEXT NOT NULL DEFAULT '', "lat" DOUBLE PRECISION, "lng" DOUBLE PRECISION, "instagram" TEXT NOT NULL DEFAULT '', "tiktok" TEXT NOT NULL DEFAULT '', "siteUrl" TEXT NOT NULL DEFAULT '', "slotStepMin" INTEGER NOT NULL DEFAULT 15, "minLeadMin" INTEGER NOT NULL DEFAULT 60, "maxAdvanceDays" INTEGER NOT NULL DEFAULT 21, "cancelCutoffMin" INTEGER NOT NULL DEFAULT 120, "maxActivePerPhone" INTEGER NOT NULL DEFAULT 2, "bufferMin" INTEGER NOT NULL DEFAULT 0, "hoursConfirmed" BOOLEAN NOT NULL DEFAULT false, "rulesConfirmed" BOOLEAN NOT NULL DEFAULT false, "bookingsOpen" BOOLEAN NOT NULL DEFAULT false, "demoCode" TEXT NOT NULL DEFAULT '', "privacyOwner" TEXT NOT NULL DEFAULT '', "privacyContact" TEXT NOT NULL DEFAULT '', "active" BOOLEAN NOT NULL DEFAULT true, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "booking_businesses_pkey" PRIMARY KEY ("id"))`,
  `CREATE TABLE IF NOT EXISTS "booking_staff" ("id" TEXT NOT NULL, "businessId" TEXT NOT NULL, "displayName" TEXT NOT NULL, "role" TEXT NOT NULL DEFAULT 'barbero', "tagline" TEXT NOT NULL DEFAULT '', "bookable" BOOLEAN NOT NULL DEFAULT true, "consent" BOOLEAN NOT NULL DEFAULT false, "consentAt" TIMESTAMP(3), "consentNote" TEXT NOT NULL DEFAULT '', "sortOrder" INTEGER NOT NULL DEFAULT 0, "active" BOOLEAN NOT NULL DEFAULT true, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "booking_staff_pkey" PRIMARY KEY ("id"))`,
  `CREATE TABLE IF NOT EXISTS "booking_services" ("id" TEXT NOT NULL, "businessId" TEXT NOT NULL, "name" TEXT NOT NULL, "category" TEXT NOT NULL DEFAULT '', "description" TEXT NOT NULL DEFAULT '', "priceCop" INTEGER NOT NULL, "durationMin" INTEGER NOT NULL, "priceConfirmed" BOOLEAN NOT NULL DEFAULT false, "durationConfirmed" BOOLEAN NOT NULL DEFAULT false, "sortOrder" INTEGER NOT NULL DEFAULT 0, "active" BOOLEAN NOT NULL DEFAULT true, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "booking_services_pkey" PRIMARY KEY ("id"))`,
  `CREATE TABLE IF NOT EXISTS "booking_staff_services" ("id" TEXT NOT NULL, "staffId" TEXT NOT NULL, "serviceId" TEXT NOT NULL, CONSTRAINT "booking_staff_services_pkey" PRIMARY KEY ("id"))`,
  `CREATE TABLE IF NOT EXISTS "booking_hours" ("id" TEXT NOT NULL, "businessId" TEXT NOT NULL, "staffId" TEXT, "weekday" INTEGER NOT NULL, "startMin" INTEGER NOT NULL, "endMin" INTEGER NOT NULL, CONSTRAINT "booking_hours_pkey" PRIMARY KEY ("id"))`,
  `CREATE TABLE IF NOT EXISTS "booking_exceptions" ("id" TEXT NOT NULL, "businessId" TEXT NOT NULL, "staffId" TEXT, "kind" TEXT NOT NULL, "reason" TEXT NOT NULL DEFAULT 'bloqueo', "note" TEXT NOT NULL DEFAULT '', "startsAt" TIMESTAMP(3) NOT NULL, "endsAt" TIMESTAMP(3) NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "booking_exceptions_pkey" PRIMARY KEY ("id"))`,
  `CREATE TABLE IF NOT EXISTS "booking_customers" ("id" TEXT NOT NULL, "businessId" TEXT NOT NULL, "name" TEXT NOT NULL, "whatsapp" TEXT NOT NULL, "notes" TEXT NOT NULL DEFAULT '', "consentAt" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "booking_customers_pkey" PRIMARY KEY ("id"))`,
  `CREATE TABLE IF NOT EXISTS "booking_appointments" ("id" TEXT NOT NULL, "businessId" TEXT NOT NULL, "code" TEXT NOT NULL, "staffId" TEXT NOT NULL, "customerId" TEXT NOT NULL, "customerName" TEXT NOT NULL, "startsAt" TIMESTAMP(3) NOT NULL, "endsAt" TIMESTAMP(3) NOT NULL, "busyUntil" TIMESTAMP(3) NOT NULL, "status" TEXT NOT NULL DEFAULT 'confirmada', "source" TEXT NOT NULL DEFAULT 'web', "anyStaff" BOOLEAN NOT NULL DEFAULT false, "demo" BOOLEAN NOT NULL DEFAULT false, "totalPriceCop" INTEGER NOT NULL, "totalDurationMin" INTEGER NOT NULL, "note" TEXT NOT NULL DEFAULT '', "manageTokenHash" TEXT, "idempotencyKey" TEXT, "consentAt" TIMESTAMP(3), "policyVersion" TEXT NOT NULL DEFAULT '', "ipHash" TEXT, "cancelledAt" TIMESTAMP(3), "cancelledBy" TEXT, "cancelReason" TEXT NOT NULL DEFAULT '', "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "booking_appointments_pkey" PRIMARY KEY ("id"))`,
  `CREATE TABLE IF NOT EXISTS "booking_appointment_services" ("id" TEXT NOT NULL, "appointmentId" TEXT NOT NULL, "serviceId" TEXT, "name" TEXT NOT NULL, "priceCop" INTEGER NOT NULL, "durationMin" INTEGER NOT NULL, "sortOrder" INTEGER NOT NULL DEFAULT 0, CONSTRAINT "booking_appointment_services_pkey" PRIMARY KEY ("id"))`,
  `CREATE TABLE IF NOT EXISTS "booking_appointment_events" ("id" TEXT NOT NULL, "appointmentId" TEXT NOT NULL, "type" TEXT NOT NULL, "fromStatus" TEXT, "toStatus" TEXT, "fromStartsAt" TIMESTAMP(3), "toStartsAt" TIMESTAMP(3), "actor" TEXT NOT NULL, "note" TEXT NOT NULL DEFAULT '', "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "booking_appointment_events_pkey" PRIMARY KEY ("id"))`,
  `CREATE TABLE IF NOT EXISTS "booking_files" ("id" TEXT NOT NULL, "businessId" TEXT NOT NULL, "appointmentId" TEXT, "staffId" TEXT, "kind" TEXT NOT NULL, "mime" TEXT NOT NULL, "size" INTEGER NOT NULL, "bytes" BYTEA NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "booking_files_pkey" PRIMARY KEY ("id"))`,
  `CREATE TABLE IF NOT EXISTS "booking_members" ("id" TEXT NOT NULL, "businessId" TEXT NOT NULL, "userId" TEXT NOT NULL, "role" TEXT NOT NULL, "staffId" TEXT, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "booking_members_pkey" PRIMARY KEY ("id"))`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "booking_businesses_slug_key" ON "booking_businesses"("slug")`,
  `CREATE INDEX IF NOT EXISTS "booking_staff_businessId_idx" ON "booking_staff"("businessId")`,
  `CREATE INDEX IF NOT EXISTS "booking_services_businessId_idx" ON "booking_services"("businessId")`,
  `CREATE INDEX IF NOT EXISTS "booking_staff_services_serviceId_idx" ON "booking_staff_services"("serviceId")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "booking_staff_services_staffId_serviceId_key" ON "booking_staff_services"("staffId", "serviceId")`,
  `CREATE INDEX IF NOT EXISTS "booking_hours_businessId_idx" ON "booking_hours"("businessId")`,
  `CREATE INDEX IF NOT EXISTS "booking_hours_staffId_idx" ON "booking_hours"("staffId")`,
  `CREATE INDEX IF NOT EXISTS "booking_exceptions_businessId_startsAt_idx" ON "booking_exceptions"("businessId", "startsAt")`,
  `CREATE INDEX IF NOT EXISTS "booking_exceptions_staffId_idx" ON "booking_exceptions"("staffId")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "booking_customers_businessId_whatsapp_key" ON "booking_customers"("businessId", "whatsapp")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "booking_appointments_code_key" ON "booking_appointments"("code")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "booking_appointments_manageTokenHash_key" ON "booking_appointments"("manageTokenHash")`,
  `CREATE INDEX IF NOT EXISTS "booking_appointments_businessId_startsAt_idx" ON "booking_appointments"("businessId", "startsAt")`,
  `CREATE INDEX IF NOT EXISTS "booking_appointments_staffId_startsAt_idx" ON "booking_appointments"("staffId", "startsAt")`,
  `CREATE INDEX IF NOT EXISTS "booking_appointments_customerId_idx" ON "booking_appointments"("customerId")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "booking_appointments_businessId_idempotencyKey_key" ON "booking_appointments"("businessId", "idempotencyKey")`,
  `CREATE INDEX IF NOT EXISTS "booking_appointment_services_appointmentId_idx" ON "booking_appointment_services"("appointmentId")`,
  `CREATE INDEX IF NOT EXISTS "booking_appointment_services_serviceId_idx" ON "booking_appointment_services"("serviceId")`,
  `CREATE INDEX IF NOT EXISTS "booking_appointment_events_appointmentId_createdAt_idx" ON "booking_appointment_events"("appointmentId", "createdAt")`,
  `CREATE INDEX IF NOT EXISTS "booking_files_businessId_idx" ON "booking_files"("businessId")`,
  `CREATE INDEX IF NOT EXISTS "booking_files_appointmentId_idx" ON "booking_files"("appointmentId")`,
  `CREATE INDEX IF NOT EXISTS "booking_files_staffId_idx" ON "booking_files"("staffId")`,
  `CREATE INDEX IF NOT EXISTS "booking_members_userId_idx" ON "booking_members"("userId")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "booking_members_businessId_userId_key" ON "booking_members"("businessId", "userId")`,
  `DO $$ BEGIN ALTER TABLE "booking_staff" ADD CONSTRAINT "booking_staff_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "booking_businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `DO $$ BEGIN ALTER TABLE "booking_services" ADD CONSTRAINT "booking_services_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "booking_businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `DO $$ BEGIN ALTER TABLE "booking_staff_services" ADD CONSTRAINT "booking_staff_services_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "booking_staff"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `DO $$ BEGIN ALTER TABLE "booking_staff_services" ADD CONSTRAINT "booking_staff_services_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "booking_services"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `DO $$ BEGIN ALTER TABLE "booking_hours" ADD CONSTRAINT "booking_hours_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "booking_businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `DO $$ BEGIN ALTER TABLE "booking_hours" ADD CONSTRAINT "booking_hours_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "booking_staff"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `DO $$ BEGIN ALTER TABLE "booking_exceptions" ADD CONSTRAINT "booking_exceptions_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "booking_businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `DO $$ BEGIN ALTER TABLE "booking_exceptions" ADD CONSTRAINT "booking_exceptions_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "booking_staff"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `DO $$ BEGIN ALTER TABLE "booking_customers" ADD CONSTRAINT "booking_customers_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "booking_businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `DO $$ BEGIN ALTER TABLE "booking_appointments" ADD CONSTRAINT "booking_appointments_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "booking_businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `DO $$ BEGIN ALTER TABLE "booking_appointments" ADD CONSTRAINT "booking_appointments_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "booking_staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `DO $$ BEGIN ALTER TABLE "booking_appointments" ADD CONSTRAINT "booking_appointments_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "booking_customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `DO $$ BEGIN ALTER TABLE "booking_appointment_services" ADD CONSTRAINT "booking_appointment_services_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "booking_appointments"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `DO $$ BEGIN ALTER TABLE "booking_appointment_services" ADD CONSTRAINT "booking_appointment_services_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "booking_services"("id") ON DELETE SET NULL ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `DO $$ BEGIN ALTER TABLE "booking_appointment_events" ADD CONSTRAINT "booking_appointment_events_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "booking_appointments"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `DO $$ BEGIN ALTER TABLE "booking_files" ADD CONSTRAINT "booking_files_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "booking_businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `DO $$ BEGIN ALTER TABLE "booking_files" ADD CONSTRAINT "booking_files_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "booking_appointments"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `DO $$ BEGIN ALTER TABLE "booking_files" ADD CONSTRAINT "booking_files_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "booking_staff"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `DO $$ BEGIN ALTER TABLE "booking_members" ADD CONSTRAINT "booking_members_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "booking_businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  `DO $$ BEGIN ALTER TABLE "booking_members" ADD CONSTRAINT "booking_members_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "booking_staff"("id") ON DELETE SET NULL ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
  // Reglas que Prisma no expresa.
  check('booking_businesses', 'booking_businesses_rules_check', `"slotStepMin" BETWEEN 5 AND 120 AND "minLeadMin" BETWEEN 0 AND 10080 AND "maxAdvanceDays" BETWEEN 1 AND 365 AND "cancelCutoffMin" BETWEEN 0 AND 10080 AND "maxActivePerPhone" BETWEEN 1 AND 20 AND "bufferMin" BETWEEN 0 AND 120`),
  check('booking_staff', 'booking_staff_role_check', `"role" IN ('barbero', 'recepcion')`),
  check('booking_services', 'booking_services_values_check', `"priceCop" >= 0 AND "durationMin" BETWEEN 5 AND 600`),
  check('booking_hours', 'booking_hours_range_check', `"weekday" BETWEEN 0 AND 6 AND "startMin" >= 0 AND "endMin" <= 1440 AND "startMin" < "endMin"`),
  check('booking_exceptions', 'booking_exceptions_values_check', `"kind" IN ('cierre', 'apertura') AND "endsAt" > "startsAt"`),
  check('booking_appointments', 'booking_appointments_status_check', `"status" IN ('confirmada', 'en_silla', 'atendida', 'no_llego', 'cancelada')`),
  check('booking_appointments', 'booking_appointments_source_check', `"source" IN ('web', 'panel', 'sin_cita')`),
  check('booking_appointments', 'booking_appointments_times_check', `"endsAt" > "startsAt" AND "busyUntil" >= "endsAt" AND "totalPriceCop" >= 0 AND "totalDurationMin" > 0`),
  check('booking_files', 'booking_files_kind_check', `"kind" IN ('referencia', 'foto_equipo') AND "size" > 0`),
  check('booking_members', 'booking_members_role_check', `"role" IN ('dueno', 'barbero')`),
  exclusion('booking_appointments_no_overlap', false),
  exclusion('booking_appointments_demo_no_overlap', true),
  ...BOOKING_TABLES.map((t) => `ALTER TABLE "${t}" ENABLE ROW LEVEL SECURITY`),
];
