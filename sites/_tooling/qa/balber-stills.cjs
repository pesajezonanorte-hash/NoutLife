// Imágenes fijas de BALBER VIP sacadas de la propia escena 3D (servida en el puerto 5231):
//   assets/img/sillon.webp        respaldo del escenario de servicios (sin WebGL, ahorro de datos, equipos lentos)
//   assets/img/og.jpg             vista previa al compartir (1200×630)
//   assets/img/apple-touch-icon.png, icon-192.png, icon-512.png   desde favicon.svg
// Usa la GPU real (d3d11); luego convierte con el ffmpeg completo.
const path = require('node:path');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { chromium } = require('C:/Users/Administrator/NoutLife/node_modules/playwright-core');
const site = path.resolve(__dirname, '../../balber-vip');
const img = path.join(site, 'assets/img');
const ffmpeg = 'C:/Users/Administrator/curseforge/minecraft/Instances/REPLAY/ffmpeg.exe';
const tmp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'bv-stills-'));
(async () => {
  const browser = await chromium.launch({ executablePath: 'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1187/chrome-win/chrome.exe', args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] });

  // Sillón: escenario de escritorio (4:5), sin servicios elegidos (luz neutra), a 2x.
  const page = await browser.newPage({ viewport: { width: 1366, height: 1300 }, deviceScaleFactor: 2 });
  await page.goto('http://localhost:5231/', { waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.querySelector('.sillon')?.classList.contains('con-3d'), null, { timeout: 30000 });
  await page.evaluate(() => { const el = document.querySelector('.escenario'); window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 40); });
  await page.waitForTimeout(3500);
  await page.addStyleTag({ content: '.sillon{border-color:transparent!important;border-radius:0!important}' });
  await page.waitForTimeout(400);
  await page.locator('.sillon').screenshot({ path: path.join(tmp, 'sillon.png') });

  // Vista previa al compartir: la portada real a 1200×630, sin franja, cabecera ni botones.
  const og = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  await og.goto('http://localhost:5231/', { waitUntil: 'networkidle' });
  await og.addStyleTag({ content: '.preview,.nav,.hero-ctas,.estado,.estado-extra,.barra{display:none!important} .hero{min-height:630px!important;padding-bottom:110px!important} .hero-titulo,.hero-lead{opacity:1!important;transform:none!important;animation:none!important}' });
  await og.waitForFunction(() => document.querySelector('#escena')?.classList.contains('con-3d'), null, { timeout: 30000 });
  await og.waitForTimeout(4000);
  await og.screenshot({ path: path.join(tmp, 'og.png') });

  // Iconos desde el favicon.
  const svg = fs.readFileSync(path.join(img, 'favicon.svg'), 'utf8');
  for (const size of [180, 192, 512]) {
    const icon = await browser.newPage({ viewport: { width: size, height: size } });
    await icon.setContent(`<style>html,body{margin:0;background:#0E0B09}svg{width:${size}px;height:${size}px;display:block}</style>${svg.replace('rx="14"', 'rx="0"')}`);
    await icon.screenshot({ path: path.join(img, size === 180 ? 'apple-touch-icon.png' : `icon-${size}.png`) });
    await icon.close();
  }
  await browser.close();

  execFileSync(ffmpeg, ['-v', 'error', '-y', '-i', path.join(tmp, 'sillon.png'), '-vf', 'scale=900:-2:flags=lanczos', '-c:v', 'libwebp', '-quality', '82', path.join(img, 'sillon.webp')]);
  execFileSync(ffmpeg, ['-v', 'error', '-y', '-i', path.join(tmp, 'og.png'), '-q:v', '3', path.join(img, 'og.jpg')]);
  fs.rmSync(tmp, { recursive: true, force: true });
  for (const f of ['sillon.webp', 'og.jpg', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png']) console.log(f, (fs.statSync(path.join(img, f)).size / 1024).toFixed(1), 'KB');
})().catch((e) => { console.error(e); process.exit(1); });
