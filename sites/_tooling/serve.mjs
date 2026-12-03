// Local stand-in for Vercel: serves one client site with its vercel.json headers, cleanUrls and rewrites.
// External rewrites (the site's /api/v1/... → the API) are proxied to API_URL instead of production.
//   API_URL=http://localhost:3011 node serve.mjs balber-vip [port=5231]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const site = process.argv[2];
const port = Number(process.argv[3] ?? 5231);
const apiUrl = process.env.API_URL ?? 'http://localhost:3011';
if (!site) throw new Error('usage: node serve.mjs <site> [port]');
const root = path.resolve(import.meta.dirname, '..', site);
const config = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.glb': 'model/gltf-binary',
  '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.webmanifest': 'application/manifest+json', '.xml': 'application/xml',
};

// vercel.json "source" patterns: /(.*) and /path/:name* style.
const toRegex = (source) => new RegExp(`^${source.replace(/\(\.\*\)/g, '(.*)').replace(/:(\w+)\*/g, '(?<$1>.*)').replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`);
const headersFor = (pathname) => (config.headers ?? []).filter((h) => toRegex(h.source).test(pathname)).flatMap((h) => h.headers);

function resolveFile(pathname) {
  const clean = decodeURIComponent(pathname).replace(/\/+$/, '') || '/';
  const candidates = clean === '/' ? ['index.html'] : [clean.slice(1), `${clean.slice(1)}.html`, `${clean.slice(1)}/index.html`];
  for (const c of candidates) {
    const file = path.join(root, c);
    if (file.startsWith(root) && fs.existsSync(file) && fs.statSync(file).isFile()) return file;
  }
  return null;
}

function proxy(req, res, target) {
  const url = new URL(target);
  const headers = { ...req.headers, host: url.host, 'x-vercel-forwarded-for': req.socket.remoteAddress ?? '127.0.0.1' };
  const upstream = http.request({ hostname: url.hostname, port: url.port, path: url.pathname + url.search, method: req.method, headers }, (up) => {
    res.writeHead(up.statusCode ?? 502, up.headers);
    up.pipe(res);
  });
  upstream.on('error', () => { res.writeHead(502, { 'content-type': 'application/json' }); res.end('{"error":"API local caída"}'); });
  req.pipe(upstream);
}

http.createServer((req, res) => {
  const { pathname, search } = new URL(req.url, 'http://local');
  for (const r of config.rewrites ?? []) {
    const m = toRegex(r.source).exec(pathname);
    if (!m) continue;
    let dest = r.destination;
    for (const [k, v] of Object.entries(m.groups ?? {})) dest = dest.replace(`:${k}*`, v).replace(`:${k}`, v);
    dest = dest.replace('$1', m[1] ?? '');
    if (/^https?:\/\//.test(dest)) return proxy(req, res, apiUrl + new URL(dest).pathname + search);
  }
  for (const [k, v] of headersFor(pathname).map((h) => [h.key, h.value])) res.setHeader(k, v);
  const file = resolveFile(pathname);
  if (!file) {
    const notFound = path.join(root, '404.html');
    res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(fs.existsSync(notFound) ? fs.readFileSync(notFound) : 'No encontrado');
  }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}).listen(port, () => console.log(`${site} → http://localhost:${port} (API ${apiUrl})`));
