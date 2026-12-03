// Citas en el panel: ficha de la cita (estados, recordar por WhatsApp, mover sin arrastrar, servicios,
// nota, foto de referencia, historial) y la hoja para agendar con hora o a quien llega sin cita.
import { useEffect, useState } from 'preact/hooks';
import { zoned, clock, dayLabel, addDays, zonedToUtc, cop, minutesLabel } from '../render.js';
import { DayStrip, HexSlots, normalizePhone } from '../ui/agenda.jsx';
import { papi, pblob, useLoad, Loading, ErrorMsg, Sheet, ConfirmButton, Segmented, toast, fail, refresh, me, STATUS, NEXT, ACTION, waUrl, fmtPhone } from './core.jsx';

const EVENT_LABEL = { creada: 'Creada', reprogramada: 'Movida', estado: 'Estado', cancelada: 'Cancelada', nota: 'Cambio', recordatorio_abierto: 'Recordatorio abierto' };
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);

export function CitaSheet({ id, onClose, onOpenCustomer }) {
  const { data: a, error, reload, set } = useLoad(() => papi(`/appointments/${id}`), [id]);
  const [view, setView] = useState('ficha'); // ficha | mover | servicios
  const [note, setNote] = useState(null);
  const [photo, setPhoto] = useState(null);
  const [busy, setBusy] = useState(false);
  const tz = me.value?.business.timezone ?? 'America/Bogota';
  const owner = me.value?.role === 'dueno';

  useEffect(() => {
    if (!a?.photoId) return undefined;
    let url = null;
    pblob(`/files/${a.photoId}`).then((b) => { url = URL.createObjectURL(b); setPhoto(url); }, () => setPhoto(null));
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [a?.photoId]);

  if (!a) return <Sheet title="Cita" onClose={onClose}>{error ? <ErrorMsg error={error} onRetry={reload} /> : <Loading />}</Sheet>;

  const start = new Date(a.startsAt);
  const when = `${capital(dayLabel(start, tz))}, ${clock(zoned(start, tz).minutes)}`;
  const staffName = me.value?.staff.find((s) => s.id === a.staffId)?.displayName ?? '';
  const transition = async (to) => {
    setBusy(true);
    try { set(await papi(`/appointments/${a.id}/status`, { method: 'POST', body: { to } })); toast(STATUS[to]); refresh(); } catch (e) { fail(e); } finally { setBusy(false); }
  };
  const remind = async () => {
    const win = window.open('', '_blank');
    try { const { url } = await papi(`/appointments/${a.id}/reminder`, { method: 'POST' }); if (win) win.location.href = url; else window.location.href = url; reload(); } catch (e) { win?.close(); fail(e); }
  };
  const saveNote = async () => {
    try { set(await papi(`/appointments/${a.id}`, { method: 'PATCH', body: { note: note ?? '' } })); setNote(null); toast('Nota guardada'); } catch (e) { fail(e); }
  };

  if (view === 'mover') return <MoverSheet cita={a} onClose={() => setView('ficha')} onDone={(updated) => { set(updated); setView('ficha'); refresh(); }} />;
  if (view === 'servicios') return <ServiciosSheet cita={a} onClose={() => setView('ficha')} onDone={(updated) => { set(updated); setView('ficha'); refresh(); }} />;

  return (
    <Sheet title={a.customerName} onClose={onClose}>
      <p class={`p-chip st-${a.status}`}>{a.statusLabel}{a.demo ? ' · prueba' : ''}</p>
      <dl class="cita-datos p-datos">
        <div><dt>Cuándo</dt><dd>{when} ({minutesLabel(a.totalDurationMin)})</dd></div>
        <div><dt>Barbero</dt><dd>{staffName}{a.anyStaff ? ' (eligió «el primero disponible»)' : ''}</dd></div>
        <div><dt>Servicios</dt><dd>{a.services.map((s) => s.name).join(' + ')}</dd></div>
        <div><dt>Precio de lista</dt><dd>{cop(a.totalPriceCop)}</dd></div>
        <div><dt>WhatsApp</dt><dd>{a.customer.whatsapp.startsWith('borrado:') ? 'Datos borrados' : <a href={waUrl(a.customer.whatsapp)} target="_blank" rel="noopener">{fmtPhone(a.customer.whatsapp)}</a>}</dd></div>
        <div><dt>Historial</dt><dd>{a.customer.visits} {a.customer.visits === 1 ? 'visita' : 'visitas'}{a.customer.noShows ? `, ${a.customer.noShows} sin llegar` : ''}{owner && <> · <button type="button" class="btn-texto" onClick={() => onOpenCustomer(a.customer.id)}>Ver ficha</button></>}</dd></div>
        <div><dt>Origen</dt><dd>{{ web: 'Página', panel: 'Panel', sin_cita: 'Llegó sin cita' }[a.source]} · {a.code}</dd></div>
      </dl>

      {NEXT[a.status]?.length > 0 && (
        <div class="p-acciones">
          {NEXT[a.status].map((to) => (
            to === 'cancelada'
              ? <ConfirmButton key={to} label="Cancelar cita" confirmLabel="Tocar otra vez para cancelar" onConfirm={() => transition('cancelada')} disabled={busy} />
              : <button key={to} type="button" class={`btn ${to === 'atendida' || to === 'en_silla' ? 'btn-oro' : 'btn-linea'}`} onClick={() => transition(to)} disabled={busy}>{ACTION[to]}</button>
          ))}
        </div>
      )}
      <div class="p-acciones">
        {!a.customer.whatsapp.startsWith('borrado:') && <button type="button" class="btn btn-linea" onClick={remind}><svg class="ico"><use href="#i-wa" /></svg><span>Recordar por WhatsApp</span></button>}
        {(a.status === 'confirmada' || a.status === 'en_silla') && <button type="button" class="btn btn-linea" onClick={() => setView('mover')}>Mover</button>}
        {(a.status === 'confirmada' || a.status === 'en_silla') && <button type="button" class="btn btn-linea" onClick={() => setView('servicios')}>Cambiar servicios</button>}
      </div>
      {a.remindedAt && <p class="campo-ayuda">Recordatorio abierto el {dayLabel(new Date(a.remindedAt), tz)} a las {clock(zoned(new Date(a.remindedAt), tz).minutes)} (lo envías tú desde WhatsApp).</p>}

      <div class="campo">
        <label for="p-nota">Nota</label>
        <textarea id="p-nota" rows={2} maxLength={280} value={note ?? a.note} onInput={(e) => setNote(e.currentTarget.value)} />
        {note !== null && note !== a.note && <button type="button" class="btn btn-oro btn-sm p-guardar" onClick={saveNote}>Guardar nota</button>}
      </div>
      {a.photoId && (
        <figure class="p-foto-ref">
          {photo ? <img src={photo} alt="Foto de referencia que envió el cliente" /> : <Loading text="Cargando foto" />}
          <figcaption class="campo-ayuda">Foto de referencia del cliente. Se borra sola 30 días después de la cita.</figcaption>
        </figure>
      )}
      {a.demo && owner && (
        <div class="p-acciones"><ConfirmButton label="Borrar esta cita de prueba" confirmLabel="Tocar otra vez para borrar" onConfirm={async () => { try { await papi(`/demo/${a.id}`, { method: 'DELETE' }); toast('Cita de prueba borrada'); refresh(); onClose(); } catch (e) { fail(e); } }} /></div>
      )}
      <details class="p-historia">
        <summary>Historial de la cita</summary>
        <ol>
          {a.events.map((e, i) => (
            <li key={i}><span>{EVENT_LABEL[e.type] ?? e.type}{e.toStatus && e.type === 'estado' ? `: ${STATUS[e.toStatus]}` : ''}{e.toStartsAt && e.type === 'reprogramada' ? `: ${dayLabel(new Date(e.toStartsAt), tz)}, ${clock(zoned(new Date(e.toStartsAt), tz).minutes)}` : ''}{e.note ? ` (${e.note})` : ''}</span><span class="p-fila-sub">{e.actor === 'cliente' ? 'Cliente' : 'Panel'} · {dayLabel(new Date(e.createdAt), tz)} {clock(zoned(new Date(e.createdAt), tz).minutes)}</span></li>
          ))}
        </ol>
      </details>
    </Sheet>
  );
}

/** Mover sin arrastrar: otro barbero, otro día, otra hora libre (o una hora escrita a mano). */
function MoverSheet({ cita, onClose, onDone }) {
  const tz = me.value?.business.timezone ?? 'America/Bogota';
  const barber = me.value?.role === 'barbero';
  const staff = (me.value?.staff ?? []).filter((s) => s.active && s.bookable);
  const [staffId, setStaffId] = useState(cita.staffId);
  const today = zoned(new Date(), tz).day;
  const [day, setDay] = useState(zoned(new Date(cita.startsAt), tz).day);
  const [slot, setSlot] = useState(null);
  const [manual, setManual] = useState('');
  const [busy, setBusy] = useState(false);
  const serviceIds = cita.services.map((s) => s.id).filter(Boolean);
  const { data, error, reload } = useLoad(() => papi(`/availability?services=${serviceIds.join(',')}&staff=${staffId}&from=${today}&days=21&exclude=${cita.id}`), [staffId]);
  const days = data?.days.map((d) => ({ date: d.date, open: d.open, slots: d.slots.map((s) => s.start) }));
  const current = days?.find((d) => d.date === day);
  const target = slot ?? (manual ? zonedToUtc(day, Number(manual.slice(0, 2)) * 60 + Number(manual.slice(3, 5)), tz).toISOString() : null);
  const save = async () => {
    setBusy(true);
    try { onDone(await papi(`/appointments/${cita.id}`, { method: 'PATCH', body: { start: target, ...(staffId !== cita.staffId ? { staffId } : {}) } })); toast('Cita movida'); } catch (e) { fail(e); } finally { setBusy(false); }
  };
  return (
    <Sheet title={`Mover la cita de ${cita.customerName}`} onClose={onClose} footer={<button type="button" class="btn btn-oro btn-lg" disabled={!target || busy} onClick={save}>{busy ? 'Moviendo…' : target ? `Mover a ${dayLabel(new Date(target), tz)}, ${clock(zoned(new Date(target), tz).minutes)}` : 'Elige la nueva hora'}</button>}>
      {!barber && staff.length > 1 && (
        <div class="campo"><label for="p-mover-barbero">Barbero</label>
          <select id="p-mover-barbero" value={staffId} onChange={(e) => { setStaffId(e.currentTarget.value); setSlot(null); }}>{staff.map((s) => <option key={s.id} value={s.id}>{s.displayName}</option>)}</select>
        </div>
      )}
      {error && <ErrorMsg error={error} onRetry={reload} />}
      {!days ? !error && <Loading /> : (
        <>
          <DayStrip days={days} selected={day} tz={tz} onSelect={(d) => { setDay(d); setSlot(null); }} />
          {current && current.slots.length === 0 && <p class="aviso">Sin horas libres ese día para esa duración.</p>}
          {current && <HexSlots date={day} free={current.slots} weekly={[]} stepMin={me.value.business.slotStepMin} durationMin={cita.totalDurationMin} tz={tz} selected={slot} onSelect={(iso) => { setSlot(iso); setManual(''); }} listMode={false} now={new Date(Date.now() - 864e5)} />}
        </>
      )}
      <div class="campo">
        <label for="p-mover-manual">Otra hora (también fuera del horario)</label>
        <input id="p-mover-manual" type="time" step={300} value={manual} onInput={(e) => { setManual(e.currentTarget.value); setSlot(null); }} />
        <p class="campo-ayuda">Si se cruza con otra cita de ese barbero, la agenda no la deja guardar.</p>
      </div>
    </Sheet>
  );
}

function ServiciosSheet({ cita, onClose, onDone }) {
  const services = (me.value?.services ?? []).filter((s) => s.active);
  const [chosen, setChosen] = useState(cita.services.map((s) => s.id).filter(Boolean));
  const [busy, setBusy] = useState(false);
  const total = chosen.map((id) => services.find((s) => s.id === id)).filter(Boolean);
  const save = async () => {
    setBusy(true);
    try { onDone(await papi(`/appointments/${cita.id}`, { method: 'PATCH', body: { services: chosen } })); toast('Servicios actualizados'); } catch (e) { fail(e); } finally { setBusy(false); }
  };
  return (
    <Sheet title="Servicios de la cita" onClose={onClose} footer={<button type="button" class="btn btn-oro btn-lg" disabled={!chosen.length || busy} onClick={save}>{busy ? 'Guardando…' : `Guardar (${minutesLabel(total.reduce((n, s) => n + s.durationMin, 0))}, ${cop(total.reduce((n, s) => n + s.priceCop, 0))})`}</button>}>
      <p class="campo-ayuda">El precio y la duración se recalculan con los valores de hoy. Si la nueva duración choca con la siguiente cita, no se guarda.</p>
      <ServicePicker services={services} chosen={chosen} onChange={setChosen} />
    </Sheet>
  );
}

export function ServicePicker({ services, chosen, onChange }) {
  return (
    <ul role="list" class="p-lista p-servicios">
      {services.map((s) => (
        <li key={s.id}>
          <button type="button" class="srv" aria-pressed={chosen.includes(s.id) ? 'true' : 'false'} onClick={() => onChange(chosen.includes(s.id) ? chosen.filter((x) => x !== s.id) : [...chosen, s.id])}>
            <span class="srv-marca" aria-hidden="true" /><span class="srv-nombre">{s.name}</span><span class="srv-min">{minutesLabel(s.durationMin)}</span><span class="srv-precio">{cop(s.priceCop)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Agendar desde el panel: con hora (libres o escrita a mano) o «llegó sin cita» (empieza ya, en la silla). */
export function NuevaSheet({ preset, onClose }) {
  const tz = me.value?.business.timezone ?? 'America/Bogota';
  const barber = me.value?.role === 'barbero';
  const staff = (me.value?.staff ?? []).filter((s) => s.active && s.bookable);
  const services = (me.value?.services ?? []).filter((s) => s.active);
  const [mode, setMode] = useState(preset?.walkIn ? 'ahora' : 'hora');
  const [query, setQuery] = useState('');
  const [found, setFound] = useState([]);
  const [customer, setCustomer] = useState(null); // { id, name } | null
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [chosen, setChosen] = useState([]);
  const [staffId, setStaffId] = useState(preset?.staffId ?? (barber ? me.value.staffId : staff[0]?.id));
  const today = zoned(new Date(), tz).day;
  const [day, setDay] = useState(preset?.day ?? today);
  const [slot, setSlot] = useState(preset?.day && preset?.minute != null ? zonedToUtc(preset.day, preset.minute, tz).toISOString() : null);
  const [manual, setManual] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [avail, setAvail] = useState(null);
  const [errors, setErrors] = useState({});

  useEffect(() => {
    if (barber || query.trim().length < 2) { setFound([]); return undefined; }
    const t = setTimeout(() => papi(`/customers?q=${encodeURIComponent(query.trim())}`).then(setFound, () => setFound([])), 250);
    return () => clearTimeout(t);
  }, [query]);
  useEffect(() => {
    if (mode !== 'hora' || !chosen.length || !staffId) { setAvail(null); return; }
    setAvail({ loading: true });
    papi(`/availability?services=${chosen.join(',')}&staff=${staffId}&from=${today}&days=21`).then((d) => setAvail({ days: d.days.map((x) => ({ date: x.date, open: x.open, slots: x.slots.map((s) => s.start) })) }), (error) => setAvail({ error }));
  }, [mode, chosen.join(','), staffId]);

  const total = chosen.map((id) => services.find((s) => s.id === id)).filter(Boolean);
  const minutes = total.reduce((n, s) => n + s.durationMin, 0);
  const start = mode === 'ahora' ? 'now' : slot ?? (manual ? zonedToUtc(day, Number(manual.slice(0, 2)) * 60 + Number(manual.slice(3, 5)), tz).toISOString() : null);
  const current = avail?.days?.find((d) => d.date === day);

  const save = async () => {
    const e = {};
    if (!customer && newName.trim().length < 2) e.name = 'Escribe el nombre del cliente.';
    if (!customer && !normalizePhone(newPhone)) e.phone = 'Celular de 10 dígitos que empiece por 3.';
    if (!chosen.length) e.services = 'Elige al menos un servicio.';
    if (!start) e.start = 'Elige la hora.';
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      await papi('/appointments', { method: 'POST', body: { ...(customer ? { customerId: customer.id } : { customer: { name: newName.trim(), whatsapp: newPhone } }), services: chosen, staffId, start, note } });
      toast(mode === 'ahora' ? 'Registrado: en la silla' : 'Cita agendada');
      refresh();
      onClose();
    } catch (err) { fail(err); } finally { setBusy(false); }
  };

  return (
    <Sheet title="Nueva cita" onClose={onClose} wide footer={<button type="button" class="btn btn-oro btn-lg" onClick={save} disabled={busy} aria-busy={busy ? 'true' : 'false'}>{busy ? 'Guardando…' : mode === 'ahora' ? 'Registrar (empieza ya)' : 'Agendar'}</button>}>
      <Segmented value={mode} onChange={setMode} label="Tipo de cita" options={[['hora', 'Con hora'], ['ahora', 'Llegó sin cita']]} />
      <fieldset class="p-bloque">
        <legend>Cliente</legend>
        {customer ? (
          <p class="p-elegido">{customer.name} <button type="button" class="btn-texto" onClick={() => setCustomer(null)}>Cambiar</button></p>
        ) : (
          <>
            {!barber && (
              <div class="campo"><label for="p-buscar">Buscar cliente</label>
                <input id="p-buscar" type="search" value={query} onInput={(e) => setQuery(e.currentTarget.value)} placeholder="Nombre o celular" autocomplete="off" />
                {found.length > 0 && <ul role="list" class="p-lista p-resultados">{found.slice(0, 6).map((c) => <li key={c.id}><button type="button" class="p-fila" onClick={() => { setCustomer({ id: c.id, name: c.name }); setQuery(''); }}><span class="p-fila-texto"><span>{c.name}</span><span class="p-fila-sub">{fmtPhone(c.whatsapp)}</span></span></button></li>)}</ul>}
              </div>
            )}
            <div class={`campo${errors.name ? ' con-error' : ''}`}><label for="p-nuevo-nombre">{barber ? 'Nombre' : 'O cliente nuevo: nombre'}</label><input id="p-nuevo-nombre" value={newName} onInput={(e) => setNewName(e.currentTarget.value)} autocomplete="off" />{errors.name && <p class="campo-error">{errors.name}</p>}</div>
            <div class={`campo${errors.phone ? ' con-error' : ''}`}><label for="p-nuevo-tel">WhatsApp</label><input id="p-nuevo-tel" type="tel" inputMode="numeric" value={newPhone} onInput={(e) => setNewPhone(e.currentTarget.value)} placeholder="300 000 0000" />{errors.phone && <p class="campo-error">{errors.phone}</p>}</div>
          </>
        )}
      </fieldset>
      <fieldset class="p-bloque">
        <legend>Servicios {minutes ? `(${minutesLabel(minutes)}, ${cop(total.reduce((n, s) => n + s.priceCop, 0))})` : ''}</legend>
        {errors.services && <p class="campo-error">{errors.services}</p>}
        <ServicePicker services={services} chosen={chosen} onChange={(c) => { setChosen(c); setSlot(null); }} />
      </fieldset>
      {!barber && (
        <div class="campo"><label for="p-nuevo-barbero">Barbero</label>
          <select id="p-nuevo-barbero" value={staffId} onChange={(e) => { setStaffId(e.currentTarget.value); setSlot(null); }}>{staff.map((s) => <option key={s.id} value={s.id}>{s.displayName}</option>)}</select>
        </div>
      )}
      {mode === 'hora' && (
        <fieldset class="p-bloque">
          <legend>Hora</legend>
          {errors.start && <p class="campo-error">{errors.start}</p>}
          {!chosen.length ? <p class="campo-ayuda">Elige los servicios para ver las horas libres.</p> : avail?.loading ? <Loading /> : avail?.error ? <ErrorMsg error={avail.error} /> : avail?.days && (
            <>
              <DayStrip days={avail.days} selected={day} tz={tz} onSelect={(d) => { setDay(d); setSlot(null); }} />
              {current && current.slots.length === 0 && <p class="aviso">Sin horas libres ese día con ese barbero.</p>}
              {current && <HexSlots date={day} free={current.slots} weekly={[]} stepMin={me.value.business.slotStepMin} durationMin={minutes} tz={tz} selected={slot} onSelect={(iso) => { setSlot(iso); setManual(''); }} listMode={false} />}
            </>
          )}
          <div class="campo"><label for="p-nuevo-manual">Otra hora para ese día</label><input id="p-nuevo-manual" type="time" step={300} value={manual} onInput={(e) => { setManual(e.currentTarget.value); setSlot(null); }} /></div>
        </fieldset>
      )}
      <div class="campo"><label for="p-nuevo-nota">Nota <span class="opcional">(opcional)</span></label><textarea id="p-nuevo-nota" rows={2} maxLength={280} value={note} onInput={(e) => setNote(e.currentTarget.value)} /></div>
      {start && start !== 'now' && <p class="campo-ayuda">Queda para el {dayLabel(new Date(start), tz)} a las {clock(zoned(new Date(start), tz).minutes)}.</p>}
    </Sheet>
  );
}

export const plusDays = addDays;
