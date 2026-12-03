// Rendimiento de BALBER VIP en la GPU real (Intel UHD 630 aquí), contra el servidor local o producción.
//   node qa/balber-perf.cjs phone|desktop [url]
// phone: 390×844, CPU 4× más lenta y red móvil (150 ms, 1,6 Mbps) para la carga; luego scroll a paso de dedo.
// Imprime LCP, CLS, cuándo se puede reservar, cuándo entra el 3D y los fps al desplazar toda la página.
const { chromium } = require('C:/Users/Administrator/NoutLife/node_modules/playwright-core');
const [mode = 'phone', url = 'http://localhost:5231/'] = process.argv.slice(2);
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
    window.__lcp = 0; window.__cls = 0; window.__marks = {};
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lcp = e.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; }).observe({ type: 'layout-shift', buffered: true });
    const watch = () => {
      const esc = document.getElementById('escena');
      if (esc?.classList.contains('con-3d') && !window.__marks.scene) window.__marks.scene = performance.now();
      if (!window.__marks.interactive && document.querySelector('[data-reservar]') && performance.getEntriesByType('resource').some((r) => r.name.includes('/assets/js/main.js') && r.responseEnd > 0) && window.__bvReady) window.__marks.interactive = performance.now();
      requestAnimationFrame(watch);
    };
    requestAnimationFrame(watch);
    document.addEventListener('click', () => {}, true);
  });
  const cdp = await ctx.newCDPSession(page);
  if (phone) {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 });
  }
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForTimeout(2500); // el LCP deja de medirse con la primera interacción: primero se deja asentar
  const firstPaint = await page.evaluate(() => ({ lcp: Math.round(window.__lcp), cls: +window.__cls.toFixed(4) }));
  // ¿Cuándo responde «Reservar»? Se toca y se mide hasta que la hoja aparece.
  const t0 = Date.now();
  await page.getByRole('button', { name: 'Reservar turno' }).click();
  await page.getByRole('dialog').waitFor({ timeout: 30000 });
  const bookingMs = Date.now() - t0;
  await page.getByRole('button', { name: 'Cerrar la reserva' }).click();
  await page.waitForTimeout(phone ? 9000 : 5000);
  if (phone) await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  const load = await page.evaluate(() => ({ clsTotal: +window.__cls.toFixed(4), sceneAt: Math.round(window.__marks.scene ?? -1) }));
  Object.assign(load, firstPaint);

  await page.evaluate(() => {
    window.__frames = []; window.__long = [];
    let last = performance.now();
    const tick = (t) => { const d = t - last; window.__frames.push(d); if (d > 33.4) window.__long.push([Math.round(d), Math.round(scrollY)]); last = t; if (!window.__stop) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
  const total = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
  if (phone) {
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
  console.log(JSON.stringify({
    mode, url, ...load, bookingOpensMs: bookingMs,
    fps: +(1000 / avg).toFixed(1), p95ms: +sorted[Math.floor(sorted.length * 0.95)].toFixed(1),
    over33ms: frames.filter((f) => f > 33.4).length, frames: frames.length,
    reachedBottom: (await page.evaluate(() => scrollY)) >= total - 10,
  }));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
