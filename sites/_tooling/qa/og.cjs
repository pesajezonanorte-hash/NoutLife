// Link-preview images (WhatsApp, Facebook) and home-screen icons, composed from each site's own assets.
//   node og.cjs   (needs the local server on :5230)
const { createRequire } = require('module');
const path = require('path');
const fs = require('fs');
const req = createRequire('C:/Users/Administrator/NoutLife/apps/web/package.json');
const { chromium } = req('@playwright/test');
const B = 'http://127.0.0.1:5230';

const te = `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face{font-family:D;font-weight:500 900;src:url(${B}/team-esquivel/assets/fonts/te-sofia-sans-extra-condensed-normal.woff2)}
@font-face{font-family:T;font-weight:400 700;src:url(${B}/team-esquivel/assets/fonts/te-sofia-sans-normal.woff2)}
*{margin:0;box-sizing:border-box}body{width:1200px;height:630px;overflow:hidden;background:radial-gradient(90% 90% at 78% 0%,#1d4294 0%,#0d2350 55%,#081634 100%);color:#f1f1ec;font-family:T;position:relative}
.lamp{position:absolute;right:40px;top:-120px;width:620px;height:620px;border-radius:50%;background:radial-gradient(closest-side,rgba(170,196,255,.28),transparent)}
.bag{position:absolute;right:70px;bottom:-40px;height:700px}
.copy{position:absolute;left:72px;top:62px}
.brand{font:900 30px/1 D;letter-spacing:.03em;text-transform:uppercase}.brand small{display:block;font:600 13px/1.4 T;letter-spacing:.16em;color:#a7b2c7;margin-top:4px;text-transform:none}
h1{font:900 150px/.8 D;text-transform:uppercase;margin-top:44px;letter-spacing:.004em}
p{font-size:25px;color:#d3daea;margin-top:28px}
.chip{display:inline-flex;align-items:center;gap:12px;margin-top:26px;padding:12px 20px;border-radius:14px;background:#d42f17;font:700 22px/1 T}
.url{position:absolute;left:72px;bottom:34px;font:600 18px/1 T;color:#a7b2c7;letter-spacing:.02em}
</style></head><body><div class="lamp"></div><img class="bag" src="${B}/team-esquivel/assets/img/saco.webp">
<div class="copy"><div class="brand">Team Esquivel<small>Fitness Center · Barranquilla</small></div><h1>Entrena<br>como<br>peleador</h1></div>
<div class="url">Boxeo, CrossFit y funcional · teamesquivel.noutlife.site</div></body></html>`;

const fb = `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face{font-family:S;font-weight:300 600;src:url(${B}/fray-bray/assets/fonts/fb-newsreader-normal.woff2)}
@font-face{font-family:H;font-weight:400 700;src:url(${B}/fray-bray/assets/fonts/fb-hanken-grotesk-normal.woff2)}
*{margin:0;box-sizing:border-box}body{width:1200px;height:630px;overflow:hidden;background:#16120f;color:#eef0ee;font-family:H;position:relative}
.hair{position:absolute;right:-140px;bottom:-60px;width:1150px;opacity:.95}
.shade{position:absolute;inset:0;background:linear-gradient(90deg,#16120f 0%,rgba(22,18,15,.85) 38%,transparent 66%)}
.copy{position:absolute;left:72px;top:64px}
.brand{font:400 34px/1 S}.brand small{display:block;font:500 14px/1.4 H;letter-spacing:.1em;color:#a59d95;margin-top:6px}
h1{font:400 96px/.98 S;letter-spacing:-.028em;margin-top:42px;max-width:9ch}
p{font-size:24px;color:#d7d1ca;margin-top:20px;max-width:26ch;line-height:1.35}
.url{position:absolute;left:72px;bottom:36px;font:500 18px/1 H;color:#a59d95}
</style></head><body><img class="hair" src="${B}/fray-bray/assets/img/cabello.webp"><div class="shade"></div>
<div class="copy"><div class="brand">Fray Bray<small>Prótesis capilar y barbería</small></div><h1>Vuelve a verte como tú.</h1><p>Prótesis capilar sin cirugía en el norte de Barranquilla.</p></div>
<div class="url">Cotiza con una foto por WhatsApp · fraybray.noutlife.site</div></body></html>`;

(async () => {
  const browser = await chromium.launch({ executablePath: 'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1187/chrome-win/chrome.exe' });
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  for (const [site, html] of [['team-esquivel', te], ['fray-bray', fb]]) {
    // same origin as the fonts (fonts need CORS from about:blank)
    const file = path.join(__dirname, `og-${site}.html`);
    fs.writeFileSync(file, html);
    await page.goto(`${B}/_tooling/qa/og-${site}.html`, { waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: path.join(__dirname, `../out/web/og-${site}.png`) });
    // home-screen icon from the favicon
    const icon = await browser.newPage({ viewport: { width: 180, height: 180 } });
    await icon.setContent(`<body style="margin:0;background:${site === 'fray-bray' ? '#16120f' : '#0d2350'}"><img src="${B}/${site}/assets/img/favicon.svg" style="width:180px;height:180px;display:block"></body>`, { waitUntil: 'networkidle' });
    await icon.screenshot({ path: path.join(__dirname, `../../${site}/assets/img/apple-touch-icon.png`) });
    await icon.close();
  }
  await browser.close();
  console.log('ok');
})();
