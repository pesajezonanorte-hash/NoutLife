// Panel del negocio: sesión, llamadas a la API, avisos y piezas de interfaz compartidas.
import { useEffect, useRef, useState } from 'preact/hooks';
import { signal } from '@preact/signals';
import { api, apiBlob } from '../api.js';
import { useFocusTrap } from '../ui/agenda.jsx';

// ─── Sesión ─────────────────────────────────────────────────────────────────
const KEY = 'bv:panel:sesion';
function readSession() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    return s && s.exp > Date.now() + 60_000 ? s : null;
  } catch { return null; }
}
export const session = signal(readSession());
export function saveSession(data) {
  const s = { token: data.token, exp: Date.now() + data.expiresInSeconds * 1000, role: data.role, business: data.business };
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* sin almacenamiento: dura mientras la pestaña esté abierta */ }
  session.value = s;
}
export function clearSession() {
  try { localStorage.removeItem(KEY); } catch { /* nada */ }
  session.value = null;
}

export const me = signal(null);
export const refreshTick = signal(0);
export const refresh = () => { refreshTick.value++; };

export async function papi(path, opts = {}) {
  try {
    return await api(`/panel${path}`, { ...opts, token: session.value?.token });
  } catch (err) {
    if (err.status === 401) clearSession();
    throw err;
  }
}
export const pblob = (path) => apiBlob(`/panel${path}`, session.value?.token);

// ─── Avisos ─────────────────────────────────────────────────────────────────
export const toastMsg = signal(null);
let toastTimer = 0;
export function toast(text, kind = 'ok') {
  toastMsg.value = { text, kind, id: Date.now() };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastMsg.value = null; }, kind === 'error' ? 6000 : 3200);
}
export function Toast() {
  const t = toastMsg.value;
  return <div class="p-toast-zona" role="status" aria-live="polite">{t && <p key={t.id} class={`p-toast p-toast-${t.kind}`}>{t.text}</p>}</div>;
}
export const fail = (err) => toast(err?.message ?? 'Algo salió mal.', 'error');

// ─── Hoja inferior (diálogo) ────────────────────────────────────────────────
export function Sheet({ title, onClose, children, footer, wide = false }) {
  const ref = useRef(null);
  const head = useRef(null);
  useFocusTrap(ref, true, onClose);
  useEffect(() => {
    const opener = document.activeElement;
    head.current?.focus({ preventScroll: true });
    // Todo lo de atrás queda inerte: los hermanos de cada ancestro de la hoja, nunca la hoja misma.
    const marked = [];
    for (let node = ref.current?.closest('.p-capa'); node && node.parentElement && node !== document.body; node = node.parentElement) {
      for (const sib of node.parentElement.children) {
        if (sib !== node && !sib.inert && sib.tagName !== 'SCRIPT') { sib.inert = true; marked.push(sib); }
      }
    }
    return () => { for (const el of marked) el.inert = false; opener?.focus?.(); };
  }, []);
  return (
    <div class="p-capa">
      <div class="p-velo" onClick={onClose} />
      <div class={`p-hoja${wide ? ' ancha' : ''}`} role="dialog" aria-modal="true" aria-labelledby="p-hoja-titulo" ref={ref}>
        <header class="p-hoja-cab">
          <h2 id="p-hoja-titulo" tabIndex={-1} ref={head}>{title}</h2>
          <button type="button" class="icono-btn" onClick={onClose} aria-label="Cerrar"><svg class="ico"><use href="#i-x" /></svg></button>
        </header>
        <div class="p-hoja-cuerpo">{children}</div>
        {footer && <footer class="p-hoja-pie">{footer}</footer>}
      </div>
    </div>
  );
}

/** Confirmación en dos toques: el primero arma el botón, el segundo ejecuta (o se desarma en 4 s). */
export function ConfirmButton({ label, confirmLabel, onConfirm, kind = 'linea', disabled }) {
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!armed) return undefined; const t = setTimeout(() => setArmed(false), 4000); return () => clearTimeout(t); }, [armed]);
  const click = async () => {
    if (!armed) { setArmed(true); return; }
    setBusy(true);
    try { await onConfirm(); } finally { setBusy(false); setArmed(false); }
  };
  return (
    <button type="button" class={`btn btn-${armed ? 'peligro' : kind}`} onClick={click} disabled={disabled || busy} aria-busy={busy ? 'true' : 'false'}>
      {busy ? 'Un momento…' : armed ? confirmLabel : label}
    </button>
  );
}

export function Switch({ checked, onChange, label, hint, disabled }) {
  return (
    <label class="p-switch">
      <span class="p-switch-texto"><span>{label}</span>{hint && <span class="p-switch-ayuda">{hint}</span>}</span>
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.currentTarget.checked)} disabled={disabled} />
      <span class="p-switch-pista" aria-hidden="true" />
    </label>
  );
}

export function Segmented({ value, options, onChange, label }) {
  return (
    <div class="p-seg" role="group" aria-label={label}>
      {options.map(([v, text]) => <button type="button" key={v} aria-pressed={value === v ? 'true' : 'false'} onClick={() => onChange(v)}>{text}</button>)}
    </div>
  );
}

export const Loading = ({ text = 'Cargando…' }) => <div class="p-cargando" role="status"><span class="cargando" aria-hidden="true"><span /><span /><span /></span><span class="sr">{text}</span></div>;

export function ErrorMsg({ error, onRetry }) {
  return (
    <div class="aviso aviso-error" role="alert">
      <p>{error?.message ?? 'No se pudo cargar.'}</p>
      {onRetry && <button type="button" class="btn btn-linea btn-sm" onClick={onRetry}>Reintentar</button>}
    </div>
  );
}

/** Carga con estado (datos, error, recarga) que se repite cuando cambia `deps` o se pide refrescar. */
export function useLoad(fn, deps = []) {
  const [state, setState] = useState({ loading: true });
  const run = () => {
    setState((s) => ({ ...s, loading: true, error: null }));
    return fn().then((data) => setState({ data }), (error) => setState((s) => ({ data: s.data, error })));
  };
  useEffect(() => { run(); }, [...deps, refreshTick.value]);
  return { ...state, reload: run, set: (data) => setState({ data }) };
}

export const STATUS = {
  confirmada: 'Confirmada', en_silla: 'En la silla', atendida: 'Atendida', no_llego: 'No llegó', cancelada: 'Cancelada',
};
export const NEXT = {
  confirmada: ['en_silla', 'atendida', 'no_llego', 'cancelada'],
  en_silla: ['atendida', 'confirmada', 'cancelada'],
  atendida: ['en_silla'],
  no_llego: ['confirmada'],
  cancelada: [],
};
export const ACTION = {
  en_silla: 'En la silla', atendida: 'Atendida', no_llego: 'No llegó', cancelada: 'Cancelar cita', confirmada: 'Volver a confirmada',
};
export const waUrl = (phone, text = '') => `https://wa.me/${String(phone).replace(/\D/g, '')}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
export const fmtPhone = (e164) => (String(e164).startsWith('+57') ? e164.slice(3).replace(/(\d{3})(\d{3})(\d{4})/, '$1 $2 $3') : e164);
