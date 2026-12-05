// Página privada de la cita (/cita#t=…): ver, cambiar la hora, cancelar y adjuntar la foto de referencia.
// El token viaja en Authorization (nunca en la URL de la petición) y solo abre esta cita.
import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from './api.js';
import { cop, minutesLabel, dayLabel, timeLabel } from './render.js';
import { DayStrip, HexSlots, Seal, compressPhoto } from './ui/agenda.jsx';
import { buildIcs, downloadIcs } from './ui/ics.js';

const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const waNumber = (phone) => String(phone || '+573013303739').replace(/\D/g, '');

function CitaApp({ token }) {
  const [state, setState] = useState({ loading: true });
  const [mode, setMode] = useState('ver'); // ver | cambiar | cancelar
  const [done, setDone] = useState(null); // 'cambiada' | 'cancelada'
  const heading = useRef(null);

  const load = () => {
    setState((s) => ({ ...s, loading: true, error: null }));
    api('/manage', { token }).then((cita) => setState({ cita }), (error) => setState({ error }));
  };
  useEffect(() => { if (token) load(); else setState({ error: { code: 'TOKEN', message: 'Este enlace no es válido o ya venció.' } }); }, []);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, [mode, done, Boolean(state.cita)]);

  if (state.loading && !state.cita) return <section class="cita-hoja"><h1 class="reserva-titulo" tabIndex={-1} ref={heading}>Buscando tu cita…</h1><div class="cargando" aria-hidden="true"><span /><span /><span /></div></section>;
  if (state.error && !state.cita) {
    const invalid = state.error.code === 'TOKEN';
    return (
      <section class="cita-hoja">
        <h1 class="reserva-titulo" tabIndex={-1} ref={heading}>{invalid ? 'Este enlace no es válido o ya venció' : 'No pudimos abrir tu cita'}</h1>
        <p class="reserva-ayuda">{invalid ? 'Revisa que copiaste el enlace completo. Si tu cita ya pasó hace más de 30 días, el enlace se desactiva.' : state.error.message}</p>
        <div class="aviso-acciones">
          {!invalid && <button type="button" class="btn btn-oro" onClick={load}>Reintentar</button>}
          <a class="btn btn-linea" href={`https://wa.me/573013303739?text=${encodeURIComponent('Hola BALBER VIP, tengo una pregunta sobre mi cita.')}`} target="_blank" rel="noopener"><svg class="ico"><use href="#i-wa" /></svg><span>Escribir por WhatsApp</span></a>
          <a class="btn-texto" href="/">Ir a la página</a>
        </div>
      </section>
    );
  }

  const c = state.cita;
  const tz = c.business.timezone;
  const start = new Date(c.startsAt);
  const when = `${capital(dayLabel(start, tz))}, ${timeLabel(start, tz)}`;
  const services = c.services.map((s) => s.name).join(' + ');
  const changeUntil = new Date(c.changeUntil);
  const update = (cita) => setState({ cita });

  if (mode === 'cambiar') return <Cambiar cita={c} token={token} heading={heading} onCancel={() => setMode('ver')} onDone={(cita) => { update(cita); setMode('ver'); setDone('cambiada'); }} />;
  if (mode === 'cancelar') return <Cancelar cita={c} token={token} heading={heading} onCancel={() => setMode('ver')} onDone={(cita) => { update(cita); setMode('ver'); setDone('cancelada'); }} />;

  const statusLine = {
    confirmada: c.demo ? 'Reserva de prueba confirmada' : 'Cita confirmada',
    en_silla: 'En la silla',
    atendida: 'Atendida. Gracias por venir.',
    no_llego: 'Marcada como «no llegó»',
    cancelada: 'Cita cancelada',
  }[c.status] ?? c.statusLabel;

  return (
    <section class="cita-hoja">
      {done && <Seal demo={c.demo} />}
      <p class={`cita-estado estado-${c.status}`}>{done === 'cambiada' ? 'Hora cambiada' : done === 'cancelada' ? 'Cita cancelada' : statusLine}</p>
      <h1 class="reserva-titulo" tabIndex={-1} ref={heading}>{when}</h1>
      {c.demo && <p class="demo-aviso">Es una reserva de prueba: no aparta un turno real en la barbería.</p>}
      <dl class="cita-datos">
        <div><dt>Servicios</dt><dd>{services}</dd></div>
        <div><dt>Duración</dt><dd>{minutesLabel(c.durationMin)}</dd></div>
        <div><dt>Total</dt><dd>{cop(c.priceCop)}</dd></div>
        <div><dt>Barbero</dt><dd>{c.staffName ?? (c.anyStaff ? 'El primero disponible' : 'Asignado por la barbería')}</dd></div>
        <div><dt>A nombre de</dt><dd>{c.customerFirstName} ({c.whatsappMasked})</dd></div>
        <div><dt>Código</dt><dd class="cita-codigo">{c.code}</dd></div>
        <div><dt>Dónde</dt><dd>{c.business.address}, {c.business.area}, {c.business.city}</dd></div>
      </dl>
      {c.note && <p class="cita-nota">Tu nota: «{c.note}»</p>}

      {c.status === 'confirmada' && (
        c.canChange ? (
          <div class="cita-acciones">
            <button type="button" class="btn btn-oro btn-lg" onClick={() => { setDone(null); setMode('cambiar'); }}>Cambiar la hora</button>
            <button type="button" class="btn btn-linea btn-lg" onClick={() => { setDone(null); setMode('cancelar'); }}>Cancelar la cita</button>
            <p class="campo-ayuda">Puedes cambiarla o cancelarla aquí hasta el {dayLabel(changeUntil, tz)} a las {timeLabel(changeUntil, tz)}.</p>
          </div>
        ) : (
          <p class="aviso">Falta muy poco para tu cita: para cambiarla o cancelarla, escríbenos por WhatsApp.</p>
        )
      )}

      {(c.status === 'confirmada' || c.status === 'en_silla') && <FotoReferencia cita={c} token={token} onChange={update} />}

      <div class="cita-acciones secundarias">
        {c.status === 'confirmada' && (
          <button type="button" class="btn btn-linea" onClick={() => downloadIcs(`cita-${c.code}.ics`, buildIcs({
            uid: `${c.code}@balbervip.noutlife.site`, start, end: new Date(c.endsAt), summary: `${c.demo ? 'Cita de prueba' : 'Cita'} en ${c.business.name}`,
            location: `${c.business.address}, ${c.business.area}, ${c.business.city}`, description: `${services}. Código ${c.code}.\nCambiar o cancelar: ${location.href}`, url: location.href,
          }))}><svg class="ico"><use href="#i-cal" /></svg><span>Agregar a mi calendario</span></button>
        )}
        <a class="btn btn-linea" href={`https://wa.me/${waNumber(c.business.phone)}?text=${encodeURIComponent(`Hola ${c.business.name}, sobre mi cita ${c.code} (${when}).`)}`} target="_blank" rel="noopener"><svg class="ico"><use href="#i-wa" /></svg><span>Escribir por WhatsApp</span></a>
      </div>
    </section>
  );
}

function Cambiar({ cita, token, heading, onCancel, onDone }) {
  const [state, setState] = useState({ loading: true });
  const [day, setDay] = useState(null);
  const [slot, setSlot] = useState(null);
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState('');
  const [taken, setTaken] = useState([]);
  const [listMode, setListMode] = useState(false);
  const tz = cita.business.timezone;
  const load = () => {
    setState((s) => ({ ...s, loading: true, error: null }));
    api('/manage/availability?days=14', { token }).then((data) => {
      setState({ data });
      setDay((d) => (d && data.days.some((x) => x.date === d) ? d : data.days.find((x) => x.slots.length)?.date ?? data.days[0]?.date));
    }, (error) => setState({ error }));
  };
  useEffect(load, []);
  const confirm = async () => {
    setSending(true);
    setMessage('');
    try {
      onDone(await api('/manage/reschedule', { method: 'POST', token, body: { start: slot } }));
    } catch (err) {
      if (err.code === 'SLOT_TAKEN') { setTaken([slot]); setSlot(null); setMessage('Esa hora se acaba de ocupar. Elige otra.'); load(); }
      else setMessage(err.message);
    } finally { setSending(false); }
  };
  const d = state.data?.days.find((x) => x.date === day);
  return (
    <section class="cita-hoja">
      <div class="titulo-fila">
        <h1 class="reserva-titulo" tabIndex={-1} ref={heading}>Elige la nueva hora</h1>
        <button type="button" class="btn-texto" onClick={() => setListMode(!listMode)} aria-pressed={listMode ? 'true' : 'false'}>{listMode ? 'Ver como panal' : 'Ver como lista'}</button>
      </div>
      <p class="reserva-ayuda">Ahora: {capital(dayLabel(new Date(cita.startsAt), tz))}, {timeLabel(new Date(cita.startsAt), tz)}.</p>
      {message && <p class="aviso aviso-ocupada" role="alert">{message}</p>}
      {state.error && <p class="aviso aviso-error" role="alert">{state.error.message} <button type="button" class="btn-texto" onClick={load}>Reintentar</button></p>}
      {state.loading && !state.data && <div class="panal-cargando"><span class="sr">Buscando horas libres…</span>{Array.from({ length: 12 }, (_, i) => <i key={i} style={`--i:${i}`} />)}</div>}
      {state.data && (
        <>
          <DayStrip days={state.data.days} selected={day} tz={tz} onSelect={(x) => { setDay(x); setSlot(null); }} />
          {d && !d.slots.length && <p class="aviso">No quedan horas libres ese día.</p>}
          {d && <HexSlots date={d.date} free={d.slots} weekly={[]} stepMin={15} durationMin={cita.durationMin} tz={tz} selected={slot} onSelect={setSlot} listMode={listMode} taken={taken} />}
        </>
      )}
      <div class="cita-acciones">
        <button type="button" class="btn btn-oro btn-lg" disabled={!slot || sending} aria-busy={sending ? 'true' : 'false'} onClick={confirm}>
          {sending ? 'Cambiando…' : slot ? `Cambiar a ${dayLabel(new Date(slot), tz)}, ${timeLabel(new Date(slot), tz)}` : 'Elige una hora'}
        </button>
        <button type="button" class="btn-texto" onClick={onCancel}>Dejar la cita como estaba</button>
      </div>
    </section>
  );
}

function Cancelar({ cita, token, heading, onCancel, onDone }) {
  const [reason, setReason] = useState('');
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState('');
  const tz = cita.business.timezone;
  const go = async () => {
    setSending(true);
    try { onDone(await api('/manage/cancel', { method: 'POST', token, body: { reason } })); } catch (err) { setMessage(err.message); } finally { setSending(false); }
  };
  return (
    <section class="cita-hoja">
      <h1 class="reserva-titulo" tabIndex={-1} ref={heading}>¿Cancelar tu cita?</h1>
      <p class="reserva-ayuda">{capital(dayLabel(new Date(cita.startsAt), tz))}, {timeLabel(new Date(cita.startsAt), tz)}. La hora queda libre para otra persona.</p>
      <div class="campo">
        <label for="motivo">Motivo <span class="opcional">(opcional)</span></label>
        <textarea id="motivo" rows={2} maxLength={200} value={reason} onInput={(e) => setReason(e.currentTarget.value)} />
      </div>
      {message && <p class="aviso aviso-error" role="alert">{message}</p>}
      <div class="cita-acciones">
        <button type="button" class="btn btn-peligro btn-lg" disabled={sending} aria-busy={sending ? 'true' : 'false'} onClick={go}>{sending ? 'Cancelando…' : 'Sí, cancelar la cita'}</button>
        <button type="button" class="btn-texto" onClick={onCancel}>No, mantenerla</button>
      </div>
    </section>
  );
}

function FotoReferencia({ cita, token, onChange }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pick = async (e) => {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (!file) return;
    setError('');
    setBusy(true);
    try { onChange(await api('/manage/photo', { method: 'POST', token, body: { photo: await compressPhoto(file) }, timeout: 30_000 })); } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  const remove = async () => {
    setBusy(true);
    try { onChange(await api('/manage/photo', { method: 'DELETE', token })); } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <div class="campo cita-foto">
      <span class="campo-label">Foto de referencia del corte</span>
      <p class="campo-ayuda">{cita.hasPhoto ? 'Ya enviaste una foto. La barbería la ve en su panel; se borra 30 días después de la cita.' : 'Opcional. Ayuda al barbero a entender lo que quieres.'}</p>
      <div class="aviso-acciones">
        <label class={`btn btn-linea btn-sm subir${busy ? ' ocupado' : ''}`}><svg class="ico"><use href="#i-photo" /></svg><span>{busy ? 'Enviando…' : cita.hasPhoto ? 'Cambiar foto' : 'Enviar foto'}</span><input type="file" accept="image/jpeg,image/png,image/webp,image/heic" class="sr" onChange={pick} disabled={busy} /></label>
        {cita.hasPhoto && <button type="button" class="btn-texto" onClick={remove} disabled={busy}>Quitar foto</button>}
      </div>
      {error && <p class="campo-error">{error}</p>}
    </div>
  );
}

export function mountCita(root) {
  const token = new URLSearchParams(location.hash.slice(1)).get('t') ?? '';
  render(<CitaApp token={token} />, root);
}
