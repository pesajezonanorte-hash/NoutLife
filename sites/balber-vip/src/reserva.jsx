// Reserva en una sola hoja que se transforma: servicios → barbero → día y hora → datos → confirmación.
// Nunca dice «reservado» antes de que la API responda 201. Si la red se cae, los datos se quedan y el
// reintento usa la misma llave de idempotencia (la API devuelve la misma cita, no una nueva).
import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { signal } from '@preact/signals';
import { api, SLUG } from './api.js';
import { cop, minutesLabel, dayLabel, timeLabel } from './render.js';
import { DayStrip, HexSlots, Seal, useFocusTrap, normalizePhone, compressPhoto, uuid } from './ui/agenda.jsx';
import { buildIcs, downloadIcs } from './ui/ics.js';

// Estado que sobrevive si la hoja se cierra por error y se vuelve a abrir.
const st = {
  step: signal('servicios'),
  services: signal([]),
  staffId: signal('any'),
  day: signal(null),
  slot: signal(null),
  form: signal({ name: '', whatsapp: '', note: '', consent: false, demoCode: '', website: '' }),
  photo: signal(null),
  idem: signal(uuid()),
  result: signal(null),
  openedAt: Date.now(),
};
function resetAll() {
  st.step.value = 'servicios'; st.services.value = []; st.staffId.value = 'any'; st.day.value = null; st.slot.value = null;
  st.form.value = { ...st.form.value, note: '', consent: false, website: '' }; st.photo.value = null; st.idem.value = uuid(); st.result.value = null;
}

const LABEL = { servicios: 'Servicios', barbero: 'Barbero', hora: 'Día y hora', datos: 'Tus datos' };
const photoUrl = (id) => `/api/v1/booking/b/${SLUG}/staff/${id}/photo`;
const waNumber = (phone) => String(phone || '+573013303739').replace(/\D/g, '');

function Reserva({ initialProfile, opener, onDone, lenis }) {
  const [profile, setProfile] = useState(initialProfile);
  const [profileError, setProfileError] = useState(null);
  const [closing, setClosing] = useState(false);
  const sheet = useRef(null);
  const heading = useRef(null);

  const close = () => {
    setClosing(true);
    setTimeout(() => { onDone(); opener?.focus?.(); }, 260);
  };
  useFocusTrap(sheet, !closing, close);

  useEffect(() => {
    document.body.classList.add('con-reserva');
    // Lo de atrás queda inerte: ni el teclado ni el lector de pantalla salen de la hoja.
    const behind = [...document.querySelectorAll('body > *:not(#reserva-raiz):not(script):not(svg)')];
    for (const el of behind) el.inert = true;
    lenis?.stop();
    const prev = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    return () => { for (const el of behind) el.inert = false; document.body.classList.remove('con-reserva'); lenis?.start(); document.documentElement.style.overflow = prev; };
  }, []);

  const loadProfile = () => {
    setProfileError(null);
    api(`/b/${SLUG}`).then(setProfile, (err) => setProfileError(err));
  };
  useEffect(() => { if (!profile) loadProfile(); }, []);

  const step = st.step.value;
  const staffOptions = profile ? profile.staff.filter((p) => p.bookable && p.role === 'barbero') : [];
  const steps = ['servicios', ...(staffOptions.length ? ['barbero'] : []), 'hora', 'datos'];
  const index = steps.indexOf(step);
  const demo = profile ? !profile.bookingsOpen : false;

  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, [step, Boolean(profile)]);

  const go = (to) => { st.step.value = to; sheet.current?.querySelector('.reserva-cuerpo')?.scrollTo({ top: 0 }); };
  const next = () => go(steps[index + 1]);
  const back = () => go(steps[Math.max(0, index - 1)]);

  return (
    <div class={`reserva${closing ? ' cerrando' : ''}`}>
      <div class="reserva-velo" onClick={close} />
      <div class="reserva-hoja" role="dialog" aria-modal="true" aria-labelledby="reserva-titulo" ref={sheet}>
        <header class="reserva-cab">
          {index > 0 && step !== 'listo' ? (
            <button type="button" class="icono-btn" onClick={back} aria-label="Volver al paso anterior"><svg class="ico"><use href="#i-back" /></svg></button>
          ) : <span class="icono-btn-hueco" />}
          {step !== 'listo' && profile ? (
            <div class="reserva-pasos">
              <div class="pasos" aria-hidden="true">{steps.map((s, i) => <i key={s} class={i <= index ? 'on' : ''} />)}</div>
              <p class="paso-txt">Paso {index + 1} de {steps.length}<span class="sr">: {LABEL[step]}</span></p>
            </div>
          ) : <span />}
          <button type="button" class="icono-btn" onClick={close} aria-label="Cerrar la reserva"><svg class="ico"><use href="#i-x" /></svg></button>
        </header>

        {!profile ? (
          <div data-lenis-prevent class="reserva-cuerpo">
            <h2 class="reserva-titulo" id="reserva-titulo" tabIndex={-1} ref={heading}>{profileError ? 'No pudimos abrir la reserva' : 'Abriendo la reserva…'}</h2>
            {profileError ? <ErrorBox error={profileError} onRetry={loadProfile} phone="+573013303739" /> : <div class="cargando" aria-hidden="true"><span /><span /><span /></div>}
          </div>
        ) : (
          <>
            {demo && step !== 'listo' && <DemoNote phone={profile.phone} />}
            {step === 'servicios' && <StepServicios profile={profile} heading={heading} onNext={next} />}
            {step === 'barbero' && <StepBarbero profile={profile} staff={staffOptions} heading={heading} onNext={next} />}
            {step === 'hora' && <StepHora profile={profile} heading={heading} onNext={next} />}
            {step === 'datos' && <StepDatos profile={profile} demo={demo} heading={heading} onTaken={() => go('hora')} onDone={() => go('listo')} />}
            {step === 'listo' && <StepListo profile={profile} heading={heading} onClose={close} />}
          </>
        )}
      </div>
    </div>
  );
}

function DemoNote({ phone }) {
  return (
    <p class="demo-aviso">
      <strong>Modo demostración.</strong> La barbería todavía no recibe reservas por aquí. Para una cita real,{' '}
      <a href={`https://wa.me/${waNumber(phone)}?text=${encodeURIComponent('Hola BALBER VIP, quiero agendar una cita.')}`} target="_blank" rel="noopener">escríbenos por WhatsApp</a>.
    </p>
  );
}

function ErrorBox({ error, onRetry, phone, summary }) {
  const text = summary ? `Hola BALBER VIP, quiero agendar: ${summary}` : 'Hola BALBER VIP, quiero agendar una cita.';
  return (
    <div class="aviso aviso-error" role="alert">
      <p>{error.kind === 'offline' || error.kind === 'timeout' ? error.message : error.kind === 'server' ? 'El sistema de reservas no respondió. Vuelve a intentar en un momento.' : error.message}</p>
      <div class="aviso-acciones">
        {onRetry && <button type="button" class="btn btn-oro btn-sm" onClick={onRetry}>Reintentar</button>}
        <a class="btn btn-linea btn-sm" href={`https://wa.me/${waNumber(phone)}?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener"><svg class="ico"><use href="#i-wa" /></svg><span>Escribir por WhatsApp</span></a>
      </div>
    </div>
  );
}

function selectionSummary(profile) {
  const chosen = st.services.value.map((id) => profile.services.find((s) => s.id === id)).filter(Boolean);
  return { chosen, price: chosen.reduce((n, s) => n + s.priceCop, 0), minutes: chosen.reduce((n, s) => n + s.durationMin, 0) };
}

function Footer({ children, line, sub }) {
  return (
    <footer class="reserva-pie">
      {(line || sub) && <div class="pie-resumen">{line && <p class="pie-linea">{line}</p>}{sub && <p class="pie-sub">{sub}</p>}</div>}
      {children}
    </footer>
  );
}

// ─── 1. Servicios ───────────────────────────────────────────────────────────
function StepServicios({ profile, heading, onNext }) {
  const { chosen, price, minutes } = selectionSummary(profile);
  const groups = [...new Set(profile.services.map((s) => s.category || 'Servicios'))];
  const toggle = (id) => { st.services.value = st.services.value.includes(id) ? st.services.value.filter((x) => x !== id) : [...st.services.value, id]; st.slot.value = null; };
  return (
    <>
      <div data-lenis-prevent class="reserva-cuerpo">
        <h2 class="reserva-titulo" id="reserva-titulo" tabIndex={-1} ref={heading}>¿Qué te vas a hacer?</h2>
        <p class="reserva-ayuda">Puedes elegir varios: se hacen seguidos, con el mismo barbero.</p>
        {groups.map((g) => (
          <div class="carta-grupo" key={g}>
            <h3>{g}</h3>
            <ul role="list">
              {profile.services.filter((s) => (s.category || 'Servicios') === g).map((s) => (
                <li key={s.id}>
                  <button type="button" class="srv" aria-pressed={st.services.value.includes(s.id) ? 'true' : 'false'} onClick={() => toggle(s.id)}>
                    <span class="srv-marca" aria-hidden="true" />
                    <span class="srv-nombre">{s.name}</span>
                    <span class="srv-min">{minutesLabel(s.durationMin)}</span>
                    <span class="srv-precio">{cop(s.priceCop)}</span>
                    {(!s.priceConfirmed || !s.durationConfirmed) && <span class="sr">, por confirmar</span>}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
        {profile.services.some((s) => !s.priceConfirmed || !s.durationConfirmed) && <p class="nota reserva-nota">Precios y duraciones por confirmar con la barbería.</p>}
      </div>
      <Footer line={chosen.length ? `${chosen.length === 1 ? '1 servicio' : `${chosen.length} servicios`}, ${minutesLabel(minutes)}` : 'Elige al menos un servicio'} sub={chosen.length ? cop(price) : null}>
        <button type="button" class="btn btn-oro btn-lg" disabled={!chosen.length} onClick={onNext}>Continuar</button>
      </Footer>
    </>
  );
}

// ─── 2. Barbero ─────────────────────────────────────────────────────────────
function StepBarbero({ profile, staff, heading, onNext }) {
  const choose = (id) => { st.staffId.value = id; st.slot.value = null; };
  const options = [{ id: 'any', name: 'El primero disponible', tagline: 'Te asignamos quien esté libre a la hora que elijas.' }, ...staff];
  return (
    <>
      <div data-lenis-prevent class="reserva-cuerpo">
        <h2 class="reserva-titulo" id="reserva-titulo" tabIndex={-1} ref={heading}>¿Con quién?</h2>
        <div class="opciones" role="radiogroup" aria-labelledby="reserva-titulo">
          {options.map((p) => (
            <label class={`opcion${st.staffId.value === p.id ? ' sel' : ''}`} key={p.id}>
              <input type="radio" name="barbero" value={p.id} checked={st.staffId.value === p.id} onChange={() => choose(p.id)} />
              {p.id === 'any'
                ? <span class="opcion-mono" aria-hidden="true">✦</span>
                : p.hasPhoto ? <img class="opcion-foto" src={photoUrl(p.id)} alt="" width="56" height="56" /> : <span class="opcion-mono" aria-hidden="true">{p.name.charAt(0)}</span>}
              <span class="opcion-texto"><span class="opcion-nombre">{p.name}</span>{p.tagline && <span class="opcion-frase">{p.tagline}</span>}</span>
            </label>
          ))}
        </div>
      </div>
      <Footer line={st.staffId.value === 'any' ? 'El primero disponible' : staff.find((s) => s.id === st.staffId.value)?.name}>
        <button type="button" class="btn btn-oro btn-lg" onClick={onNext}>Continuar</button>
      </Footer>
    </>
  );
}

// ─── 3. Día y hora ──────────────────────────────────────────────────────────
const availability = { key: null, data: null };

function StepHora({ profile, heading, onNext }) {
  const [state, setState] = useState(() => (availability.key === availKey() && availability.data ? { data: availability.data } : { loading: true }));
  const [listMode, setListMode] = useState(() => { try { return localStorage.getItem('bv:lista') === '1'; } catch { return false; } });
  const tz = profile.timezone;
  const { minutes } = selectionSummary(profile);

  const load = () => {
    setState((s) => ({ ...s, loading: true, error: null }));
    api(`/b/${SLUG}/availability?services=${st.services.value.map(encodeURIComponent).join(',')}&staff=${encodeURIComponent(st.staffId.value)}&days=14`)
      .then((data) => {
        availability.key = availKey();
        availability.data = data;
        setState({ data });
        const withSlots = data.days.filter((d) => d.slots.length);
        if (!st.day.value || !data.days.some((d) => d.date === st.day.value)) st.day.value = withSlots[0]?.date ?? data.days[0]?.date ?? null;
        if (st.slot.value && !data.days.some((d) => d.slots.includes(st.slot.value))) st.slot.value = null;
      }, (error) => setState({ error }));
  };
  useEffect(() => { if (!state.data || takenState.taken.length) load(); }, []);

  const toggleList = () => { setListMode(!listMode); try { localStorage.setItem('bv:lista', listMode ? '0' : '1'); } catch { /* sin almacenamiento */ } };
  const data = state.data;
  const day = data?.days.find((d) => d.date === st.day.value);
  const nextWithSlots = data?.days.find((d) => d.date > (st.day.value ?? '') && d.slots.length);
  const taken = takenState.taken;
  const alternatives = takenState.alternatives.filter((a) => day?.slots.includes(a));

  return (
    <>
      <div data-lenis-prevent class="reserva-cuerpo">
        <div class="titulo-fila">
          <h2 class="reserva-titulo" id="reserva-titulo" tabIndex={-1} ref={heading}>¿Qué día y a qué hora?</h2>
          <button type="button" class="btn-texto" onClick={toggleList} aria-pressed={listMode ? 'true' : 'false'}>{listMode ? 'Ver como panal' : 'Ver como lista'}</button>
        </div>
        {takenState.message && <p class="aviso aviso-ocupada" role="alert">{takenState.message}</p>}
        {state.error && <ErrorBox error={state.error} onRetry={load} phone={profile.phone} />}
        {state.loading && !data && (
          <div class="panal-cargando" aria-live="polite"><span class="sr">Buscando horas libres…</span>{Array.from({ length: 12 }, (_, i) => <i key={i} style={`--i:${i}`} />)}</div>
        )}
        {data && (
          <>
            <DayStrip days={data.days} selected={st.day.value} tz={tz} onSelect={(d) => { st.day.value = d; st.slot.value = null; }} />
            {day && !day.open && <p class="aviso">{dayLabel(new Date(`${day.date}T17:00:00Z`), tz)[0].toUpperCase()}{dayLabel(new Date(`${day.date}T17:00:00Z`), tz).slice(1)} la barbería no abre.{nextWithSlots ? ' ' : ''}{nextWithSlots && <button type="button" class="btn-texto" onClick={() => { st.day.value = nextWithSlots.date; }}>Ver el {dayLabel(new Date(`${nextWithSlots.date}T17:00:00Z`), tz)}</button>}</p>}
            {day && day.open && !day.slots.length && (
              <p class="aviso">No quedan horas libres ese día.{nextWithSlots ? ' ' : ''}{nextWithSlots && <button type="button" class="btn-texto" onClick={() => { st.day.value = nextWithSlots.date; }}>Ver el {dayLabel(new Date(`${nextWithSlots.date}T17:00:00Z`), tz)} ({nextWithSlots.slots.length} libres)</button>}</p>
            )}
            {!data.days.some((d) => d.slots.length) && <p class="aviso">No hay horas libres en los próximos días para esta elección. Prueba con otro servicio o barbero, o escríbenos por WhatsApp.</p>}
            {day && (
              <HexSlots date={day.date} free={day.slots} weekly={profile.hours.weekly} stepMin={profile.rules.slotStepMin} durationMin={minutes || 15} tz={tz}
                selected={st.slot.value} onSelect={(iso) => { st.slot.value = iso; takenState.message = ''; }} listMode={listMode} taken={taken} highlight={alternatives} />
            )}
          </>
        )}
      </div>
      <Footer line={st.slot.value ? `${capital(dayLabel(new Date(st.slot.value), tz))}, ${timeLabel(new Date(st.slot.value), tz)}` : 'Elige una hora libre'} sub={st.slot.value ? `${minutesLabel(minutes)} en total` : null}>
        <button type="button" class="btn btn-oro btn-lg" disabled={!st.slot.value} onClick={onNext}>Continuar</button>
      </Footer>
    </>
  );
}
const availKey = () => `${st.services.value.join(',')}|${st.staffId.value}`;
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);
// «Esa hora se acaba de ocupar»: la hora tomada se apaga y se encienden las más cercanas.
const takenState = { taken: [], alternatives: [], message: '' };

// ─── 4. Datos ───────────────────────────────────────────────────────────────
function StepDatos({ profile, demo, heading, onTaken, onDone }) {
  const [errors, setErrors] = useState({});
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState(null);
  const [photoError, setPhotoError] = useState('');
  const f = st.form.value;
  const set = (patch) => { st.form.value = { ...st.form.value, ...patch }; };
  const tz = profile.timezone;
  const { chosen, price, minutes } = selectionSummary(profile);
  const staffName = st.staffId.value === 'any' ? 'el primero disponible' : profile.staff.find((s) => s.id === st.staffId.value)?.name;
  const when = `${capital(dayLabel(new Date(st.slot.value), tz))}, ${timeLabel(new Date(st.slot.value), tz)}`;

  const validate = () => {
    const e = {};
    if (f.name.trim().length < 2) e.name = 'Escribe tu nombre.';
    if (!normalizePhone(f.whatsapp)) e.whatsapp = 'Escribe un celular de 10 dígitos que empiece por 3.';
    if (!f.consent) e.consent = 'Para reservar, acepta el tratamiento de tus datos.';
    if (demo && !f.demoCode.trim()) e.demoCode = 'Escribe el código de prueba, o reserva de verdad por WhatsApp.';
    setErrors(e);
    const first = Object.keys(e)[0];
    if (first) document.getElementById(`dato-${first}`)?.focus();
    return !first;
  };

  const pickPhoto = async (e) => {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (!file) return;
    setPhotoError('');
    try { st.photo.value = await compressPhoto(file); } catch (err) { setPhotoError(err.message); }
  };

  const submit = async (e) => {
    e.preventDefault();
    if (sending || !validate()) return;
    setSending(true);
    setFailure(null);
    try {
      const body = {
        services: st.services.value, staffId: st.staffId.value, start: st.slot.value, name: f.name.trim(), whatsapp: f.whatsapp, note: f.note.trim(),
        consent: true, website: f.website, elapsedMs: Date.now() - st.openedAt, idempotencyKey: st.idem.value, ...(demo ? { demoCode: f.demoCode.trim() } : {}),
      };
      const res = await api(`/b/${SLUG}/appointments`, { method: 'POST', body, timeout: 20_000 });
      st.result.value = { ...res, photoState: st.photo.value ? 'subiendo' : null };
      try {
        const saved = JSON.parse(localStorage.getItem('bv:citas') || '[]').filter((c) => c.code !== res.appointment.code);
        localStorage.setItem('bv:citas', JSON.stringify([{ code: res.appointment.code, startsAt: res.appointment.startsAt, token: res.manageToken, demo: res.appointment.demo }, ...saved].slice(0, 5)));
      } catch { /* sin almacenamiento local: el enlace se muestra igual */ }
      takenState.taken = []; takenState.alternatives = []; takenState.message = '';
      availability.key = null;
      onDone();
      document.dispatchEvent(new CustomEvent('bv:confirmada'));
      if (st.photo.value) {
        api('/manage/photo', { method: 'POST', token: res.manageToken, body: { photo: st.photo.value }, timeout: 30_000 })
          .then(() => { st.result.value = { ...st.result.value, photoState: 'lista' }; }, () => { st.result.value = { ...st.result.value, photoState: 'error' }; });
      }
    } catch (err) {
      if (err.code === 'SLOT_TAKEN') {
        takenState.taken = [st.slot.value];
        takenState.alternatives = err.body.alternatives ?? [];
        takenState.message = takenState.alternatives.length
          ? 'Esa hora se acaba de ocupar. Las más cercanas que siguen libres están encendidas.'
          : 'Esa hora se acaba de ocupar. Elige otra.';
        availability.key = null;
        st.slot.value = null;
        onTaken();
      } else if (err.code === 'DEMO_CODE' || err.code === 'BOOKINGS_CLOSED') {
        setErrors({ demoCode: err.message });
        document.getElementById('dato-demoCode')?.focus();
      } else if (err.code === 'WHATSAPP') {
        setErrors({ whatsapp: err.message });
      } else {
        setFailure(err);
      }
    } finally {
      setSending(false);
    }
  };

  const summary = `${chosen.map((s) => s.name).join(' + ')}, ${when}`;
  return (
    <form class="reserva-form" onSubmit={submit} noValidate>
      <div data-lenis-prevent class="reserva-cuerpo">
        <h2 class="reserva-titulo" id="reserva-titulo" tabIndex={-1} ref={heading}>Tus datos</h2>
        <div class="resumen-cita">
          <p>{chosen.map((s) => s.name).join(' + ')}</p>
          <p class="resumen-sub">{when}, con {staffName}. {minutesLabel(minutes)}, {cop(price)}.</p>
        </div>
        <div class={`campo${errors.name ? ' con-error' : ''}`}>
          <label for="dato-name">Nombre</label>
          <input id="dato-name" autocomplete="name" value={f.name} onInput={(e) => set({ name: e.currentTarget.value })} aria-invalid={errors.name ? 'true' : 'false'} aria-describedby={errors.name ? 'err-name' : undefined} />
          {errors.name && <p class="campo-error" id="err-name">{errors.name}</p>}
        </div>
        <div class={`campo${errors.whatsapp ? ' con-error' : ''}`}>
          <label for="dato-whatsapp">WhatsApp</label>
          <div class="tel"><span aria-hidden="true">+57</span><input id="dato-whatsapp" type="tel" inputMode="numeric" autocomplete="tel-national" placeholder="300 000 0000" value={f.whatsapp} onInput={(e) => set({ whatsapp: e.currentTarget.value })} aria-invalid={errors.whatsapp ? 'true' : 'false'} aria-describedby={errors.whatsapp ? 'err-wa' : 'ayuda-wa'} /></div>
          {errors.whatsapp ? <p class="campo-error" id="err-wa">{errors.whatsapp}</p> : <p class="campo-ayuda" id="ayuda-wa">Para confirmarte o avisarte de cambios. No enviamos publicidad.</p>}
        </div>
        <div class="campo">
          <label for="dato-note">Nota para el barbero <span class="opcional">(opcional)</span></label>
          <textarea id="dato-note" rows={2} maxLength={280} value={f.note} onInput={(e) => set({ note: e.currentTarget.value })} placeholder="Ej.: degradado bajo, dejar largo arriba" />
        </div>
        <div class="campo">
          <span class="campo-label">Foto de referencia <span class="opcional">(opcional)</span></span>
          {st.photo.value ? (
            <div class="foto-ref"><img src={st.photo.value} alt="Tu foto de referencia" width="72" height="72" /><button type="button" class="btn-texto" onClick={() => { st.photo.value = null; }}>Quitar foto</button></div>
          ) : (
            <label class="btn btn-linea btn-sm subir"><svg class="ico"><use href="#i-photo" /></svg><span>Elegir foto</span><input type="file" accept="image/jpeg,image/png,image/webp,image/heic" onChange={pickPhoto} class="sr" /></label>
          )}
          {photoError ? <p class="campo-error">{photoError}</p> : <p class="campo-ayuda">JPG, PNG o WebP. Se borra 30 días después de la cita.</p>}
        </div>
        <div class="trampa" aria-hidden="true"><label>Sitio web<input tabIndex={-1} autocomplete="off" value={f.website} onInput={(e) => set({ website: e.currentTarget.value })} /></label></div>
        {demo && (
          <div class={`campo${errors.demoCode ? ' con-error' : ''}`}>
            <label for="dato-demoCode">Código de prueba</label>
            <input id="dato-demoCode" autocomplete="off" autocapitalize="characters" spellcheck={false} value={f.demoCode} onInput={(e) => set({ demoCode: e.currentTarget.value })} aria-invalid={errors.demoCode ? 'true' : 'false'} aria-describedby="ayuda-demo" />
            {errors.demoCode ? <p class="campo-error" id="ayuda-demo">{errors.demoCode}</p> : <p class="campo-ayuda" id="ayuda-demo">Solo para probar la página. La cita queda marcada como prueba.</p>}
          </div>
        )}
        <label class={`check${errors.consent ? ' con-error' : ''}`}>
          <input id="dato-consent" type="checkbox" checked={f.consent} onChange={(e) => set({ consent: e.currentTarget.checked })} aria-describedby={errors.consent ? 'err-consent' : undefined} />
          <span>Autorizo a BALBER VIP a usar mi nombre, mi WhatsApp y lo que adjunte solo para gestionar esta cita (Ley 1581 de 2012). <a href="/privacidad" target="_blank" rel="noopener">Aviso de privacidad</a>.</span>
        </label>
        {errors.consent && <p class="campo-error" id="err-consent">{errors.consent}</p>}
        {failure && <ErrorBox error={failure} onRetry={() => sheetSubmit()} phone={profile.phone} summary={summary} />}
      </div>
      <Footer line={when} sub={cop(price)}>
        <button type="submit" class="btn btn-oro btn-lg" disabled={sending} aria-busy={sending ? 'true' : 'false'} id="btn-confirmar">{sending ? 'Confirmando…' : demo ? 'Confirmar reserva de prueba' : 'Confirmar reserva'}</button>
      </Footer>
    </form>
  );
}
const sheetSubmit = () => document.getElementById('btn-confirmar')?.click();

// ─── 5. Confirmada ──────────────────────────────────────────────────────────
function StepListo({ profile, heading, onClose }) {
  const r = st.result.value;
  const [copied, setCopied] = useState(false);
  if (!r) return null;
  const a = r.appointment;
  const tz = profile.timezone;
  const start = new Date(a.startsAt);
  const link = `${location.origin}/cita#t=${r.manageToken}`;
  const services = a.services.map((s) => s.name).join(' + ');
  const when = `${dayLabel(start, tz)}, ${timeLabel(start, tz)}`;
  const waText = `Hola ${profile.name}, reservé por la página: ${services} el ${when}. Código ${a.code}. A nombre de ${a.customerFirstName}.`;
  const addToCalendar = () => downloadIcs(`cita-${a.code}.ics`, buildIcs({
    uid: `${a.code}@balbervip.noutlife.site`, start, end: new Date(a.endsAt),
    summary: `${a.demo ? 'Cita de prueba' : 'Cita'} en ${profile.name}`,
    location: `${profile.address}, ${profile.area}, ${profile.city}`,
    description: `${services}. Código ${a.code}.\nCambiar o cancelar: ${link}`, url: link,
  }));
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 2500); } catch { window.prompt('Copia tu enlace:', link); }
  };
  const share = () => navigator.share?.({ title: `Tu cita en ${profile.name}`, text: `Cambiar o cancelar mi cita ${a.code}`, url: link }).catch(() => null);
  return (
    <>
      <div data-lenis-prevent class="reserva-cuerpo listo">
        <Seal demo={a.demo} />
        <h2 class="reserva-titulo" id="reserva-titulo" tabIndex={-1} ref={heading}>{a.demo ? 'Reserva de prueba confirmada' : 'Reserva confirmada'}</h2>
        {a.demo && <p class="demo-aviso">Es una prueba: no aparta tu turno. Para una cita real, escríbele a la barbería por WhatsApp.</p>}
        <p class="codigo" aria-label={`Código ${a.code.split('').join(' ')}`}>{a.code}</p>
        <p class="listo-linea">{capital(when)}</p>
        <p class="listo-linea">{services}, {cop(a.priceCop)}</p>
        <p class="listo-linea">{a.staffName ? `Con ${a.staffName}` : 'Con el barbero que te asigne la barbería'}</p>
        <p class="listo-linea listo-dir">{profile.address}, {profile.area}</p>
        {r.photoState === 'subiendo' && <p class="campo-ayuda" role="status">Enviando tu foto de referencia…</p>}
        {r.photoState === 'lista' && <p class="campo-ayuda" role="status">Foto de referencia enviada.</p>}
        {r.photoState === 'error' && <p class="campo-error" role="status">No se pudo enviar la foto. Puedes mandarla por WhatsApp.</p>}
        <div class="listo-acciones">
          <button type="button" class="btn btn-oro btn-lg" onClick={addToCalendar}><svg class="ico"><use href="#i-cal" /></svg><span>Agregar a mi calendario</span></button>
          {!a.demo && <a class="btn btn-linea btn-lg" href={`https://wa.me/${waNumber(profile.phone)}?text=${encodeURIComponent(waText)}`} target="_blank" rel="noopener"><svg class="ico"><use href="#i-wa" /></svg><span>Avisar por WhatsApp</span></a>}
        </div>
        <div class="enlace-privado">
          <p class="enlace-titulo">Tu enlace para cambiar o cancelar</p>
          <p class="campo-ayuda">Guárdalo: es privado y es la forma de mover tu cita hasta {Math.round(profile.rules.cancelCutoffMin / 60)} horas antes.</p>
          <div class="enlace-fila">
            <button type="button" class="btn btn-linea btn-sm" onClick={copy}><svg class="ico"><use href="#i-link" /></svg><span>{copied ? 'Enlace copiado' : 'Copiar enlace'}</span></button>
            {'share' in navigator && <button type="button" class="btn btn-linea btn-sm" onClick={share}>Compartir</button>}
            <a class="btn-texto" href={link}>Abrir</a>
          </div>
        </div>
      </div>
      <Footer>
        <button type="button" class="btn btn-linea btn-lg" onClick={() => { resetAll(); onClose(); }}>Listo</button>
      </Footer>
    </>
  );
}

// ─── Montaje ────────────────────────────────────────────────────────────────
let mounted = null;
export function openReserva({ root, profile, selected = [], opener, lenis }) {
  if (st.step.value === 'listo') resetAll();
  if (selected.length) {
    const changed = selected.join() !== st.services.value.join();
    st.services.value = selected;
    if (changed) { st.slot.value = null; }
    const hasStaffStep = profile ? profile.staff.some((p) => p.bookable && p.role === 'barbero') : false;
    if (st.step.value === 'servicios') st.step.value = hasStaffStep ? 'barbero' : 'hora';
  }
  st.openedAt = Date.now();
  if (mounted) return;
  mounted = root;
  render(<Reserva initialProfile={profile} opener={opener} lenis={lenis} onDone={() => { render(null, root); mounted = null; }} />, root);
}

