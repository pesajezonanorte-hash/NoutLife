// Bundles each client site's src/main.js (plus src/cita.js and src/panel.jsx when a site has them) into its assets/js
// (ES modules, code-split, minified). JSX compiles to Preact (only the sites that use it import it).
// The built files are committed, so the sites deploy as plain static folders with no build step.
//   node bundle.mjs            build every site
//   node bundle.mjs fray-bray  build one
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const wanted = process.argv.slice(2);
const sites = fs.readdirSync(root).filter((d) => fs.existsSync(path.join(root, d, 'src', 'main.js')) && (!wanted.length || wanted.includes(d)));
const ENTRIES = ['main.js', 'cita.js', 'panel.jsx'];

for (const site of sites) {
  const out = path.join(root, site, 'assets', 'js');
  fs.rmSync(out, { recursive: true, force: true });
  const result = await esbuild.build({
    entryPoints: ENTRIES.map((e) => path.join(root, site, 'src', e)).filter((f) => fs.existsSync(f)),
    bundle: true,
    splitting: true,
    format: 'esm',
    minify: true,
    target: ['es2020', 'chrome90', 'safari15', 'firefox90'],
    outdir: out,
    entryNames: '[name]',
    chunkNames: 'c-[name]-[hash]',
    nodePaths: [path.join(import.meta.dirname, 'node_modules')],
    legalComments: 'none',
    jsx: 'automatic',
    jsxImportSource: 'preact',
    metafile: true,
    logLevel: 'warning',
  });
  const sizes = Object.entries(result.metafile.outputs).map(([f, o]) => `${path.basename(f)} ${(o.bytes / 1024).toFixed(1)} KB`);
  console.log(`${site}: ${sizes.join(', ')}`);
}
