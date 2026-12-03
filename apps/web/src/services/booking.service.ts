// Agenda de negocios (módulo booking): entrada al panel de un negocio desde la cuenta de NoutLife.
// La API decide quién puede entrar (BOOKING_PANEL_USER_IDS + membresía) y devuelve un enlace de 2 minutos.
import api from '@/lib/api';

export async function openBookingPanel(business: string): Promise<string> {
  const { data } = await api.post<{ url: string }>('/booking/panel/handoff', { business });
  return data.url;
}

/** Negocio pendiente mientras la persona inicia sesión: al volver con la sesión lista, se retoma la entrada. */
const PENDING_KEY = 'lq_negocio';

export function storePendingPanel(business: string): void {
  try { localStorage.setItem(PENDING_KEY, business); } catch { /* sin storage: vuelve a abrir el enlace */ }
}

export function readPendingPanel(): string | null {
  try { return localStorage.getItem(PENDING_KEY); } catch { return null; }
}

export function clearPendingPanel(): void {
  try { localStorage.removeItem(PENDING_KEY); } catch { /* nada que limpiar */ }
}

export const isBusinessSlug = (value: string | null): value is string => Boolean(value && /^[a-z0-9-]{2,60}$/.test(value));
