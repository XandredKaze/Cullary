// Su Android non c'è Electron: niente condivisione schermo/app né Stream Dock.
// Questo oggetto prende il posto di quello di app/preload.js, così renderer.js resta identico.
window.native = {
  sources: async () => [], select: async () => {}, audioStart: async () => { throw new Error('non disponibile su Android'); },
  audioStop: () => {}, onPcm: () => {}, onRemote: () => {}, remoteState: () => {},
};

// App (tasto Indietro), CallService (servizio in primo piano) e Updater (aggiornamenti): vedi android/app/src/main/java
const plugin = {};
const plugins = () => { for (const n of ['App', 'CallService', 'Updater']) plugin[n] ??= window.Capacitor?.registerPlugin?.(n); return plugin; };
let inCall = false;

// aggiornamenti: all'avvio e ogni 6 ore si guarda l'ultima release su GitHub; se è più nuova compare l'avviso "Aggiorna".
// localStorage.updateFeed: solo per provare con un feed locale.
const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
let updateUrl = null;
window.native.onUpdate = cb => {
  const check = () => plugins().Updater?.check(localStorage.updateFeed ? { feed: localStorage.updateFeed } : {})
    .then(r => { if (r.url && newer(r.latest, r.current)) { updateUrl = r.url; cb({ version: r.latest, download: true }); } })
    .catch(() => {}); // offline: si riprova dopo
  setTimeout(check, 3000);
  setInterval(check, 6 * 3600e3);
};
window.native.installUpdate = () => plugins().Updater.install({ url: updateUrl }).catch(e => {
  if (e.message === 'permesso') throw new Error('consenti a Cullary di installare app, poi torna qui e tocca di nuovo Aggiorna');
  throw e;
});

// notifica dei nuovi messaggi quando l'app non è davanti (vedi CallServicePlugin.message)
window.native.notify = (title, body, sound) => plugins().CallService?.message({ title, body, sound }).catch(() => {});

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
    else if (!document.querySelector('#tray').hidden) document.querySelector('#open-tray').click();
    else if (b.classList.contains('in-voice') && !b.classList.contains('chat-hidden')) document.querySelector('#close-chat').click();
    else if (!b.classList.contains('in-voice') && b.classList.contains('show-chat')) b.classList.remove('show-chat');
    else plugins().App.minimizeApp();
  });
});
