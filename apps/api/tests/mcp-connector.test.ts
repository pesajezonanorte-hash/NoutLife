import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import cookieParser from 'cookie-parser';
import express from 'express';

process.env.JWT_SECRET = 'test-secret-for-mcp';
process.env.MCP_PUBLIC_ORIGIN = 'https://noutlife.site';

import {
  authorizationServerMetadata,
  checkClientSecret,
  checkConsentToken,
  clientSecretFor,
  consentToken,
  isAllowedRedirectUri,
  parseClientId,
  protectedResourceMetadata,
  registerClient,
  signMcpAccessToken,
  verifyMcpAccessToken,
  verifyPkce,
} from '../src/lib/mcp-oauth';
import { signAccessToken } from '../src/lib/jwt';
import { TOOLS, callTool, findTool, ToolError } from '../src/mcp/tools';
import mcpRoutes, { handleRpc } from '../src/routes/mcp.routes';
import oauthRoutes from '../src/routes/oauth.routes';

const CLAUDE_CALLBACK = 'https://claude.ai/api/mcp/auth_callback';
const pkcePair = () => {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
};

// ─── OAuth: piezas puras ─────────────────────────────────────────────────────

test('discovery metadata points at noutlife.site and requires PKCE S256', () => {
  const as = authorizationServerMetadata();
  assert.equal(as.issuer, 'https://noutlife.site');
  assert.equal(as.authorization_endpoint, 'https://noutlife.site/api/v1/oauth/authorize');
  assert.equal(as.token_endpoint, 'https://noutlife.site/api/v1/oauth/token');
  assert.equal(as.registration_endpoint, 'https://noutlife.site/api/v1/oauth/register');
  assert.deepEqual(as.code_challenge_methods_supported, ['S256']);
  const pr = protectedResourceMetadata();
  assert.equal(pr.resource, 'https://noutlife.site/api/v1/mcp');
  assert.deepEqual(pr.authorization_servers, ['https://noutlife.site']);
});

test('redirect URIs: https anywhere, http only on localhost', () => {
  assert.ok(isAllowedRedirectUri(CLAUDE_CALLBACK));
  assert.ok(isAllowedRedirectUri('http://localhost:6274/oauth/callback'));
  assert.ok(isAllowedRedirectUri('http://127.0.0.1:3000/cb'));
  assert.ok(!isAllowedRedirectUri('http://evil.example/cb'));
  assert.ok(!isAllowedRedirectUri('javascript:alert(1)'));
  assert.ok(!isAllowedRedirectUri('https://claude.ai/cb#frag'));
  assert.ok(!isAllowedRedirectUri(42));
});

test('registered client ids are signed and cannot be tampered with', () => {
  const client = registerClient({ client_name: 'Claude', redirect_uris: [CLAUDE_CALLBACK] });
  assert.equal(client.authMethod, 'none');
  assert.equal(client.clientSecret, undefined);
  const parsed = parseClientId(client.clientId);
  assert.ok(parsed);
  assert.equal(parsed.name, 'Claude');
  assert.deepEqual(parsed.redirectUris, [CLAUDE_CALLBACK]);

  const [body, sig] = client.clientId.split('.');
  const forged = Buffer.from(JSON.stringify({ n: 'Claude', r: ['https://evil.example/cb'], m: 'none' })).toString('base64url');
  assert.equal(parseClientId(`${forged}.${sig}`), null);
  assert.equal(parseClientId(`${body}.x${sig.slice(1)}`), null);
  assert.equal(parseClientId('garbage'), null);

  assert.throws(() => registerClient({ redirect_uris: ['http://evil.example/cb'] }), /redirect/);
  assert.throws(() => registerClient({ redirect_uris: [] }));
});

test('public clients send no secret; confidential ones must send their own', () => {
  const pub = registerClient({ redirect_uris: [CLAUDE_CALLBACK] });
  assert.ok(checkClientSecret(pub, undefined));
  assert.ok(!checkClientSecret(pub, 'something'));

  const conf = registerClient({ redirect_uris: [CLAUDE_CALLBACK], token_endpoint_auth_method: 'client_secret_post' });
  assert.ok(conf.clientSecret);
  assert.equal(conf.clientSecret, clientSecretFor(conf.clientId));
  assert.ok(checkClientSecret(conf, conf.clientSecret));
  assert.ok(!checkClientSecret(conf, undefined));
  assert.ok(!checkClientSecret(conf, 'wrong'));
});

test('PKCE S256 verifies only the matching verifier', () => {
  const { verifier, challenge } = pkcePair();
  assert.ok(verifyPkce(verifier, challenge));
  assert.ok(!verifyPkce(pkcePair().verifier, challenge));
  assert.ok(!verifyPkce('short', challenge));
  assert.ok(!verifyPkce(undefined, challenge));
});

test('connector access tokens and web access tokens are not interchangeable', () => {
  const token = signMcpAccessToken('user-1', 'grant-1');
  assert.deepEqual(verifyMcpAccessToken(token), { sub: 'user-1', gid: 'grant-1' });
  const webToken = signAccessToken({ userId: 'user-1', email: 'a@b.c' });
  assert.equal(verifyMcpAccessToken(webToken), null);
  assert.equal(verifyMcpAccessToken('not-a-token'), null);
});

test('consent tokens bind the user and the exact request, and expire', () => {
  const now = Date.now();
  const t = consentToken('user-1', 'params', now);
  assert.ok(checkConsentToken(t, 'user-1', 'params', now));
  assert.ok(!checkConsentToken(t, 'user-2', 'params', now));
  assert.ok(!checkConsentToken(t, 'user-1', 'other', now));
  assert.ok(!checkConsentToken(t, 'user-1', 'params', now + 11 * 60 * 1000));
  assert.ok(!checkConsentToken(undefined, 'user-1', 'params', now));
});

// ─── MCP: JSON-RPC y herramientas ────────────────────────────────────────────

test('initialize negotiates the protocol version and advertises tools only', async () => {
  const res = (await handleRpc('u', 'initialize', { protocolVersion: '2025-03-26' }, 1)) as any;
  assert.equal(res.result.protocolVersion, '2025-03-26');
  assert.deepEqual(Object.keys(res.result.capabilities), ['tools']);
  assert.equal(res.result.serverInfo.name, 'noutlife');
  const fallback = (await handleRpc('u', 'initialize', { protocolVersion: '1999-01-01' }, 2)) as any;
  assert.equal(fallback.result.protocolVersion, '2025-06-18');
});

test('tools/list exposes every tool with an object schema and honest hints', async () => {
  const res = (await handleRpc('u', 'tools/list', {}, 1)) as any;
  const names = res.result.tools.map((t: { name: string }) => t.name);
  assert.equal(new Set(names).size, names.length);
  for (const t of res.result.tools) {
    assert.equal(t.inputSchema.type, 'object', t.name);
    assert.equal(t.annotations.destructiveHint, false, t.name);
  }
  // Nada que borre, pague o toque la cuenta.
  assert.ok(!names.some((n: string) => /borrar|eliminar|pagar|cuenta|delete/.test(n)));
  assert.ok(names.includes('registrar_comida'));
  assert.ok(names.includes('anotar_diario'));
});

test('unknown methods and tools are JSON-RPC errors', async () => {
  const m = (await handleRpc('u', 'sampling/createMessage', {}, 1)) as any;
  assert.equal(m.error.code, -32601);
  const t = (await handleRpc('u', 'tools/call', { name: 'borrar_todo', arguments: {} }, 2)) as any;
  assert.equal(t.error.code, -32602);
});

test('invalid tool arguments come back as a readable tool error before touching data', async () => {
  const res = (await handleRpc('u', 'tools/call', { name: 'registrar_comida', arguments: { name: '', mealType: 'BRUNCH' } }, 1)) as any;
  assert.equal(res.result.isError, true);
  assert.match(res.result.content[0].text, /Datos no válidos/);
  await assert.rejects(callTool(findTool('marcar_habito')!, 'u', { habitId: 'h', status: 'done' }), ToolError);
  await assert.rejects(callTool(findTool('registrar_sueno')!, 'u', { bedtime: 'ayer', wakeTime: 'hoy', quality: 9 }), ToolError);
});

test('sample arguments that match each JSON schema also pass the server-side validation', () => {
  const samples: Record<string, unknown> = {
    resumen_de_hoy: {},
    anotar_diario: { content: 'Buen día', mood: 4, tags: ['gym'], date: '2026-12-15' },
    ver_diario: { month: '2026-12' },
    registrar_comida: { name: 'Arepa con huevo', mealType: 'BREAKFAST', calories: 420, protein: 18, date: '2026-12-15' },
    registrar_agua: { ml: 500 },
    ver_comidas: { date: '2026-12-15' },
    registrar_sueno: { bedtime: '2026-12-14T23:30:00-05:00', wakeTime: '2026-12-15T06:45:00-05:00', quality: 4 },
    ver_sueno: {},
    registrar_asistencia_gimnasio: { date: '2026-12-15' },
    buscar_ejercicios: { search: 'press' },
    registrar_entrenamiento: { title: 'Pierna', durationMinutes: 60, exercises: [{ exerciseId: 'ex1', sets: [{ weight: 80, reps: 10 }] }] },
    ver_entrenamientos: { limit: 3 },
    ver_misiones: {},
    completar_mision: { questId: 'q1' },
    ver_habitos: {},
    marcar_habito: { habitId: 'h1', status: 'completed' },
  };
  for (const tool of TOOLS) {
    assert.ok(tool.name in samples, `falta una muestra para ${tool.name}`);
    const parsed = tool.input.safeParse(samples[tool.name]);
    assert.ok(parsed.success, `${tool.name}: ${parsed.success ? '' : parsed.error.message}`);
  }
});

// ─── HTTP: lo que Claude ve antes de tener token ─────────────────────────────

let base = '';
let server: ReturnType<express.Express['listen']>;

before(async () => {
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use(cookieParser());
  app.use('/api/v1/oauth', oauthRoutes);
  app.use('/api/v1/mcp', mcpRoutes);
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => { server?.close(); });

test('the MCP endpoint asks for OAuth and says where to find it', async () => {
  const res = await fetch(`${base}/api/v1/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) });
  assert.equal(res.status, 401);
  assert.match(res.headers.get('www-authenticate') ?? '', /resource_metadata="https:\/\/noutlife\.site\/\.well-known\/oauth-protected-resource\/api\/v1\/mcp"/);
  const web = await fetch(`${base}/api/v1/mcp`, { method: 'POST', headers: { authorization: `Bearer ${signAccessToken({ userId: 'u', email: 'e' })}` } });
  assert.equal(web.status, 401, 'a web session token is not a connector token');
});

test('GET and DELETE without a token also ask for OAuth instead of answering 405', async () => {
  for (const method of ['GET', 'DELETE']) {
    const res = await fetch(`${base}/api/v1/mcp`, { method, headers: { accept: 'text/event-stream' } });
    assert.equal(res.status, 401, `${method} without a token`);
    assert.match(res.headers.get('www-authenticate') ?? '', /^Bearer .*resource_metadata="https:\/\/noutlife\.site\/\.well-known\/oauth-protected-resource\/api\/v1\/mcp"/);
  }
  const bad = await fetch(`${base}/api/v1/mcp`, { headers: { authorization: 'Bearer nope' } });
  assert.equal(bad.status, 401);
  assert.match(bad.headers.get('www-authenticate') ?? '', /error="invalid_token"/);
});

test('dynamic registration returns a usable client', async () => {
  const res = await fetch(`${base}/api/v1/oauth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: 'Claude', redirect_uris: [CLAUDE_CALLBACK], token_endpoint_auth_method: 'none' }),
  });
  assert.equal(res.status, 201);
  const body = await res.json() as { client_id: string; redirect_uris: string[] };
  assert.ok(parseClientId(body.client_id));
  assert.deepEqual(body.redirect_uris, [CLAUDE_CALLBACK]);

  const bad = await fetch(`${base}/api/v1/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ redirect_uris: ['http://evil.example'] }) });
  assert.equal(bad.status, 400);
});

test('authorize never redirects to an unregistered URI and requires PKCE', async () => {
  const { clientId } = registerClient({ client_name: 'Claude', redirect_uris: [CLAUDE_CALLBACK] });
  const { challenge } = pkcePair();
  const q = (extra: Record<string, string>) => new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: CLAUDE_CALLBACK, state: 's1', ...extra }).toString();

  const wrongUri = await fetch(`${base}/api/v1/oauth/authorize?${q({ redirect_uri: 'https://evil.example/cb', code_challenge: challenge, code_challenge_method: 'S256' })}`, { redirect: 'manual' });
  assert.equal(wrongUri.status, 400);

  const noPkce = await fetch(`${base}/api/v1/oauth/authorize?${q({})}`, { redirect: 'manual' });
  assert.equal(noPkce.status, 302);
  const loc = new URL(noPkce.headers.get('location')!);
  assert.equal(loc.origin + loc.pathname, CLAUDE_CALLBACK);
  assert.equal(loc.searchParams.get('error'), 'invalid_request');
  assert.equal(loc.searchParams.get('state'), 's1');

  // Sin sesión en el navegador: página para iniciar sesión, sin scripts.
  const login = await fetch(`${base}/api/v1/oauth/authorize?${q({ code_challenge: challenge, code_challenge_method: 'S256' })}`, { redirect: 'manual' });
  assert.equal(login.status, 200);
  assert.match(await login.text(), /Inicia sesión en NoutLife/);
  const csp = login.headers.get('content-security-policy') ?? '';
  assert.match(csp, /form-action 'self' https:\/\/claude\.ai/);
  assert.doesNotMatch(csp, /script-src/);
});

test('the consent POST without a valid signed decision issues nothing', async () => {
  const { clientId } = registerClient({ client_name: 'Claude', redirect_uris: [CLAUDE_CALLBACK] });
  const { challenge } = pkcePair();
  const res = await fetch(`${base}/api/v1/oauth/authorize`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: CLAUDE_CALLBACK, code_challenge: challenge, code_challenge_method: 'S256', decision: 'allow', consent: 'forged.value' }).toString(),
  });
  assert.equal(res.status, 400);
  assert.equal(res.headers.get('location'), null);
});

test('the token endpoint rejects unknown clients and grant types', async () => {
  const unknown = await fetch(`${base}/api/v1/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', client_id: 'nope', code: 'x', code_verifier: 'y' }).toString(),
  });
  assert.equal(unknown.status, 401);
  assert.equal(((await unknown.json()) as { error: string }).error, 'invalid_client');
  assert.equal(unknown.headers.get('cache-control'), 'no-store');

  const { clientId } = registerClient({ redirect_uris: [CLAUDE_CALLBACK] });
  const pw = await fetch(`${base}/api/v1/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'password', client_id: clientId }).toString(),
  });
  assert.equal(pw.status, 400);
  assert.equal(((await pw.json()) as { error: string }).error, 'unsupported_grant_type');
});
