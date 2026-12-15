import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.WEB_URL = 'https://lifequest2-web.vercel.app';
delete process.env.MCP_PUBLIC_ORIGIN;

test('el conector usa noutlife.site aunque WEB_URL apunte a Vercel', async () => {
  const { publicOrigin, mcpResourceUrl, authorizationServerMetadata } = await import('../src/lib/mcp-oauth');
  assert.equal(publicOrigin(), 'https://noutlife.site');
  assert.equal(mcpResourceUrl(), 'https://noutlife.site/api/v1/mcp');
  assert.equal(authorizationServerMetadata().issuer, 'https://noutlife.site');
});

test('MCP_PUBLIC_ORIGIN sigue mandando si se configura', async () => {
  process.env.MCP_PUBLIC_ORIGIN = 'https://www.noutlife.site/';
  const { publicOrigin } = await import('../src/lib/mcp-oauth');
  assert.equal(publicOrigin(), 'https://www.noutlife.site');
  delete process.env.MCP_PUBLIC_ORIGIN;
});
