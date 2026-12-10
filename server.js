// Anvilheart game server — chat + multiplayer positions, for when the game is hosted on your own site (e.g. Render).
// Setup:  npm init -y && npm i ws   then   node chat-server.js
// Serves the game at / and runs chat + multiplayer on the same address (the game connects automatically).
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 8080;
const PAGE = path.join(__dirname, 'index.html');
// ---- cloud saves: username + 10-digit code -> save data (kept in saves.json; set SAVE_DIR to a persistent disk) ----
const SAVE_FILE = path.join(process.env.SAVE_DIR || __dirname, 'saves.json');
let SAVES = {};
try { SAVES = JSON.parse(fs.readFileSync(SAVE_FILE, 'utf8')) || {}; } catch {}
let saveTimer = null;
function flushSaves() { clearTimeout(saveTimer); saveTimer = setTimeout(() => {
  const tmp = SAVE_FILE + '.tmp'; fs.writeFile(tmp, JSON.stringify(SAVES), err => { if (!err) fs.rename(tmp, SAVE_FILE, () => {}); }); }, 300); }
const hits = new Map();
function limited(ip) { const now = Date.now(); const h = (hits.get(ip) || []).filter(t => now - t < 60000); h.push(now); hits.set(ip, h); return h.length > 20; }
function newCode() { for (;;) { let c = String(1 + Math.floor(Math.random() * 9)); for (let i = 0; i < 9; i++) c += Math.floor(Math.random() * 10); if (!SAVES[c]) return c; } }
function readBody(req, max, cb) { let n = 0, chunks = []; req.on('data', d => { n += d.length; if (n > max) { req.destroy(); return; } chunks.push(d); }); req.on('end', () => { try { cb(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { cb(null); } }); }
function json(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); }
function handleApi(req, res) {
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  if (req.method !== 'POST') return json(res, 405, { err: 'POST only' });
  if (limited(ip)) return json(res, 429, { err: 'Too many tries — wait a minute.' });
  readBody(req, 600000, b => {
    if (!b) return json(res, 400, { err: 'Bad request' });
    const name = String(b.n || '').trim().slice(0, 16), key = name.toLowerCase();
    if (!name) return json(res, 400, { err: 'Missing username' });
    if (req.url === '/api/save') {
      const d = String(b.d || ''); if (d.length < 2 || d.length > 550000) return json(res, 400, { err: 'Save is empty or too big' });
      try { JSON.parse(d); } catch { return json(res, 400, { err: 'Save is damaged' }); }
      let code = String(b.c || '').replace(/\D/g, '');
      if (!(code.length === 10 && SAVES[code] && SAVES[code].k === key)) code = newCode();
      SAVES[code] = { k: key, n: name, d, t: Date.now() }; flushSaves();
      return json(res, 200, { code });
    }
    if (req.url === '/api/load') {
      const code = String(b.c || '').replace(/\D/g, ''); const r = SAVES[code];
      if (!r || r.k !== key) return json(res, 404, { err: 'No save found for that username and code.' });
      return json(res, 200, { d: r.d, n: r.n });
    }
    json(res, 404, { err: 'Not found' });
  });
}
const server = http.createServer((req, res) => {
  if (req.url.startsWith('/api/')) { handleApi(req, res); return; }
  if (req.url === '/' || req.url.startsWith('/index.html') || req.url.startsWith('/?')) {
    fs.readFile(PAGE, (err, data) => { if (err) { res.writeHead(500); res.end('index.html missing'); return; }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(data); });
  } else if (req.url === '/health') { res.writeHead(200); res.end('ok'); }
  else { res.writeHead(404); res.end('Not found'); }
});
const wss = new WebSocketServer({ server });
const BAD = ['fuck','shit','bitch','cunt','nigg','fag','retard','dick','pussy','asshole','slut','whore'];
const clean = t => { t = String(t || '').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 140); for (const w of BAD) t = t.replace(new RegExp(w + '\\w*', 'gi'), m => '*'.repeat(m.length)); return t; };
let nextId = 1;
const MAX_PLAYERS = Number(process.env.MAX_PLAYERS) || 50;

function broadcast(obj, except) {
  const s = JSON.stringify(obj);
  for (const c of wss.clients) if (c !== except && c.readyState === 1) c.send(s);
}
function sendOnline() { broadcast({ online: wss.clients.size }); }

// keep connections alive through proxies (Render, school/home routers) and drop dead ones
setInterval(() => {
  for (const c of wss.clients) {
    if (c.isAlive === false) { c.terminate(); continue; }
    c.isAlive = false; try { c.ping(); } catch {}
  }
}, 20000);

wss.on('connection', ws => {
  if (wss.clients.size > MAX_PLAYERS) { try { ws.send(JSON.stringify({ t: 'full' })); } catch {} ws.close(); return; }
  ws.id = nextId++; ws.lastChat = 0; ws.lastMp = 0; ws.isAlive = true; ws.last = null; ws.evTok = 30; ws.evAt = Date.now();
  try { ws.send(JSON.stringify({ t: 'you', id: ws.id })); } catch {}
  ws.on('pong', () => { ws.isAlive = true; });
  // show the newcomer everyone who is already here, even if they are standing still
  for (const c of wss.clients) if (c !== ws && c.readyState === 1 && c.last) { try { ws.send(JSON.stringify(c.last)); } catch {} }
  sendOnline();
  ws.on('message', raw => {
    ws.isAlive = true;
    if (raw.length > 8192) return;
    let d; try { d = JSON.parse(raw); } catch { return; }
    const now = Date.now();
    if (d.t === 'ping') { try { ws.send('{"t":"pong"}'); } catch {} return; }   // lets the game notice a dead connection
    if (d.t === 'mp') {                              // player position / pose, up to ~10 per second
      if (now - ws.lastMp < 80) return; ws.lastMp = now;
      const num = v => (typeof v === 'number' && isFinite(v) ? v : 0);
      ws.last = { t: 'mp', id: ws.id, x: num(d.x), y: num(d.y), z: num(d.z), f: num(d.f), zn: d.zn === 'cave' ? 'cave' : 'valley',
        m: num(d.m), a: d.a ? 1 : 0, k: String(d.k || '').slice(0, 1), w: Array.isArray(d.w) ? d.w.slice(0, 3).map(x => String(x).slice(0, 12)) : null,
        h: num(d.h), lv: num(d.lv), dp: d.dp === 0 || d.dp === 1 ? d.dp : -1, du: d.du ? 1 : 0, n: clean(d.n).slice(0, 16), r: String(d.r || 'human').slice(0, 12), s: num(d.s) || 1, sid: String(d.sid || '').slice(0, 16), lk: d.lk && typeof d.lk === 'object' ? d.lk : {} };
      // same player reconnected on a new socket: drop the old, frozen one so nobody sees a ghost
      if (ws.last.sid) { ws.sid = ws.last.sid; for (const c of wss.clients) if (c !== ws && c.sid === ws.sid) { try { c.terminate(); } catch {} } }
      broadcast(ws.last, ws);
      return;
    }
    if (d.t === 'ev') {                              // duel hits, ore claims: relayed to one player (to) or everyone
      ws.evTok = Math.min(30, ws.evTok + (now - ws.evAt) / 1000 * 25); ws.evAt = now;   // ~25 events/s with bursts
      if (ws.evTok < 1) return; ws.evTok -= 1;
      const e = d.e && typeof d.e === 'object' && !Array.isArray(d.e) ? d.e : null; if (!e) return;
      const safe = { k: String(e.k || '').slice(0, 8), fn: clean(e.fn).slice(0, 16) };
      if (typeof e.key === 'string') safe.key = e.key.slice(0, 60);
      if (typeof e.d === 'number' && isFinite(e.d)) safe.d = e.d;
      if (e.id != null) safe.id = String(e.id).slice(0, 40);
      if (e.g === 'valley' || e.g === 'cave') safe.g = e.g;
      if (Array.isArray(e.s)) safe.s = e.s.slice(0, 60);
      if (Array.isArray(e.h)) safe.h = e.h.slice(0, 24);
      const out = JSON.stringify({ t: 'ev', from: ws.id, e: safe });
      if (out.length > 7800) return;
      if (d.to) { for (const c of wss.clients) if (c.id === d.to && c.readyState === 1) c.send(out); }
      else for (const c of wss.clients) if (c !== ws && c.readyState === 1) c.send(out);
      return;
    }
    // chat message
    if (now - ws.lastChat < 1000) return; ws.lastChat = now;
    const x = clean(d.x); if (!x) return;
    const n = clean(d.n).slice(0, 16) || 'Player';
    const k = ['find', 'me'].includes(d.k) ? d.k : '';
    const lv = Math.max(1, Math.min(999, d.lv | 0));
    broadcast({ n, x, k, lv }, ws);
  });
  ws.on('close', () => { broadcast({ t: 'left', id: ws.id }); sendOnline(); });
  ws.on('error', () => {});
});

server.listen(PORT, () => console.log('Anvilheart server on port ' + PORT));
