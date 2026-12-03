// Llamadas a la agenda. Van al mismo dominio (/api/v1/booking/...): vercel.json las reescribe a la API
// de NoutLife, así que no hay CORS previo ni cookies de terceros. Los errores salen clasificados para
// que cada pantalla diga qué pasó y qué hacer: sin conexión, servidor caído, datos rechazados.

export const SLUG = 'balber-vip';
const BASE = '/api/v1/booking';

export class ApiError extends Error {
  constructor(kind, message, status = 0, body = {}) {
    super(message);
    this.kind = kind; // 'offline' | 'timeout' | 'server' | 'client'
    this.status = status;
    this.body = body;
    this.code = body.code ?? null;
  }
}

export async function api(path, { method = 'GET', body, token, timeout = 15_000 } = {}) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new ApiError('offline', 'Sin conexión. Revisa tus datos o tu wifi y vuelve a intentar.');
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(`${BASE}${path}`, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'omit',
      cache: 'no-store',
      signal: ctrl.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new ApiError(res.status >= 500 ? 'server' : 'client', data.error || (res.status >= 500 ? 'El servidor no respondió bien.' : 'No se pudo completar.'), res.status, data);
    }
    return data;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err?.name === 'AbortError') throw new ApiError('timeout', 'La conexión está muy lenta. Vuelve a intentar.');
    throw new ApiError('offline', 'Sin conexión. Revisa tus datos o tu wifi y vuelve a intentar.');
  } finally {
    clearTimeout(timer);
  }
}

/** Para descargas (CSV) y fotos del panel: la respuesta tal cual. */
export async function apiBlob(path, token) {
  const res = await fetch(`${BASE}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {}, credentials: 'omit', cache: 'no-store' });
  if (!res.ok) throw new ApiError(res.status >= 500 ? 'server' : 'client', 'No se pudo descargar.', res.status);
  return res.blob();
}
