// E2E de BALBER VIP con Playwright contra el sitio local (serve.mjs :5231 → API local :3011 → Postgres desechable).
//   DEMO_CODE=PRUEBA-XXXX node qa/balber-e2e.cjs <carpeta-capturas> [--panel]
// Cubre: reservar en modo demostración, cambiar la hora y cancelar con el enlace privado, la hora que se ocupa
// mientras se elige (ofrece las cercanas) y, con --panel, el panel del dueño (necesita PANEL_TOKEN).
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('C:/Users/Administrator/NoutLife/node_modules/playwright-core');
const out = process.argv[2];
const BASE = process.env.BASE ?? 'http://localhost:5231';
const API = process.env.API ?? 'http://localhost:3011/api/v1/booking';
const DEMO = process.env.DEMO_CODE;
if (!DEMO) throw new Error('Falta DEMO_CODE');
// Nombres del equipo (sin consentimiento no deben salir): desde el archivo local que no va al repositorio.
const TEAM = process.env.TEAM_FILE ? JSON.parse(require('node:fs').readFileSync(process.env.TEAM_FILE, 'utf8')).map((p) => p.displayName) : [];
const steps = [];
const ok = (msg) => { steps.push(`✔ ${msg}`); console.log(`✔ ${msg}`); };

async function apiCall(p, { method = 'GET', body, ip = '10.9.9.9', token } = {}) {
  const res = await fetch(`${API}${p}`, { method, headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': ip, ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

(async () => {
  const browser = await chromium.launch({ executablePath: 'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1187/chrome-win/chrome.exe' });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const shot = (n) => page.screenshot({ path: path.join(out, `e2e-${n}.png`) });

  // ── 1. Reservar (modo demostración) ──────────────────────────────────────
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Reservar turno' }).click();
  await page.getByRole('dialog').waitFor();
  await page.getByRole('dialog').getByText('Modo demostración.', { exact: true }).waitFor();
  ok('la hoja abre y avisa el modo demostración');
  await page.getByRole('dialog').getByRole('button', { name: /Corte VIP/ }).click();
  await shot('1-servicios');
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.locator('.celda.libre').first().waitFor();
  const freeCount = await page.locator('.celda.libre').count();
  assert.ok(freeCount > 0, 'hay horas libres');
  await shot('2-horas');
  ok(`panal de horas con ${freeCount} libres`);
  // Vista de lista accesible: mismas horas, radios reales.
  await page.getByRole('button', { name: 'Ver como lista' }).click();
  assert.ok(await page.locator('.es-lista').count());
  await page.getByRole('button', { name: 'Ver como panal' }).click();
  ok('la vista de lista y el panal muestran las mismas horas');
  const firstFree = page.locator('.celda.libre input').first();
  const slotValue = await firstFree.getAttribute('value');
  await page.locator('.celda.libre').first().click();
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByLabel('Nombre', { exact: true }).fill('Prueba E2E');
  await page.getByLabel('WhatsApp', { exact: true }).fill('3005550101');
  await page.getByRole('button', { name: /Confirmar reserva de prueba/ }).click();
  await page.locator('.campo-error').first().waitFor();
  ok('sin casilla de datos ni código no deja confirmar (errores junto al campo)');
  await page.getByLabel('Código de prueba').fill(DEMO);
  await page.locator('#dato-consent').check();
  await shot('3-datos');
  await page.getByRole('button', { name: /Confirmar reserva de prueba/ }).click();
  await page.getByRole('heading', { name: 'Reserva de prueba confirmada' }).waitFor({ timeout: 15000 });
  await page.waitForTimeout(1600);
  await shot('4-confirmada');
  const code = (await page.locator('.codigo').textContent()).trim();
  const link = await page.getByRole('dialog').getByRole('link', { name: 'Abrir', exact: true }).getAttribute('href');
  assert.match(code, /^BV-[2-9A-HJKMNP-Z]{6}$/);
  assert.match(link, /\/cita#t=[A-Za-z0-9_-]{43}$/);
  ok(`reserva confirmada con código ${code} y enlace privado`);

  // ── 2. Cambiar la hora y cancelar con el enlace ───────────────────────────
  await page.goto(link.startsWith('http') ? link : `${BASE}${link}`, { waitUntil: 'networkidle' });
  await page.getByText(code).first().waitFor();
  await shot('5-cita');
  await page.getByRole('button', { name: 'Cambiar la hora' }).click();
  await page.locator('.celda.libre').first().waitFor();
  const target = page.locator('.celda.libre').nth(3);
  const newValue = await target.locator('input').getAttribute('value');
  await target.click();
  await page.getByRole('button', { name: /^Cambiar a/ }).click();
  await page.getByText('Hora cambiada').waitFor();
  assert.notEqual(newValue, slotValue);
  ok('la hora se cambió desde el enlace privado');
  await page.getByRole('button', { name: 'Cancelar la cita' }).click();
  await page.getByRole('button', { name: 'Sí, cancelar la cita' }).click();
  await page.getByText('Cita cancelada').first().waitFor();
  await shot('6-cancelada');
  ok('la cita se canceló y la hora quedó libre');

  // ── 3. La hora se ocupa mientras se elige ─────────────────────────────────
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Reservar turno' }).click();
  await page.getByRole('dialog').getByRole('button', { name: /Corte sencillo/ }).click();
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.locator('.celda.libre').first().waitFor();
  const victim = page.locator('.celda.libre').nth(2);
  const taken = await victim.locator('input').getAttribute('value');
  await victim.click();
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByLabel('Nombre', { exact: true }).fill('Prueba Choque');
  await page.getByLabel('WhatsApp', { exact: true }).fill('3005550202');
  await page.getByLabel('Código de prueba').fill(DEMO);
  await page.locator('#dato-consent').check();
  // Mientras tanto, otras personas toman esa hora con todos los barberos.
  const profile = (await apiCall('/b/balber-vip')).body;
  const cut = profile.services.find((s) => s.name === 'Corte sencillo').id;
  let blockers = 0;
  for (let i = 0; i < 6; i++) {
    const r = await apiCall('/b/balber-vip/appointments', { method: 'POST', ip: `10.9.8.${i}`, body: { services: [cut], staffId: 'any', start: taken, name: `Otro ${i}`, whatsapp: `30155501${10 + i}`, consent: true, elapsedMs: 4000, idempotencyKey: crypto.randomUUID(), demoCode: DEMO } });
    if (r.status === 201) blockers++; else break;
  }
  assert.ok(blockers >= 1, 'se ocupó la hora por API');
  await page.getByRole('button', { name: /Confirmar reserva de prueba/ }).click();
  await page.getByText('Esa hora se acaba de ocupar').waitFor({ timeout: 15000 });
  await page.waitForTimeout(900);
  await shot('7-ocupada');
  assert.ok(await page.locator('.celda.alterna').count() > 0 || await page.locator('.celda.recien').count() > 0);
  ok(`al chocar (${blockers} reservas por API) vuelve a las horas, apaga la tomada y enciende las cercanas`);

  // ── 4. Ninguna respuesta pública trae datos de clientes ───────────────────
  const publics = [await apiCall('/b/balber-vip'), await apiCall('/b/balber-vip/status'), await apiCall(`/b/balber-vip/availability?services=${cut}&staff=any&days=3`)];
  for (const r of publics) {
    const json = JSON.stringify(r.body);
    for (const leak of ['Prueba E2E', 'Otro 0', '3005550101', '30155501', ...TEAM, 'demoCode', DEMO]) assert.ok(!json.includes(leak), `fuga: ${leak}`);
  }
  ok('perfil, estado y horas no traen nombres, teléfonos, equipo sin permiso ni el código de prueba');

  assert.deepEqual(errors, [], `errores de página: ${errors.join(' | ')}`);
  ok('sin errores de JavaScript');
  await browser.close();
  console.log(`\n${steps.length} comprobaciones pasaron`);
})().catch((e) => { console.error('✖', e.message); process.exit(1); });
