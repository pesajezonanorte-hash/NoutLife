// Solo para pruebas locales: firma un enlace de paso al panel como lo haría la API (POST /panel/handoff)
// con el JWT_SECRET de la API local. Nunca sirve en producción (allí el secreto es otro y no se conoce).
//   JWT_SECRET=local-booking-secret DATABASE_URL=postgresql://…localhost… node qa/balber-panel-token.cjs <correo-de-la-cuenta> [base]
const { createHash } = require('node:crypto');
const path = require('node:path');
const apiModules = path.resolve(__dirname, '../../../node_modules');
const jwt = require(path.join(apiModules, 'jsonwebtoken'));
const { PrismaClient } = require(path.join(apiModules, '@prisma/client'));
const [email, base = 'http://localhost:5231'] = process.argv.slice(2);
if (!/@(127\.0\.0\.1|localhost)(:\d+)?\//.test(process.env.DATABASE_URL ?? '')) throw new Error('Solo contra una base local.');
(async () => {
  const prisma = new PrismaClient();
  const user = await prisma.user.findUnique({ where: { email } });
  const business = await prisma.bookingBusiness.findUnique({ where: { slug: 'balber-vip' } });
  if (!user || !business) throw new Error('Falta el usuario o el negocio');
  const secret = createHash('sha256').update(`${process.env.JWT_SECRET}:booking-panel`).digest('hex');
  const token = jwt.sign({ typ: 'handoff', userId: user.id, businessId: business.id }, secret, { expiresIn: '10m' });
  console.log(`${base}/panel/#t=${token}`);
  await prisma.$disconnect();
})().catch((e) => { console.error(e.message); process.exit(1); });
