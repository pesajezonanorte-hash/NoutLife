import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.JWT_SECRET = 'test-secret-for-mcp';
process.env.MCP_PUBLIC_ORIGIN = 'https://noutlife.site';

import { formActionSource, isAllowedRedirectUri, parseClientId, registerClient } from '../src/lib/mcp-oauth';

test('una app nativa puede registrarse con su propio esquema de regreso (RFC 8252)', () => {
  for (const uri of ['com.anthropic.claude:/oauth/callback', 'claude://oauth/callback', 'ai.claude.app://callback?x=1']) {
    assert.ok(isAllowedRedirectUri(uri), uri);
  }
  const client = registerClient({ client_name: 'Claude', redirect_uris: ['claude://oauth/callback', 'https://claude.ai/api/mcp/auth_callback'] });
  assert.deepEqual(parseClientId(client.clientId)?.redirectUris, ['claude://oauth/callback', 'https://claude.ai/api/mcp/auth_callback']);
});

test('los esquemas peligrosos siguen sin valer', () => {
  for (const uri of ['javascript:alert(1)', 'data:text/html,hola', 'file:///etc/passwd', 'vbscript:x', 'http://evil.example/cb', 'claude://cb#frag', 'claude://user:pw@cb']) {
    assert.ok(!isAllowedRedirectUri(uri), uri);
  }
});

test('un método de autenticación que no se admite pasa a none en vez de rechazar el registro', () => {
  const client = registerClient({ redirect_uris: ['https://claude.ai/api/mcp/auth_callback'], token_endpoint_auth_method: 'private_key_jwt' });
  assert.equal(client.authMethod, 'none');
  assert.equal(client.clientSecret, undefined);
  const basic = registerClient({ redirect_uris: ['https://claude.ai/api/mcp/auth_callback'], token_endpoint_auth_method: 'client_secret_basic' });
  assert.equal(basic.authMethod, 'client_secret_basic');
  assert.ok(basic.clientSecret);
});

test('la CSP de «Permitir» deja volver a la app o a la web', () => {
  assert.equal(formActionSource('https://claude.ai/api/mcp/auth_callback'), 'https://claude.ai');
  assert.equal(formActionSource('http://localhost:6274/cb'), 'http://localhost:6274');
  assert.equal(formActionSource('claude://oauth/callback'), 'claude:');
  assert.equal(formActionSource('com.anthropic.claude:/cb'), 'com.anthropic.claude:');
});

test('las rutas del conector no esperan las migraciones; el resto sí', async () => {
  const { migrationGate } = await import('../src/lib/migration-gate');
  let release!: () => void;
  const slow = () => new Promise<void>((resolve) => { release = resolve; });
  const gate = migrationGate(slow);
  const run = (path: string) => new Promise<boolean>((resolve) => {
    let passed = false;
    gate({ path } as never, {} as never, () => { passed = true; resolve(true); });
    setTimeout(() => resolve(passed), 50);
  });
  assert.equal(await run('/api/v1/oauth/register'), true);
  assert.equal(await run('/api/v1/mcp'), true);
  assert.equal(await run('/.well-known/oauth-authorization-server'), true);
  assert.equal(await run('/api/v1/users/me'), false, 'la app sigue esperando las migraciones');
  release();
});
