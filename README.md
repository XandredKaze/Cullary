# Cullary

App desktop per Windows in stile Discord: account, canali con chat e chiamate (2–5 persone) in cui puoi condividere:

- 🖥 **Schermo**: video + audio di sistema (escluso l'audio di Cullary, così gli altri non sentono l'eco delle loro voci)
- 🪟 **App (video + audio)**: una sola finestra e solo l'audio di quell'applicazione
- 🔈 **Solo audio app**: solo l'audio di un'applicazione, senza video
- 📷 **Webcam** e 🎙 **microfono**

L'audio per singola applicazione usa le API WASAPI *process loopback* (Windows 10 2004 o successivo).

## Per gli amici

Installano `Cullary-Setup.exe`, aprono Cullary e scelgono **Registrati**. Non serve configurare nulla: il server gira su un telefono di casa sempre acceso.

L'installer non è firmato, quindi Windows SmartScreen mostra un avviso: si apre con "Ulteriori informazioni" → "Esegui comunque".

Su Android installano `Cullary.apk` (Android 7 o successivo). La prima volta il telefono chiede di consentire l'installazione da quella fonte (browser o file manager). Su Android ci sono chiamate, chat e webcam; la condivisione di schermo e app c'è solo su PC.

Dalla 0.5.0 gli aggiornamenti arrivano da soli. Su PC Cullary scarica la nuova versione in background e mostra "Riavvia ora" (oppure la installa alla chiusura). Su Android compare "Aggiorna": l'app scarica l'APK e apre l'installatore di Android. La prima volta Android chiede di consentire a Cullary di installare app.

## Struttura

| Cartella | Cosa contiene |
|---|---|
| `server/` | Cloudflare Worker + Durable Object (SQLite): account, canali, chat, signaling WebRTC, credenziali TURN |
| `app/` | Client Electron: interfaccia e WebRTC peer-to-peer |
| `native/` | `apploopback.exe`, un helper C++ che cattura l'audio di un processo |
| `mobile/` | App Android (Capacitor): riusa `app/index.html`, `style.css` e `renderer.js`; `mobile.js` sostituisce le parti di Electron |

## App Android

Serve JDK 21 e Android SDK (qui in `D:\Android`). Con `JAVA_HOME`, `ANDROID_HOME` e `GRADLE_USER_HOME` impostati:

```
cd mobile
npm install
npm run apk
```

L'APK firmato esce in `mobile/android/app/build/outputs/apk/release/app-release.apk`. Prima di compilare, alza `versionCode` e `versionName` in `mobile/android/app/build.gradle`.

La firma usa `D:\Android\keys\cullary-release.jks`, con le password in `mobile/android/keystore.properties` (escluso da git). **Non perdere la chiave**: gli aggiornamenti devono essere firmati con la stessa, altrimenti Android non li installa sopra la versione vecchia.

In chiamata l'app avvia un servizio in primo piano (`CallService`, con la notifica "In chiamata") che tiene attivi microfono e webcam anche con l'app in secondo piano. Se Gradle dà "Unable to establish loopback connection", imposta `TEMP`/`TMP` su una cartella senza nomi abbreviati (es. `D:\Android\tmp`).

Il server pubblicato è `wss://cullary-xandred.duckdns.org:16443` ed è scritto nell'app in `app/renderer.js`.

## Server sul telefono (attuale)

`server/node-server.js` è la versione Node di `worker.js` (stesso protocollo, SQLite con `node:sqlite`, niente TURN quindi nessun costo). Gira su un OnePlus con Termux:

- servizio `cullary` (termux-services) in `~/cullary`, su `127.0.0.1:3000`; la parola d'ordine sta in `~/cullary/.env` (`ACCESS_WORD=...`)
- servizio `caddy` (`~/caddy/Caddyfile`) per l'HTTPS sulla porta 8443; la iliadbox inoltra la porta esterna 16443 (l'IPv4 Iliad è condiviso, porte 16384–24575)
- cron: `~/bin/duckdns-update` ogni 5 minuti (IP di casa), `~/bin/cert-renew` ogni notte (certificato Let's Encrypt via DuckDNS con `lego`)

Aggiornare il server: copia `node-server.js` in `~/cullary` e riavvia con `sv restart cullary`. Prova: `node node-server.test.js`.

`worker.js` (Cloudflare) resta nel repo ma non è più usato.

## Sviluppo

Requisiti: Node 22 o superiore e Visual Studio con gli strumenti C++ (serve solo per compilare l'helper).

```bash
native\build.bat
```

```bash
cd server && npm install && npm run dev
```

```bash
cd app && npm install && npm start
```

Per far usare all'app il server locale, nella console di DevTools (Ctrl+Shift+I) esegui `localStorage.devServer = 'ws://localhost:8787'` e ricarica. Per tornare al server vero, cancella la chiave.

## Pubblicare

- Server: `cd server && npm run deploy`. La prima volta serve `npx wrangler login`.
- Installer: `cd app && npm run dist`, che produce `app\dist\Cullary-Setup.exe`.
- Release su GitHub (tag `vX.Y.Z`, uguale alla versione in `app/package.json` e `build.gradle`) con questi allegati, tutti obbligatori per l'aggiornamento automatico:
  - `Cullary-Setup.exe`
  - `Cullary-Setup.exe.blockmap`
  - `latest.yml`: letto da `electron-updater` sul PC
  - `Cullary.apk`: l'APK release, letto da `UpdaterPlugin` su Android
- Per provare un aggiornamento senza pubblicarlo:
  - PC: avvia Cullary con `CULLARY_UPDATE_URL=http://host/cartella/`, una cartella che contiene `latest.yml` e l'installer.
  - Android: imposta `localStorage.updateFeed` su un JSON con la stessa forma della release GitHub.

## Plugin Stream Dock (VSD Craft / Mirabox)

`streamdock/com.cullary.streamdock.sdPlugin` aggiunge la categoria **Cullary** in VSD Craft: microfono, disattiva audio, webcam, condividi schermo/app/solo audio, chat ed esci. I tasti si colorano in base allo stato della chiamata.

Cullary apre un server solo su `127.0.0.1:47719` (`app/main.js`, "controllo remoto"): `POST /cmd/<nome>` con header `X-Cullary: 1` esegue un comando, `GET /state` manda lo stato (SSE). I comandi valgono solo in chiamata, come le scorciatoie da tastiera.

Installazione:

```bash
cd streamdock\com.cullary.streamdock.sdPlugin && npm install
```

```bash
robocopy streamdock\com.cullary.streamdock.sdPlugin "%APPDATA%\HotSpot\StreamDock\plugins\com.cullary.streamdock.sdPlugin" /MIR
```

Poi riavvia VSD Craft. Le icone si rigenerano con `streamdock\make-icons.ps1`.

## TURN (per chi non riesce a collegarsi direttamente)

Le chiamate sono peer-to-peer. Su alcune reti (NAT simmetrici, rete mobile, reti aziendali) il traffico deve passare da un relay TURN. Cullary usa il TURN di Cloudflare: i primi 1.000 GB al mese sono gratis, poi costa 0,05 $/GB.

1. Su dash.cloudflare.com vai in **Realtime → TURN Server → Create**.
2. Crea `server\.env` (è escluso da git) con:
   ```
   TURN_KEY_ID=<Turn Token ID>
   TURN_KEY_API_TOKEN=<API Token>
   ```
   `npm run dev` lo legge in automatico.
3. Carica le chiavi sul Worker pubblicato con `cd server && npx wrangler secret bulk .env`.

Senza chiavi il server funziona lo stesso, ma solo con connessioni dirette (STUN).

## Parola d'Ordine

Per registrarsi o accedere serve una parola d'ordine, che il server tiene come segreto `ACCESS_WORD` e non sta mai nel codice (il repo è pubblico). Senza segreto non entra nessuno.

- In locale: aggiungi `ACCESS_WORD=<parola>` a `server\.env`.
- Sul Worker pubblicato: `cd server && npx wrangler secret put ACCESS_WORD`. Cambiarla non richiede di reinstallare l'app.
