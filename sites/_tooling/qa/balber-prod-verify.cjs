// Verificación en producción tras un despliegue: NoutLife (web y API), Voltio, Team Esquivel, Fray Bray y
// BALBER VIP (página, cabeceras, medios, API por la reescritura, panel y que nada público filtre datos).
//   TEAM_FILE=… node qa/balber-prod-verify.cjs <carpeta-capturas>
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('C:/Users/Administrator/NoutLife/node_modules/playwright-core');
const out = process.argv[2];
const TEAM = process.env.TEAM_FILE ? JSON.parse(fs.readFileSync(process.env.TEAM_FILE, 'utf8')).map((p) => p.displayName) : [];
const results = [];
const check = (ok, label) => { results.push([ok, label]); console.log(`${ok ? '✔' : '✖'} ${label}`); };
const get = async (url, opts = {}) => { const r = await fetch(url, { redirect: 'manual', ...opts }); return { status: r.status, headers: r.headers, text: await r.text() }; };

(async () => {
  // ── NoutLife ──
  const api = 'https://lifequest2-api.vercel.app';
  const health = await get(`${api}/api/v1/health`);
  check(health.status === 200 && health.text.includes('ok'), `API NoutLife /api/v1/health → ${health.status}`);
  const billing = await get(`${api}/api/v1/billing/config`);
  check(billing.status === 200, `API NoutLife /billing/config → ${billing.status}`);
  for (const p of ['/', '/login', '/en', '/es', '/privacy', '/negocio/entrar?b=balber-vip']) {
    const r = await get(`https://noutlife.site${p}`, { redirect: 'follow' }); // noutlife.site → www.noutlife.site
    check(r.status === 200 && r.text.includes('<div id="root"'), `noutlife.site${p} → ${r.status}`);
  }
  const unauth = await get(`${api}/api/v1/booking/panel/handoff`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://noutlife.site' }, body: JSON.stringify({ business: 'balber-vip' }) });
  check(unauth.status === 401, `handoff sin sesión de NoutLife → ${unauth.status}`);
  const forged = await get(`${api}/api/v1/booking/panel/session`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://balbervip.noutlife.site' }, body: JSON.stringify({ token: 'eyJhbGciOiJIUzI1NiJ9.eyJ0eXAiOiJoYW5kb2ZmIn0.firma-falsa-firma-falsa' }) });
  check(forged.status === 401, `sesión de panel con token falso → ${forged.status}`);

  // ── Voltio, Team Esquivel, Fray Bray ──
  const voltio = await get('https://voltio.noutlife.site/');
  check(voltio.status === 200, `voltio.noutlife.site → ${voltio.status}`);
  const catalog = await get('https://voltio.noutlife.site/api/v1/store/catalog');
  check(catalog.status === 200 && catalog.text.includes('products'), `catálogo de Voltio por su reescritura → ${catalog.status}`);
  for (const [host, folder] of [['teamesquivel.noutlife.site', 'team-esquivel'], ['fraybray.noutlife.site', 'fray-bray']]) {
    const r = await get(`https://${host}/`);
    const local = fs.readFileSync(path.resolve(__dirname, `../../${folder}/index.html`), 'utf8').replace(/\r\n/g, '\n');
    const same = r.text.replace(/\r\n/g, '\n') === local;
    check(r.status === 200 && same, `${host} → ${r.status}, mismo HTML que el repositorio: ${same}`);
  }

  // ── BALBER VIP ──
  const site = 'https://balbervip.noutlife.site';
  const home = await get(`${site}/`);
  check(home.status === 200 && home.text.includes('BALBER'), `balbervip → ${home.status}`);
  check((home.headers.get('x-robots-tag') ?? '').includes('noindex') && home.text.includes('name="robots" content="noindex"'), 'noindex en cabecera X-Robots-Tag y en la página');
  check((home.headers.get('content-security-policy') ?? '').includes("connect-src 'self'"), 'CSP con connect-src propio');
  check(home.text.includes('class="preview"'), 'franja «Vista previa»');
  for (const asset of ['media/local-interior-720.webp', 'media/fachada-noche.webp', 'media/logo-vista-previa.webp', 'assets/3d/balber.glb', 'assets/img/og.jpg', 'assets/img/sillon.webp', 'assets/fonts/bv-imbue.woff2', 'panel/', 'cita', 'privacidad']) {
    const r = await fetch(`${site}/${asset}`);
    check(r.status === 200, `/${asset} → ${r.status}`);
  }
  const profile = await get(`${site}/api/v1/booking/b/balber-vip`);
  const p = JSON.parse(profile.text);
  check(profile.status === 200 && p.services?.length === 19, `perfil por la reescritura → ${profile.status}, ${p.services?.length} servicios`);
  check(p.bookingsOpen === false, 'reservas cerradas (modo demostración)');
  check(p.staff?.length === 0 && p.staffWithoutConsent?.barbero === 3 && p.staffWithoutConsent?.recepcion === 1, 'equipo sin consentimiento: sin nombres, solo conteo (3 barberos y recepción)');
  check((profile.headers.get('cache-control') ?? '').includes('no-store'), 'API pública con Cache-Control: no-store');
  const status = await get(`${site}/api/v1/booking/b/balber-vip/status`);
  const s = JSON.parse(status.text);
  check(status.status === 200 && s.nextSlot === null, `estado → ${status.status}, sin «próxima hora libre» inventada`);
  const cut = p.services.find((x) => x.name === 'Corte sencillo').id;
  const avail = await get(`${site}/api/v1/booking/b/balber-vip/availability?services=${cut}&staff=any&days=3`);
  for (const [label, body] of [['perfil', profile.text], ['estado', status.text], ['horas', avail.text]]) {
    // "whatsappUrl" y "phone" son del negocio (públicos a propósito); el WhatsApp de un cliente va como clave "whatsapp".
    const leaks = [...TEAM, 'demoCode', 'PRUEBA-', '"whatsapp"', '"customer', 'ipHash'].filter((w) => body.includes(w));
    check(leaks.length === 0, `respuesta pública «${label}» sin datos de clientes, equipo ni código de prueba${leaks.length ? ` (aparece: ${leaks.join(', ')})` : ''}`);
  }

  // Capturas en celular y escritorio (con GPU real si la hay).
  const browser = await chromium.launch({ executablePath: 'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1187/chrome-win/chrome.exe', args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] });
  for (const [name, viewport, scale, mobile] of [['celular', { width: 390, height: 844 }, 2, true], ['escritorio', { width: 1366, height: 860 }, 1, false]]) {
    const page = await browser.newPage({ viewport, deviceScaleFactor: scale, isMobile: mobile, hasTouch: mobile });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('response', (r) => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
    await page.goto(site, { waitUntil: 'networkidle' });
    await page.waitForTimeout(6000);
    await page.screenshot({ path: path.join(out, `prod-${name}-portada.png`) });
    await page.evaluate(() => { const el = document.querySelector('#servicios'); window.scrollTo(0, el.getBoundingClientRect().top + scrollY - 70); });
    await page.waitForTimeout(2500);
    await page.screenshot({ path: path.join(out, `prod-${name}-servicios.png`) });
    check(errors.length === 0, `balbervip en ${name} sin errores${errors.length ? `: ${errors.join(' | ')}` : ''}`);
    await page.close();
  }
  const panel = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await panel.goto(`${site}/panel/`, { waitUntil: 'networkidle' });
  const entry = await panel.getByRole('link', { name: 'Entrar con mi cuenta de NoutLife' }).getAttribute('href');
  check(entry === 'https://noutlife.site/negocio/entrar?b=balber-vip', 'el panel muestra «Entrar con mi cuenta de NoutLife» hacia noutlife.site/negocio/entrar');
  await panel.screenshot({ path: path.join(out, 'prod-panel-entrar.png') });
  await panel.goto(entry, { waitUntil: 'networkidle' });
  await panel.waitForTimeout(2500);
  await panel.screenshot({ path: path.join(out, 'prod-noutlife-negocio-entrar.png') });
  check(await panel.getByRole('button', { name: 'Entrar con Google' }).count() === 1, 'noutlife.site/negocio/entrar sin sesión pide entrar con Google (sin onboarding)');
  const login = await browser.newPage({ viewport: { width: 1366, height: 860 } });
  await login.goto('https://noutlife.site/login', { waitUntil: 'networkidle' });
  await login.waitForTimeout(2500);
  await login.screenshot({ path: path.join(out, 'prod-noutlife-login.png') });
  await browser.close();

  const failed = results.filter(([ok]) => !ok);
  console.log(`\n${results.length - failed.length}/${results.length} comprobaciones pasaron`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error('✖', e.message); process.exit(1); });
