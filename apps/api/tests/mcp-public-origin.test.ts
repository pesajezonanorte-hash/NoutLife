import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.WEB_URL = 'https://lifequest2-web.vercel.app';
delete process.env.MCP_PUBLIC_ORIGIN;

// Vercel redirige noutlife.site a www con un 301, que convierte los POST en GET:
// todo lo que el conector anuncia tiene que ir directo a www.
test('el conector anuncia www.noutlife.site aunque WEB_URL apunte a Vercel', async () => {
  const { publicOrigin, mcpResourceUrl, protectedResourceMetadataUrl, authorizationServerMetadata, protectedResourceMetadata } = await import('../src/lib/mcp-oauth');
  assert.equal(publicOrigin(), 'https://www.noutlife.site');
  assert.equal(mcpResourceUrl(), 'https://www.noutlife.site/api/v1/mcp');
  assert.equal(protectedResourceMetadataUrl(), 'https://www.noutlife.site/.well-known/oauth-protected-resource/api/v1/mcp');
  const as = authorizationServerMetadata();
  assert.equal(as.issuer, 'https://www.noutlife.site');
  assert.equal(as.registration_endpoint, 'https://www.noutlife.site/api/v1/oauth/register');
  assert.equal(as.token_endpoint, 'https://www.noutlife.site/api/v1/oauth/token');
  assert.deepEqual(protectedResourceMetadata().authorization_servers, ['https://www.noutlife.site']);
});

test('MCP_PUBLIC_ORIGIN sigue mandando si se configura', async () => {
  process.env.MCP_PUBLIC_ORIGIN = 'https://noutlife.site/';
  const { publicOrigin } = await import('../src/lib/mcp-oauth');
  assert.equal(publicOrigin(), 'https://noutlife.site');
  delete process.env.MCP_PUBLIC_ORIGIN;
});
