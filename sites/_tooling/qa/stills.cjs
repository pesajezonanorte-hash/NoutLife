// Renders the static fallbacks from the live WebGL scenes (shown before the 3D loads, and to visitors
// without WebGL, with reduced motion or with data saver):
//   node stills.cjs bag   → ../out/web/saco.png      (transparent, 900x1300)
//   node stills.cjs hair  → ../out/web/cabello.png   (1600x1000, full density)
const { createRequire } = require('module');
const path = require('path');
const req = createRequire('C:/Users/Administrator/NoutLife/apps/web/package.json');
const { chromium } = req('@playwright/test');
const which = process.argv[2];

(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1187/chrome-win/chrome.exe',
    args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'],
  });
  if (which === 'bag') {
    // desktop canvas is 52% of the width: 1731 px wide makes a 900 px canvas
    const page = await browser.newPage({ viewport: { width: 1731, height: 1300 } });
    await page.goto('http://127.0.0.1:5230/team-esquivel/', { waitUntil: 'load' });
    await page.addStyleTag({ content: '.preview,.nav{display:none!important}.hero{background:transparent!important;min-height:1300px!important}.hero::after,.hero-lamp,.bag-hint,.bag-count,.bag-still{display:none!important}body{background:transparent!important}' });
    await page.waitForTimeout(11000);
    const canvas = page.locator('#bag');
    await canvas.screenshot({ path: path.join(__dirname, '../out/web/saco.png'), omitBackground: true });
  } else if (which === 'hair') {
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    await page.goto('http://127.0.0.1:5230/fray-bray/', { waitUntil: 'load' });
    await page.addStyleTag({ content: '.preview,.nav,.hero-copy,.claims,.hint,.meter,.field-still{display:none!important}.field::after{display:none!important}' });
    await page.waitForTimeout(2500);
    // jump the story to the end so the hair is full, then return to the top with the hair kept full
    await page.evaluate(() => { const h = document.querySelector('.hero'); window.scrollTo(0, h.offsetHeight - innerHeight); });
    await page.waitForTimeout(4000);
    const box = await page.locator('.field').boundingBox();
    await page.screenshot({ path: path.join(__dirname, '../out/web/cabello.png'), clip: box });
  }
  await browser.close();
  console.log('ok', which);
})();
