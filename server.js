#!/usr/bin/env node
/*
 * LudoLive – serveur de salle
 * ---------------------------------------------------------------
 * Aucune dépendance : il suffit de Node.js 18 ou plus récent.
 *   node server.js            (port 3000)
 *   node server.js 8080       (autre port)
 *   PUBLIC_URL=https://jeux.mon-site.fr node server.js
 *
 * Il sert LudoLive.html (placé dans le même dossier) et relaie les
 * messages entre la console animateur et les téléphones des joueurs
 * (WebSocket sur /ws). Il ne stocke rien sur disque : la partie vit
 * dans la console animateur. Une salle reste ouverte 30 minutes après
 * la déconnexion de l'animateur, pour lui laisser le temps de revenir.
 *
 * Protocole (JSON) :
 *   animateur → serveur : {t:'create', code?}  {t:'all', data}  {t:'to', pid, data}  {t:'tv', data}
 *   serveur → animateur : {t:'room', code, joinUrl, tvUrl}  {t:'joined', pid, name, team}
 *                         {t:'left', pid}  {t:'msg', pid, data}  {t:'screens', n}
 *   grand écran → serveur : {t:'watch', code}      serveur → grand écran : {t:'tv', data}
 *   télécommande → serveur : {t:'remote', code, key}  {t:'rc', data}   animateur → serveur : {t:'rs', data}
 *   serveur → télécommande : {t:'rok'}  {t:'rs', data}  {t:'hostgone'}   serveur → animateur : {t:'remotes', n}  {t:'rc', data}
 *   joueur → serveur    : {t:'join', code, pid, name, team}  {t:'up', data}
 *   serveur → joueur    : {t:'ok', pid}  {t:'data', data}  {t:'error', reason}
 *                         {t:'hostgone'}  {t:'hostback'}
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');

const PORT = Number(process.env.PORT) || Number(process.argv[2]) || 3000;
const HTML_FILE = path.join(__dirname, 'LudoLive.html');
const MAX_FRAME = 1024 * 1024;          // 1 Mo par message
const MAX_PLAYERS = 300;                // par salle
const ROOM_GRACE_MS = 30 * 60 * 1000;   // salle gardée 30 min sans animateur

function lanAddress() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) if (i.family === 'IPv4' && !i.internal) return i.address;
  }
  return 'localhost';
}
const PUBLIC_URL = (process.env.PUBLIC_URL || ('http://' + lanAddress() + ':' + PORT)).replace(/\/$/, '');

/* ---------------- HTTP : sert l'application ---------------- */
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://local');
  if (url.pathname === '/' || url.pathname === '/index.html' || url.pathname === '/LudoLive.html') {
    fs.readFile(HTML_FILE, 'utf8', (err, txt) => {
      if (err) { res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('LudoLive.html introuvable à côté de server.js'); return; }
      const cfg = JSON.stringify({ publicUrl: PUBLIC_URL });
      txt = txt.replace('window.LUDO_SERVER = null;', 'window.LUDO_SERVER = ' + cfg + ';');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(txt);
    });
    return;
  }
  if (url.pathname.startsWith('/packs/')) {
    const rel = decodeURIComponent(url.pathname.slice(7));
    const base = path.join(__dirname, 'packs'), file = path.join(base, rel);
    if (!file.startsWith(base + path.sep) || rel.includes('..')) { res.writeHead(403); res.end(); return; }
    const types = { '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Introuvable'); return; }
      res.writeHead(200, { 'Content-Type': types[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'public, max-age=86400' });
      res.end(buf);
    });
    return;
  }
  if (url.pathname === '/health') { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('ok'); return; }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Introuvable');
});

/* ---------------- WebSocket minimal (RFC 6455) ---------------- */
class Conn {
  constructor(socket) {
    this.s = socket; this.buf = Buffer.alloc(0); this.frag = []; this.alive = true; this.dead = false;
    this.onmsg = () => {}; this.onclose = () => {};
    socket.setNoDelay(true);
    socket.on('data', d => this.data(d));
    socket.on('close', () => this.end());
    socket.on('error', () => this.end());
  }
  data(d) {
    this.buf = Buffer.concat([this.buf, d]);
    while (this.buf.length >= 2) {
      const b0 = this.buf[0], b1 = this.buf[1];
      const fin = (b0 & 0x80) !== 0, op = b0 & 0x0f, masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f, off = 2;
      if (len === 126) { if (this.buf.length < 4) return; len = this.buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (this.buf.length < 10) return; if (this.buf.readUInt32BE(2) !== 0) return this.close(); len = this.buf.readUInt32BE(6); off = 10; }
      if (len > MAX_FRAME) return this.close();
      const mlen = masked ? 4 : 0;
      if (this.buf.length < off + mlen + len) return;
      let payload = Buffer.from(this.buf.subarray(off + mlen, off + mlen + len));
      if (masked) { const m = this.buf.subarray(off, off + 4); for (let i = 0; i < payload.length; i++) payload[i] ^= m[i & 3]; }
      this.buf = this.buf.subarray(off + mlen + len);
      if (op === 0x8) return this.close();
      if (op === 0x9) { this.frame(0xA, payload); continue; }
      if (op === 0xA) { this.alive = true; continue; }
      if (op === 0x1 || op === 0x0) {
        this.frag.push(payload);
        if (this.frag.reduce((n, b) => n + b.length, 0) > MAX_FRAME) return this.close();
        if (fin) {
          const txt = Buffer.concat(this.frag).toString('utf8'); this.frag = [];
          let msg; try { msg = JSON.parse(txt); } catch (e) { continue; }
          try { this.onmsg(msg); } catch (e) { console.error(e); }
        }
      }
    }
  }
  frame(op, payload) {
    if (this.dead || this.s.destroyed) return;
    const len = payload.length; let h;
    if (len < 126) h = Buffer.from([0x80 | op, len]);
    else if (len < 65536) { h = Buffer.alloc(4); h[0] = 0x80 | op; h[1] = 126; h.writeUInt16BE(len, 2); }
    else { h = Buffer.alloc(10); h[0] = 0x80 | op; h[1] = 127; h.writeUInt32BE(0, 2); h.writeUInt32BE(len, 6); }
    this.s.write(Buffer.concat([h, payload]));
  }
  send(obj) { this.frame(0x1, Buffer.from(JSON.stringify(obj))); }
  close() { try { this.frame(0x8, Buffer.alloc(0)); } catch (e) {} try { this.s.end(); } catch (e) {} this.end(); }
  end() { if (this.dead) return; this.dead = true; try { this.s.destroy(); } catch (e) {} this.onclose(); }
}

const conns = new Set();
server.on('upgrade', (req, socket) => {
  const url = new URL(req.url, 'http://local');
  const key = req.headers['sec-websocket-key'];
  if (url.pathname !== '/ws' || !key) { socket.destroy(); return; }
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
  const c = new Conn(socket);
  conns.add(c);
  attach(c);
});
// Battement de cœur : coupe les connexions mortes (téléphone en veille, Wi-Fi perdu)
setInterval(() => {
  for (const c of conns) {
    if (c.dead) { conns.delete(c); continue; }
    if (!c.alive) { c.close(); conns.delete(c); continue; }
    c.alive = false; c.frame(0x9, Buffer.alloc(0));
  }
}, 25000);

/* ---------------- Salles ---------------- */
const rooms = new Map(); // code -> { code, host, players: Map(pid -> {conn, name, team}), timer }
const live = c => c && !c.dead;
function newCode() { let c; do { c = String(crypto.randomInt(1000, 10000)); } while (rooms.has(c)); return c; }
const str = (v, n) => String(v == null ? '' : v).slice(0, n);

function attach(c) {
  c.role = null;
  c.onmsg = m => {
    if (!m || typeof m !== 'object') return;
    switch (m.t) {
      case 'create': {
        let code = typeof m.code === 'string' && rooms.has(m.code) ? m.code : null;
        let room;
        if (code) {
          room = rooms.get(code);
          if (live(room.host) && room.host !== c) { room.host.onclose = () => {}; room.host.close(); }
          clearTimeout(room.timer); room.host = c;
        } else {
          code = newCode(); room = { code, host: c, players: new Map(), screens: new Set(), remotes: new Set(), djs: new Set(), dj: { open: true }, rkey: crypto.randomBytes(5).toString('hex'), timer: null }; rooms.set(code, room);
        }
        c.role = 'host'; c.room = room;
        c.send({ t: 'room', code, joinUrl: PUBLIC_URL + '/?salle=' + code + '#joueur', tvUrl: PUBLIC_URL + '/?salle=' + code + '#projection', remoteUrl: PUBLIC_URL + '/?salle=' + code + '&cle=' + room.rkey + '#telecommande', djUrl: PUBLIC_URL + '/?salle=' + code + '#musique' });
        c.send({ t: 'screens', n: room.screens.size });
        c.send({ t: 'remotes', n: room.remotes.size });
        for (const r of room.remotes) if (live(r)) r.send({ t: 'hostback' });
        for (const [pid, p] of room.players) if (live(p.conn)) { c.send({ t: 'joined', pid, name: p.name, team: p.team }); p.conn.send({ t: 'hostback' }); }
        console.log('[salle ' + code + '] animateur connecté');
        break;
      }
      case 'join': {
        const room = rooms.get(str(m.code, 8));
        if (!room) { c.send({ t: 'error', reason: 'salle' }); return; }
        const pid = str(m.pid, 48) || crypto.randomUUID();
        const old = room.players.get(pid);
        if (!old && room.players.size >= MAX_PLAYERS) { c.send({ t: 'error', reason: 'pleine' }); return; }
        if (old && live(old.conn) && old.conn !== c) { old.conn.onclose = () => {}; old.conn.close(); }
        const p = { conn: c, name: str(m.name, 24) || 'Joueur', team: m.team ? str(m.team, 48) : null };
        room.players.set(pid, p);
        c.role = 'player'; c.room = room; c.pid = pid;
        c.send({ t: 'ok', pid });
        if (live(room.host)) room.host.send({ t: 'joined', pid, name: p.name, team: p.team }); else c.send({ t: 'hostgone' });
        break;
      }
      case 'watch': {
        const room = rooms.get(str(m.code, 8));
        if (!room) { c.send({ t: 'error', reason: 'salle' }); return; }
        c.role = 'screen'; c.room = room; room.screens.add(c);
        c.send({ t: 'watching' });
        if (live(room.host)) room.host.send({ t: 'screens', n: room.screens.size });
        break;
      }
      case 'remote': {
        const room = rooms.get(str(m.code, 8));
        if (!room || str(m.key, 32) !== room.rkey) { c.send({ t: 'error', reason: room ? 'cle' : 'salle' }); return; }
        c.role = 'remote'; c.room = room; room.remotes.add(c);
        c.send({ t: 'rok' });
        if (live(room.host)) room.host.send({ t: 'remotes', n: room.remotes.size }); else c.send({ t: 'hostgone' });
        break;
      }
      case 'djhello': {
        const room = rooms.get(str(m.code, 8));
        if (!room) { c.send({ t: 'error', reason: 'salle' }); return; }
        c.role = 'dj'; c.room = room; if (!room.djs) room.djs = new Set(); room.djs.add(c);
        c.send({ t: 'djok', open: !!(room.dj && room.dj.open) && live(room.host) });
        break;
      }
      case 'djreq': {
        if (c.role !== 'dj') return;
        const room = c.room, now = Date.now();
        if (!(room.dj && room.dj.open) || !live(room.host)) { c.send({ t: 'djstate', open: false }); return; }
        c.djT = (c.djT || []).filter(x => now - x < 60000);
        if (c.djT.length >= 6 || (c.djT.length && now - c.djT[c.djT.length - 1] < 4000)) { c.send({ t: 'djslow' }); return; }
        const title = str(m.title, 80); if (!title) return;
        c.djT.push(now);
        room.host.send({ t: 'djreq', data: { title, artist: str(m.artist, 60), from: str(m.from, 24) } });
        c.send({ t: 'djthanks' });
        break;
      }
      case 'djcfg':
        if (c.role === 'host') { c.room.dj = { open: !!m.open }; for (const d of (c.room.djs || [])) if (live(d)) d.send({ t: 'djstate', open: !!m.open }); }
        break;
      case 'rc':
        if (c.role === 'remote' && live(c.room.host)) c.room.host.send({ t: 'rc', data: m.data });
        break;
      case 'rs':
        if (c.role === 'host') for (const r of c.room.remotes) if (live(r)) r.send({ t: 'rs', data: m.data });
        break;
      case 'tv':
        if (c.role === 'host') for (const sc of c.room.screens) if (live(sc)) sc.send({ t: 'tv', data: m.data });
        break;
      case 'up':
        if (c.role === 'player' && live(c.room.host)) c.room.host.send({ t: 'msg', pid: c.pid, data: m.data });
        break;
      case 'all':
        if (c.role === 'host') for (const p of c.room.players.values()) if (live(p.conn)) p.conn.send({ t: 'data', data: m.data });
        break;
      case 'to':
        if (c.role === 'host') { const p = c.room.players.get(str(m.pid, 48)); if (p && live(p.conn)) p.conn.send({ t: 'data', data: m.data }); }
        break;
      case 'ping':
        c.send({ t: 'pong' });
        break;
    }
  };
  c.onclose = () => {
    conns.delete(c);
    const room = c.room; if (!room) return;
    if (c.role === 'host' && room.host === c) {
      room.host = null;
      for (const p of room.players.values()) if (live(p.conn)) p.conn.send({ t: 'hostgone' });
      for (const r of room.remotes) if (live(r)) r.send({ t: 'hostgone' });
      room.timer = setTimeout(() => { rooms.delete(room.code); console.log('[salle ' + room.code + '] fermée'); }, ROOM_GRACE_MS);
      console.log('[salle ' + room.code + '] animateur déconnecté');
    }
    if (c.role === 'dj' && room.djs) room.djs.delete(c);
    if (c.role === 'remote') { room.remotes.delete(c); if (live(room.host)) room.host.send({ t: 'remotes', n: room.remotes.size }); }
    if (c.role === 'screen') { room.screens.delete(c); if (live(room.host)) room.host.send({ t: 'screens', n: room.screens.size }); }
    if (c.role === 'player') {
      const p = room.players.get(c.pid);
      if (p && p.conn === c) { p.conn = null; if (live(room.host)) room.host.send({ t: 'left', pid: c.pid }); }
    }
  };
}

server.listen(PORT, () => {
  console.log('LudoLive est prêt.');
  console.log('  Console animateur : http://localhost:' + PORT);
  console.log('  Adresse pour les téléphones (même Wi-Fi) : ' + PUBLIC_URL);
});
