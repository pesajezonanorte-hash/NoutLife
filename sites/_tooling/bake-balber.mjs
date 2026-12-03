// Hornea en sites/balber-vip/index.html lo que viene de la base del negocio (servicios, horario, equipo
// según consentimiento, datos estructurados) y el techo de hexágonos, para que la página se vea completa
// sin JS y sin API. En el navegador, main.js vuelve a pintar esas mismas piezas con los datos en vivo.
//   node bake-balber.mjs [--api http://localhost:3011/api/v1/booking/b/balber-vip] [--profile perfil.json]
import fs from 'node:fs';
import path from 'node:path';
import { hexCeiling, hoursHtml, jsonLd, servicesHtml, teamHtml } from '../balber-vip/src/render.js';

const args = process.argv.slice(2);
const opt = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const file = path.resolve(import.meta.dirname, '../balber-vip/index.html');
const SITE = 'https://balbervip.noutlife.site';

const profile = opt('--profile')
  ? JSON.parse(fs.readFileSync(opt('--profile'), 'utf8'))
  : await (await fetch(opt('--api', 'http://localhost:3011/api/v1/booking/b/balber-vip'))).json();
if (!profile?.slug) throw new Error('No llegó el perfil del negocio');

const blocks = {
  jsonld: jsonLd(profile, SITE),
  techo: hexCeiling({ rings: 5, size: 72 }),
  servicios: servicesHtml(profile),
  horario: hoursHtml(profile),
  equipo: teamHtml(profile, (id) => `/api/v1/booking/b/${profile.slug}/staff/${id}/photo`),
};

let html = fs.readFileSync(file, 'utf8');
for (const [name, content] of Object.entries(blocks)) {
  const re = new RegExp(`(<!--bake:${name}-->)[\\s\\S]*?(<!--/bake:${name}-->)`);
  if (!re.test(html)) throw new Error(`Falta el marcador bake:${name}`);
  html = html.replace(re, (_, a, b) => `${a}\n${content}\n${b}`);
}
fs.writeFileSync(file, html);
console.log(`index.html horneado: ${profile.services.length} servicios, ${profile.staff.length} personas con consentimiento, ${(html.length / 1024).toFixed(1)} KB`);
