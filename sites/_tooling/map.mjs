// Draws a minimal street map (SVG) around a business from an OpenStreetMap extract.
//   node map.mjs <osm.xml> <lat> <lon> <out.svg> [widthMeters=900] [heightMeters=640]
// Streets become <path pathLength="1"> with a class per road type, so each page styles and animates them
// with its own CSS. The business sits at the exact centre of the drawing (the page draws the pin).
// Data © OpenStreetMap contributors (ODbL): the page shows the credit next to the map.
import fs from 'node:fs';

const [, , src, latS, lonS, out, wS = '900', hS = '640'] = process.argv;
if (!src || !out) throw new Error('usage: node map.mjs <osm.xml> <lat> <lon> <out.svg> [w] [h]');
const lat0 = Number(latS), lon0 = Number(lonS), W = Number(wS), H = Number(hS);
const xml = fs.readFileSync(src, 'utf8');

const nodes = new Map();
for (const m of xml.matchAll(/<node id="(\d+)"[^>]*?lat="([-\d.]+)" lon="([-\d.]+)"/g)) nodes.set(m[1], [Number(m[2]), Number(m[3])]);

const KX = Math.cos((lat0 * Math.PI) / 180) * 111320, KY = 110574;
const project = ([la, lo]) => [(lo - lon0) * KX, -(la - lat0) * KY];

const ways = [];
for (const m of xml.matchAll(/<way id="\d+"[^>]*>([\s\S]*?)<\/way>/g)) {
  const body = m[1];
  const tags = Object.fromEntries([...body.matchAll(/<tag k="([^"]+)" v="([^"]*)"/g)].map((t) => [t[1], t[2]]));
  const pts = [...body.matchAll(/<nd ref="(\d+)"/g)].map((r) => nodes.get(r[1])).filter(Boolean).map(project);
  if (pts.length > 1) ways.push({ tags, pts });
}

const CLASS = {
  trunk: 'r1', primary: 'r1', trunk_link: 'r2', primary_link: 'r2', secondary: 'r2', secondary_link: 'r3',
  tertiary: 'r3', tertiary_link: 'r3', residential: 'r4', unclassified: 'r4', living_street: 'r4', pedestrian: 'r5',
  service: 'r5',
};
const RANK = { r1: 1, r2: 2, r3: 3, r4: 4, r5: 5 };

// Douglas-Peucker, tolerance in metres
function simplify(pts, tol = 1.2) {
  if (pts.length < 3) return pts;
  const [a, b] = [pts[0], pts[pts.length - 1]];
  let idx = -1, max = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    const d = Math.abs(dy * p[0] - dx * p[1] + b[0] * a[1] - b[1] * a[0]) / len;
    if (d > max) { max = d; idx = i; }
  }
  if (max <= tol) return [a, b];
  return [...simplify(pts.slice(0, idx + 1), tol).slice(0, -1), ...simplify(pts.slice(idx), tol)];
}

const inView = ([x, y], pad = 60) => Math.abs(x) <= W / 2 + pad && Math.abs(y) <= H / 2 + pad;
const f = (n) => (Math.round(n * 10) / 10).toString();
const d = (pts) => 'M' + pts.map((p) => f(p[0]) + ' ' + f(p[1])).join('L');

const roads = [], parks = [], named = new Map();
for (const w of ways) {
  if (!w.pts.some((p) => inView(p))) continue;
  if (w.tags.leisure === 'park' && w.pts.length > 3) { parks.push(simplify(w.pts, 1.5)); continue; }
  const cls = CLASS[w.tags.highway];
  if (!cls) continue;
  if (cls === 'r5' && w.tags.service && w.tags.service !== 'alley') continue; // parking aisles, driveways
  const pts = simplify(w.pts);
  roads.push({ cls, pts, name: w.tags.name });
  if (w.tags.name && RANK[cls] <= 4) {
    const e = named.get(w.tags.name) || { cls, len: 0, segs: [] };
    for (let i = 1; i < pts.length; i++) {
      const [p, q] = [pts[i - 1], pts[i]];
      if (!inView(p, -40) || !inView(q, -40)) continue;
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      e.len += len;
      e.segs.push({ p, q, len });
    }
    if (RANK[cls] < RANK[e.cls]) e.cls = cls;
    named.set(w.tags.name, e);
  }
}

// Short Colombian street names: «Calle 84» → «Cl. 84», «Carrera 43» → «Cra. 43»
const short = (n) => n.replace(/^Calle\s/i, 'Cl. ').replace(/^Carrera\s/i, 'Cra. ').replace(/^Avenida\s/i, 'Av. ').replace(/^Diagonal\s/i, 'Dg. ').replace(/^Transversal\s/i, 'Tv. ');

// Label the busiest named streets once each, on their longest straight piece, away from the centre pin
const labels = [...named.entries()]
  .filter(([, e]) => e.segs.length)
  .sort((a, b) => RANK[a[1].cls] - RANK[b[1].cls] || b[1].len - a[1].len)
  .slice(0, 7)
  .map(([name, e]) => {
    const seg = e.segs
      // keep the label off the pin and away from the edges (narrow cards crop the sides)
      .filter((s) => { const cx = (s.p[0] + s.q[0]) / 2, cy = (s.p[1] + s.q[1]) / 2; return Math.hypot(cx, cy) > 80 && Math.abs(cx) < W / 2 - 130 && Math.abs(cy) < H / 2 - 60; })
      .sort((a, b) => b.len - a.len)[0];
    if (!seg || seg.len < 70) return null;
    let ang = (Math.atan2(seg.q[1] - seg.p[1], seg.q[0] - seg.p[0]) * 180) / Math.PI;
    if (ang > 90) ang -= 180;
    if (ang < -90) ang += 180;
    const cx = (seg.p[0] + seg.q[0]) / 2, cy = (seg.p[1] + seg.q[1]) / 2;
    return `<text class="lbl" transform="translate(${f(cx)} ${f(cy)}) rotate(${f(ang)})" dy="-9">${short(name)}</text>`;
  })
  .filter(Boolean);

roads.sort((a, b) => RANK[b.cls] - RANK[a.cls]); // minor first, major on top
const svg = [
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-W / 2} ${-H / 2} ${W} ${H}" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Mapa de las calles alrededor del local">`,
  `<g class="parks">${parks.map((p) => `<path d="${d(p)}Z"/>`).join('')}</g>`,
  `<g class="roads">${roads.map((r) => `<path class="${r.cls}" pathLength="1" d="${d(r.pts)}"/>`).join('')}</g>`,
  `<g class="labels">${labels.join('')}</g>`,
  `</svg>`,
].join('\n');
fs.writeFileSync(out, svg);
console.log(`${out}: ${roads.length} roads, ${parks.length} parks, labels: ${labels.length}, ${(svg.length / 1024).toFixed(1)} KB`);
console.log([...named.entries()].sort((a, b) => RANK[a[1].cls] - RANK[b[1].cls] || b[1].len - a[1].len).slice(0, 10).map(([n, e]) => `${n} (${e.cls}, ${Math.round(e.len)} m)`).join(' | '));
