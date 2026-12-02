// Visual QA: opens a site from the local server, walks down the page and saves viewport screenshots.
//   node shoot.cjs <site> <width> <height> [dpr=1] [outDir] [--reduced] [--nogpu]
// Prints console errors, failed requests and the page height.
const { createRequire } = require('module');
const path = require('path');
const fs = require('fs');
const req = createRequire('C:/Users/Administrator/NoutLife/apps/web/package.json');
const { chromium } = req('@playwright/test');

const [site, W = '1440', H = '900', DPR = '1', outArg] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const reduced = process.argv.includes('--reduced');
const gpu = !process.argv.includes('--nogpu');
const out = outArg || path.join(__dirname, 'shots', `${site}-${W}`);
fs.mkdirSync(out, { recursive: true });

(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1187/chrome-win/chrome.exe',
    args: gpu ? ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const ctx = await browser.newContext({
    viewport: { width: Number(W), height: Number(H) },
    deviceScaleFactor: Number(DPR),
    hasTouch: Number(W) < 800,
    isMobile: Number(W) < 800,
    reducedMotion: reduced ? 'reduce' : 'no-preference',
    locale: 'es-CO',
    timezoneId: 'America/Bogota',
  });
  const page = await ctx.newPage();
  const problems = [];
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) problems.push(`console.${m.type()}: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('requestfailed', (r) => problems.push(`failed: ${r.url()} ${r.failure()?.errorText}`));
  page.on('response', (r) => { if (r.status() >= 400) problems.push(`http ${r.status()}: ${r.url()}`); });

  await page.goto(`http://127.0.0.1:5230/${site}/`, { waitUntil: 'load' });
  await page.waitForTimeout(3500);
  await page.screenshot({ path: path.join(out, '00-hero.png') });

  const total = await page.evaluate(() => document.documentElement.scrollHeight);
  const vh = Number(H);
  let y = 0, i = 1;
  while (y < total - vh) {
    y = Math.min(total - vh, y + Math.round(vh * 0.8));
    await page.evaluate((v) => window.scrollTo(0, v), y);
    await page.waitForTimeout(1100);
    await page.screenshot({ path: path.join(out, `${String(i).padStart(2, '0')}-y${y}.png`) });
    i++;
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const live = await page.evaluate(() => ({ bag: !!document.querySelector('.hero-bag.is-live'), hair: !!document.querySelector('.field.is-live') }));
  console.log(JSON.stringify({ site, viewport: `${W}x${H}`, height: total, shots: i, horizontalOverflow: overflow, live, problems }, null, 1));
  await browser.close();
})();
