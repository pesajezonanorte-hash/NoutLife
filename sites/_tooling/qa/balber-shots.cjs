// Capturas de BALBER VIP (celular 360 px y escritorio) contra el servidor local (serve.mjs, puerto 5231).
//   node qa/balber-shots.cjs <carpeta-salida> [--gl] [--url http://localhost:5231]
// --gl usa SwiftShader para que el 3D cargue en Chromium sin GPU. Revisa consola y errores de la página.
const path = require('node:path');
const { chromium } = require('C:/Users/Administrator/NoutLife/node_modules/playwright-core');
const out = process.argv[2];
const gl = process.argv.includes('--gl');
const base = process.argv.includes('--url') ? process.argv[process.argv.indexOf('--url') + 1] : 'http://localhost:5231';
(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1187/chrome-win/chrome.exe',
    args: gl ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [],
  });
  const problems = [];
  for (const [name, viewport, scale, mobile] of [['360', { width: 360, height: 760 }, 2, true], ['escritorio', { width: 1366, height: 860 }, 1, false]]) {
    const page = await browser.newPage({ viewport, deviceScaleFactor: scale, isMobile: mobile, hasTouch: mobile });
    page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) problems.push(`[${name}] ${m.type()}: ${m.text()}`); });
    page.on('pageerror', (e) => problems.push(`[${name}] pageerror: ${e.message}`));
    page.on('requestfailed', (r) => problems.push(`[${name}] failed: ${r.url()} ${r.failure()?.errorText}`));
    await page.goto(base, { waitUntil: 'networkidle' });
    await page.waitForTimeout(gl ? 6000 : 2200);
    await page.screenshot({ path: path.join(out, `bv-${name}-portada.png`) });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (overflow > 0) problems.push(`[${name}] horizontal overflow ${overflow}px`);
    await page.screenshot({ path: path.join(out, `bv-${name}-completa.png`), fullPage: true });
    await page.close();
  }
  console.log(problems.length ? problems.join('\n') : 'sin errores de consola');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
