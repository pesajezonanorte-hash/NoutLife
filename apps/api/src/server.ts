import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import morgan from 'morgan';
import cookieParser from 'cookie-parser';

import router from './routes';
import { errorHandler, notFoundHandler } from './middleware/error.middleware';
import { globalLimiter } from './middleware/rate-limit.middleware';
import { initScheduler } from './jobs/scheduler';
import { prisma, ensureDbMigrated } from './lib/prisma';
import { getAllowedOrigins, isAllowedOrigin } from './lib/oauth';
import { appCors } from './lib/connector-cors';
import { authorizationServerMetadata, protectedResourceMetadata } from './lib/mcp-oauth';

const app = express();
const PORT = process.env.PORT ?? 3001;

// ─── Dynamic DB Migration Middleware ──────────────────────────
app.use(async (_req, _res, next) => {
  try {
    await ensureDbMigrated();
  } catch (err) {
    console.error('Migration middleware error:', err);
  }
  next();
});

const allowedOrigins = getAllowedOrigins();

// ─── Seguridad ───────────────────────────────────────────────────────────────
// Cross-Origin-Opener-Policy: same-origin-allow-popups permite que el popup de
// Google OAuth se comunique de vuelta con la ventana principal mediante postMessage.
app.use(
  helmet({
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
  })
);
app.use(
  appCors({
    origin: (origin, callback) => {
      // Exact origins only: a wildcard such as *.vercel.app would let any site
      // deployed there make credentialed calls that carry the refresh cookie.
      if (!origin || allowedOrigins.includes(origin) || isAllowedOrigin(origin)) {
        callback(null, true);
      } else {
        const corsError = Object.assign(new Error('Not allowed by CORS'), { status: 403 });
        callback(corsError);
      }
    },
    credentials: true,
    // El cliente re-sincroniza su id de dispositivo con el de la cookie HttpOnly.
    exposedHeaders: ['X-Device-Id'],
  })
);

// Root endpoint landing response
app.get('/', (_req, res) => {
  res.status(200).json({
    name: 'Noutlife API',
    version: '2.0.0',
    status: 'online',
    health: '/health',
    endpoints: '/api/v1',
    message: '⚔️ ¡Bienvenido a la API de Noutlife, héroe!',
  });
});

// Root-level health check (for Railway healthcheck probe)
app.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok' });
});

// ─── Descubrimiento OAuth del conector MCP (RFC 8414 / RFC 9728) ─────────────
// La web reenvía /.well-known/oauth-* aquí (apps/web/vercel.json). El sufijo de ruta
// (p. ej. /api/v1/mcp) es opcional: hay un solo recurso y un solo emisor.
const wellKnown = (payload: () => object) => (_req: express.Request, res: express.Response) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.json(payload());
};
app.get(['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/*'], wellKnown(protectedResourceMetadata));
app.get(
  ['/.well-known/oauth-authorization-server', '/.well-known/oauth-authorization-server/*', '/.well-known/openid-configuration', '/.well-known/openid-configuration/*'],
  wellKnown(authorizationServerMetadata),
);

// ─── Parsing ─────────────────────────────────────────────────────────────────
// Las fotos (perfil y gremio) viajan como data URL JPEG: 100 kB por defecto se queda corto.
// Los videos (15 s, ~2 MB en base64) y las fotos viajan como data URL.
app.use(express.json({ limit: '3mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// ─── Logging ─────────────────────────────────────────────────────────────────
if (process.env.NODE_ENV !== 'test') {
  app.use(morgan('dev'));
}

// ─── Rate limiting global ────────────────────────────────────────────────────
app.use('/api/v1', globalLimiter);

// ─── Rutas ───────────────────────────────────────────────────────────────────
app.use('/api/v1', router);

// ─── Error handling ──────────────────────────────────────────────────────────
app.use(notFoundHandler);
app.use(errorHandler);

if (process.env.NODE_ENV !== 'production') {
  app.listen(Number(PORT), '0.0.0.0', () => {
    console.log('');
    console.log('  ╔════════════════════════════════════╗');
    console.log('  ║  ⚔️  Noutlife API  •  v2.0.0      ║');
    console.log(`  ║  🏰 http://localhost:${PORT}/api/v1   ║`);
    console.log('  ╚════════════════════════════════════╝');
    console.log('');
    if (process.env.NODE_ENV !== 'test') {
      initScheduler();
    }
  });
}

export default app;
