// Clientes (solo el dueño): búsqueda, ficha con historial, notas y borrado de datos a pedido del cliente.
import { useEffect, useState } from 'preact/hooks';
import { zoned, clock, dayLabel, cop } from '../render.js';
import { papi, useLoad, Loading, ErrorMsg, ConfirmButton, toast, fail, me, STATUS, waUrl, fmtPhone } from './core.jsx';

export function Clientes({ openId, onOpenAppointment, onClear }) {
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  const [selected, setSelected] = useState(openId ?? null);
  useEffect(() => { if (openId) setSelected(openId); }, [openId]);
  useEffect(() => { const t = setTimeout(() => setTerm(q.trim()), 250); return () => clearTimeout(t); }, [q]);
  const { data, error, reload } = useLoad(() => papi(`/customers${term ? `?q=${encodeURIComponent(term)}` : ''}`), [term]);
  if (selected) return <Ficha id={selected} onBack={() => { setSelected(null); onClear?.(); }} onOpenAppointment={onOpenAppointment} />;
  return (
    <div class="p-clientes">
      <h1 class="p-titulo">Clientes</h1>
      <div class="campo"><label for="p-q" class="sr">Buscar cliente</label><input id="p-q" type="search" placeholder="Buscar por nombre o celular" value={q} onInput={(e) => setQ(e.currentTarget.value)} /></div>
      {error && <ErrorMsg error={error} onRetry={reload} />}
      {!data ? !error && <Loading /> : data.length === 0 ? (
        <p class="aviso">{term ? 'Nadie coincide con esa búsqueda.' : 'Todavía no hay clientes. Aparecen solos con cada cita.'}</p>
      ) : (
        <ul role="list" class="p-lista">
          {data.map((c) => (
            <li key={c.id}>
              <button type="button" class="p-fila" onClick={() => setSelected(c.id)}>
                <span class="p-fila-texto"><span>{c.name}</span><span class="p-fila-sub">{fmtPhone(c.whatsapp)} · {c.appointments} {c.appointments === 1 ? 'cita' : 'citas'}{c.lastAt ? `, última ${dayLabel(new Date(c.lastAt), me.value.business.timezone)}` : ''}</span></span>
                <svg class="ico flecha" aria-hidden="true"><use href="#i-back" /></svg>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Ficha({ id, onBack, onOpenAppointment }) {
  const { data: c, error, reload, set } = useLoad(() => papi(`/customers/${id}`), [id]);
  const [notes, setNotes] = useState(null);
  const [name, setName] = useState(null);
  const tz = me.value.business.timezone;
  if (!c) return error ? <ErrorMsg error={error} onRetry={reload} /> : <Loading />;
  const save = async () => {
    try { set(await papi(`/customers/${id}`, { method: 'PATCH', body: { ...(notes !== null ? { notes } : {}), ...(name !== null ? { name } : {}) } })); setNotes(null); setName(null); toast('Ficha guardada'); } catch (e) { fail(e); }
  };
  const erase = async () => {
    try { await papi(`/customers/${id}/data`, { method: 'DELETE' }); toast('Datos del cliente borrados'); reload(); } catch (e) { fail(e); }
  };
  return (
    <div class="p-ficha">
      <button type="button" class="btn-texto p-volver" onClick={onBack}><svg class="ico"><use href="#i-back" /></svg> Clientes</button>
      <h1 class="p-titulo">{c.name}</h1>
      {c.erased ? <p class="aviso">Los datos de este cliente se borraron a su pedido. Sus citas quedan sin nombre para las cifras.</p> : (
        <>
          <p class="p-fila-sub"><a href={waUrl(c.whatsapp)} target="_blank" rel="noopener">{fmtPhone(c.whatsapp)}</a> · cliente desde {dayLabel(new Date(c.createdAt), tz)}</p>
          <div class="p-cifras p-cifras-chicas">
            <div><span class="p-cifra">{c.stats.visits}</span><span>visitas</span></div>
            <div><span class="p-cifra">{c.stats.noShows}</span><span>no llegó</span></div>
            <div><span class="p-cifra">{c.stats.cancelled}</span><span>canceladas</span></div>
            <div><span class="p-cifra">{cop(c.stats.estimatedCop)}</span><span>estimado</span></div>
          </div>
          <div class="campo"><label for="p-ficha-nombre">Nombre</label><input id="p-ficha-nombre" value={name ?? c.name} onInput={(e) => setName(e.currentTarget.value)} /></div>
          <div class="campo"><label for="p-ficha-notas">Notas (solo las ve el negocio)</label><textarea id="p-ficha-notas" rows={3} maxLength={1000} value={notes ?? c.notes} onInput={(e) => setNotes(e.currentTarget.value)} placeholder="Ej.: prefiere degradado bajo, alérgico a…" /></div>
          {(notes !== null || name !== null) && <button type="button" class="btn btn-oro" onClick={save}>Guardar ficha</button>}
        </>
      )}
      <h2 class="p-subtitulo">Citas</h2>
      <ul role="list" class="p-lista">
        {c.appointments.map((a) => (
          <li key={a.id}>
            <button type="button" class={`p-fila st-${a.status}`} onClick={() => onOpenAppointment(a.id)}>
              <span class="p-fila-hora">{dayLabel(new Date(a.startsAt), tz)}<br />{clock(zoned(new Date(a.startsAt), tz).minutes)}</span>
              <span class="p-fila-texto"><span>{a.services.map((s) => s.name).join(' + ')}{a.demo ? ' (prueba)' : ''}</span><span class="p-fila-sub">{cop(a.totalPriceCop)}</span></span>
              <span class={`p-chip st-${a.status}`}>{STATUS[a.status]}</span>
            </button>
          </li>
        ))}
      </ul>
      {!c.erased && (
        <div class="p-zona-peligro">
          <p class="campo-ayuda">Si el cliente pide borrar sus datos (Ley 1581), se quitan su nombre, su número, las notas y las fotos. Sus citas quedan anónimas.</p>
          <ConfirmButton label="Borrar datos del cliente" confirmLabel="Tocar otra vez para borrar" onConfirm={erase} />
        </div>
      )}
    </div>
  );
}
