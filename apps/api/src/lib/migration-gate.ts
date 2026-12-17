import type { RequestHandler } from 'express';
import { isConnectorPath } from './connector-cors';

/**
 * Espera las migraciones en tiempo de ejecución antes de atender, salvo en las rutas del
 * conector: Claude da 10 s a descubrimiento, registro y token, y en un arranque en frío las
 * migraciones pueden tardar más. Ahí se lanzan en segundo plano; las tablas del conector ya
 * las crea la migración del despliegue (migrate-db.ts).
 */
export function migrationGate(ensure: () => Promise<void>): RequestHandler {
  return async (req, _res, next) => {
    if (isConnectorPath(req.path)) {
      ensure().catch((err) => console.error('Migration middleware error:', err));
      next();
      return;
    }
    try {
      await ensure();
    } catch (err) {
      console.error('Migration middleware error:', err);
    }
    next();
  };
}
