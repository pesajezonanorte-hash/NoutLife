// «Más» del panel: reservas abiertas y modo demostración, números y CSV, servicios, horario, bloqueos y
// festivos, equipo y consentimiento, acceso al panel y datos del negocio. El barbero solo ve sus bloqueos.
import { useEffect, useState } from 'preact/hooks';
import { zoned, clock, dayLabel, addDays, zonedToUtc, cop, minutesLabel } from '../render.js';
import { compressPhoto } from '../ui/agenda.jsx';
import { papi, pblob, useLoad, Loading, ErrorMsg, Sheet, ConfirmButton, Switch, Segmented, toast, fail, refresh, me, clearSession } from './core.jsx';

const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const toMin = (v) => (v ? Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5)) : null);
const DAYS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const ORDER = [1, 2, 3, 4, 5, 6, 0];

export function Mas({ section, setSection }) {
  const owner = me.value?.role === 'dueno';
  const views = owner
    ? { reservas: Reservas, numeros: Numeros, servicios: Servicios, horario: Horario, bloqueos: Bloqueos, equipo: Equipo, acceso: Acceso, negocio: Negocio }
    : { bloqueos: Bloqueos };
  const View = views[section];
  if (View) return <div class="p-mas-vista"><button type="button" class="btn-texto p-volver" onClick={() => setSection(null)}><svg class="ico"><use href="#i-back" /></svg> Más</button><View /></div>;
  const items = owner
    ? [['reservas', 'Reservas de la página', me.value.business.bookingsOpen ? 'Abiertas' : 'Modo demostración'], ['numeros', 'Números', 'Citas, ingresos estimados, ocupación, CSV'],
      ['servicios', 'Servicios y precios', 'Precios, duraciones, «por confirmar»'], ['horario', 'Horario', 'Del local y de cada barbero'],
      ['bloqueos', 'Bloqueos y festivos', 'Horas, días libres, vacaciones'], ['equipo', 'Equipo', 'Barberos, recepción y consentimiento'],
      ['acceso', 'Acceso al panel', 'Quién entra y con qué rol'], ['negocio', 'Datos del negocio', 'Contacto, reglas de reserva, privacidad']]
    : [['bloqueos', 'Bloquear mi agenda', 'Horas o días en que no atiendes']];
  return (
    <div class="p-mas">
      <h1 class="p-titulo">Más</h1>
      <ul role="list" class="p-lista">
        {items.map(([id, title, hint]) => (
          <li key={id}><button type="button" class="p-fila" onClick={() => setSection(id)}><span class="p-fila-texto"><span>{title}</span><span class="p-fila-sub">{hint}</span></span><svg class="ico flecha" aria-hidden="true"><use href="#i-back" /></svg></button></li>
        ))}
      </ul>
      <p class="campo-ayuda p-cuenta-txt">Entraste como {owner ? 'dueño' : 'barbero'}. La sesión dura 16 horas en este celular.</p>
      <button type="button" class="btn btn-linea" onClick={() => { clearSession(); location.reload(); }}>Salir del panel</button>
    </div>
  );
}

// ─── Reservas abiertas ──────────────────────────────────────────────────────
function Reservas() {
  const { data, error, reload, set } = useLoad(() => papi('/settings'), []);
  const [ask, setAsk] = useState(false);
  const [demoLeft, setDemoLeft] = useState(0);
  if (!data) return error ? <ErrorMsg error={error} onRetry={reload} /> : <Loading />;
  const setOpen = async (open) => {
    try {
      const r = await papi('/settings/bookings-open', { method: 'PUT', body: { open } });
      set(r);
      me.value = { ...me.value, business: { ...me.value.business, bookingsOpen: r.bookingsOpen } };
      setAsk(false);
      setDemoLeft(r.demoUpcoming);
      toast(open ? 'Reservas abiertas: las citas de la página ya son reales' : 'Reservas cerradas: la página vuelve al modo demostración');
    } catch (e) { fail(e); }
  };
  return (
    <section>
      <h1 class="p-titulo">Reservas de la página</h1>
      <Switch label="Reservas abiertas" hint={data.bookingsOpen ? 'La página recibe reservas reales.' : 'Apagado: la página se ve completa, ofrece WhatsApp y la reserva funciona solo en modo demostración.'}
        checked={data.bookingsOpen} onChange={(v) => (v ? setAsk(true) : setOpen(false))} />
      {ask && (
        <div class="aviso p-confirmar" role="alertdialog" aria-labelledby="p-abrir-t">
          <p id="p-abrir-t"><strong>¿Abrir las reservas?</strong> Desde ahora, quien reserve en la página aparta su turno de verdad y aparece en tu agenda.</p>
          <div class="aviso-acciones"><button type="button" class="btn btn-oro" onClick={() => setOpen(true)}>Sí, abrir reservas</button><button type="button" class="btn btn-linea" onClick={() => setAsk(false)}>Todavía no</button></div>
        </div>
      )}
      {demoLeft > 0 && <p class="aviso">Quedan {demoLeft} citas de prueba en el futuro. No bloquean a nadie, pero puedes borrarlas abajo.</p>}
      {!data.bookingsOpen && (
        <div class="p-bloque-suave">
          <p>Código de prueba para la página: <strong class="p-codigo">{data.demoCode}</strong></p>
          <p class="campo-ayuda">Con este código cualquiera puede hacer una reserva de prueba (queda marcada y no aparta turno). Cámbialo si lo compartiste de más.</p>
          <button type="button" class="btn btn-linea btn-sm" onClick={async () => { try { set(await papi('/settings/demo-code', { method: 'POST' })); toast('Código cambiado'); } catch (e) { fail(e); } }}>Cambiar código</button>
        </div>
      )}
      <ConfirmButton label="Borrar todas las citas de prueba" confirmLabel="Tocar otra vez para borrarlas" onConfirm={async () => { try { const r = await papi('/demo', { method: 'DELETE' }); toast(`${r.deleted} citas de prueba borradas`); setDemoLeft(0); refresh(); } catch (e) { fail(e); } }} />
    </section>
  );
}

// ─── Números ────────────────────────────────────────────────────────────────
function Numeros() {
  const tz = me.value.business.timezone;
  const today = zoned(new Date(), tz).day;
  const [period, setPeriod] = useState('mes');
  const ranges = { hoy: [today, today], semana: [addDays(today, -6), today], mes: [`${today.slice(0, 8)}01`, today], treinta: [addDays(today, -29), today] };
  const [from, to] = ranges[period];
  const { data, error, reload } = useLoad(() => papi(`/stats?from=${from}&to=${to}`), [from, to]);
  const download = async () => {
    try {
      const blob = await pblob(`/export.csv?from=${from}&to=${to}`);
      const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `citas-${from}-a-${to}.csv` });
      document.body.append(a); a.click(); a.remove();
    } catch (e) { fail(e); }
  };
  const pct = (x) => (x == null ? '—' : `${Math.round(x * 100)} %`);
  const max = Math.max(1, ...(data?.topServices ?? []).map((s) => s.count));
  return (
    <section>
      <h1 class="p-titulo">Números</h1>
      <Segmented value={period} onChange={setPeriod} label="Periodo" options={[['hoy', 'Hoy'], ['semana', '7 días'], ['mes', 'Este mes'], ['treinta', '30 días']]} />
      {error && <ErrorMsg error={error} onRetry={reload} />}
      {!data ? !error && <Loading /> : (
        <>
          <div class="p-cifras">
            <div><span class="p-cifra">{data.appointments}</span><span>citas</span></div>
            <div><span class="p-cifra">{data.byStatus.atendida}</span><span>atendidas</span></div>
            <div><span class="p-cifra">{cop(data.estimatedRevenueCop)}</span><span>ingresos estimados</span></div>
            <div><span class="p-cifra">{pct(data.occupancy)}</span><span>ocupación</span></div>
            <div><span class="p-cifra">{data.byStatus.no_llego}</span><span>no llegaron ({pct(data.noShowRate)})</span></div>
            <div><span class="p-cifra">{data.byStatus.cancelada}</span><span>canceladas</span></div>
          </div>
          <p class="campo-ayuda">Ingresos estimados: suma de los precios de lista de las citas atendidas. No es lo cobrado. Ocupación: minutos agendados sobre los minutos de turno de los barberos. Sin citas de prueba.</p>
          {data.topServices.length > 0 && (
            <>
              <h2 class="p-subtitulo">Servicios más pedidos</h2>
              <ul role="list" class="p-barras">{data.topServices.map((s) => <li key={s.name}><span>{s.name}</span><span class="p-barra" style={`--v:${s.count / max}`} aria-hidden="true" /><span>{s.count}</span></li>)}</ul>
            </>
          )}
          {data.perStaff.length > 1 && (
            <>
              <h2 class="p-subtitulo">Por barbero</h2>
              <table class="p-tabla"><thead><tr><th scope="col">Barbero</th><th scope="col">Citas</th><th scope="col">Atendidas</th><th scope="col">Estimado</th></tr></thead>
                <tbody>{data.perStaff.map((s) => <tr key={s.staffId}><th scope="row">{s.name}</th><td>{s.appointments}</td><td>{s.attended}</td><td>{cop(s.estimatedRevenueCop)}</td></tr>)}</tbody></table>
            </>
          )}
          <button type="button" class="btn btn-linea" onClick={download}>Exportar CSV ({from} a {to})</button>
        </>
      )}
    </section>
  );
}

// ─── Servicios ──────────────────────────────────────────────────────────────
function Servicios() {
  const { data, error, reload } = useLoad(() => papi('/services'), []);
  const [editing, setEditing] = useState(null);
  if (!data) return error ? <ErrorMsg error={error} onRetry={reload} /> : <Loading />;
  return (
    <section>
      <h1 class="p-titulo">Servicios y precios</h1>
      <button type="button" class="btn btn-oro" onClick={() => setEditing({})}>Agregar servicio</button>
      <ul role="list" class="p-lista">
        {data.map((s) => (
          <li key={s.id}><button type="button" class={`p-fila${s.active ? '' : ' inactivo'}`} onClick={() => setEditing(s)}>
            <span class="p-fila-texto"><span>{s.name}{s.active ? '' : ' (oculto)'}</span><span class="p-fila-sub">{s.category} · {minutesLabel(s.durationMin)}{s.durationConfirmed ? '' : ' (por confirmar)'}</span></span>
            <span class="p-fila-precio">{cop(s.priceCop)}{s.priceConfirmed ? '' : <span class="p-fila-sub"> por confirmar</span>}</span>
          </button></li>
        ))}
      </ul>
      {editing && <ServicioSheet service={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); refreshMe(); }} />}
    </section>
  );
}

async function refreshMe() { try { me.value = await papi('/me'); } catch { /* se queda la versión anterior */ } }

function ServicioSheet({ service, onClose, onSaved }) {
  const isNew = !service.id;
  const [f, setF] = useState({ name: service.name ?? '', category: service.category ?? '', priceCop: service.priceCop ?? 0, durationMin: service.durationMin ?? 30, priceConfirmed: service.priceConfirmed ?? true, durationConfirmed: service.durationConfirmed ?? true, active: service.active ?? true });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await papi(isNew ? '/services' : `/services/${service.id}`, { method: isNew ? 'POST' : 'PATCH', body: { ...f, priceCop: Math.round(Number(f.priceCop)), durationMin: Math.round(Number(f.durationMin) / 5) * 5 } });
      toast('Servicio guardado');
      onSaved();
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  return (
    <Sheet title={isNew ? 'Nuevo servicio' : service.name} onClose={onClose} footer={<button type="button" class="btn btn-oro btn-lg" onClick={save} disabled={busy}>{busy ? 'Guardando…' : 'Guardar'}</button>}>
      <div class="campo"><label for="s-n">Nombre</label><input id="s-n" value={f.name} onInput={(e) => setF({ ...f, name: e.currentTarget.value })} /></div>
      <div class="campo"><label for="s-c">Grupo en la carta</label><input id="s-c" value={f.category} onInput={(e) => setF({ ...f, category: e.currentTarget.value })} placeholder="Cortes, Barba, Rostro…" /></div>
      <div class="p-dos">
        <div class="campo"><label for="s-p">Precio (COP)</label><input id="s-p" type="number" inputMode="numeric" min={0} step={500} value={f.priceCop} onInput={(e) => setF({ ...f, priceCop: e.currentTarget.value })} /></div>
        <div class="campo"><label for="s-d">Duración (min)</label><input id="s-d" type="number" inputMode="numeric" min={5} max={600} step={5} value={f.durationMin} onInput={(e) => setF({ ...f, durationMin: e.currentTarget.value })} /></div>
      </div>
      <Switch label="Precio confirmado" hint="Apagado, la página lo marca «por confirmar»." checked={f.priceConfirmed} onChange={(v) => setF({ ...f, priceConfirmed: v })} />
      <Switch label="Duración confirmada" checked={f.durationConfirmed} onChange={(v) => setF({ ...f, durationConfirmed: v })} />
      <Switch label="Visible en la página" hint="Apagado, no se puede reservar (las citas viejas lo conservan)." checked={f.active} onChange={(v) => setF({ ...f, active: v })} />
    </Sheet>
  );
}

// ─── Horario ────────────────────────────────────────────────────────────────
function Horario() {
  const { data, error, reload } = useLoad(() => papi('/hours'), []);
  const staff = (me.value.staff ?? []).filter((s) => s.active && s.bookable);
  const [who, setWho] = useState('local');
  if (!data) return error ? <ErrorMsg error={error} onRetry={reload} /> : <Loading />;
  const ranges = who === 'local' ? data.business : data.staff[who] ?? [];
  return (
    <section>
      <h1 class="p-titulo">Horario</h1>
      <div class="campo"><label for="h-who">Horario de</label>
        <select id="h-who" value={who} onChange={(e) => setWho(e.currentTarget.value)}><option value="local">El local</option>{staff.map((s) => <option key={s.id} value={s.id}>{s.displayName}</option>)}</select>
      </div>
      {who !== 'local' && <p class="campo-ayuda">Si un barbero no tiene horario propio, atiende en el horario del local.</p>}
      <HorasEditor key={who} initial={ranges} staffId={who === 'local' ? null : who} usesLocal={who !== 'local' && !(data.staff[who]?.length)} onSaved={reload} />
      {who === 'local' && <ConfirmadoSwitch field="hoursConfirmed" label="Horario confirmado con la barbería" hint="Apagado, la página dice «Horario por confirmar»." />}
    </section>
  );
}

function ConfirmadoSwitch({ field, label, hint }) {
  const { data, set } = useLoad(() => papi('/settings'), []);
  if (!data) return null;
  return <Switch label={label} hint={hint} checked={data[field]} onChange={async (v) => { try { set(await papi('/settings', { method: 'PATCH', body: { [field]: v } })); toast('Guardado'); } catch (e) { fail(e); } }} />;
}

function HorasEditor({ initial, staffId, usesLocal, onSaved }) {
  const [rows, setRows] = useState(() => initial.map((r) => ({ ...r })));
  const [own, setOwn] = useState(!usesLocal);
  const [busy, setBusy] = useState(false);
  const day = (d) => rows.filter((r) => r.weekday === d);
  const update = (i, patch) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const save = async () => {
    setBusy(true);
    try { await papi('/hours', { method: 'PUT', body: { staffId, hours: own || !staffId ? rows.filter((r) => r.endMin > r.startMin) : [] } }); toast('Horario guardado'); onSaved(); } catch (e) { fail(e); } finally { setBusy(false); }
  };
  return (
    <div class="p-horario">
      {staffId && <Switch label="Horario propio" hint="Apagado, usa el horario del local." checked={own} onChange={setOwn} />}
      {(own || !staffId) && ORDER.map((d) => (
        <div class="p-horario-dia" key={d}>
          <span class="p-horario-nombre">{DAYS[d]}</span>
          <div class="p-horario-franjas">
            {day(d).length === 0 && <span class="p-fila-sub">Cerrado</span>}
            {rows.map((r, i) => (r.weekday !== d ? null : (
              <span class="p-franja" key={i}>
                <input type="time" step={900} aria-label={`${DAYS[d]}: abre`} value={hhmm(r.startMin)} onInput={(e) => update(i, { startMin: toMin(e.currentTarget.value) ?? r.startMin })} />
                <span aria-hidden="true">a</span>
                <input type="time" step={900} aria-label={`${DAYS[d]}: cierra`} value={hhmm(Math.min(r.endMin, 1439))} onInput={(e) => update(i, { endMin: toMin(e.currentTarget.value) ?? r.endMin })} />
                <button type="button" class="icono-btn" aria-label={`Quitar franja del ${DAYS[d].toLowerCase()}`} onClick={() => setRows(rows.filter((_, j) => j !== i))}><svg class="ico"><use href="#i-x" /></svg></button>
              </span>
            )))}
            <button type="button" class="btn-texto" onClick={() => setRows([...rows, { weekday: d, startMin: day(d).length ? day(d).at(-1).endMin + 60 : 540, endMin: day(d).length ? Math.min(1440, day(d).at(-1).endMin + 240) : 1200 }])}>{day(d).length ? 'Agregar franja' : 'Abrir este día'}</button>
          </div>
        </div>
      ))}
      <button type="button" class="btn btn-oro" onClick={save} disabled={busy}>{busy ? 'Guardando…' : 'Guardar horario'}</button>
    </div>
  );
}

// ─── Bloqueos y festivos ────────────────────────────────────────────────────
const REASONS = [['bloqueo', 'Bloqueo de horas'], ['dia_libre', 'Día libre'], ['vacaciones', 'Vacaciones'], ['festivo', 'Festivo'], ['otro', 'Otro']];
function Bloqueos() {
  const tz = me.value.business.timezone;
  const today = zoned(new Date(), tz).day;
  const owner = me.value.role === 'dueno';
  const { data, error, reload } = useLoad(() => papi(`/exceptions?from=${today}&to=${addDays(today, 120)}`), []);
  const year = Number(today.slice(0, 4));
  const holidays = useLoad(() => (owner ? Promise.all([papi(`/holidays?year=${year}`), papi(`/holidays?year=${year + 1}`)]).then(([a, b]) => [...a, ...b].filter((h) => h.date >= today).slice(0, 12)) : Promise.resolve([])), []);
  const [adding, setAdding] = useState(false);
  const staffName = (id) => me.value.staff.find((s) => s.id === id)?.displayName ?? 'Todo el local';
  const closeHoliday = async (h) => {
    try {
      if (h.exceptionId) await papi(`/exceptions/${h.exceptionId}`, { method: 'DELETE' });
      else await papi('/exceptions', { method: 'POST', body: { staffId: null, kind: 'cierre', reason: 'festivo', note: h.name, startsAt: zonedToUtc(h.date, 0, tz).toISOString(), endsAt: zonedToUtc(addDays(h.date, 1), 0, tz).toISOString() } });
      toast(h.exceptionId ? 'Festivo abierto otra vez' : `Cerrado el ${dayLabel(new Date(`${h.date}T17:00:00Z`), tz)}`);
      holidays.reload(); reload(); refresh();
    } catch (e) { fail(e); }
  };
  return (
    <section>
      <h1 class="p-titulo">{owner ? 'Bloqueos y festivos' : 'Bloquear mi agenda'}</h1>
      <button type="button" class="btn btn-oro" onClick={() => setAdding(true)}>Agregar bloqueo</button>
      {error && <ErrorMsg error={error} onRetry={reload} />}
      {!data ? !error && <Loading /> : data.length === 0 ? <p class="aviso">No hay bloqueos en los próximos meses.</p> : (
        <ul role="list" class="p-lista">
          {data.map((e) => (
            <li key={e.id} class="p-fila p-fila-estatica">
              <span class="p-fila-texto">
                <span>{REASONS.find((r) => r[0] === e.reason)?.[1] ?? 'Bloqueo'}{e.note ? `: ${e.note}` : ''}{e.kind === 'apertura' ? ' (apertura extra)' : ''}</span>
                <span class="p-fila-sub">{staffName(e.staffId)} · {dayLabel(new Date(e.startsAt), tz)} {clock(zoned(new Date(e.startsAt), tz).minutes)} a {dayLabel(new Date(e.endsAt), tz)} {clock(zoned(new Date(e.endsAt), tz).minutes)}</span>
              </span>
              {(owner || e.staffId === me.value.staffId) && <ConfirmButton label="Quitar" confirmLabel="¿Quitar?" onConfirm={async () => { try { await papi(`/exceptions/${e.id}`, { method: 'DELETE' }); toast('Bloqueo quitado'); reload(); refresh(); } catch (err) { fail(err); } }} />}
            </li>
          ))}
        </ul>
      )}
      {owner && (
        <>
          <h2 class="p-subtitulo">Festivos de Colombia</h2>
          <p class="campo-ayuda">La barbería abre los festivos salvo que los cierres aquí.</p>
          {!holidays.data ? <Loading /> : (
            <ul role="list" class="p-lista">
              {holidays.data.map((h) => (
                <li key={h.date} class="p-fila p-fila-estatica">
                  <span class="p-fila-texto"><span>{h.name}</span><span class="p-fila-sub">{dayLabel(new Date(`${h.date}T17:00:00Z`), tz)}{h.exceptionId ? ' · cerrado' : ''}</span></span>
                  <button type="button" class="btn btn-linea btn-sm" onClick={() => closeHoliday(h)}>{h.exceptionId ? 'Abrir' : 'Cerrar ese día'}</button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {adding && <BloqueoSheet onClose={() => setAdding(false)} onSaved={() => { setAdding(false); reload(); refresh(); }} />}
    </section>
  );
}

function BloqueoSheet({ onClose, onSaved }) {
  const tz = me.value.business.timezone;
  const owner = me.value.role === 'dueno';
  const today = zoned(new Date(), tz).day;
  const staff = (me.value.staff ?? []).filter((s) => s.active && s.bookable);
  const [f, setF] = useState({ staffId: owner ? '' : me.value.staffId, kind: 'cierre', reason: 'bloqueo', note: '', from: today, to: today, allDay: false, start: '13:00', end: '15:00' });
  const [busy, setBusy] = useState(false);
  const [clash, setClash] = useState(null);
  const save = async () => {
    setBusy(true);
    setClash(null);
    try {
      const startsAt = zonedToUtc(f.from, f.allDay ? 0 : toMin(f.start), tz).toISOString();
      const endsAt = zonedToUtc(f.allDay ? addDays(f.to, 1) : f.to, f.allDay ? 0 : toMin(f.end), tz).toISOString();
      await papi('/exceptions', { method: 'POST', body: { staffId: f.staffId || null, kind: f.kind, reason: f.reason, note: f.note, startsAt, endsAt } });
      toast('Bloqueo guardado');
      onSaved();
    } catch (e) {
      if (e.code === 'HAS_APPOINTMENTS') setClash(e.body.appointments ?? []);
      fail(e);
    } finally { setBusy(false); }
  };
  return (
    <Sheet title="Nuevo bloqueo" onClose={onClose} footer={<button type="button" class="btn btn-oro btn-lg" onClick={save} disabled={busy}>{busy ? 'Guardando…' : 'Guardar bloqueo'}</button>}>
      {owner && (
        <div class="campo"><label for="b-who">Para</label>
          <select id="b-who" value={f.staffId} onChange={(e) => setF({ ...f, staffId: e.currentTarget.value })}><option value="">Todo el local</option>{staff.map((s) => <option key={s.id} value={s.id}>{s.displayName}</option>)}</select>
        </div>
      )}
      {owner && <Segmented value={f.kind} onChange={(v) => setF({ ...f, kind: v })} label="Tipo" options={[['cierre', 'No se atiende'], ['apertura', 'Abrir horas extra']]} />}
      <div class="campo"><label for="b-r">Motivo</label><select id="b-r" value={f.reason} onChange={(e) => setF({ ...f, reason: e.currentTarget.value })}>{REASONS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></div>
      <div class="campo"><label for="b-note">Nota <span class="opcional">(opcional)</span></label><input id="b-note" value={f.note} maxLength={120} onInput={(e) => setF({ ...f, note: e.currentTarget.value })} /></div>
      <div class="p-dos">
        <div class="campo"><label for="b-from">Desde</label><input id="b-from" type="date" value={f.from} min={today} onInput={(e) => setF({ ...f, from: e.currentTarget.value, to: e.currentTarget.value > f.to ? e.currentTarget.value : f.to })} /></div>
        <div class="campo"><label for="b-to">Hasta</label><input id="b-to" type="date" value={f.to} min={f.from} onInput={(e) => setF({ ...f, to: e.currentTarget.value })} /></div>
      </div>
      <Switch label="Todo el día" checked={f.allDay} onChange={(v) => setF({ ...f, allDay: v })} />
      {!f.allDay && (
        <div class="p-dos">
          <div class="campo"><label for="b-s">Desde la hora</label><input id="b-s" type="time" step={900} value={f.start} onInput={(e) => setF({ ...f, start: e.currentTarget.value })} /></div>
          <div class="campo"><label for="b-e">Hasta la hora</label><input id="b-e" type="time" step={900} value={f.end} onInput={(e) => setF({ ...f, end: e.currentTarget.value })} /></div>
        </div>
      )}
      {clash?.length > 0 && (
        <div class="aviso aviso-error"><p>Estas citas caen en el bloqueo. Muévelas o cancélalas primero:</p>
          <ul>{clash.map((c) => <li key={c.id}>{dayLabel(new Date(c.startsAt), tz)} {clock(zoned(new Date(c.startsAt), tz).minutes)}: {c.customerName}</li>)}</ul>
        </div>
      )}
    </Sheet>
  );
}

// ─── Equipo y consentimiento ────────────────────────────────────────────────
function Equipo() {
  const { data, error, reload } = useLoad(() => papi('/staff'), []);
  const [editing, setEditing] = useState(null);
  if (!data) return error ? <ErrorMsg error={error} onRetry={reload} /> : <Loading />;
  return (
    <section>
      <h1 class="p-titulo">Equipo</h1>
      <p class="campo-ayuda">En la página solo salen el nombre, la frase y la foto de quien dio su permiso. Los demás solo se cuentan («tres barberos y recepción»).</p>
      <button type="button" class="btn btn-oro" onClick={() => setEditing({})}>Agregar persona</button>
      <ul role="list" class="p-lista">
        {data.map((s) => (
          <li key={s.id}><button type="button" class={`p-fila${s.active ? '' : ' inactivo'}`} onClick={() => setEditing(s)}>
            <span class="p-fila-texto"><span>{s.displayName}{s.active ? '' : ' (inactivo)'}</span><span class="p-fila-sub">{s.role === 'recepcion' ? 'Recepción' : 'Barbero'} · {s.consent ? 'con permiso para la página' : 'sin permiso: no sale en la página'}{s.bookable ? '' : ' · no recibe citas'}</span></span>
            <svg class="ico flecha" aria-hidden="true"><use href="#i-back" /></svg>
          </button></li>
        ))}
      </ul>
      {editing && <PersonaSheet person={editing} onClose={() => setEditing(null)} onSaved={() => { reload(); refreshMe(); }} onDone={() => setEditing(null)} />}
    </section>
  );
}

function PersonaSheet({ person, onClose, onSaved, onDone }) {
  const isNew = !person.id;
  const services = me.value.services.filter((s) => s.active);
  const [f, setF] = useState({ displayName: person.displayName ?? '', role: person.role ?? 'barbero', tagline: person.tagline ?? '', bookable: person.bookable ?? true, active: person.active ?? true, serviceIds: person.serviceIds ?? [] });
  const [consent, setConsent] = useState({ on: person.consent ?? false, note: person.consentNote ?? '' });
  const [photo, setPhoto] = useState(null);
  const [busy, setBusy] = useState(false);
  const [current, setCurrent] = useState(person);
  useEffect(() => {
    if (!current.photoId) return undefined;
    let url = '';
    pblob(`/files/${current.photoId}`).then((b) => { url = URL.createObjectURL(b); setPhoto(url); }, () => setPhoto(''));
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [current.photoId]);
  const save = async () => {
    setBusy(true);
    try {
      const list = await papi(isNew ? '/staff' : `/staff/${person.id}`, { method: isNew ? 'POST' : 'PATCH', body: { ...f, bookable: f.role === 'barbero' ? f.bookable : false } });
      onSaved();
      toast('Guardado');
      if (isNew) onDone(); else setCurrent(list.find((s) => s.id === person.id) ?? current);
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  const saveConsent = async (on) => {
    try {
      const list = await papi(`/staff/${person.id}/consent`, { method: 'PUT', body: { consent: on, note: on ? consent.note : '' } });
      setConsent({ on, note: on ? consent.note : '' });
      setCurrent(list.find((s) => s.id === person.id) ?? current);
      if (!on) setPhoto('');
      onSaved();
      toast(on ? 'Permiso registrado: ya sale en la página' : 'Permiso retirado: ya no sale y su foto se borró');
    } catch (e) { fail(e); }
  };
  const upload = async (e) => {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (!file) return;
    try { const list = await papi(`/staff/${person.id}/photo`, { method: 'PUT', body: { photo: await compressPhoto(file) } }); const c = list.find((s) => s.id === person.id); setCurrent(c); setPhoto(null); onSaved(); toast('Foto guardada'); } catch (err) { fail(err); }
  };
  return (
    <Sheet title={isNew ? 'Nueva persona' : person.displayName} onClose={onClose} footer={<button type="button" class="btn btn-oro btn-lg" onClick={save} disabled={busy}>{busy ? 'Guardando…' : 'Guardar'}</button>}>
      <div class="campo"><label for="e-n">Nombre visible</label><input id="e-n" value={f.displayName} onInput={(e) => setF({ ...f, displayName: e.currentTarget.value })} /></div>
      <Segmented value={f.role} onChange={(v) => setF({ ...f, role: v })} label="Rol" options={[['barbero', 'Barbero'], ['recepcion', 'Recepción']]} />
      <div class="campo"><label for="e-t">Frase <span class="opcional">(opcional, sale con permiso)</span></label><input id="e-t" value={f.tagline} maxLength={80} onInput={(e) => setF({ ...f, tagline: e.currentTarget.value })} /></div>
      {f.role === 'barbero' && <Switch label="Recibe citas" checked={f.bookable} onChange={(v) => setF({ ...f, bookable: v })} />}
      <Switch label="Activo" hint="Inactivo: no aparece en la agenda nueva; sus citas viejas se conservan." checked={f.active} onChange={(v) => setF({ ...f, active: v })} />
      {f.role === 'barbero' && (
        <fieldset class="p-bloque">
          <legend>Servicios que hace</legend>
          <p class="campo-ayuda">Sin ninguno marcado, hace todos.</p>
          <div class="p-checks">{services.map((s) => (
            <label key={s.id} class="check"><input type="checkbox" checked={f.serviceIds.includes(s.id)} onChange={(e) => setF({ ...f, serviceIds: e.currentTarget.checked ? [...f.serviceIds, s.id] : f.serviceIds.filter((x) => x !== s.id) })} /><span>{s.name}</span></label>
          ))}</div>
        </fieldset>
      )}
      {!isNew && (
        <fieldset class="p-bloque">
          <legend>Permiso para salir en la página</legend>
          {consent.on ? (
            <>
              <p>Dio su permiso{current.consentAt ? ` el ${dayLabel(new Date(current.consentAt), me.value.business.timezone)}` : ''}. Nota: {current.consentNote}</p>
              {photo ? <img class="p-foto-persona" src={photo} alt={`Foto de ${person.displayName}`} /> : null}
              <label class="btn btn-linea btn-sm subir"><svg class="ico"><use href="#i-photo" /></svg><span>{current.photoId ? 'Cambiar foto' : 'Subir foto'}</span><input type="file" accept="image/jpeg,image/png,image/webp" class="sr" onChange={upload} /></label>
              <ConfirmButton label="Retirar permiso" confirmLabel="Tocar otra vez: deja de salir y se borra su foto" onConfirm={() => saveConsent(false)} />
            </>
          ) : (
            <>
              <p class="campo-ayuda">Sin permiso no se publican su nombre, su frase ni su foto. Registra cómo lo autorizó (por escrito, por WhatsApp, fecha).</p>
              <div class="campo"><label for="e-c">Cómo y cuándo dio su permiso</label><input id="e-c" value={consent.note} maxLength={200} onInput={(e) => setConsent({ ...consent, note: e.currentTarget.value })} placeholder="Ej.: autorizó por escrito el 5 de diciembre" /></div>
              <button type="button" class="btn btn-linea" disabled={consent.note.trim().length < 3} onClick={() => saveConsent(true)}>Registrar permiso</button>
            </>
          )}
        </fieldset>
      )}
    </Sheet>
  );
}

// ─── Acceso al panel ────────────────────────────────────────────────────────
function Acceso() {
  const { data, error, reload, set } = useLoad(() => papi('/members'), []);
  const staff = me.value.staff.filter((s) => s.role === 'barbero');
  const [who, setWho] = useState('');
  const [staffId, setStaffId] = useState(staff[0]?.id ?? '');
  const [busy, setBusy] = useState(false);
  if (!data) return error ? <ErrorMsg error={error} onRetry={reload} /> : <Loading />;
  const add = async () => {
    setBusy(true);
    try { set(await papi('/members', { method: 'POST', body: { who, role: 'barbero', staffId } })); setWho(''); toast('Barbero agregado: ya puede entrar con su cuenta de NoutLife'); } catch (e) { fail(e); } finally { setBusy(false); }
  };
  return (
    <section>
      <h1 class="p-titulo">Acceso al panel</h1>
      <ul role="list" class="p-lista">
        {data.map((m) => (
          <li key={m.id} class="p-fila p-fila-estatica">
            <span class="p-fila-texto">
              <span>{m.displayName || m.username || 'Cuenta de NoutLife'}{m.self ? ' (tú)' : ''}</span>
              <span class="p-fila-sub">{m.role === 'dueno' ? 'Dueño' : `Barbero: ${me.value.staff.find((s) => s.id === m.staffId)?.displayName ?? 'sin agenda vinculada'}`}{m.username ? ` · @${m.username}` : ''}{m.needsSupport ? ' · falta que soporte lo habilite' : ''}</span>
            </span>
            {!m.self && <ConfirmButton label="Quitar" confirmLabel="¿Quitar acceso?" onConfirm={async () => { try { set(await papi(`/members/${m.id}`, { method: 'DELETE' })); toast('Acceso quitado'); } catch (e) { fail(e); } }} />}
          </li>
        ))}
      </ul>
      <fieldset class="p-bloque">
        <legend>Agregar un barbero</legend>
        <p class="campo-ayuda">El barbero entra una vez a noutlife.site con su Google y te dice su @usuario. Con acceso, ve y maneja solo su agenda.</p>
        <div class="campo"><label for="a-who">@usuario o correo de NoutLife</label><input id="a-who" value={who} onInput={(e) => setWho(e.currentTarget.value)} autocomplete="off" autocapitalize="none" /></div>
        <div class="campo"><label for="a-staff">Su agenda</label><select id="a-staff" value={staffId} onChange={(e) => setStaffId(e.currentTarget.value)}>{staff.map((s) => <option key={s.id} value={s.id}>{s.displayName}</option>)}</select></div>
        <button type="button" class="btn btn-oro" onClick={add} disabled={busy || who.trim().length < 2 || !staffId}>{busy ? 'Agregando…' : 'Dar acceso'}</button>
      </fieldset>
      <p class="campo-ayuda">Otro dueño o socio necesita además que soporte agregue su cuenta a la lista de dueños.</p>
    </section>
  );
}

// ─── Datos del negocio ──────────────────────────────────────────────────────
function Negocio() {
  const { data, error, reload, set } = useLoad(() => papi('/settings'), []);
  const [f, setF] = useState(null);
  const [busy, setBusy] = useState(false);
  if (!data) return error ? <ErrorMsg error={error} onRetry={reload} /> : <Loading />;
  const v = f ?? data;
  const field = (key, label, props = {}) => (
    <div class="campo"><label for={`n-${key}`}>{label}</label><input id={`n-${key}`} value={v[key] ?? ''} onInput={(e) => setF({ ...v, [key]: props.type === 'number' ? Number(e.currentTarget.value) : e.currentTarget.value })} {...props} /></div>
  );
  const save = async () => {
    setBusy(true);
    try {
      const keys = ['name', 'phone', 'whatsappUrl', 'address', 'area', 'city', 'instagram', 'tiktok', 'slotStepMin', 'minLeadMin', 'maxAdvanceDays', 'cancelCutoffMin', 'maxActivePerPhone', 'bufferMin', 'privacyOwner', 'privacyContact'];
      const body = Object.fromEntries(keys.filter((k) => f && f[k] !== data[k]).map((k) => [k, f[k]]));
      if (!Object.keys(body).length) { toast('No hay cambios'); return; }
      set(await papi('/settings', { method: 'PATCH', body }));
      setF(null);
      toast('Datos guardados: la página ya los muestra');
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  return (
    <section>
      <h1 class="p-titulo">Datos del negocio</h1>
      <fieldset class="p-bloque"><legend>Contacto</legend>
        {field('name', 'Nombre')}
        {field('phone', 'WhatsApp del negocio', { type: 'tel', inputMode: 'numeric' })}
        {field('whatsappUrl', 'Enlace corto de WhatsApp (opcional)')}
        {field('address', 'Dirección')}
        <div class="p-dos">{field('area', 'Barrio')}{field('city', 'Ciudad')}</div>
        <div class="p-dos">{field('instagram', 'Instagram (sin @)')}{field('tiktok', 'TikTok (sin @)')}</div>
      </fieldset>
      <fieldset class="p-bloque"><legend>Reglas de la reserva</legend>
        <div class="campo"><label for="n-step">La agenda va de</label><select id="n-step" value={v.slotStepMin} onChange={(e) => setF({ ...v, slotStepMin: Number(e.currentTarget.value) })}>{[5, 10, 15, 20, 30, 60].map((m) => <option key={m} value={m}>{m} en {m} minutos</option>)}</select></div>
        <div class="p-dos">{field('minLeadMin', 'Anticipación mínima (min)', { type: 'number', min: 0, step: 15 })}{field('maxAdvanceDays', 'Días hacia adelante', { type: 'number', min: 1, max: 365 })}</div>
        <div class="p-dos">{field('cancelCutoffMin', 'Cambiar o cancelar hasta (min antes)', { type: 'number', min: 0, step: 15 })}{field('maxActivePerPhone', 'Citas activas por número', { type: 'number', min: 1, max: 20 })}</div>
        {field('bufferMin', 'Minutos de limpieza entre citas', { type: 'number', min: 0, max: 120, step: 5 })}
        <ConfirmadoSwitch field="rulesConfirmed" label="Reglas confirmadas con la barbería" />
      </fieldset>
      <fieldset class="p-bloque"><legend>Aviso de privacidad</legend>
        {field('privacyOwner', 'Responsable (nombre o razón social y NIT)')}
        {field('privacyContact', 'Contacto para datos personales')}
      </fieldset>
      <button type="button" class="btn btn-oro btn-lg" onClick={save} disabled={busy || !f}>{busy ? 'Guardando…' : 'Guardar cambios'}</button>
    </section>
  );
}
