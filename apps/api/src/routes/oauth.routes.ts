import { Router, type Request, type Response } from 'express';
import { prisma } from '../lib/prisma';
import { requireAuth, type AuthRequest } from '../middleware/auth.middleware';
import { sessionUserFromRefreshToken } from '../services/auth.service';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  AUTH_CODE_TTL_MS,
  MCP_SCOPE,
  OAuthError,
  checkClientSecret,
  checkConsentToken,
  consentToken,
  formActionSource,
  isValidCodeChallenge,
  mcpResourceUrl,
  parseClientId,
  publicOrigin,
  randomToken,
  registerClient,
  sha256,
  signMcpAccessToken,
  verifyMcpAccessToken,
  verifyPkce,
  type McpClient,
} from '../lib/mcp-oauth';

/**
 * OAuth 2.1 del conector MCP: registro dinámico, página «Permitir», canje de código con PKCE,
 * renovación con rotación y revocación. La persona se identifica con la sesión que ya tiene
 * abierta en noutlife.site (cookie de renovación), así nunca escribe ni pega una clave.
 */
const router = Router();

// ─── Registro dinámico de clientes (RFC 7591) ────────────────────────────────

router.post('/register', (req: Request, res: Response) => {
  try {
    const client = registerClient(req.body ?? {});
    console.info('MCP register ok:', { name: client.name, redirectUris: client.redirectUris, authMethod: client.authMethod });
    res.status(201).setHeader('Cache-Control', 'no-store').json({
      client_id: client.clientId,
      ...(client.clientSecret ? { client_secret: client.clientSecret, client_secret_expires_at: 0 } : {}),
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: client.name,
      redirect_uris: client.redirectUris,
      token_endpoint_auth_method: client.authMethod,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      scope: MCP_SCOPE,
    });
  } catch (err) {
    // Deja rastro en los registros de Vercel para ver qué mandó un cliente que no se pudo registrar.
    const body = (req.body ?? {}) as Record<string, unknown>;
    console.warn('MCP register rejected:', {
      contentType: req.headers['content-type'],
      client_name: body.client_name,
      redirect_uris: body.redirect_uris,
      token_endpoint_auth_method: body.token_endpoint_auth_method,
      error: err instanceof Error ? err.message : String(err),
    });
    sendOAuthError(res, err);
  }
});

// ─── Autorización ────────────────────────────────────────────────────────────

interface AuthorizeParams {
  client: McpClient;
  redirectUri: string;
  codeChallenge: string;
  state?: string;
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);

/** Lo que identifica esta solicitud exacta: la firma de la página «Permitir» lo cubre entero. */
const paramsKey = (p: AuthorizeParams) => [p.client.clientId, p.redirectUri, p.codeChallenge, p.state ?? ''].join('\n');

/**
 * Valida la solicitud. Si el cliente o la redirect_uri no son válidos se muestra un error en la
 * página (nunca se redirige a una URI desconocida); los demás errores vuelven al cliente.
 */
function parseAuthorize(source: Record<string, unknown>, res: Response): AuthorizeParams | null {
  const client = parseClientId(source.client_id);
  if (!client) {
    sendPage(res, 400, errorPage('Esta aplicación no está registrada en NoutLife. Vuelve a agregar el conector desde Claude.'));
    return null;
  }
  const redirectUri = str(source.redirect_uri) ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : undefined);
  if (!redirectUri || !client.redirectUris.includes(redirectUri)) {
    sendPage(res, 400, errorPage('La dirección de regreso no coincide con la que registró la aplicación.'));
    return null;
  }
  const state = str(source.state);
  const back = (error: string, description: string) => {
    redirectWith(res, redirectUri, { error, error_description: description, state });
    return null;
  };
  if (source.response_type !== 'code') return back('unsupported_response_type', 'Solo se admite response_type=code.');
  if (source.code_challenge_method !== 'S256' || !isValidCodeChallenge(source.code_challenge)) {
    return back('invalid_request', 'PKCE con S256 es obligatorio.');
  }
  const scope = str(source.scope);
  if (scope && !scope.split(' ').every((s) => s === MCP_SCOPE)) return back('invalid_scope', `El único alcance es ${MCP_SCOPE}.`);
  const resource = str(source.resource);
  if (resource && !sameResource(resource)) return back('invalid_target', 'Este servidor solo emite tokens para el conector de NoutLife.');
  return { client, redirectUri, codeChallenge: source.code_challenge as string, state };
}

function sameResource(resource: string): boolean {
  const norm = (u: string) => u.replace(/\/+$/, '');
  return norm(resource) === norm(mcpResourceUrl()) || norm(resource) === norm(publicOrigin());
}

router.get('/authorize', async (req: Request, res: Response) => {
  const params = parseAuthorize(req.query as Record<string, unknown>, res);
  if (!params) return;
  const user = await sessionUserFromRefreshToken(req.cookies?.refreshToken).catch(() => null);
  if (!user) {
    sendPage(res, 200, loginPage(req.originalUrl), params.redirectUri);
    return;
  }
  sendPage(res, 200, consentPage(params, user.username || user.email, consentToken(user.id, paramsKey(params))), params.redirectUri);
});

router.post('/authorize', async (req: Request, res: Response) => {
  const params = parseAuthorize((req.body ?? {}) as Record<string, unknown>, res);
  if (!params) return;
  try {
    const user = await sessionUserFromRefreshToken(req.cookies?.refreshToken);
    if (!user || !checkConsentToken(req.body.consent, user.id, paramsKey(params))) {
      sendPage(res, 400, errorPage('La solicitud caducó. Vuelve a conectar NoutLife desde Claude.'));
      return;
    }
    if (req.body.decision !== 'allow') {
      redirectWith(res, params.redirectUri, { error: 'access_denied', error_description: 'La persona no dio permiso.', state: params.state });
      return;
    }
    const code = randomToken();
    await prisma.mcpGrant.create({
      data: {
        userId: user.id,
        clientId: params.client.clientId,
        clientName: params.client.name,
        redirectUri: params.redirectUri,
        codeHash: sha256(code),
        codeChallenge: params.codeChallenge,
        codeExpiresAt: new Date(Date.now() + AUTH_CODE_TTL_MS),
      },
    });
    redirectWith(res, params.redirectUri, { code, state: params.state, iss: publicOrigin() });
  } catch (err) {
    console.error('MCP authorize error:', err);
    sendPage(res, 500, errorPage('No pudimos completar la conexión. Inténtalo de nuevo en un momento.'));
  }
});

// ─── Token ───────────────────────────────────────────────────────────────────

/** Cliente del canje: client_secret_basic (cabecera) o client_id/client_secret en el cuerpo. */
function authenticateClient(req: Request): McpClient {
  let clientId = str(req.body?.client_id);
  let secret = str(req.body?.client_secret);
  const header = req.headers.authorization;
  if (header?.startsWith('Basic ')) {
    const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
    const sep = decoded.indexOf(':');
    if (sep > 0) {
      clientId = decodeURIComponent(decoded.slice(0, sep));
      secret = decodeURIComponent(decoded.slice(sep + 1));
    }
  }
  const client = parseClientId(clientId);
  if (!client || !checkClientSecret(client, secret)) throw new OAuthError('invalid_client', 'Cliente no válido.', 401);
  return client;
}

router.post('/token', async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  try {
    const client = authenticateClient(req);
    const grantType = req.body?.grant_type;

    if (grantType === 'authorization_code') {
      const code = str(req.body.code);
      if (!code) throw new OAuthError('invalid_request', 'Falta el código.');
      const grant = await prisma.mcpGrant.findUnique({ where: { codeHash: sha256(code) } });
      const redirectUri = str(req.body.redirect_uri);
      if (
        !grant || grant.revokedAt || grant.clientId !== client.clientId
        || !grant.codeExpiresAt || grant.codeExpiresAt.getTime() < Date.now()
        || (redirectUri !== undefined && redirectUri !== grant.redirectUri)
        || !grant.codeChallenge || !verifyPkce(req.body.code_verifier, grant.codeChallenge)
      ) {
        throw new OAuthError('invalid_grant', 'El código no es válido o ya se usó.');
      }
      const refreshToken = randomToken();
      // Un solo canje por código: solo gana quien todavía encuentra la huella.
      const consumed = await prisma.mcpGrant.updateMany({
        where: { id: grant.id, codeHash: grant.codeHash },
        data: { codeHash: null, codeChallenge: null, codeExpiresAt: null, refreshTokenHash: sha256(refreshToken), lastUsedAt: new Date() },
      });
      if (consumed.count !== 1) throw new OAuthError('invalid_grant', 'El código ya se usó.');
      res.json(tokenResponse(grant.userId, grant.id, refreshToken));
      return;
    }

    if (grantType === 'refresh_token') {
      const presented = str(req.body.refresh_token);
      if (!presented) throw new OAuthError('invalid_request', 'Falta el token de renovación.');
      const hash = sha256(presented);
      const grant = await prisma.mcpGrant.findUnique({ where: { refreshTokenHash: hash } });
      if (!grant || grant.revokedAt || grant.clientId !== client.clientId) {
        throw new OAuthError('invalid_grant', 'El acceso caducó o fue retirado.');
      }
      const next = randomToken();
      const rotated = await prisma.mcpGrant.updateMany({
        where: { id: grant.id, refreshTokenHash: hash, revokedAt: null },
        data: { refreshTokenHash: sha256(next), lastUsedAt: new Date() },
      });
      if (rotated.count !== 1) throw new OAuthError('invalid_grant', 'El acceso caducó o fue retirado.');
      res.json(tokenResponse(grant.userId, grant.id, next));
      return;
    }

    throw new OAuthError('unsupported_grant_type', 'grant_type no admitido.');
  } catch (err) {
    sendOAuthError(res, err);
  }
});

function tokenResponse(userId: string, grantId: string, refreshToken: string) {
  return {
    access_token: signMcpAccessToken(userId, grantId),
    token_type: 'Bearer',
    expires_in: ACCESS_TOKEN_TTL_SECONDS,
    refresh_token: refreshToken,
    scope: MCP_SCOPE,
  };
}

// ─── Revocación (RFC 7009) ───────────────────────────────────────────────────

router.post('/revoke', async (req: Request, res: Response) => {
  try {
    const client = authenticateClient(req);
    const token = str(req.body?.token);
    if (token) {
      const access = verifyMcpAccessToken(token);
      const where = access
        ? { id: access.gid, clientId: client.clientId }
        : { refreshTokenHash: sha256(token), clientId: client.clientId };
      await prisma.mcpGrant.updateMany({ where: { ...where, revokedAt: null }, data: { revokedAt: new Date(), refreshTokenHash: null } });
    }
    res.status(200).end();
  } catch (err) {
    sendOAuthError(res, err);
  }
});

// ─── Accesos dados, para la web (Ajustes) ────────────────────────────────────

router.get('/grants', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const grants = await prisma.mcpGrant.findMany({
      where: { userId: req.userId!, revokedAt: null, refreshTokenHash: { not: null } },
      select: { id: true, clientName: true, createdAt: true, lastUsedAt: true },
      orderBy: { createdAt: 'desc' },
    });
    res.json({ grants });
  } catch {
    res.status(500).json({ error: 'Error al obtener las conexiones.' });
  }
});

router.delete('/grants/:id', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    await prisma.mcpGrant.updateMany({
      where: { id: req.params.id, userId: req.userId!, revokedAt: null },
      data: { revokedAt: new Date(), refreshTokenHash: null },
    });
    res.json({ success: true });
  } catch {
    res.status(500).json({ error: 'Error al quitar la conexión.' });
  }
});

// ─── Respuestas ──────────────────────────────────────────────────────────────

function sendOAuthError(res: Response, err: unknown): void {
  if (err instanceof OAuthError) {
    if (err.status === 401) res.setHeader('WWW-Authenticate', 'Basic realm="NoutLife"');
    res.status(err.status).json({ error: err.code, error_description: err.description });
    return;
  }
  console.error('MCP OAuth error:', err);
  res.status(500).json({ error: 'server_error', error_description: 'Error interno.' });
}

function redirectWith(res: Response, redirectUri: string, params: Record<string, string | undefined>): void {
  const url = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, v);
  res.redirect(302, url.toString());
}

/**
 * Páginas propias: sin scripts. form-action incluye el origen de la redirect_uri porque el
 * navegador aplica esa directiva también a la redirección que sigue al envío del formulario.
 */
function sendPage(res: Response, status: number, html: string, redirectUri?: string): void {
  const formTargets = ["'self'"];
  if (redirectUri) formTargets.push(formActionSource(redirectUri));
  res.setHeader(
    'Content-Security-Policy',
    `default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; form-action ${formTargets.join(' ')}; frame-ancestors 'none'; base-uri 'none'`,
  );
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.status(status).type('html').send(html);
}

const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

function layout(body: string): string {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>NoutLife</title>
<style>
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0f0f14;color:#ececf1;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
main{max-width:420px;width:100%;margin:24px;padding:28px;border-radius:16px;background:#1a1a23;border:1px solid #2c2c3a}
h1{font-size:20px;margin:0 0 12px}p,li{line-height:1.5;color:#c4c4d0;font-size:15px}ul{padding-left:20px}
.row{display:flex;gap:12px;margin-top:20px}button,a.btn{flex:1;padding:12px;border-radius:10px;border:0;font-size:15px;font-weight:600;cursor:pointer;text-align:center;text-decoration:none}
.allow{background:#7c5cff;color:#fff}.deny{background:#2c2c3a;color:#ececf1}small{color:#8a8a99}
</style></head><body><main>${body}</main></body></html>`;
}

function consentPage(p: AuthorizeParams, who: string, consent: string): string {
  const hidden = {
    response_type: 'code',
    client_id: p.client.clientId,
    redirect_uri: p.redirectUri,
    code_challenge: p.codeChallenge,
    code_challenge_method: 'S256',
    state: p.state,
    consent,
  };
  const inputs = Object.entries(hidden)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `<input type="hidden" name="${k}" value="${esc(v as string)}">`)
    .join('');
  return layout(`<h1>¿Permitir que ${esc(p.client.name)} use tu NoutLife?</h1>
<p>Entraste como <strong>${esc(who)}</strong>. Si lo permites, podrá:</p>
<ul><li>Ver tu resumen del día, misiones, hábitos, comidas, sueño, entrenamientos y diario.</li>
<li>Anotar en tu diario, registrar comidas, agua, sueño y gimnasio, y completar misiones y hábitos.</li></ul>
<p><small>No puede borrar nada, ni pagar, ni cambiar tu cuenta. Puedes quitar el acceso cuando quieras.</small></p>
<p><small>Volverás a: ${esc(new URL(p.redirectUri).host)}</small></p>
<form method="post" action="authorize">${inputs}
<div class="row"><button class="deny" name="decision" value="deny">Cancelar</button><button class="allow" name="decision" value="allow">Permitir</button></div>
</form>`);
}

function loginPage(retryPath: string): string {
  return layout(`<h1>Inicia sesión en NoutLife</h1>
<p>Para conectar NoutLife necesitas tener la sesión abierta en este navegador.</p>
<p>Abre NoutLife, entra con Google y luego vuelve a esta pestaña y pulsa «Ya entré».</p>
<div class="row"><a class="btn deny" href="${esc(publicOrigin())}/" target="_blank" rel="noopener">Abrir NoutLife</a><a class="btn allow" href="${esc(retryPath)}">Ya entré</a></div>`);
}

function errorPage(message: string): string {
  return layout(`<h1>No se pudo conectar</h1><p>${esc(message)}</p>`);
}

export default router;
