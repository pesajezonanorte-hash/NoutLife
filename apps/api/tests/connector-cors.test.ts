import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import express from 'express';
import { appCors, isConnectorPath } from '../src/lib/connector-cors';

const SITE = 'https://noutlife.site';
let server: ReturnType<express.Express['listen']>;
let base = '';

before(async () => {
  const app = express();
  app.use(
    appCors({
      origin: (origin, cb) => (!origin || origin === SITE ? cb(null, true) : cb(Object.assign(new Error('Not allowed by CORS'), { status: 403 }))),
      credentials: true,
    }),
  );
  app.post('/api/v1/mcp', (_req, res) => { res.setHeader('WWW-Authenticate', 'Bearer realm="NoutLife"'); res.status(401).json({ error: 'invalid_token' }); });
  app.post('/api/v1/oauth/register', (_req, res) => { res.status(201).json({ client_id: 'x' }); });
  app.get('/.well-known/oauth-protected-resource/api/v1/mcp', (_req, res) => { res.json({ resource: `${SITE}/api/v1/mcp` }); });
  app.get('/api/v1/users/me', (_req, res) => { res.json({ ok: true }); });
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((err: { status?: number; message: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(err.status ?? 500).json({ error: err.message });
  });
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', () => resolve()); });
  const addr = server.address();
  base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
});

after(() => { server.close(); });

test('reconoce solo las rutas del conector', () => {
  for (const p of ['/api/v1/mcp', '/api/v1/mcp/', '/api/v1/oauth/register', '/api/v1/oauth/token', '/api/v1/oauth/revoke',
    '/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/api/v1/mcp', '/.well-known/oauth-authorization-server']) {
    assert.ok(isConnectorPath(p), p);
  }
  for (const p of ['/api/v1/oauth/authorize', '/api/v1/oauth/grants', '/api/v1/users/me', '/api/v1/mcpx', '/api/v1/auth/refresh']) {
    assert.ok(!isConnectorPath(p), p);
  }
});

test('el servidor MCP responde 401 con WWW-Authenticate legible aunque el Origin sea ajeno', async () => {
  const res = await fetch(`${base}/api/v1/mcp`, { method: 'POST', headers: { Origin: 'https://claude.ai', 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(res.status, 401);
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
  assert.equal(res.headers.get('access-control-allow-credentials'), null);
  assert.match(res.headers.get('access-control-expose-headers') ?? '', /WWW-Authenticate/);
});

test('el preflight del registro dinámico pasa desde otro origen', async () => {
  const res = await fetch(`${base}/api/v1/oauth/register`, {
    method: 'OPTIONS',
    headers: { Origin: 'https://claude.ai', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' },
  });
  assert.equal(res.status, 204);
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
  const reg = await fetch(`${base}/api/v1/oauth/register`, { method: 'POST', headers: { Origin: 'https://claude.ai' } });
  assert.equal(reg.status, 201);
});

test('los metadatos se leen desde otro origen', async () => {
  const res = await fetch(`${base}/.well-known/oauth-protected-resource/api/v1/mcp`, { headers: { Origin: 'https://claude.ai' } });
  assert.equal(res.status, 200);
});

test('el resto de la API sigue cerrada a orígenes ajenos y abierta a noutlife.site con credenciales', async () => {
  const blocked = await fetch(`${base}/api/v1/users/me`, { headers: { Origin: 'https://evil.example' } });
  assert.equal(blocked.status, 403);
  const ok = await fetch(`${base}/api/v1/users/me`, { headers: { Origin: SITE } });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('access-control-allow-origin'), SITE);
  assert.equal(ok.headers.get('access-control-allow-credentials'), 'true');
});

test('la CSP de la web no se aplica a las páginas de OAuth (bloquearía volver a Claude tras «Permitir»)', () => {
  const vercel = JSON.parse(readFileSync(join(__dirname, '../../web/vercel.json'), 'utf8')) as { headers: { source: string; headers: { key: string }[] }[] };
  const withCsp = vercel.headers.filter((h) => h.headers.some((x) => x.key === 'Content-Security-Policy'));
  assert.ok(withCsp.length > 0);
  for (const rule of withCsp) {
    // Vercel usa path-to-regexp; aquí basta con la expresión del grupo.
    const inner = rule.source.match(/^\/\((.*)\)$/)?.[1];
    assert.ok(inner, rule.source);
    const re = new RegExp(`^/(?:${inner})$`);
    assert.ok(!re.test('/api/v1/oauth/authorize'), 'la CSP no debe cubrir /api/v1/oauth/authorize');
    assert.ok(re.test('/'), 'la CSP sigue cubriendo la web');
    assert.ok(re.test('/dashboard'));
  }
});
