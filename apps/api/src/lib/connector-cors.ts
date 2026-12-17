import cors, { type CorsOptions } from 'cors';
import type { RequestHandler } from 'express';

/**
 * Rutas del conector MCP que llama un cliente externo (Claude u otro cliente MCP): descubrimiento,
 * el servidor MCP y el registro, canje y revocación de OAuth. Usan tokens Bearer o secretos de
 * cliente, nunca la cookie de sesión, así que pueden aceptar cualquier origen sin credenciales.
 * /oauth/authorize queda fuera: su formulario «Permitir» usa la cookie y sale de noutlife.site.
 */
const CONNECTOR_PATH = /^\/(?:\.well-known\/(?:oauth-protected-resource|oauth-authorization-server|openid-configuration)(?:\/.*)?|api\/v1\/mcp\/?|api\/v1\/oauth\/(?:register|token|revoke)\/?)$/;

export function isConnectorPath(path: string): boolean {
  return CONNECTOR_PATH.test(path);
}

/** El cliente necesita leer WWW-Authenticate para encontrar los metadatos de OAuth. */
const connectorCors = cors({
  origin: '*',
  credentials: false,
  exposedHeaders: ['WWW-Authenticate', 'Mcp-Session-Id', 'Mcp-Protocol-Version'],
  maxAge: 86_400,
});

/**
 * CORS de la app: orígenes exactos con credenciales para la web; abierto y sin credenciales para
 * el conector. Antes, una petición del conector con un Origin ajeno recibía 403 «Not allowed by CORS».
 */
export function appCors(siteOptions: CorsOptions): RequestHandler {
  const siteCors = cors(siteOptions);
  return (req, res, next) => (isConnectorPath(req.path) ? connectorCors : siteCors)(req, res, next);
}
