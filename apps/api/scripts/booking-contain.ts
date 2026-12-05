/**
 * Contención de un negocio de la agenda mientras el dueño no apruebe el servicio.
 *
 *   npx tsx scripts/booking-contain.ts <slug> --backup <archivo.json> [--prod] [--dry]
 *   npx tsx scripts/booking-contain.ts <slug> --restore <archivo.json> [--prod]
 *
 * Contener: guarda primero el estado (reservas abiertas, consentimiento y notas de cada persona) en el
 * archivo de respaldo; luego cierra las reservas (la página queda en modo demostración con código de
 * prueba) y pone el consentimiento en false SIN borrar fotos ni citas (la API solo sirve fotos con
 * consentimiento, así que dejan de ser públicas). Informa cuántas citas reales existen; no las toca.
 * Restaurar: vuelve a dejar exactamente lo guardado en el respaldo.
 * Contra cualquier base que no sea localhost exige --prod. Nunca imprime la cadena de conexión.
 */
import fs from 'node:fs';
import { prisma } from '../src/lib/prisma';

const args = process.argv.slice(2);
const flag = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };

interface Backup {
  slug: string; takenAt: string; bookingsOpen: boolean;
  staff: { id: string; displayName: string; consent: boolean; consentAt: string | null; consentNote: string }[];
}

async function main() {
  const slug = args[0];
  if (!slug || slug.startsWith('--')) throw new Error('Uso: npx tsx scripts/booking-contain.ts <slug> --backup <archivo> | --restore <archivo> [--prod] [--dry]');
  const local = /@(127\.0\.0\.1|localhost)(:\d+)?\//.test(process.env.DATABASE_URL ?? '');
  if (!local && !args.includes('--prod')) throw new Error('La base no es local: agrega --prod si de verdad quieres escribir ahí.');

  const b = await prisma.bookingBusiness.findUnique({ where: { slug } });
  if (!b) throw new Error(`No existe el negocio ${slug}.`);
  const staff = await prisma.bookingStaff.findMany({ where: { businessId: b.id }, orderBy: { sortOrder: 'asc' } });
  const now = new Date();
  const real = await prisma.bookingAppointment.count({ where: { businessId: b.id, demo: false } });
  const realUpcoming = await prisma.bookingAppointment.count({ where: { businessId: b.id, demo: false, startsAt: { gt: now }, status: { in: ['confirmada', 'en_silla'] } } });
  const photos = await prisma.bookingFile.count({ where: { businessId: b.id, kind: 'foto_equipo' } });
  console.log(`Antes: reservas abiertas=${b.bookingsOpen} · personas con consentimiento=${staff.filter((s) => s.consent).length}/${staff.length} · fotos del equipo=${photos} · citas reales=${real} (próximas ${realUpcoming})`);

  const restorePath = flag('--restore');
  if (restorePath) {
    const bk = JSON.parse(fs.readFileSync(restorePath, 'utf8')) as Backup;
    if (bk.slug !== slug) throw new Error('El respaldo es de otro negocio.');
    await prisma.$transaction([
      prisma.bookingBusiness.update({ where: { id: b.id }, data: { bookingsOpen: bk.bookingsOpen } }),
      ...bk.staff.map((s) => prisma.bookingStaff.update({ where: { id: s.id }, data: { consent: s.consent, consentAt: s.consentAt ? new Date(s.consentAt) : null, consentNote: s.consentNote } })),
    ]);
    console.log(`Restaurado desde ${restorePath} (${bk.takenAt}).`);
    return;
  }

  const backupPath = flag('--backup');
  if (!backupPath) throw new Error('Falta --backup <archivo>: sin respaldo no se cambia nada.');
  const bk: Backup = {
    slug, takenAt: now.toISOString(), bookingsOpen: b.bookingsOpen,
    staff: staff.map((s) => ({ id: s.id, displayName: s.displayName, consent: s.consent, consentAt: s.consentAt?.toISOString() ?? null, consentNote: s.consentNote })),
  };
  if (fs.existsSync(backupPath)) throw new Error(`Ya existe ${backupPath}: no lo piso.`);
  fs.writeFileSync(backupPath, JSON.stringify(bk, null, 2));
  console.log(`Respaldo guardado en ${backupPath}.`);
  if (args.includes('--dry')) { console.log('--dry: no se cambió nada.'); return; }

  await prisma.$transaction([
    prisma.bookingBusiness.update({ where: { id: b.id }, data: { bookingsOpen: false } }),
    prisma.bookingStaff.updateMany({ where: { businessId: b.id, consent: true }, data: { consent: false, consentAt: null } }),
  ]);
  const after = await prisma.bookingBusiness.findUnique({ where: { id: b.id } });
  const consentAfter = await prisma.bookingStaff.count({ where: { businessId: b.id, consent: true } });
  const photosAfter = await prisma.bookingFile.count({ where: { businessId: b.id, kind: 'foto_equipo' } });
  const realAfter = await prisma.bookingAppointment.count({ where: { businessId: b.id, demo: false } });
  console.log(`Después: reservas abiertas=${after?.bookingsOpen} · con consentimiento=${consentAfter} · fotos conservadas=${photosAfter} · citas reales=${realAfter}`);
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
