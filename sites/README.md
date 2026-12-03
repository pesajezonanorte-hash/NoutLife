# sites — client websites on noutlife.site

Static sites for local businesses that asked Voltio for a page. Each client folder is a complete,
self-contained static site (no build on the server), deployed as its own Vercel project with a
`*.noutlife.site` subdomain. The business offer itself lives in Voltio at
**https://voltio.noutlife.site/negocios**.

| Folder | Live | Vercel project | Status |
|---|---|---|---|
| `team-esquivel/` | https://teamesquivel.noutlife.site | `cliente-team-esquivel` | preview for the client's approval (noindex) |
| `fray-bray/` | https://fraybray.noutlife.site | `cliente-fray-bray` | preview for the client's approval (noindex) |
| `balber-vip/` | https://balbervip.noutlife.site | `cliente-balbervip` | preview with a real booking system in demo mode (noindex) |
| (root `index.html` + `vercel.json`) | mostrador.noutlife.site | `noutlife-sitios` | temporary redirect to Voltio /negocios |

Business facts on the pages come from each business's Google Maps listing, its WhatsApp auto-reply
and what the owner told us (see `centro-de-mando/clientes-paginas.md` on the sales machine). Nothing
is invented: prices the gym has not sent show «Precio por confirmar», and every before/after image
on Fray Bray is labelled as a simulation.

## Editing a site

- Text, links and WhatsApp messages: `index.html` (each button's message is in its `data-wa`).
- Team Esquivel prices: put the value in `data-precio` on each `.plan` (for example
  `data-precio="120.000"`); the LED board lights it up and the note changes to «Pesos colombianos».
- Styles: `assets/css/site.css`. Behaviour: `src/*.js` (shared pieces in `_tooling/shared/`).
- After editing `src/` or `_tooling/shared/`, rebuild the JS: `cd _tooling && npm install && node bundle.mjs`.
  The built files in `assets/js/` are committed, so deploys need no build step.
- Swap a render for a real photo: keep the same file name and size, or update `src`, `srcset`,
  `width` and `height` in `index.html`.

## Assets and how they were made

- Training gear (glove, kettlebell, medicine ball): `_tooling/blender/gym_props.py`
  (`blender -b --factory-startup --python gym_props.py -- --item glove --out ../out/glove.png --size 1400 --samples 128`).
- Fray Bray before/after: `_tooling/blender/mannequin.py` puts numpy-generated hair on Blender
  Studio's CC0 «Human Base Meshes» head, painted as a plaster mannequin
  (`-- --variant antes|despues --view front|crown|side`). It needs the bundle at
  `~/Tools/Blender/assets/human-base-meshes-bundle-v1.4.1/`.
- Street maps: `node _tooling/map.mjs <osm.xml> <lat> <lon> <out.svg> 760 680`, from an extract of
  `https://api.openstreetmap.org/api/0.6/map?bbox=<lon-0.0052>,<lat-0.0042>,<lon+0.0052>,<lat+0.0042>`.
  The pages credit OpenStreetMap contributors next to the map (ODbL).
- Heavy bag and hair field: real-time WebGL in `src/bag.js` (three.js) and `src/hair.js` (raw WebGL2).
  Their still fallbacks (`saco.webp`, `cabello.webp`), the link previews (`og.jpg`) and the
  home-screen icons come from `_tooling/qa/stills.cjs` and `_tooling/qa/og.cjs`.
- QA: `_tooling/qa/shoot.cjs` (screenshots down the page), `perf.cjs` (scroll fps, LCP, CLS),
  `mapshot.cjs`. They expect the folder served on port 5230 (`python -m http.server 5230` here).

## BALBER VIP: a site with a booking system

The barbershop site books real appointments through the generic `booking` module of the NoutLife API
(`/api/v1/booking`, tables `booking_*`). `vercel.json` rewrites `/api/v1/booking/*` to the API, so the page,
`/cita` (change or cancel with the private link) and `/panel` (owner and barbers) call their own origin.

- Business data: prices, durations, hours and rules live in the database and are edited in `/panel`. The initial
  public data is `balber-vip/data/negocio.json`, loaded once with `apps/api/scripts/booking-seed.ts`. Staff names
  come from a local file that is never committed, and nobody is shown on the page without `consent`.
- Bookings closed (the default): the page works fully, offers WhatsApp, and booking runs in demo mode with the test
  code shown in the panel (Más → Reservas). Demo appointments are marked and never block a real client.
- Bake the database data into the HTML before bundling: `node _tooling/bake-balber.mjs --api <profile url>`.
- Photos of the shop and the preview logo live in `balber-vip/media/`, which git ignores and the Vercel CLI
  deploys from the folder (`.vercelignore` does not list it). Team photos are never files: they go to the database
  from the panel, and only with consent.
- 3D: `node _tooling/build-balber-3d.mjs` (Blender 4.5 script `blender/balber_chair.py`, meshopt); stills, share
  image and icons: `node _tooling/qa/balber-stills.cjs`.
- Local run: a throwaway Postgres, the API from this repo with `JWT_SECRET`, `BOOKING_PANEL_USER_IDS` and
  `CORS_ORIGIN=http://localhost:5231`, then `API_URL=http://localhost:3011 node _tooling/serve.mjs balber-vip 5231`.
  QA: `qa/balber-e2e.cjs`, `qa/balber-a11y.cjs`, `qa/balber-perf.cjs`, `qa/balber-tour.cjs`.
- Panel entry: `/panel` sends the owner to `https://noutlife.site/negocio/entrar?b=balber-vip` (Google sign-in,
  no onboarding), which returns a 2-minute link that becomes a 16-hour panel session. Owners must be listed in
  `BOOKING_PANEL_USER_IDS` (noutlife-api) and have a membership; barbers only need the membership the owner adds.
- Launch, once the owner approves: switch on «Reservas abiertas» in the panel; remove the robots `noindex` meta from
  `index.html`, `cita.html` and `privacidad.html` (keep it on `panel/`), the `X-Robots-Tag` header in
  `vercel.json` and the `.preview` strip in `index.html`; deploy again.

## Deploy

```
cd sites/<client>
npx vercel@latest deploy --prod --yes --scope sidpesaje
```

The first time, link the folder (`npx vercel@latest link --yes --project cliente-<client> --scope sidpesaje`),
delete the `.env.local` that `link` writes, and attach the subdomain
(`npx vercel@latest domains add <name>.noutlife.site cliente-<client> --scope sidpesaje`).
noutlife.site uses Vercel DNS with a wildcard, so one-level subdomains work right away.

When a client approves and pays: remove `<meta name="robots" content="noindex">` and the
`X-Robots-Tag` header in `vercel.json`, remove the «Vista previa» strip, and move the folder to the
client's own domain on hosting that allows commercial use (Cloudflare Pages or Netlify; Vercel Hobby
does not).

Never put the owner's personal data (phone, Nequi, address, ID) in this folder.
