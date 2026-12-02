// Scrolls the map into view, waits for its draw-in animation, screenshots the map card.
const { createRequire } = require('module');
const req = createRequire('C:/Users/Administrator/NoutLife/apps/web/package.json');
const { chromium } = req('@playwright/test');
(async () => {
  const browser = await chromium.launch({ executablePath: 'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1187/chrome-win/chrome.exe' });
  const page = await browser.newPage({ viewport: { width: +process.argv[3] || 1440, height: 900 } });
  await page.goto(`http://127.0.0.1:5230/${process.argv[2]}/`, { waitUntil: 'load' });
  await page.waitForTimeout(1000);
  await page.evaluate(() => { const m = document.getElementById('map'); window.scrollTo(0, m.getBoundingClientRect().top + scrollY - 120); });
  await page.waitForTimeout(4500);
  await page.locator('#map').screenshot({ path: `shots/map-${process.argv[2]}.png` });
  await browser.close();
})();
