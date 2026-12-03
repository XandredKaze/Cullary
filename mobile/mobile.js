// Su Android non c'è Electron: niente condivisione schermo/app né Stream Dock.
// Questo oggetto prende il posto di quello di app/preload.js, così renderer.js resta identico.
window.native = {
  sources: async () => [], select: async () => {}, audioStart: async () => { throw new Error('non disponibile su Android'); },
  audioStop: () => {}, onPcm: () => {}, onRemote: () => {}, remoteState: () => {},
};

const plugin = {}; // App (tasto Indietro) e CallService (servizio in primo piano, android/.../CallService.java)
const plugins = () => { for (const n of ['App', 'CallService']) plugin[n] ??= window.Capacitor?.registerPlugin?.(n); return plugin; };
let inCall = false;

// In chiamata Android deve sapere che l'app usa il microfono anche quando è in secondo piano:
// CallService mostra la notifica "In chiamata" e tiene vivi microfono e webcam.
const origState = window.native.remoteState;
window.native.remoteState = s => {
  origState(s);
  if (s.inCall !== inCall) {
    inCall = s.inCall;
    plugins().CallService?.[inCall ? 'start' : 'stop']?.().catch(() => {});
  }
};

// tasto Indietro: chiude la chat o torna ai canali, ma non chiude mai l'app (la chiamata continua)
document.addEventListener('DOMContentLoaded', () => {
  plugins().App?.addListener('backButton', () => {
    const b = document.body;
    if (document.querySelector('dialog[open]')) document.querySelector('dialog[open]').close();
    else if (b.classList.contains('in-voice') && !b.classList.contains('chat-hidden')) document.querySelector('#close-chat').click();
    else if (!b.classList.contains('in-voice') && b.classList.contains('show-chat')) b.classList.remove('show-chat');
    else plugins().App.minimizeApp();
  });
});
