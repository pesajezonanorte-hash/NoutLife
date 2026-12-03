// Entrada de las páginas secundarias: la cita privada (/cita) y el aviso de privacidad (/privacidad).
import { wireWhatsApp } from '../../_tooling/shared/whatsapp.js';
import { api, SLUG } from './api.js';

wireWhatsApp('573013303739');

const citaRoot = document.getElementById('cita-raiz');
if (citaRoot) import('./cita-app.jsx').then(({ mountCita }) => mountCita(citaRoot));

// Aviso de privacidad: el responsable y su contacto los edita el dueño en el panel.
const owner = document.querySelector('[data-privacy-owner]');
if (owner) {
  api(`/b/${SLUG}`).then((p) => {
    if (p.privacy?.owner) owner.textContent = p.privacy.owner;
    const contact = document.querySelector('[data-privacy-contact]');
    if (contact && p.privacy?.contact) contact.textContent = p.privacy.contact;
    const version = document.querySelector('[data-privacy-version]');
    if (version && p.privacy?.version) version.textContent = p.privacy.version;
  }, () => { /* queda el texto horneado */ });
}
