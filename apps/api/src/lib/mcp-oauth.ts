import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';
import jwt from 'jsonwebtoken';

/**
 * OAuth 2.1 del conector MCP (Claude u otro cliente MCP).
 *
 * - Registro dinámico de clientes sin tabla: el client_id lleva su nombre y sus redirect_uri,
 *   firmado con HMAC. Nadie puede inventar uno ni cambiarle las URIs.
 * - El código de autorización y el token de renovación son aleatorios; en la base solo se guarda
 *   su huella SHA-256 (tabla mcp_grants).
 * - El token de acceso es un JWT de 1 h con audiencia propia: no sirve en el resto de la API y
 *   los tokens de la web no sirven aquí.
 */

export const MCP_SCOPE = 'noutlife';
export const MCP_AUDIENCE = 'noutlife-mcp';
export const ACCESS_TOKEN_TTL_SECONDS = 60 * 60;
export const AUTH_CODE_TTL_MS = 5 * 60 * 1000;
/** Rutas públicas (bajo el dominio de la web, que reenvía /api/v1 a la API). */
export const MCP_PATH = '/api/v1/mcp';
export const OAUTH_PATH = '/api/v1/oauth';

function baseSecret(): string {
  const s = process.env.MCP_OAUTH_SECRET || process.env.JWT_SECRET || process.env.NEXTAUTH_SECRET || '';
  if (!s) throw new Error('MCP_OAUTH_SECRET_MISSING');
  return s;
}

/** Clave propia por uso: un token de la web nunca valida como token del conector y viceversa. */
function key(purpose: string): Buffer {
  return createHmac('sha256', baseSecret()).update(`noutlife-mcp:${purpose}`).digest();
}

export const sha256 = (value: string): string => createHash('sha256').update(value).digest('base64url');
export const randomToken = (bytes = 32): string => randomBytes(bytes).toString('base64url');

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

// ─── URLs públicas ───────────────────────────────────────────────────────────

/**
 * Dominio donde Claude ve el conector: www.noutlife.site salvo que MCP_PUBLIC_ORIGIN diga otro.
 * Vercel redirige noutlife.site a www con un 301, y un 301 convierte el POST del registro y del
 * MCP en un GET: Claude recibía 404 al registrarse. Por eso las URLs anunciadas van directo a www,
 * donde además vive la cookie de sesión de la web.
 * No sale de WEB_URL: en producción apunta al dominio de Vercel, y Claude rechaza los metadatos
 * si el recurso no es la misma URL que se agregó.
 */
export const DEFAULT_MCP_ORIGIN = 'https://www.noutlife.site';

export function publicOrigin(): string {
  const configured = process.env.MCP_PUBLIC_ORIGIN?.trim().replace(/\/+$/, '');
  return configured || DEFAULT_MCP_ORIGIN;
}

export function mcpResourceUrl(): string {
  return `${publicOrigin()}${MCP_PATH}`;
}

export function protectedResourceMetadataUrl(): string {
  return `${publicOrigin()}/.well-known/oauth-protected-resource${MCP_PATH}`;
}

export function authorizationServerMetadata() {
  const origin = publicOrigin();
  return {
    issuer: origin,
    authorization_endpoint: `${origin}${OAUTH_PATH}/authorize`,
    token_endpoint: `${origin}${OAUTH_PATH}/token`,
    registration_endpoint: `${origin}${OAUTH_PATH}/register`,
    revocation_endpoint: `${origin}${OAUTH_PATH}/revoke`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    revocation_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    scopes_supported: [MCP_SCOPE],
  };
}

export function protectedResourceMetadata() {
  return {
    resource: mcpResourceUrl(),
    authorization_servers: [publicOrigin()],
    scopes_supported: [MCP_SCOPE],
    bearer_methods_supported: ['header'],
    resource_name: 'NoutLife',
  };
}

// ─── Clientes (registro dinámico, sin tabla) ─────────────────────────────────

export type ClientAuthMethod = 'none' | 'client_secret_post' | 'client_secret_basic';

export interface McpClient {
  clientId: string;
  name: string;
  redirectUris: string[];
  authMethod: ClientAuthMethod;
}

/** https en cualquier host; http solo en la propia máquina (clientes de escritorio y pruebas). */
/** Esquemas que nunca valen como regreso: ejecutan código, leen archivos o no son una app. */
const BLOCKED_REDIRECT_SCHEMES = new Set(['javascript:', 'data:', 'file:', 'vbscript:', 'blob:', 'about:', 'ftp:', 'ws:', 'wss:', 'mailto:', 'tel:', 'sms:']);

/**
 * Regreso válido: https en cualquier sitio, http solo en el propio equipo y, para apps nativas
 * (RFC 8252 §7.1), un esquema propio de la app como com.ejemplo.app:/callback o claude://callback.
 */
export function isAllowedRedirectUri(raw: unknown): raw is string {
  if (typeof raw !== 'string' || raw.length > 2000) return false;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.hash || url.username || url.password) return false;
  if (url.protocol === 'https:') return true;
  if (url.protocol === 'http:') return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  return /^[a-z][a-z0-9+.-]*:$/.test(url.protocol) && !BLOCKED_REDIRECT_SCHEMES.has(url.protocol);
}

/** Destino que la CSP de la página «Permitir» debe dejar en form-action para poder volver. */
export function formActionSource(redirectUri: string): string {
  const url = new URL(redirectUri);
  return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : url.protocol;
}

export function registerClient(input: { client_name?: unknown; redirect_uris?: unknown; token_endpoint_auth_method?: unknown }): McpClient & { clientSecret?: string } {
  const uris = Array.isArray(input.redirect_uris) ? input.redirect_uris : [];
  if (uris.length === 0 || uris.length > 10 || !uris.every(isAllowedRedirectUri)) {
    throw new OAuthError('invalid_redirect_uri', 'redirect_uris debe ser una lista de URLs https (o http de localhost).');
  }
  // RFC 7591 §3.2.1: un método que no se admite se cambia por uno admitido en vez de rechazar
  // el registro; la respuesta le dice al cliente cuál quedó.
  const requested = input.token_endpoint_auth_method;
  const method = typeof requested === 'string' && ['none', 'client_secret_post', 'client_secret_basic'].includes(requested)
    ? requested
    : 'none';
  const name = typeof input.client_name === 'string' && input.client_name.trim()
    ? input.client_name.trim().slice(0, 80)
    : 'Cliente MCP';
  const body = Buffer.from(JSON.stringify({ n: name, r: uris, m: method, t: Math.floor(Date.now() / 1000) })).toString('base64url');
  const clientId = `${body}.${createHmac('sha256', key('client')).update(body).digest('base64url')}`;
  const client: McpClient & { clientSecret?: string } = { clientId, name, redirectUris: uris as string[], authMethod: method as ClientAuthMethod };
  if (method !== 'none') client.clientSecret = clientSecretFor(clientId);
  return client;
}

export function parseClientId(clientId: unknown): McpClient | null {
  if (typeof clientId !== 'string' || clientId.length > 4000) return null;
  const dot = clientId.lastIndexOf('.');
  if (dot <= 0) return null;
  const body = clientId.slice(0, dot);
  const sig = clientId.slice(dot + 1);
  if (!safeEqual(sig, createHmac('sha256', key('client')).update(body).digest('base64url'))) return null;
  try {
    const data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as { n: string; r: string[]; m?: ClientAuthMethod };
    if (!Array.isArray(data.r) || typeof data.n !== 'string') return null;
    return { clientId, name: data.n, redirectUris: data.r, authMethod: data.m ?? 'none' };
  } catch {
    return null;
  }
}

export function clientSecretFor(clientId: string): string {
  return createHmac('sha256', key('client-secret')).update(clientId).digest('base64url');
}

/** Un cliente público no manda secreto; uno confidencial debe mandar el suyo. Si llega uno, se valida. */
export function checkClientSecret(client: McpClient, secret: string | undefined): boolean {
  if (secret === undefined || secret === '') return client.authMethod === 'none';
  return safeEqual(secret, clientSecretFor(client.clientId));
}

// ─── PKCE ────────────────────────────────────────────────────────────────────

export function isValidCodeChallenge(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
}

export function verifyPkce(verifier: unknown, challenge: string): boolean {
  if (typeof verifier !== 'string' || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return false;
  return safeEqual(sha256(verifier), challenge);
}

// ─── Tokens de acceso ────────────────────────────────────────────────────────

export interface McpAccessPayload {
  sub: string;
  gid: string;
}

export function signMcpAccessToken(userId: string, grantId: string): string {
  return jwt.sign({ gid: grantId, scope: MCP_SCOPE }, key('access'), {
    subject: userId,
    audience: MCP_AUDIENCE,
    issuer: publicOrigin(),
    expiresIn: ACCESS_TOKEN_TTL_SECONDS,
    algorithm: 'HS256',
  });
}

export function verifyMcpAccessToken(token: string): McpAccessPayload | null {
  try {
    const payload = jwt.verify(token, key('access'), { audience: MCP_AUDIENCE, algorithms: ['HS256'] }) as jwt.JwtPayload;
    if (typeof payload.sub !== 'string' || typeof payload.gid !== 'string') return null;
    return { sub: payload.sub, gid: payload.gid };
  } catch {
    return null;
  }
}

// ─── Protección CSRF de la página «Permitir» ─────────────────────────────────

/** Firma la decisión de la persona sobre esta solicitud exacta; vale 10 minutos. */
export function consentToken(userId: string, params: string, now = Date.now()): string {
  const ts = Math.floor(now / 1000).toString(36);
  const mac = createHmac('sha256', key('consent')).update(`${userId}\n${params}\n${ts}`).digest('base64url');
  return `${ts}.${mac}`;
}

export function checkConsentToken(token: unknown, userId: string, params: string, now = Date.now()): boolean {
  if (typeof token !== 'string') return false;
  const [ts, mac] = token.split('.');
  if (!ts || !mac) return false;
  const issued = parseInt(ts, 36) * 1000;
  if (!Number.isFinite(issued) || now - issued > 10 * 60 * 1000 || issued - now > 60 * 1000) return false;
  const expected = createHmac('sha256', key('consent')).update(`${userId}\n${params}\n${ts}`).digest('base64url');
  return safeEqual(mac, expected);
}

export class OAuthError extends Error {
  constructor(public code: string, public description: string, public status = 400) {
    super(code);
  }
}
