// Agenda del panel: el día como línea de tiempo por barbero (arrastrar para mover, con «Mover» como
// alternativa sin arrastre), quién sigue, huecos libres tocables, y las vistas de semana y mes.
import { useEffect, useRef, useState } from 'preact/hooks';
import { zoned, clock, addDays, zonedToUtc, weekdayOf, cop } from '../render.js';
import { papi, useLoad, Loading, ErrorMsg, toast, fail, refresh, STATUS, NEXT, ACTION, me } from './core.jsx';

const PX = 1.5; // píxeles por minuto
const DAYS_SHORT = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const BLOCKING = new Set(['confirmada', 'en_silla', 'atendida']);

export const todayIn = (tz) => zoned(new Date(), tz).day;
const minutesIn = (iso, tz, day) => {
  const z = zoned(new Date(iso), tz);
  if (z.day < day) return 0;
  if (z.day > day) return 1440;
  return z.minutes;
};

/** Quién sigue: la próxima cita activa (o la que está en la silla). */
export function NextUp({ appointments, staff, tz, onOpen }) {
  const now = Date.now();
  const next = appointments
    .filter((a) => !a.demo && (a.status === 'en_silla' || (a.status === 'confirmada' && Date.parse(a.endsAt) > now)))
    .sort((a, b) => (a.status === 'en_silla' ? -1 : 0) - (b.status === 'en_silla' ? -1 : 0) || Date.parse(a.startsAt) - Date.parse(b.startsAt))[0];
  if (!next) return <section class="p-sigue vacio"><p>No hay más citas por hoy.</p></section>;
  const who = staff.find((s) => s.id === next.staffId)?.displayName ?? '';
  const quick = async (to) => {
    try { await papi(`/appointments/${next.id}/status`, { method: 'POST', body: { to } }); toast(`${STATUS[to]}: ${next.customerName}`); refresh(); } catch (e) { fail(e); }
  };
  const remind = async () => {
    const win = window.open('', '_blank');
    try { const { url } = await papi(`/appointments/${next.id}/reminder`, { method: 'POST' }); if (win) win.location.href = url; else window.location.href = url; } catch (e) { win?.close(); fail(e); }
  };
  return (
    <section class="p-sigue" aria-label="Quién sigue">
      <p class="p-sigue-eti">{next.status === 'en_silla' ? 'En la silla' : 'Sigue'}, {clock(zoned(new Date(next.startsAt), tz).minutes)}{who ? `, con ${who}` : ''}</p>
      <button type="button" class="p-sigue-nombre" onClick={() => onOpen(next.id)}>{next.customerName}</button>
      <p class="p-sigue-srv">{next.services.map((s) => s.name).join(' + ')}</p>
      <div class="p-sigue-acc">
        {next.status === 'confirmada' && <button type="button" class="btn btn-oro btn-sm" onClick={() => quick('en_silla')}>En la silla</button>}
        {next.status === 'en_silla' && <button type="button" class="btn btn-oro btn-sm" onClick={() => quick('atendida')}>Atendida</button>}
        {next.status === 'confirmada' && <button type="button" class="btn btn-linea btn-sm" onClick={() => quick('no_llego')}>No llegó</button>}
        <button type="button" class="btn btn-linea btn-sm" onClick={remind}>Recordar</button>
      </div>
    </section>
  );
}

/** Día como línea de tiempo. */
export function DayView({ day, onOpen, onNew, showNext = false }) {
  const { data, error, loading, reload } = useLoad(() => papi(`/day?date=${day}`), [day]);
  useEffect(() => { const t = setInterval(reload, 60_000); return () => clearInterval(t); }, [day]);
  if (!data) return error ? <ErrorMsg error={error} onRetry={reload} /> : <Loading />;
  const tz = data.timezone;
  const isToday = day === todayIn(tz);
  const mins = (iso) => minutesIn(iso, tz, day);
  let from = 9 * 60, to = 20 * 60;
  for (const s of data.staff) for (const w of s.work) { from = Math.min(from, mins(w.start)); to = Math.max(to, mins(w.end)); }
  for (const a of data.appointments) { from = Math.min(from, mins(a.startsAt)); to = Math.max(to, mins(a.endsAt)); }
  from = Math.floor(from / 60) * 60;
  to = Math.min(1440, Math.ceil(to / 60) * 60);
  const hours = [];
  for (let m = from; m <= to; m += 60) hours.push(m);
  const nowMin = isToday ? zoned(new Date(), tz).minutes : null;

  return (
    <div class="p-dia">
      {showNext && <NextUp appointments={data.appointments} staff={data.staff} tz={tz} onOpen={onOpen} />}
      {!data.staff.length ? <p class="aviso">No hay barberos activos. Agrégalos en Más → Equipo.</p> : (
        <Timeline data={data} day={day} from={from} to={to} hours={hours} nowMin={nowMin} mins={mins} onOpen={onOpen} onNew={onNew} reload={reload} />
      )}
      <Canceladas list={data.appointments.filter((a) => a.status === 'cancelada')} tz={tz} onOpen={onOpen} />
      {loading && <span class="sr" role="status">Actualizando…</span>}
    </div>
  );
}

function Timeline({ data, day, from, to, hours, nowMin, mins, onOpen, onNew, reload }) {
  const tz = data.timezone;
  const height = (to - from) * PX;
  const scroller = useRef(null);
  const [drag, setDrag] = useState(null); // { id, dx, dy, minute, staffId, label }
  const step = 5; // al arrastrar se ajusta de 5 en 5 minutos

  useEffect(() => {
    if (nowMin != null && scroller.current) scroller.current.scrollTop = Math.max(0, (nowMin - from - 60) * PX);
  }, [day]);

  const columns = data.staff;
  const startDrag = (e, a) => {
    e.preventDefault();
    e.stopPropagation();
    const grip = e.currentTarget;
    grip.setPointerCapture(e.pointerId);
    const col = grip.closest('.tl-col');
    const colWidth = col.getBoundingClientRect().width;
    const startX = e.clientX, startY = e.clientY;
    const startMin = mins(a.startsAt);
    const duration = mins(a.endsAt) - startMin;
    const startIndex = columns.findIndex((s) => s.id === a.staffId);
    const ownOnly = me.value?.role === 'barbero';
    let current = { id: a.id, dx: 0, dy: 0, minute: startMin, staffId: a.staffId };
    navigator.vibrate?.(8);
    const move = (ev) => {
      const dy = ev.clientY - startY, dx = ownOnly ? 0 : ev.clientX - startX;
      const minute = Math.max(from, Math.min(to - duration, Math.round((startMin + dy / PX) / step) * step));
      const index = Math.max(0, Math.min(columns.length - 1, startIndex + Math.round(dx / colWidth)));
      current = { id: a.id, dx: (index - startIndex) * colWidth, dy: (minute - startMin) * PX, minute, staffId: columns[index].id };
      setDrag({ ...current, label: `${clock(minute)}${index !== startIndex ? `, ${columns[index].displayName}` : ''}` });
    };
    const up = async () => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', up);
      grip.removeEventListener('pointercancel', up);
      const changed = current.minute !== startMin || current.staffId !== a.staffId;
      if (!changed) { setDrag(null); return; }
      try {
        await papi(`/appointments/${a.id}`, { method: 'PATCH', body: { start: zonedToUtc(day, current.minute, tz).toISOString(), ...(current.staffId !== a.staffId ? { staffId: current.staffId } : {}) } });
        toast(`Movida a las ${clock(current.minute)}`);
        await reload();
      } catch (err) {
        fail(err);
      } finally {
        setDrag(null);
      }
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up);
    grip.addEventListener('pointercancel', up);
  };

  return (
    <div class="tl" style={`--cols:${columns.length}`}>
      <div class="tl-scroll" ref={scroller}>
        <div class="tl-cab" aria-hidden="true"><span class="tl-esquina" />{columns.map((s) => <span key={s.id}>{s.displayName}</span>)}</div>
        <div class="tl-cuerpo" style={`height:${height}px`}>
          <div class="tl-horas" aria-hidden="true">{hours.map((m) => <span key={m} style={`top:${(m - from) * PX}px`}>{clock(m).replace(/:00 /, ' ')}</span>)}</div>
          {columns.map((s) => {
            const appts = data.appointments.filter((a) => a.staffId === s.id && a.status !== 'cancelada');
            const work = s.work.map((w) => [mins(w.start), mins(w.end)]);
            const busy = appts.filter((a) => !a.demo && BLOCKING.has(a.status)).map((a) => [mins(a.startsAt), mins(a.busyUntil)]).sort((x, y) => x[0] - y[0]);
            const gaps = [];
            for (const [w0, w1] of work) {
              let cursor = Math.max(w0, nowMin ?? w0);
              for (const [b0, b1] of busy) { if (b1 <= cursor || b0 >= w1) continue; if (b0 - cursor >= 15) gaps.push([cursor, b0]); cursor = Math.max(cursor, b1); }
              if (w1 - cursor >= 15) gaps.push([cursor, w1]);
            }
            const exceptions = data.exceptions.filter((e) => e.kind === 'cierre' && (e.staffId === null || e.staffId === s.id));
            return (
              <div class="tl-col" key={s.id} role="list" aria-label={`Agenda de ${s.displayName}`}>
                {work.map(([a, b], i) => <span key={`w${i}`} class="tl-turno" style={`top:${(a - from) * PX}px;height:${(b - a) * PX}px`} aria-hidden="true" />)}
                {exceptions.map((e) => {
                  const a = Math.max(from, mins(e.startsAt)), b = Math.min(to, mins(e.endsAt));
                  return b > a ? <span key={e.id} class="tl-bloqueo" style={`top:${(a - from) * PX}px;height:${(b - a) * PX}px`}><span>{e.note || { festivo: 'Festivo', vacaciones: 'Vacaciones', dia_libre: 'Día libre', bloqueo: 'Bloqueado', otro: 'Bloqueado' }[e.reason] || 'Bloqueado'}</span></span> : null;
                })}
                {gaps.map(([a, b]) => (
                  <button type="button" key={`g${a}`} class="tl-libre" style={`top:${(a - from) * PX}px;height:${(b - a) * PX}px`} onClick={() => onNew({ staffId: s.id, day, minute: a })}
                    aria-label={`Libre de ${clock(a)} a ${clock(b)} con ${s.displayName}. Agendar aquí`}>
                    <span>Libre {clock(a)}</span>
                  </button>
                ))}
                {appts.map((a) => {
                  const top = (mins(a.startsAt) - from) * PX;
                  const h = Math.max(30, (mins(a.endsAt) - mins(a.startsAt)) * PX);
                  const dragging = drag?.id === a.id;
                  const movable = a.status === 'confirmada' || a.status === 'en_silla';
                  return (
                    <div key={a.id} role="listitem" class={`tl-cita st-${a.status}${a.demo ? ' es-demo' : ''}${a.demo || a.status === 'no_llego' ? ' carril-b' : ''}${dragging ? ' arrastrando' : ''}`}
                      style={`top:${top}px;height:${h}px;${dragging ? `transform:translate(${drag.dx}px,${drag.dy}px)` : ''}`}>
                      <button type="button" class="tl-cita-abrir" onClick={() => onOpen(a.id)}>
                        <span class="tl-cita-hora">{clock(mins(a.startsAt))}</span>
                        <span class="tl-cita-nombre">{a.customerName}</span>
                        <span class="tl-cita-srv">{a.services.map((x) => x.name).join(' + ')}</span>
                        <span class="sr">, {STATUS[a.status]}{a.demo ? ', de prueba' : ''}</span>
                      </button>
                      {a.demo && <span class="tl-demo" aria-hidden="true">prueba</span>}
                      {movable && <span class="tl-agarre" onPointerDown={(e) => startDrag(e, a)} title="Arrastrar para mover" aria-hidden="true" />}
                      {dragging && <span class="tl-arrastre-eti" aria-hidden="true">{drag.label}</span>}
                    </div>
                  );
                })}
              </div>
            );
          })}
          {nowMin != null && nowMin >= from && nowMin <= to && <span class="tl-ahora" style={`top:${(nowMin - from) * PX}px`} aria-hidden="true" />}
        </div>
      </div>
    </div>
  );
}

function Canceladas({ list, tz, onOpen }) {
  if (!list.length) return null;
  return (
    <details class="p-canceladas">
      <summary>Canceladas este día ({list.length})</summary>
      <ul role="list" class="p-lista">
        {list.map((a) => (
          <li key={a.id}><button type="button" class="p-fila st-cancelada" onClick={() => onOpen(a.id)}>
            <span class="p-fila-hora">{clock(zoned(new Date(a.startsAt), tz).minutes)}</span>
            <span class="p-fila-texto"><span>{a.customerName}{a.demo ? ' (prueba)' : ''}</span><span class="p-fila-sub">{a.services.map((x) => x.name).join(' + ')}</span></span>
          </button></li>
        ))}
      </ul>
    </details>
  );
}

const mondayOf = (day) => addDays(day, -((weekdayOf(day) + 6) % 7));

export function WeekView({ day, onOpen, onPickDay }) {
  const start = mondayOf(day);
  const end = addDays(start, 6);
  const { data, error, reload } = useLoad(() => papi(`/range?from=${start}&to=${end}`), [start]);
  if (!data) return error ? <ErrorMsg error={error} onRetry={reload} /> : <Loading />;
  const tz = data.timezone;
  const staff = me.value?.staff ?? [];
  return (
    <div class="p-semana">
      {Array.from({ length: 7 }, (_, i) => addDays(start, i)).map((d) => {
        const list = data.appointments.filter((a) => zoned(new Date(a.startsAt), tz).day === d);
        const active = list.filter((a) => a.status !== 'cancelada' && !a.demo);
        const [y, m, dd] = d.split('-').map(Number);
        return (
          <section class="p-semana-dia" key={d}>
            <button type="button" class="p-semana-cab" onClick={() => onPickDay(d)}>
              <span>{DAYS_SHORT[weekdayOf(d)]} {dd} de {MONTHS[m - 1]}</span>
              <span class="p-cuenta">{active.length ? `${active.length} ${active.length === 1 ? 'cita' : 'citas'}` : 'Sin citas'}</span>
            </button>
            {list.length > 0 && (
              <ul role="list" class="p-lista">
                {list.map((a) => (
                  <li key={a.id}>
                    <button type="button" class={`p-fila st-${a.status}`} onClick={() => onOpen(a.id)}>
                      <span class="p-fila-hora">{clock(zoned(new Date(a.startsAt), tz).minutes)}</span>
                      <span class="p-fila-texto"><span>{a.customerName}{a.demo ? ' (prueba)' : ''}</span><span class="p-fila-sub">{a.services.map((s) => s.name).join(' + ')}{staff.length > 1 ? `, ${staff.find((s) => s.id === a.staffId)?.displayName ?? ''}` : ''}</span></span>
                      <span class={`p-chip st-${a.status}`}>{STATUS[a.status]}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}

export function MonthView({ day, onPickDay }) {
  const [yy, mm] = day.split('-').map(Number);
  const first = `${yy}-${String(mm).padStart(2, '0')}-01`;
  const last = addDays(`${mm === 12 ? yy + 1 : yy}-${String(mm === 12 ? 1 : mm + 1).padStart(2, '0')}-01`, -1);
  const { data, error, reload } = useLoad(() => papi(`/range?from=${first}&to=${last}`), [first]);
  if (!data) return error ? <ErrorMsg error={error} onRetry={reload} /> : <Loading />;
  const tz = data.timezone;
  const counts = {};
  const value = {};
  for (const a of data.appointments) {
    if (a.status === 'cancelada' || a.demo) continue;
    const d = zoned(new Date(a.startsAt), tz).day;
    counts[d] = (counts[d] ?? 0) + 1;
    value[d] = (value[d] ?? 0) + a.totalPriceCop;
  }
  const offset = (weekdayOf(first) + 6) % 7;
  const total = Number(last.slice(8));
  const max = Math.max(1, ...Object.values(counts));
  const today = todayIn(tz);
  return (
    <div class="p-mes">
      <div class="p-mes-sem" aria-hidden="true">{['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'].map((d) => <span key={d}>{d}</span>)}</div>
      <div class="p-mes-grid">
        {Array.from({ length: offset }, (_, i) => <span key={`v${i}`} />)}
        {Array.from({ length: total }, (_, i) => {
          const d = addDays(first, i);
          const n = counts[d] ?? 0;
          return (
            <button type="button" key={d} class={`p-mes-dia${d === today ? ' hoy' : ''}`} style={`--nivel:${n / max}`} onClick={() => onPickDay(d)}
              aria-label={`${i + 1} de ${MONTHS[mm - 1]}: ${n ? `${n} ${n === 1 ? 'cita' : 'citas'}, ${cop(value[d])} estimados` : 'sin citas'}`}>
              <span class="p-mes-num">{i + 1}</span>
              {n > 0 && <span class="p-mes-n">{n}</span>}
            </button>
          );
        })}
      </div>
      <p class="nota">Cada día muestra sus citas (sin canceladas ni de prueba). Toca un día para abrirlo.</p>
    </div>
  );
}

export { NEXT, ACTION };
