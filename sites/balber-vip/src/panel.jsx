// Panel del negocio (/panel): pensado para usarse de pie y con una mano. Entra con un enlace de paso
// desde la cuenta de NoutLife (#t=…), que se cambia por una sesión propia de 16 horas.
import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { signal } from '@preact/signals';
import { api } from './api.js';
import { addDays, dayLabel } from './render.js';
import { session, saveSession, clearSession, me, papi, Toast, Loading, ErrorMsg, Segmented, refresh } from './panel/core.jsx';
import { DayView, WeekView, MonthView, todayIn } from './panel/agenda.jsx';
import { CitaSheet, NuevaSheet } from './panel/citas.jsx';
import { Clientes } from './panel/clientes.jsx';
import { Mas } from './panel/mas.jsx';

const NOUTLIFE_ENTRY = 'https://noutlife.site/negocio/entrar?b=balber-vip';
const tab = signal('hoy');
const view = signal('dia');
const day = signal(null);
const sheet = signal(null); // { kind: 'cita', id } | { kind: 'nueva', preset }
const customer = signal(null);
const masSection = signal(null);

function Entrar({ message }) {
  return (
    <main class="p-entrar">
      <p class="p-entrar-marca">BALBER VIP</p>
      <h1 class="reserva-titulo">Panel del negocio</h1>
      <p class="reserva-ayuda">Entra con la cuenta de Google que registraste en NoutLife. Si es tu primera vez, pide acceso a quien administra tu página.</p>
      {message && <p class="aviso aviso-error" role="alert">{message}</p>}
      <a class="btn btn-oro btn-lg" href={NOUTLIFE_ENTRY}>Entrar con mi cuenta de NoutLife</a>
      <a class="btn-texto" href="/">Ver la página</a>
    </main>
  );
}

function Shell() {
  const m = me.value;
  const tz = m.business.timezone;
  const today = todayIn(tz);
  const current = day.value ?? today;
  const owner = m.role === 'dueno';
  const openCita = (id) => { sheet.value = { kind: 'cita', id }; };
  const newCita = (preset) => { sheet.value = { kind: 'nueva', preset }; };
  const pickDay = (d) => { day.value = d; view.value = 'dia'; tab.value = 'agenda'; };
  const step = view.value === 'mes' ? 'mes' : view.value === 'semana' ? 7 : 1;
  const move = (dir) => {
    if (step === 'mes') {
      const [y, mo] = current.split('-').map(Number);
      const nm = mo + dir;
      day.value = `${nm > 12 ? y + 1 : nm < 1 ? y - 1 : y}-${String(((nm + 11) % 12) + 1).padStart(2, '0')}-01`;
    } else day.value = addDays(current, dir * step);
  };
  const label = (() => {
    if (view.value === 'mes') {
      const [y, mo] = current.split('-').map(Number);
      return `${['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'][mo - 1]} ${y}`;
    }
    const d = dayLabel(new Date(`${current}T17:00:00Z`), tz);
    return view.value === 'semana' ? `Semana del ${dayLabel(new Date(`${addDays(current, -((new Date(`${current}T12:00:00Z`).getUTCDay() + 6) % 7))}T17:00:00Z`), tz)}` : d.charAt(0).toUpperCase() + d.slice(1);
  })();

  return (
    <div class="panel">
      <header class="p-top">
        <div class="p-top-fila">
          <p class="p-negocio">{m.business.name}</p>
          {owner && <button type="button" class={`p-pildora${m.business.bookingsOpen ? ' abierta' : ''}`} onClick={() => { tab.value = 'mas'; masSection.value = 'reservas'; }}>{m.business.bookingsOpen ? 'Reservas abiertas' : 'Reservas: demostración'}</button>}
        </div>
        {tab.value === 'agenda' && (
          <div class="p-fechas">
            <Segmented value={view.value} onChange={(v) => { view.value = v; }} label="Vista" options={[['dia', 'Día'], ['semana', 'Semana'], ['mes', 'Mes']]} />
            <div class="p-nav-fecha">
              <button type="button" class="icono-btn" aria-label="Anterior" onClick={() => move(-1)}><svg class="ico"><use href="#i-back" /></svg></button>
              <p aria-live="polite">{label}</p>
              <button type="button" class="icono-btn gira" aria-label="Siguiente" onClick={() => move(1)}><svg class="ico"><use href="#i-back" /></svg></button>
              {current !== today && <button type="button" class="btn-texto" onClick={() => { day.value = today; }}>Hoy</button>}
            </div>
          </div>
        )}
      </header>

      <main class="p-main" id="contenido">
        {tab.value === 'hoy' && <><h1 class="p-titulo">Hoy</h1><DayView day={today} onOpen={openCita} onNew={newCita} showNext /></>}
        {tab.value === 'agenda' && (
          view.value === 'dia' ? <DayView day={current} onOpen={openCita} onNew={newCita} />
            : view.value === 'semana' ? <WeekView day={current} onOpen={openCita} onPickDay={pickDay} />
              : <MonthView day={current} onPickDay={pickDay} />
        )}
        {tab.value === 'clientes' && owner && <Clientes openId={customer.value} onOpenAppointment={openCita} onClear={() => { customer.value = null; }} />}
        {tab.value === 'mas' && <Mas section={masSection.value} setSection={(s) => { masSection.value = s; }} />}
      </main>

      {(tab.value === 'hoy' || tab.value === 'agenda') && (
        <div class="p-fab-zona">
          <button type="button" class="btn btn-linea p-fab-sec" onClick={() => newCita({ walkIn: true })}>Llegó sin cita</button>
          <button type="button" class="btn btn-oro p-fab" onClick={() => newCita({ day: tab.value === 'agenda' ? current : today })}>+ Cita</button>
        </div>
      )}

      <nav class="p-tabs" aria-label="Secciones del panel">
        {[['hoy', 'Hoy'], ['agenda', 'Agenda'], ...(owner ? [['clientes', 'Clientes']] : []), ['mas', 'Más']].map(([id, text]) => (
          <button type="button" key={id} aria-current={tab.value === id ? 'page' : undefined} onClick={() => { tab.value = id; if (id === 'mas') masSection.value = null; }}>{text}</button>
        ))}
      </nav>

      {sheet.value?.kind === 'cita' && <CitaSheet id={sheet.value.id} onClose={() => { sheet.value = null; }} onOpenCustomer={(cid) => { sheet.value = null; customer.value = cid; tab.value = 'clientes'; }} />}
      {sheet.value?.kind === 'nueva' && <NuevaSheet preset={sheet.value.preset} onClose={() => { sheet.value = null; }} />}
      <Toast />
    </div>
  );
}

function App() {
  const [state, setState] = useState({ loading: true });
  const s = session.value;

  useEffect(() => {
    const token = new URLSearchParams(location.hash.slice(1)).get('t');
    if (!token) { setState({}); return; }
    history.replaceState(null, '', location.pathname);
    api('/panel/session', { method: 'POST', body: { token } })
      .then((data) => { saveSession(data); setState({}); }, (error) => { clearSession(); setState({ error: error.message }); });
  }, []);

  useEffect(() => {
    if (!s) { me.value = null; return; }
    me.value = null;
    papi('/me').then((m) => { me.value = m; }, (error) => setState({ error: error.status === 401 ? 'Tu sesión venció. Entra otra vez.' : error.message }));
  }, [s?.token]);

  useEffect(() => {
    const onVisible = () => { if (!document.hidden && session.value) refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  if (state.loading) return <Loading text="Entrando…" />;
  if (!s) return <Entrar message={state.error} />;
  if (!me.value) return state.error ? <main class="p-entrar"><ErrorMsg error={{ message: state.error }} onRetry={() => location.reload()} /></main> : <Loading text="Abriendo el panel…" />;
  return <Shell />;
}

render(<App />, document.getElementById('panel-raiz'));

