// Prova rapida di node-server.js: `node node-server.test.js`. Avvia il server con un DB temporaneo,
// registra due utenti, manda un messaggio e un segnale WebRTC e controlla le risposte.
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const PORT = 3999, DB = join(tmpdir(), `cullary-test-${Date.now()}.db`);
const srv = spawn(process.execPath, ['node-server.js'], { env: { ...process.env, PORT, DB, ACCESS_WORD: 'Prova' }, stdio: 'inherit' });
await new Promise(r => setTimeout(r, 800));

function client() {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}`), inbox = [];
  ws.onmessage = e => inbox.push(JSON.parse(e.data));
  const next = async t => { for (let i = 0; i < 100; i++) { const j = inbox.findIndex(m => m.t === t); if (j >= 0) return inbox.splice(j, 1)[0]; await new Promise(r => setTimeout(r, 20)); } throw new Error(`nessun "${t}"`); };
  return { ws, next, send: m => ws.send(JSON.stringify(m)), open: new Promise(r => { ws.onopen = r; }) };
}

try {
  const a = client(), b = client();
  await a.open; await b.open;

  a.send({ t: 'register', user: 'anna', pass: 'segreta1', word: 'sbagliata' });
  assert.equal((await a.next('error')).text, "Parola d'Ordine errata");

  a.send({ t: 'register', user: 'anna', pass: 'segreta1', word: ' prova ' });
  const ra = await a.next('ready');
  assert.equal(ra.user, 'anna'); assert.deepEqual(ra.channels, ['generale']); assert.equal(ra.ice, null);
  b.send({ t: 'register', user: 'bruno', pass: 'segreta2', word: 'Prova' });
  await b.next('ready');

  a.send({ t: 'msg', channel: 'generale', text: 'ciao' });
  assert.equal((await b.next('msg')).text, 'ciao');
  a.send({ t: 'history', channel: 'generale' });
  assert.equal((await a.next('history')).messages.length, 1);

  // il segnale passa solo se entrambi sono nella stessa chiamata
  a.send({ t: 'join_voice', channel: 'generale' }); b.send({ t: 'join_voice', channel: 'generale' });
  await new Promise(r => setTimeout(r, 100));
  a.send({ t: 'signal', to: 'bruno', data: { sdp: 'x' } });
  assert.deepEqual((await b.next('signal')).data, { sdp: 'x' });

  // login con password e accesso con token
  const c = client(); await c.open;
  c.send({ t: 'login', user: 'ANNA', pass: 'segreta1', word: 'prova' });
  const rc = await c.next('ready');
  const d = client(); await d.open;
  d.send({ t: 'auth', token: rc.token });
  assert.equal((await d.next('ready')).user, 'anna');

  console.log('OK: tutte le prove passate');
} finally { srv.kill(); }
