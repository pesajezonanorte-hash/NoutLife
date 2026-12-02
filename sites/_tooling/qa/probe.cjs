// Debug probe: loads a page, waits, runs an expression, saves a screenshot.
//   node probe.cjs <url> <width> <height> <waitMs> <out.png> "<js expression>"
const { createRequire } = require('module');
const req = createRequire('C:/Users/Administrator/NoutLife/apps/web/package.json');
const { chromium } = req('@playwright/test');
const [url, W, H, wait, out, expr, scrollY] = process.argv.slice(2);
(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1187/chrome-win/chrome.exe',
    args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'],
  });
  const ctx = await browser.newContext({ viewport: { width: +W, height: +H }, isMobile: +W < 800, hasTouch: +W < 800, locale: 'es-CO', timezoneId: 'America/Bogota' });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('pageerror', e.message));
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log('console', m.type(), m.text()); });
  await page.goto(url, { waitUntil: 'load' });
  if (scrollY) { await page.waitForTimeout(800); await page.evaluate((y) => window.scrollTo(0, +y), scrollY); }
  await page.waitForTimeout(+wait);
  if (expr) console.log(JSON.stringify(await page.evaluate(expr), null, 1));
  if (out && out !== '-') await page.screenshot({ path: out });
  await browser.close();
})();
