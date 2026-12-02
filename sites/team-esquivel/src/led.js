// Seven-segment LED readout, like the interval timer on a gym wall. Unlit segments stay faintly visible,
// as on the real thing. Used for the live clock, the Google rating and the price slots.
//   <div class="led" data-led="06:00" aria-label="..."></div>  → ledRender(el)

const SEGMENTS = {
  '0': 'abcdef', '1': 'bc', '2': 'abged', '3': 'abgcd', '4': 'fgbc', '5': 'afgcd', '6': 'afgedc',
  '7': 'abc', '8': 'abcdefg', '9': 'abcdfg', '-': 'g', ' ': '', '_': 'd',
};

// One digit in a 60 x 104 box; bevelled bars, 9 units thick
const W = 60, H = 104, T = 9, G = 1.6;
const P = {
  a: [[T / 2 + G, T / 2], [T + G, 0], [W - T - G, 0], [W - T / 2 - G, T / 2], [W - T - G, T], [T + G, T]],
  g: [[T / 2 + G, H / 2], [T + G, H / 2 - T / 2], [W - T - G, H / 2 - T / 2], [W - T / 2 - G, H / 2], [W - T - G, H / 2 + T / 2], [T + G, H / 2 + T / 2]],
  d: [[T / 2 + G, H - T / 2], [T + G, H - T], [W - T - G, H - T], [W - T / 2 - G, H - T / 2], [W - T - G, H], [T + G, H]],
  f: [[T / 2, T / 2 + G], [T, T + G], [T, H / 2 - T / 2 - G], [T / 2, H / 2 - G], [0, H / 2 - T / 2 - G], [0, T + G]],
  e: [[T / 2, H / 2 + G], [T, H / 2 + T / 2 + G], [T, H - T - G], [T / 2, H - T / 2 - G], [0, H - T - G], [0, H / 2 + T / 2 + G]],
};
P.b = P.f.map(([x, y]) => [W - x, y]);
P.c = P.e.map(([x, y]) => [W - x, y]);
const pts = (list, dx) => list.map(([x, y]) => `${(x + dx).toFixed(1)},${y.toFixed(1)}`).join(' ');

function glyphs(text) {
  // splits «4,6» / «06:00» into digits and separators
  const out = [];
  for (const ch of String(text)) {
    if (ch === ':' || ch === ',' || ch === '.') out.push({ sep: ch });
    else out.push({ digit: SEGMENTS[ch] !== undefined ? ch : ' ' });
  }
  return out;
}

export function ledMarkup(text) {
  let x = 0;
  const parts = [];
  for (const g of glyphs(text)) {
    if (g.sep) {
      if (g.sep === ':') parts.push(`<rect class="s on" x="${x + 4}" y="${H * 0.3}" width="10" height="10" rx="2"/><rect class="s on" x="${x + 4}" y="${H * 0.62}" width="10" height="10" rx="2"/>`);
      else parts.push(`<rect class="s on" x="${x + 3}" y="${H - 11}" width="11" height="11" rx="2"/>`);
      x += 20;
      continue;
    }
    const on = SEGMENTS[g.digit];
    parts.push(`<g data-digit>${'abcdefg'.split('').map((s) => `<polygon class="s${on.includes(s) ? ' on' : ''}" data-s="${s}" points="${pts(P[s], x)}"/>`).join('')}</g>`);
    x += W + 14;
  }
  const width = x - 14;
  return `<svg viewBox="-6 -4 ${width + 22} ${H + 8}" aria-hidden="true" focusable="false"><g transform="skewX(-7) translate(8 0)">${parts.join('')}</g></svg>`;
}

export function ledRender(el, text = el.dataset.led) {
  el.innerHTML = ledMarkup(text);
  el.dataset.led = text;
}

/** Changes the lit segments in place (same layout), so the readout can count or flicker without re-rendering. */
export function ledSet(el, text) {
  const digits = el.querySelectorAll('[data-digit]');
  const chars = [...String(text)].filter((c) => c !== ':' && c !== ',' && c !== '.');
  if (digits.length !== chars.length) return ledRender(el, text);
  digits.forEach((g, i) => {
    const on = SEGMENTS[chars[i]] ?? '';
    for (const s of g.children) s.classList.toggle('on', on.includes(s.dataset.s));
  });
  el.dataset.led = text;
}
