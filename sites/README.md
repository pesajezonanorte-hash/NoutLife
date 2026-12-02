# sites — redirect for mostrador.noutlife.site

The web/menu/catalog offer now lives inside Voltio at **https://voltio.noutlife.site/negocios**
(Voltio repo: `src/store/Business.tsx`, `src/lib/services.ts`, demos in `public/negocios/ejemplos/`).

This folder only keeps the old address working: the Vercel project `noutlife-sitios` (team `sidpesaje`,
CLI deploy, not connected to Git) answers `mostrador.noutlife.site` with a temporary redirect:

- `/ejemplos/menu/` → `voltio.noutlife.site/negocios/ejemplos/menu.html`
- `/ejemplos/gimnasio/` → `voltio.noutlife.site/negocios/ejemplos/gimnasio.html`
- everything else → `voltio.noutlife.site/negocios`

Deploy: `cd sites && npx vercel@latest deploy --prod --yes --scope sidpesaje`

Never put the owner's personal data (phone, Nequi, address, ID) in this folder or in Voltio's code:
public contact comes from Voltio's store settings.
