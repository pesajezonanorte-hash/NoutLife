/**
 * Carga inicial de un negocio de la agenda (módulo booking) desde un JSON público, más el equipo y
 * las membresías desde archivos que NO van al repositorio (los nombres del equipo no se publican).
 * Solo crea lo que falta: nunca pisa lo que el dueño ya editó en el panel.
 *
 *   npx tsx scripts/booking-seed.ts <negocio.json> [--team <equipo.json>] [--member <userId>:<dueno|barbero>[:<nombre del barbero>]]
 *                                   [--member-username <usuario>:<dueno|barbero>[:<nombre>]] [--prod]
 *
 * Contra cualquier base que no sea localhost exige --prod. Nunca imprime la cadena de conexión.
 * equipo.json: [{ "displayName": "…", "role": "barbero" | "recepcion", "tagline": "…" }] (consentimiento siempre en false).
 */
import fs from 'node:fs';
import { prisma } from '../src/lib/prisma';
import { newDemoCode } from '../src/lib/booking';

interface BusinessFile {
  slug: string; name: string; timezone: string; codePrefix: string; phone: string; whatsappUrl: string; address: string; area: string; city: string;
  lat: number; lng: number; instagram: string; tiktok: string; siteUrl: string;
  rules: { confirmed: boolean; slotStepMin: number; minLeadMin: number; maxAdvanceDays: number; cancelCutoffMin: number; maxActivePerPhone: number; bufferMin: number };
  hours: { confirmed: boolean; weekly: { weekday: number; startMin: number; endMin: number }[] };
  services: { name: string; category: string; priceCop: number; durationMin: number }[];
}
interface TeamMember { displayName: string; role: 'barbero' | 'recepcion'; tagline?: string }

const args = process.argv.slice(2);
const flag = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const all = (name: string) => args.flatMap((a, i) => (a === name ? [args[i + 1]] : []));

async function main() {
  const file = args[0];
  if (!file || file.startsWith('--')) throw new Error('Uso: npx tsx scripts/booking-seed.ts <negocio.json> [--team equipo.json] [--member userId:rol[:nombre]] [--prod]');
  const local = /@(127\.0\.0\.1|localhost)(:\d+)?\//.test(process.env.DATABASE_URL ?? '');
  if (!local && !args.includes('--prod')) throw new Error('La base no es local: agrega --prod si de verdad quieres escribir ahí.');

  const data = JSON.parse(fs.readFileSync(file, 'utf8')) as BusinessFile;
  let business = await prisma.bookingBusiness.findUnique({ where: { slug: data.slug } });
  if (!business) {
    business = await prisma.bookingBusiness.create({
      data: {
        slug: data.slug, name: data.name, timezone: data.timezone, codePrefix: data.codePrefix, phone: data.phone, whatsappUrl: data.whatsappUrl,
        address: data.address, area: data.area, city: data.city, lat: data.lat, lng: data.lng, instagram: data.instagram, tiktok: data.tiktok,
        siteUrl: data.siteUrl, slotStepMin: data.rules.slotStepMin, minLeadMin: data.rules.minLeadMin, maxAdvanceDays: data.rules.maxAdvanceDays,
        cancelCutoffMin: data.rules.cancelCutoffMin, maxActivePerPhone: data.rules.maxActivePerPhone, bufferMin: data.rules.bufferMin,
        rulesConfirmed: data.rules.confirmed, hoursConfirmed: data.hours.confirmed, bookingsOpen: false, demoCode: newDemoCode(),
      },
    });
    console.log(`Negocio creado: ${business.slug} (reservas cerradas, modo demostración).`);
  } else {
    console.log(`El negocio ${business.slug} ya existía: no se cambia.`);
  }

  const services = await prisma.bookingService.findMany({ where: { businessId: business.id }, select: { name: true } });
  let createdServices = 0;
  for (const [i, s] of data.services.entries()) {
    if (services.some((x) => x.name === s.name)) continue;
    await prisma.bookingService.create({ data: { businessId: business.id, name: s.name, category: s.category, priceCop: s.priceCop, durationMin: s.durationMin, sortOrder: i + 1 } });
    createdServices++;
  }
  console.log(`Servicios nuevos: ${createdServices} (de ${data.services.length}; todos «por confirmar»).`);

  if (!(await prisma.bookingHours.count({ where: { businessId: business.id, staffId: null } }))) {
    await prisma.bookingHours.createMany({ data: data.hours.weekly.map((h) => ({ businessId: business!.id, staffId: null, ...h })) });
    console.log(`Horario semanal cargado (${data.hours.weekly.length} franjas, por confirmar).`);
  }

  const teamFile = flag('--team');
  if (teamFile) {
    const team = JSON.parse(fs.readFileSync(teamFile, 'utf8')) as TeamMember[];
    const existing = await prisma.bookingStaff.findMany({ where: { businessId: business.id }, select: { displayName: true } });
    let created = 0;
    for (const [i, person] of team.entries()) {
      if (existing.some((x) => x.displayName === person.displayName)) continue;
      await prisma.bookingStaff.create({
        data: { businessId: business.id, displayName: person.displayName, role: person.role, tagline: person.tagline ?? '', bookable: person.role === 'barbero', consent: false, sortOrder: i + 1 },
      });
      created++;
    }
    console.log(`Equipo: ${created} personas nuevas, todas sin consentimiento (no salen en la página).`);
  }

  const byUsername = await Promise.all(all('--member-username').map(async (spec) => {
    const [username, ...rest] = spec.split(':');
    const user = await prisma.user.findFirst({ where: { username: { equals: username.replace(/^@/, ''), mode: 'insensitive' } }, select: { id: true } });
    if (!user) throw new Error(`No hay ninguna cuenta de NoutLife con el usuario ${username}.`);
    console.log(`Cuenta @${username.replace(/^@/, '')}: ${user.id}`);
    return [user.id, ...rest].join(':');
  }));
  for (const spec of [...all('--member'), ...byUsername]) {
    const [userId, role, staffName] = spec.split(':');
    if (!userId || (role !== 'dueno' && role !== 'barbero')) throw new Error(`--member ${spec}: usa userId:dueno o userId:barbero:Nombre`);
    const staff = staffName ? await prisma.bookingStaff.findFirst({ where: { businessId: business.id, displayName: staffName } }) : null;
    if (role === 'barbero' && !staff) throw new Error(`No hay nadie llamado ${staffName} en el equipo.`);
    const exists = await prisma.bookingMember.findUnique({ where: { businessId_userId: { businessId: business.id, userId } } });
    if (exists) { console.log(`Membresía ${role} ya existía.`); continue; }
    await prisma.bookingMember.create({ data: { businessId: business.id, userId, role, staffId: staff?.id ?? null } });
    console.log(`Membresía creada: ${role}.`);
  }

  const fresh = await prisma.bookingBusiness.findUniqueOrThrow({ where: { id: business.id } });
  console.log(`Reservas abiertas: ${fresh.bookingsOpen ? 'sí' : 'no'} · código de prueba: ${fresh.demoCode}`);
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (err) => {
    console.error(err instanceof Error ? err.message.replace(/postgres(ql)?:\/\/\S+/g, '[url]') : err);
    await prisma.$disconnect();
    process.exit(1);
  });
