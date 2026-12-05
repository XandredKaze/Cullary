// Cullary server per Node (es. Termux su un telefono Android): stesso protocollo di worker.js, senza Cloudflare.
// Ascolta solo su 127.0.0.1: da internet ci si arriva passando da Caddy (HTTPS), che inoltra qui.
// Variabili: ACCESS_WORD (obbligatoria per registrarsi/accedere), PORT (default 3000), DB (default ./cullary.db),
// TURN_SECRET e TURN_URL (facoltative: il ponte TURN di server/turn, es. cullary-xandred.duckdns.org:19478).
// Con TURN_SECRET chi fa l'accesso riceve un permesso di 24 ore per il ponte: voce e video passano anche quando
// le due reti non si collegano direttamente. Il ponte è tuo (sul telefono), quindi niente banda a pagamento.
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, pbkdf2, timingSafeEqual, createHmac } from 'node:crypto';
import { promisify } from 'node:util';
import { WebSocketServer } from 'ws';
import { readFileSync } from 'node:fs';
import net from 'node:net';

const PORT = Number(process.env.PORT || 3000);
const db = new DatabaseSync(process.env.DB || 'cullary.db');
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS users(name TEXT PRIMARY KEY COLLATE NOCASE, hash TEXT, salt TEXT);
  CREATE TABLE IF NOT EXISTS tokens(token TEXT PRIMARY KEY, name TEXT);
  CREATE TABLE IF NOT EXISTS channels(name TEXT PRIMARY KEY COLLATE NOCASE);
  CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY, channel TEXT, user TEXT, text TEXT, ts INTEGER);
  CREATE TABLE IF NOT EXISTS stickers(id TEXT PRIMARY KEY, user TEXT, type TEXT, data BLOB);
  INSERT OR IGNORE INTO channels (name) VALUES('generale');`);
for (const col of ['nick', 'avatar', 'border']) try { db.exec(`ALTER TABLE users ADD COLUMN ${col} TEXT`); } catch {}
try { db.exec('ALTER TABLE channels ADD COLUMN icon TEXT'); } catch {}
try { db.exec('ALTER TABLE messages ADD COLUMN sticker TEXT'); } catch {}

const all = (q, ...a) => db.prepare(q).all(...a);
const row = (q, ...a) => db.prepare(q).get(...a);
const run = (q, ...a) => db.prepare(q).run(...a);

const NAME = /^[\p{L}\p{N}._-]{2,24}$/u;
const randHex = n => randomBytes(n).toString('hex');
// stessi parametri di worker.js (PBKDF2-SHA256, 100k, salt come testo): gli account importati restano validi
const hash = async (pass, salt) => (await promisify(pbkdf2)(pass, salt, 100_000, 32, 'sha256')).toString('hex');
const sameHash = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

const clients = new Set(); // ws con .name e .voice
const sockets = () => [...clients].filter(ws => ws.readyState === ws.OPEN && ws.name);
const send = (ws, m) => { try { ws.send(JSON.stringify(m)); } catch {} };
// server ICE per chi ha fatto l'accesso: STUN e TURN del ponte, con credenziali "scadenza:nome" (TURN REST API)
const TURN = process.env.TURN_SECRET ? (process.env.TURN_URL || 'cullary-xandred.duckdns.org:19478') : '';
const ice = name => {
  if (!TURN) return null;
  const username = `${Math.floor(Date.now() / 1000) + 86400}:${name}`;
  const credential = createHmac('sha1', process.env.TURN_SECRET).update(username).digest('base64');
  return [{ urls: `stun:${TURN}` }, { urls: [`turn:${TURN}?transport=udp`, `turn:${TURN}?transport=tcp`], username, credential }];
};
const broadcast = m => { for (const ws of sockets()) send(ws, m); };
const state = () => {
  const s = sockets();
  broadcast({ t: 'state', online: s.map(w => w.name), voice: Object.fromEntries(s.filter(w => w.voice).map(w => [w.name, w.voice])) });
};
// ponytail: manda tutti i profili a ogni login (avatar ~10 KB l'uno), va bene per un gruppo di amici
const profiles = () => Object.fromEntries(all('SELECT name, nick, avatar, border FROM users').map(r => [r.name, { nick: r.nick, avatar: r.avatar, border: r.border }]));
// channels resta un elenco di nomi (le app vecchie si aspettano quello); le icone arrivano a parte
const channelList = () => all('SELECT name FROM channels ORDER BY name').map(r => r.name);
const channelIcons = () => Object.fromEntries(all('SELECT name, icon FROM channels WHERE icon IS NOT NULL').map(r => [r.name, r.icon]));
const channelsMsg = () => ({ t: 'channels', channels: channelList(), icons: channelIcons() });
const stickerList = () => all('SELECT id, user FROM stickers ORDER BY rowid');
// icona di un canale: un'emoji (al massimo 16 caratteri) o un'immagine piccola come gli avatar
const ICON_IMG = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const validIcon = v => typeof v !== 'string' || !v ? null
  : v.startsWith('data:') ? (v.length <= 100_000 && ICON_IMG.test(v) ? v : undefined)
  : (v.length <= 16 && !/[\p{Cc}\p{Co}\p{Cn}<>]/u.test(v) ? v.trim() || null : undefined);
// sticker: immagini (anche animate: GIF, WebP) fino a STICKER_MAX byte, servite su /sticker/<id>
const STICKER_MAX = 512 * 1024, STICKER_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

async function login(m) {
  if (m.t === 'auth') {
    const r = row('SELECT name FROM tokens WHERE token = ?', String(m.token));
    if (!r) throw 'Sessione scaduta, accedi di nuovo';
    return r.name;
  }
  const name = String(m.user ?? ''), pass = String(m.pass ?? '');
  const word = process.env.ACCESS_WORD?.trim().toLowerCase();
  if ((m.t === 'register' || m.t === 'login') && (!word || !sameHash(String(m.word ?? '').trim().toLowerCase(), word))) throw "Parola d'Ordine errata";
  if (m.t === 'register') {
    if (!NAME.test(name)) throw 'Nome: 2-24 caratteri tra lettere, numeri, . _ -';
    if (pass.length < 6) throw 'Password di almeno 6 caratteri';
    if (row('SELECT name FROM users WHERE name = ?', name)) throw 'Nome già in uso';
    const salt = randHex(16);
    run('INSERT INTO users (name, hash, salt) VALUES (?, ?, ?)', name, await hash(pass, salt), salt);
    return name;
  }
  if (m.t === 'login') {
    const u = row('SELECT * FROM users WHERE name = ?', name);
    if (!u || !sameHash(await hash(pass, u.salt), u.hash)) throw 'Utente o password errati';
    return u.name;
  }
  throw 'Non autenticato';
}

async function onMessage(ws, raw) {
  let m;
  try { m = JSON.parse(raw); } catch { return; }
  if (!m || typeof m !== 'object') return;
  const me = ws.name;

  if (!me) {
    let name;
    try { name = await login(m); } catch (text) { return send(ws, { t: 'error', text: String(text), auth: true }); }
    const token = m.t === 'auth' ? String(m.token) : randHex(24);
    if (m.t !== 'auth') run('INSERT INTO tokens VALUES (?, ?)', token, name);
    for (const s of sockets()) if (s.name === name) { s.name = s.voice = null; s.close(4000, 'Accesso da un altro dispositivo'); }
    ws.name = name;
    send(ws, { t: 'ready', user: name, token, channels: channelList(), icons: channelIcons(), stickers: stickerList(), profiles: profiles(), ice: ice(name) });
    return state();
  }

  switch (m.t) {
    case 'logout':
      run('DELETE FROM tokens WHERE token = ?', String(m.token));
      return ws.close(1000, 'logout');
    case 'history': {
      const channel = String(m.channel);
      const messages = all('SELECT * FROM (SELECT * FROM messages WHERE channel = ? ORDER BY id DESC LIMIT 100) ORDER BY id', channel);
      return send(ws, { t: 'history', channel, messages });
    }
    case 'msg': {
      // un messaggio è un testo oppure uno sticker (allora text è "[sticker]", così le app vecchie mostrano almeno quello)
      const sticker = m.sticker ? row('SELECT id FROM stickers WHERE id = ?', String(m.sticker))?.id : null;
      const text = sticker ? '[sticker]' : String(m.text ?? '').trim(), channel = String(m.channel);
      if ((m.sticker && !sticker) || !text || text.length > 2000 || !row('SELECT name FROM channels WHERE name = ?', channel)) return;
      const ts = Date.now();
      const { id } = row('INSERT INTO messages (channel, user, text, ts, sticker) VALUES (?, ?, ?, ?, ?) RETURNING id', channel, me, text, ts, sticker);
      return broadcast({ t: 'msg', id, channel, user: me, text, ts, sticker });
    }
    case 'create_channel': {
      const name = String(m.name ?? '').trim();
      if (!NAME.test(name)) return send(ws, { t: 'error', text: 'Nome canale: 2-24 caratteri tra lettere, numeri, . _ -' });
      run('INSERT OR IGNORE INTO channels (name) VALUES (?)', name);
      return broadcast(channelsMsg());
    }
    case 'delete_channel': {
      // chiunque può cancellare un canale (gruppo di amici), tranne "generale": resta sempre almeno un canale
      const c = row('SELECT name FROM channels WHERE name = ?', String(m.channel));
      if (!c) return;
      if (c.name.toLowerCase() === 'generale') return send(ws, { t: 'error', text: 'Il canale generale non si può cancellare' });
      run('DELETE FROM messages WHERE channel = ?', c.name);
      run('DELETE FROM channels WHERE name = ?', c.name);
      for (const s of sockets()) if (s.voice === c.name) s.voice = s.prox = null;
      broadcast(channelsMsg());
      return state();
    }
    case 'channel_icon': {
      const icon = validIcon(m.icon);
      if (icon === undefined) return send(ws, { t: 'error', text: 'Icona non valida' });
      run('UPDATE channels SET icon = ? WHERE name = ?', icon, String(m.channel));
      return broadcast(channelsMsg());
    }
    case 'add_sticker': {
      const [, type, b64] = /^data:([\w/]+);base64,([A-Za-z0-9+/=]+)$/.exec(String(m.data ?? '')) || [];
      const data = b64 && Buffer.from(b64, 'base64');
      if (!STICKER_TYPES.includes(type) || !data?.length || data.length > STICKER_MAX) return send(ws, { t: 'error', text: 'Sticker: immagine PNG, JPEG, WebP o GIF fino a 512 KB' });
      run('INSERT INTO stickers VALUES (?, ?, ?, ?)', randHex(12), me, type, data);
      return broadcast({ t: 'stickers', stickers: stickerList() });
    }
    case 'delete_sticker': // solo chi l'ha aggiunto; i messaggi già mandati mostrano "[sticker]"
      run('DELETE FROM stickers WHERE id = ? AND user = ?', String(m.id), me);
      return broadcast({ t: 'stickers', stickers: stickerList() });
    case 'join_voice': {
      const c = row('SELECT name FROM channels WHERE name = ?', String(m.channel));
      if (!c) return;
      ws.voice = c.name; ws.prox = null;
      return state();
    }
    case 'profile': {
      const nick = String(m.nick ?? '').replace(/\p{C}/gu, '').trim().slice(0, 32) || null;
      const avatar = typeof m.avatar === 'string' && m.avatar.length <= 100_000 && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(m.avatar) ? m.avatar : null;
      const border = /^#[0-9a-f]{6}\|(none|solid|glow|double)$/i.test(m.border) ? m.border : null;
      run('UPDATE users SET nick = ?, avatar = ?, border = ? WHERE name = ?', nick, avatar, border, me);
      return broadcast({ t: 'profile', user: me, profile: { nick, avatar, border } });
    }
    case 'leave_voice':
      ws.voice = ws.prox = null;
      return state();
    case 'signal': {
      // inoltra offerte/risposte/ICE solo tra utenti nella stessa chiamata
      const to = sockets().find(s => s.name === String(m.to));
      if (ws.voice && to?.voice === ws.voice) send(to, { t: 'signal', from: me, data: m.data });
      return;
    }
  }
}

const server = http.createServer((req, res) => {
  // id casuali da 24 cifre: chi non è nel gruppo non li può indovinare
  const id = /^\/sticker\/([0-9a-f]{24})$/.exec(req.url)?.[1];
  const s = id && row('SELECT type, data FROM stickers WHERE id = ?', id);
  if (!s) return res.end('Cullary server attivo');
  res.writeHead(200, { 'Content-Type': s.type, 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' });
  res.end(s.data);
});
// maxPayload: il messaggio più grande è uno sticker (≤512 KB, in base64 ~700 KB)
const wss = new WebSocketServer({ server, maxPayload: 1024 * 1024 });
wss.on('connection', ws => {
  clients.add(ws);
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('message', raw => onMessage(ws, raw.toString()).catch(e => console.error(e)));
  ws.on('close', () => { clients.delete(ws); ws.name = ws.voice = null; state(); });
  ws.on('error', () => ws.terminate());
});
// connessioni morte (telefono di un amico che perde rete): ping ogni 30 s, chiuse se non rispondono
setInterval(() => { for (const ws of clients) { if (!ws.alive) ws.terminate(); else { ws.alive = false; ws.ping(); } } }, 30_000);

// ---------- voce di prossimità con Minecraft ----------
// MC_PROPS: il server.properties del server Minecraft (con enable-rcon=true). Nel canale "minecraft" ognuno sente
// gli altri più piano man mano che si allontanano nel gioco: pieno fino a NEAR blocchi, zero da FAR in poi
// (o se sono in un'altra dimensione). Chi non è nel gioco si sente a volume pieno.
// Il giocatore di un utente è quello con lo stesso nome, o con lo stesso soprannome di Cullary (maiuscole ignorate).
const MC_CHANNEL = 'minecraft', NEAR = 4, FAR = 32;
function rcon(props) {
  let sock = null, buf = Buffer.alloc(0), waiting = null;
  const packet = (id, type, s) => {
    const b = Buffer.alloc(14 + Buffer.byteLength(s));
    b.writeInt32LE(10 + Buffer.byteLength(s), 0); b.writeInt32LE(id, 4); b.writeInt32LE(type, 8); b.write(s, 12);
    return b;
  };
  const open = () => new Promise((resolve, reject) => {
    const p = Object.fromEntries(readFileSync(props, 'utf8').split('\n').map(l => l.trim().split('=')));
    const s = net.connect(Number(p['rcon.port'] || 25575), '127.0.0.1');
    s.setTimeout(3000, () => s.destroy(new Error('timeout')));
    s.on('error', e => { sock = null; waiting?.reject(e); waiting = null; reject(e); });
    s.on('close', () => { sock = null; });
    // ponytail: una risposta per volta e niente risposte divise in più pacchetti (bastano per ≤ ~30 giocatori)
    s.on('data', d => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 4 && buf.length >= buf.readInt32LE(0) + 4) {
        const len = buf.readInt32LE(0), id = buf.readInt32LE(4), text = buf.toString('utf8', 12, len + 2);
        buf = buf.subarray(len + 4);
        const w = waiting; waiting = null;
        if (w) id === -1 ? w.reject(new Error('password RCON errata')) : w.resolve(text);
      }
    });
    s.on('connect', () => { waiting = { resolve: () => { sock = s; resolve(); }, reject }; s.write(packet(1, 3, (p['rcon.password'] || '').trim())); });
  });
  return async cmd => {
    if (!sock) await open();
    return new Promise((resolve, reject) => { waiting = { resolve, reject }; sock.write(packet(2, 2, cmd)); });
  };
}
// "Nome has the following entity data: [1.5d, 64.0d, -3.2d]" / "...: "minecraft:overworld""
function parsePlayers(pos, dim) {
  const out = {};
  for (const [, n, x, y, z] of pos.matchAll(/(\w+) has the following entity data: \[(-?[\d.E-]+)d, (-?[\d.E-]+)d, (-?[\d.E-]+)d\]/g)) out[n.toLowerCase()] = { x: +x, y: +y, z: +z };
  for (const [, n, d] of dim.matchAll(/(\w+) has the following entity data: "([^"]+)"/g)) if (out[n.toLowerCase()]) out[n.toLowerCase()].dim = d;
  return out;
}
function proxGain(a, b) {
  if (!a || !b) return 1;
  if (a.dim !== b.dim) return 0;
  const d = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
  return d <= NEAR ? 1 : d >= FAR ? 0 : Math.round((1 - (d - NEAR) / (FAR - NEAR)) ** 2 * 100) / 100;
}
if (process.env.MC_PROPS) {
  const cmd = rcon(process.env.MC_PROPS);
  let busy = false, warned = false;
  setInterval(async () => {
    const here = sockets().filter(w => w.voice?.toLowerCase() === MC_CHANNEL);
    if (busy || here.length < 2) return;
    busy = true;
    try {
      const mc = parsePlayers(await cmd('execute as @a run data get entity @s Pos'), await cmd('execute as @a run data get entity @s Dimension'));
      warned = false;
      const nicks = Object.fromEntries(all('SELECT name, nick FROM users').map(r => [r.name, r.nick]));
      const where = n => mc[n.toLowerCase()] ?? mc[String(nicks[n] ?? '').toLowerCase()];
      for (const w of here) {
        const gains = Object.fromEntries(here.filter(o => o !== w).map(o => [o.name, proxGain(where(w.name), where(o.name))]));
        const now = JSON.stringify(gains);
        if (now !== w.prox) { w.prox = now; send(w, { t: 'prox', gains }); }
      }
    } catch (e) { if (!warned) console.warn('Minecraft non raggiungibile:', e.message); warned = true; }
    busy = false;
  }, 250);
}

if (!process.env.ACCESS_WORD) console.warn("ATTENZIONE: ACCESS_WORD non impostata, nessuno può registrarsi o accedere");
server.listen(PORT, '127.0.0.1', () => console.log(`Cullary server su ws://127.0.0.1:${PORT}`));
