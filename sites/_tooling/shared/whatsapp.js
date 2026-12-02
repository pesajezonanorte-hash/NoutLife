// Every link with data-wa opens a WhatsApp chat with the business, with the message already written.
// The text lives in the HTML (data-wa) so each button can say exactly what the visitor came for.
export function wireWhatsApp(phone) {
  for (const a of document.querySelectorAll('[data-wa]')) {
    a.href = `https://wa.me/${phone}?text=${encodeURIComponent(a.dataset.wa.replace(/\\n/g, '\n'))}`;
    a.target = '_blank';
    a.rel = 'noopener';
  }
}
