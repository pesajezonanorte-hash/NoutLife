// Recorrido visual de BALBER VIP: capturas de pantalla por sección (no de página completa, porque el lienzo
// 3D es fijo y las imágenes cargan al acercarse). Celular 360 px y escritorio.
//   node qa/balber-tour.cjs <carpeta> [--url http://localhost:5231] [--solo 360|escritorio]
const path = require('node:path');
const { chromium } = require('C:/Users/Administrator/NoutLife/node_modules/playwright-core');
const out = process.argv[2];
const base = process.argv.includes('--url') ? process.argv[process.argv.indexOf('--url') + 1] : 'http://localhost:5231';
const only = process.argv.includes('--solo') ? process.argv[process.argv.indexOf('--solo') + 1] : null;
(async () => {
  const browser = await chromium.launch({ executablePath: 'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1187/chrome-win/chrome.exe', args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] });
  const problems = [];
  const sizes = [['360', { width: 360, height: 760 }, 2, true], ['escritorio', { width: 1366, height: 860 }, 1, false]].filter(([n]) => !only || n === only);
  for (const [name, viewport, scale, mobile] of sizes) {
    const page = await browser.newPage({ viewport, deviceScaleFactor: scale, isMobile: mobile, hasTouch: mobile });
    page.on('console', (m) => { if (m.type() === 'error') problems.push(`[${name}] ${m.text()}`); });
    page.on('pageerror', (e) => problems.push(`[${name}] pageerror: ${e.message}`));
    page.on('response', (r) => { if (r.status() >= 400) problems.push(`[${name}] ${r.status()} ${r.url()}`); });
    await page.goto(base, { waitUntil: 'networkidle' });
    await page.waitForTimeout(5500);
    const shot = async (label) => page.screenshot({ path: path.join(out, `tour-${name}-${label}.png`) });
    await shot('1-portada');
    const go = async (sel, label, wait = 1800) => {
      await page.evaluate((s) => { const el = document.querySelector(s); window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 70); }, sel);
      await page.waitForTimeout(wait);
      await shot(label);
    };
    await page.evaluate(() => window.scrollTo(0, window.innerHeight * 0.55));
    await page.waitForTimeout(1500);
    await shot('2-bajando');
    await go('#servicios', '3-servicios', 2500);
    await page.evaluate(() => { const b = document.querySelector('.srv'); b.scrollIntoView({ block: 'center' }); });
    await page.waitForTimeout(800);
    await page.click('.srv >> nth=1');
    await page.click('.srv >> nth=7');
    await page.waitForTimeout(2200);
    await shot('4-eleccion');
    if (name === 'escritorio') { await go('.escenario', '4b-sillon', 2200); }
    await go('#equipo', '5-equipo');
    await go('#local', '6-local', 2200);
    await go('#llegar', '7-llegar', 2500);
    await go('#horario', '8-horario');
    await go('#preguntas', '9-preguntas');
    await go('.pie', '10-pie');
    await page.close();
  }
  console.log(problems.length ? [...new Set(problems)].join('\n') : 'sin errores');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
