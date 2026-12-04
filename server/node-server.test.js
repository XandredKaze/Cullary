// Prova rapida di node-server.js: `node node-server.test.js`. Avvia il server con un DB temporaneo,
// registra due utenti, manda un messaggio e un segnale WebRTC e controlla le risposte.
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import net from 'node:net';
import { writeFileSync } from 'node:fs';

const PORT = 3999, DB = join(tmpdir(), `cullary-test-${Date.now()}.db`);
// finto server Minecraft (RCON): anna e bruno a 18 blocchi di distanza nello stesso mondo
const MC_PROPS = join(tmpdir(), `cullary-mc-${Date.now()}.properties`);
const rconPacket = (id, s) => { const b = Buffer.alloc(14 + s.length); b.writeInt32LE(10 + s.length, 0); b.writeInt32LE(id, 4); b.write(s, 12); return b; };
const fakeMc = net.createServer(c => c.on('error', () => {}).on('data', d => {
  const id = d.readInt32LE(4), type = d.readInt32LE(8), cmd = d.toString('utf8', 12, d.length - 2);
  if (type === 3) return c.write(rconPacket(cmd === 'pw' ? id : -1, ''));
  c.write(rconPacket(id, cmd.endsWith('Pos')
    ? 'Anna has the following entity data: [0.5d, 64.0d, 0.5d]Bruno has the following entity data: [18.5d, 64.0d, 0.5d]'
    : 'Anna has the following entity data: "minecraft:overworld"Bruno has the following entity data: "minecraft:overworld"'));
})).listen(0, '127.0.0.1');
await new Promise(r => fakeMc.on('listening', r));
writeFileSync(MC_PROPS, `enable-rcon=true
rcon.port=${fakeMc.address().port}
rcon.password=pw
`);
const srv = spawn(process.execPath, ['node-server.js'], { env: { ...process.env, PORT, DB, ACCESS_WORD: 'Prova', TURN_SECRET: 'segreto-di-prova-123', TURN_URL: 'ponte.prova:19478', MC_PROPS }, stdio: 'inherit' });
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
  assert.equal(ra.user, 'anna'); assert.deepEqual(ra.channels, ['generale']);
  // permesso per il ponte TURN: "scadenza:nome" e la sua firma con TURN_SECRET
  const turnEntry = ra.ice.find(s => s.username);
  assert.match(turnEntry.username, /^\d+:anna$/);
  assert.ok(Number(turnEntry.username.split(':')[0]) > Date.now() / 1000 + 3600);
  assert.equal(turnEntry.credential, createHmac('sha1', 'segreto-di-prova-123').update(turnEntry.username).digest('base64'));
  assert.deepEqual(turnEntry.urls, ['turn:ponte.prova:19478?transport=udp', 'turn:ponte.prova:19478?transport=tcp']);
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

  // canale "minecraft": bruno sente anna (d, l'ultimo accesso di anna) secondo la distanza nel gioco (18 blocchi -> 0.25)
  d.send({ t: 'create_channel', name: 'minecraft' }); await d.next('channels');
  d.send({ t: 'join_voice', channel: 'minecraft' });
  b.send({ t: 'join_voice', channel: 'minecraft' });
  assert.deepEqual((await b.next('prox')).gains, { anna: 0.25 });

  console.log('OK: tutte le prove passate');
} finally { srv.kill(); fakeMc.close(); }
