// Scroll performance + load metrics on the real GPU.
//   node perf.cjs <site> desktop|phone
// desktop: 1440x900, wheel scrolling (Lenis)   phone: 390x844, frame-paced scrolling, CPU slowed 4x
// Prints LCP, CLS, average fps, p95 frame time and frames over 33 ms while scrolling the whole page.
const { createRequire } = require('module');
const req = createRequire('C:/Users/Administrator/NoutLife/apps/web/package.json');
const { chromium } = req('@playwright/test');
const [site, mode = 'desktop'] = process.argv.slice(2);
const phone = mode === 'phone';

(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1187/chrome-win/chrome.exe',
    args: ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'],
  });
  const ctx = await browser.newContext(phone
    ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }
    : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.addInitScript(() => {
    window.__lcp = 0; window.__cls = 0;
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lcp = e.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; }).observe({ type: 'layout-shift', buffered: true });
  });
  const cdp = await ctx.newCDPSession(page);
  if (phone) await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.goto(`http://127.0.0.1:5230/${site}/`, { waitUntil: 'load' });
  await page.waitForTimeout(4000); // fonts, idle work, the 3D scene

  const load = await page.evaluate(() => ({ lcp: Math.round(window.__lcp), cls: +window.__cls.toFixed(4) }));
  await page.evaluate(() => {
    window.__frames = [];
    let last = performance.now();
    window.__long = [];
    const tick = (t) => { const d = t - last; window.__frames.push(d); if (d > 33.4) window.__long.push([Math.round(d), Math.round(scrollY)]); last = t; if (!window.__stop) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
  const total = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
  if (phone) {
    // headless Chromium ignores synthetic touch flings, so scroll 14 px per frame (~840 px/s, a steady thumb)
    await page.evaluate((max) => new Promise((done) => { const step = () => { window.scrollBy(0, 14); if (scrollY >= max - 2) done(); else requestAnimationFrame(step); }; requestAnimationFrame(step); }), total);
    await page.waitForTimeout(800);
  } else {
    await page.mouse.move(720, 450);
    for (let i = 0; i < 400; i++) {
      await page.mouse.wheel(0, 90);
      await page.waitForTimeout(16);
      if (i % 40 === 0 && (await page.evaluate(() => scrollY)) >= total - 5) break;
    }
    await page.waitForTimeout(1200);
  }
  const frames = await page.evaluate(() => { window.__stop = true; return window.__frames.slice(2); });
  const sorted = [...frames].sort((a, b) => a - b);
  const avg = frames.reduce((a, b) => a + b, 0) / frames.length;
  const out = {
    site, mode, ...load,
    frames: frames.length,
    fps: +(1000 / avg).toFixed(1),
    p95ms: +sorted[Math.floor(sorted.length * 0.95)].toFixed(1),
    over33ms: frames.filter((f) => f > 33.4).length,
    over50ms: frames.filter((f) => f > 50).length,
    reachedBottom: (await page.evaluate(() => scrollY)) >= total - 10,
    long: await page.evaluate(() => window.__long),
    sections: await page.evaluate(() => [...document.querySelectorAll('main > section, main > div, .hero')].map((el) => [el.id || el.className.split(' ')[0], Math.round(el.getBoundingClientRect().top + scrollY)])),
  };
  console.log(JSON.stringify(out));
  await browser.close();
})();
