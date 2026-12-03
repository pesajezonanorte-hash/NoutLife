// Accesibilidad de BALBER VIP: axe-core (WCAG 2.2 A/AA) en cada pantalla, reserva completa solo con teclado
// y objetivos táctiles de al menos 44 px en celular.
//   DEMO_CODE=PRUEBA-XXXX PANEL_URL=<enlace de paso local> node qa/balber-a11y.cjs [base]
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('C:/Users/Administrator/NoutLife/node_modules/playwright-core');
const base = process.argv[2] ?? 'http://localhost:5231';
const axeSource = fs.readFileSync(path.join(__dirname, '../node_modules/axe-core/axe.min.js'), 'utf8');
const results = [];

async function audit(page, label) {
  await page.addScriptTag({ content: axeSource });
  const r = await page.evaluate(async () => window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] }, resultTypes: ['violations'] }));
  const v = r.violations.map((x) => `${x.id} (${x.impact}): ${x.nodes.length} × ${x.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(' | ')}`);
  results.push([label, v]);
  console.log(`${v.length ? '✖' : '✔'} axe ${label}${v.length ? `\n    ${v.join('\n    ')}` : ''}`);
}

async function targets(page, label, scope = 'body') {
  const small = await page.evaluate((sel) => [...document.querySelector(sel).querySelectorAll('button, a[href], input:not([type=hidden]), select, textarea, summary, [role=switch]')]
    .filter((el) => {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden') return false;
      if (el.matches('input[type=radio], input[type=checkbox]')) { const l = el.closest('label'); if (l) { const lr = l.getBoundingClientRect(); return lr.height < 44 && lr.width < 44; } }
      if (el.closest('.sr, .trampa, .sprite')) return false;
      // Enlaces dentro de un párrafo son texto, no botones (WCAG 2.5.8 los exceptúa).
      if (el.tagName === 'A' && el.closest('p, li, figcaption, label') && !el.classList.contains('btn')) return false;
      return r.height < 44 || r.width < 44;
    })
    .map((el) => `${el.tagName.toLowerCase()}.${[...el.classList].join('.')} "${(el.getAttribute('aria-label') || el.textContent).trim().slice(0, 24)}" ${Math.round(el.getBoundingClientRect().width)}×${Math.round(el.getBoundingClientRect().height)}`), scope);
  console.log(`${small.length ? '✖' : '✔'} objetivos ≥ 44 px ${label}${small.length ? `\n    ${small.join('\n    ')}` : ''}`);
  results.push([`targets ${label}`, small]);
}

(async () => {
  const browser = await chromium.launch({ executablePath: 'C:/Users/Administrator/AppData/Local/ms-playwright/chromium-1187/chrome-win/chrome.exe' });
  const ctx = await browser.newContext({ viewport: { width: 360, height: 760 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, reducedMotion: 'reduce', bypassCSP: true });
  const page = await ctx.newPage();
  await page.goto(base, { waitUntil: 'networkidle' });
  await audit(page, 'portada (movimiento reducido)');
  await targets(page, 'portada');
  await page.getByRole('button', { name: 'Reservar turno' }).click();
  await page.getByRole('dialog').waitFor();
  await audit(page, 'reserva: servicios');
  await targets(page, 'reserva: servicios', '.reserva-hoja');
  await page.getByRole('dialog').getByRole('button', { name: /Corte VIP/ }).click();
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.locator('.celda.libre').first().waitFor();
  await audit(page, 'reserva: día y hora');
  await targets(page, 'reserva: día y hora', '.reserva-hoja');
  await page.locator('.celda.libre').first().click();
  await page.getByRole('button', { name: 'Continuar' }).click();
  await audit(page, 'reserva: datos');
  await targets(page, 'reserva: datos', '.reserva-hoja');
  await page.goto(`${base}/cita#t=${'x'.repeat(43)}`, { waitUntil: 'networkidle' });
  await page.getByRole('heading').first().waitFor();
  await audit(page, 'cita (enlace inválido)');
  await page.goto(`${base}/privacidad`, { waitUntil: 'networkidle' });
  await audit(page, 'aviso de privacidad');
  await page.goto(`${base}/panel/`, { waitUntil: 'networkidle' });
  await audit(page, 'panel: entrar');
  if (process.env.PANEL_URL) {
    const p = await ctx.newPage();
    await p.goto(process.env.PANEL_URL, { waitUntil: 'networkidle' });
    await p.getByRole('heading', { name: 'Hoy' }).waitFor({ timeout: 15000 });
    await audit(p, 'panel: hoy');
    await targets(p, 'panel: hoy', '.p-tabs');
    await p.getByRole('button', { name: '+ Cita' }).click();
    await audit(p, 'panel: nueva cita');
  }

  // Reserva solo con teclado (escritorio): Tab, Enter, espacio y flechas.
  const kb = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  await kb.goto(base, { waitUntil: 'networkidle' });
  await kb.locator('.hero-ctas [data-reservar]').focus();
  await kb.keyboard.press('Enter');
  await kb.getByRole('dialog').waitFor();
  assert.equal(await kb.evaluate(() => document.activeElement?.id), 'reserva-titulo', 'el foco entra a la hoja');
  await kb.keyboard.press('Tab'); // cerrar
  for (let i = 0; i < 4 && !(await kb.evaluate(() => document.activeElement?.classList.contains('srv'))); i++) await kb.keyboard.press('Tab');
  await kb.keyboard.press('Space'); // primer servicio
  let guard = 0;
  while (guard++ < 40 && !(await kb.evaluate(() => document.activeElement?.textContent === 'Continuar'))) await kb.keyboard.press('Tab');
  await kb.keyboard.press('Enter');
  await kb.locator('.celda.libre').first().waitFor();
  guard = 0;
  while (guard++ < 60 && !(await kb.evaluate(() => document.activeElement?.matches('.celda input')))) await kb.keyboard.press('Tab');
  await kb.keyboard.press('ArrowRight'); // flechas dentro del grupo de horas (salta las ocupadas)
  await kb.keyboard.press('Space');
  const chosen = await kb.evaluate(() => document.querySelector('.celda.sel input')?.value ?? null);
  assert.ok(chosen, 'se eligió una hora con el teclado');
  guard = 0;
  while (guard++ < 80 && !(await kb.evaluate(() => document.activeElement?.textContent === 'Continuar'))) await kb.keyboard.press('Tab');
  await kb.keyboard.press('Enter');
  await kb.getByLabel('Nombre', { exact: true }).waitFor();
  assert.equal(await kb.evaluate(() => document.activeElement?.id), 'reserva-titulo');
  await kb.keyboard.press('Escape');
  await kb.waitForTimeout(400);
  assert.equal(await kb.locator('.reserva').count(), 0, 'Escape cierra la hoja');
  assert.equal(await kb.evaluate(() => document.activeElement?.matches('[data-reservar]')), true, 'el foco vuelve al botón que la abrió');
  console.log('✔ reserva completa con teclado: entrar, servicio, hora con flechas, datos, Escape devuelve el foco');

  const fails = results.filter(([, v]) => v.length);
  console.log(fails.length ? `\n${fails.length} grupos con hallazgos` : '\nsin hallazgos');
  await browser.close();
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error('✖', e.message); process.exit(1); });
