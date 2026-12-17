// Wisp - Stay Unseen: the game-room Worker.
// Each game room is one Durable Object (class Room) that holds the room's WebSockets,
// runs the game clock and saves its state. The Pages site (functions/) forwards requests here.
// POV clips and SOS recordings are kept in the room's own storage (SQLite), split into 1 MB parts.
import { DurableObject } from 'cloudflare:workers';
import * as G from './game.js';

const RETAIN_MS = 30 * 864e5;        // SOS recordings and clips are deleted after 30 days
const EMPTY_ROOM_MS = 2 * 3600e3;    // a room nobody is connected to is forgotten after 2 hours
const MB = 1024 * 1024;
const PART = MB;                     // stored values are capped at 2 MB, so files are split into parts
const LIMIT = { pov: 8 * MB, sos: 32 * MB };
const ROOM_QUOTA = 400 * MB;         // the free plan has 5 GB for the whole account

const hex = n => [...crypto.getRandomValues(new Uint8Array(n))].map(b => b.toString(16).padStart(2, '0')).join('');
const randomInt = (lo, hi) => lo + (crypto.getRandomValues(new Uint32Array(1))[0] % (hi - lo));
const json = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

// Nothing is served from this Worker's own URL; the Pages site reaches the rooms through its binding.
export default { fetch: () => new Response('Wisp rooms. Open the pages.dev site to play.', { status: 404 }) };

function b64bytes(s) { const bin = atob(s); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; }

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.R = G.makeRules(Math.max(0.001, +env.TIME_SCALE || 1));
    this.frames = new Map(); // latest SOS camera frame per live token, for the emergency contacts' page
    this.ticks = 0;
    this.io = {
      now: () => Date.now(),
      hex,
      randomInt,
      send: (pid, msg) => { const s = JSON.stringify(msg); for (const ws of this.socketsOf(pid)) try { ws.send(s); } catch (e) {} },
      isOnline: pid => this.socketsOf(pid).length > 0,
      sosMedia: (token, kind, data, t) => {
        if (kind === 'frame') this.frames.set(token, data);
        const bytes = b64bytes(data);
        if (this.used() + bytes.length <= ROOM_QUOTA) this.putFile(`sos/${token}/${t}-${kind}.${kind === 'frame' ? 'jpg' : 'bin'}`, bytes, kind === 'frame' ? 'image/jpeg' : 'application/octet-stream');
      },
    };
    ctx.blockConcurrencyWhile(async () => {
      ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS files (key TEXT PRIMARY KEY, size INTEGER, type TEXT)');
      ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS parts (key TEXT, n INTEGER, data BLOB, PRIMARY KEY (key, n))');
      this.r = (await ctx.storage.get('room')) || null;
      this.media = (await ctx.storage.get('media')) || []; // [{ prefix, at }] stored objects to delete after 30 days
    });
  }

  socketsOf(pid) {
    return this.ctx.getWebSockets().filter(ws => ws.readyState === 1 && (ws.deserializeAttachment() || {}).pid === pid);
  }
  tvs() { return this.ctx.getWebSockets().filter(ws => ws.readyState === 1 && (ws.deserializeAttachment() || {}).tv); }
  /** Send everyone their own view of the room, and the TV screens theirs. */
  push() {
    const r = this.r; if (!r) return;
    G.broadcast(r, this.io, this.R);
    const tvs = this.tvs(); if (!tvs.length) return;
    const s = JSON.stringify(G.tvView(r, this.io, this.R));
    for (const ws of tvs) try { ws.send(s); } catch (e) {}
  }
  anyoneOnline() { return this.ctx.getWebSockets().some(ws => ws.readyState === 1 && (ws.deserializeAttachment() || {}).pid); }

  used() { return this.ctx.storage.sql.exec('SELECT COALESCE(SUM(size), 0) AS s FROM files').one().s; }
  putFile(key, bytes, type) {
    const sql = this.ctx.storage.sql;
    sql.exec('DELETE FROM parts WHERE key = ?', key);
    for (let i = 0, n = 0; i < bytes.length; i += PART, n++) sql.exec('INSERT INTO parts VALUES (?, ?, ?)', key, n, bytes.slice(i, i + PART).buffer);
    sql.exec('INSERT OR REPLACE INTO files VALUES (?, ?, ?)', key, bytes.length, type);
  }
  /** Bytes start..end (inclusive) of a stored file. */
  readFile(key, start, end) {
    const rows = this.ctx.storage.sql.exec('SELECT n, data FROM parts WHERE key = ? AND n BETWEEN ? AND ? ORDER BY n', key, Math.floor(start / PART), Math.floor(end / PART)).toArray();
    const out = new Uint8Array(end - start + 1);
    for (const { n, data } of rows) {
      const buf = new Uint8Array(data), from = n * PART;
      const a = Math.max(start, from), b = Math.min(end, from + buf.length - 1);
      if (b >= a) out.set(buf.subarray(a - from, b - from + 1), a - start);
    }
    return out;
  }
  deletePrefix(prefix) {
    const like = prefix.replace(/[\\%_]/g, c => '\\' + c) + '%';
    this.ctx.storage.sql.exec("DELETE FROM parts WHERE key LIKE ? ESCAPE '\\'", like);
    this.ctx.storage.sql.exec("DELETE FROM files WHERE key LIKE ? ESCAPE '\\'", like);
  }

  async save() { if (this.r) await this.ctx.storage.put('room', this.r); }
  async remember(prefix) {
    if (this.media.some(m => m.prefix === prefix)) return;
    this.media.push({ prefix, at: Date.now() });
    await this.ctx.storage.put('media', this.media);
    await this.schedule();
  }

  /** Next wake-up: every second during a game, otherwise for housekeeping. */
  async schedule() {
    const t = Date.now();
    if (this.r && this.r.state === 'play') return this.ctx.storage.setAlarm(t + 1000);
    if (this.r && this.r.brief) return this.ctx.storage.setAlarm(Math.max(t + 50, this.r.brief.until));
    const due = [];
    if (this.r && this.r.emptySince) due.push(this.r.emptySince + EMPTY_ROOM_MS);
    for (const m of this.media) due.push(m.at + RETAIN_MS);
    if (due.length) await this.ctx.storage.setAlarm(Math.max(t + 1000, Math.min(...due)));
    else await this.ctx.storage.deleteAlarm();
  }

  /** Reserve this room for a new game. False if the code is already in use. */
  async claim(code) {
    if (this.r && this.r.host) return false;
    this.r = G.newRoom(code, Date.now());
    this.r.emptySince = Date.now();
    await this.save(); await this.schedule();
    return true;
  }

  async fetch(req) {
    const url = new URL(req.url), path = url.pathname;
    if (path === '/ws') {
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1]);
      pair[1].serializeAttachment({ pid: null, code: url.searchParams.get('room') });
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    if (path === '/claim') return json(200, { ok: await this.claim(url.searchParams.get('room')) });
    const r = this.r;
    if (path === '/api/reel') return json(200, { clips: r ? G.reel(r, url.searchParams.get('game') || '') : [] });
    if (path.startsWith('/api/live/')) {
      const [token, sub] = path.slice(10).split('/');
      const info = r && G.liveInfo(r, this.io, token, this.frames.has(token));
      if (!info) return json(404, { error: 'This live link has expired.' });
      if (sub === 'frame.jpg') {
        const f = this.frames.get(token);
        return f ? new Response(b64bytes(f), { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' } }) : new Response(null, { status: 404 });
      }
      return json(200, info);
    }
    if (path === '/api/upload' && req.method === 'POST') {
      if (!r) return json(403, { error: 'not in room' });
      const plan = G.planUpload(r, this.io, url.searchParams, req.headers.get('Content-Type'));
      if (plan.error) return json(plan.status, { error: plan.error });
      const limit = LIMIT[plan.key.startsWith('sos/') ? 'sos' : 'pov'];
      if ((+req.headers.get('Content-Length') || 0) > limit) return json(413, { error: 'too large' });
      const bytes = new Uint8Array(await req.arrayBuffer());
      if (bytes.length > limit) return json(413, { error: 'too large' });
      if (this.used() + bytes.length > ROOM_QUOTA) return json(507, { error: 'This room’s storage is full.' });
      this.putFile(plan.key, bytes, req.headers.get('Content-Type') || 'video/webm');
      if (plan.clip) {
        const { gid, ...clip } = plan.clip;
        (r.clips[gid] = r.clips[gid] || []).push(clip);
        await this.save();
        await this.remember(`pov/${r.code}/${gid}/`);
      }
      return json(200, { ok: true });
    }
    if (path.startsWith('/media/')) return this.serveMedia(req, path);
    return new Response('Not found', { status: 404 });
  }

  /** POV clips for the highlight reel, with byte ranges so videos can seek (Safari needs this). */
  serveMedia(req, path) {
    const [, , code, gid, file] = path.split('/');
    if (!/^[a-f0-9]+$/.test(gid || '') || !/^[a-f0-9]+\.(webm|mp4)$/.test(file || '')) return new Response('Not found', { status: 404 });
    const key = `pov/${code}/${gid}/${file}`;
    const f = this.ctx.storage.sql.exec('SELECT size, type FROM files WHERE key = ?', key).toArray()[0];
    if (!f) return new Response('Not found', { status: 404 });
    const size = f.size;
    const base = { 'Content-Type': f.type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' };
    const m = /bytes=(\d*)-(\d*)/.exec(req.headers.get('Range') || '');
    if (m && (m[1] || m[2])) {
      let start = m[1] ? +m[1] : 0, end = m[2] ? +m[2] : size - 1;
      if (!m[1]) { start = Math.max(0, size - +m[2]); end = size - 1; }
      if (start >= size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
      end = Math.min(end, size - 1);
      return new Response(this.readFile(key, start, end), { status: 206, headers: { ...base, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1) } });
    }
    return new Response(this.readFile(key, 0, size - 1), { headers: { ...base, 'Content-Length': String(size) } });
  }

  async webSocketMessage(ws, data) {
    if (typeof data !== 'string') return;
    let msg; try { msg = JSON.parse(data); } catch (e) { return; }
    const att = ws.deserializeAttachment() || {};
    if (att.tv) return; // TV screens only watch
    // A join to a code nobody created gets a throwaway room that is never saved.
    const r = this.r || G.newRoom(att.code || '????', Date.now());
    const conn = { pid: att.pid, reply: m => { try { ws.send(JSON.stringify(m)); } catch (e) {} } };
    let res;
    try { res = G.handle(r, this.io, this.R, conn, msg); } catch (e) { console.error(e); return; }
    if (res.joined) {
      this.r = r;
      // One connection per player: a reconnecting phone replaces its old socket.
      for (const old of this.socketsOf(res.joined)) if (old !== ws) try { old.close(4000, 'replaced'); } catch (e) {}
      ws.serializeAttachment({ pid: res.joined, code: r.code });
    }
    if (res.left) ws.serializeAttachment({ pid: null, code: r.code });
    if (res.tv) { ws.serializeAttachment({ tv: true, code: r.code }); conn.reply(G.tvView(r, this.io, this.R)); }
    if (res.tvReset) for (const old of this.tvs()) try { old.close(4001, 'unlinked'); } catch (e) {}
    if (msg.t === 'sos' && r.sos) await this.remember(`sos/${r.sos.token}/`);
    if (res.changed) await this.save();
    if (res.started || res.joined) await this.schedule();
    if (res.broadcast) this.push();
  }

  async webSocketClose(ws, code) {
    try { ws.close(code === 1005 || code === 1006 ? 1000 : code, 'bye'); } catch (e) {}
    await this.dropped();
  }
  async webSocketError() { await this.dropped(); }

  async dropped() {
    const r = this.r; if (!r || !r.host) return;
    if (!this.anyoneOnline()) { r.emptySince = Date.now(); await this.save(); await this.schedule(); }
    this.push();
  }

  async alarm() {
    const r = this.r, t = Date.now();
    if (r && (r.state === 'play' || r.brief)) {
      const wasBrief = !!r.brief;
      G.tick(r, this.io, this.R);
      this.push();
      if (++this.ticks % 10 === 0 || r.state !== 'play' || wasBrief) await this.save();
      return this.schedule();
    }
    // Housekeeping: forget empty rooms; delete stored media after 30 days.
    if (r && r.emptySince && t - r.emptySince >= EMPTY_ROOM_MS && !this.anyoneOnline()) {
      this.r = null; await this.ctx.storage.delete('room');
      for (const ws of this.tvs()) try { ws.close(4002, 'room closed'); } catch (e) {}
    }
    const due = this.media.filter(m => t - m.at >= RETAIN_MS);
    for (const m of due) this.deletePrefix(m.prefix);
    if (due.length) {
      this.media = this.media.filter(m => !due.includes(m));
      await this.ctx.storage.put('media', this.media);
      if (this.r) { // forget clip lists and live links whose media is gone
        for (const gid of Object.keys(this.r.clips)) if (due.some(m => m.prefix === `pov/${this.r.code}/${gid}/`)) delete this.r.clips[gid];
        for (const tk of Object.keys(this.r.live)) if (t - this.r.live[tk].created >= RETAIN_MS) delete this.r.live[tk];
        await this.save();
      }
    }
    if (!this.r && !this.media.length) { await this.ctx.storage.deleteAll(); return; }
    await this.schedule();
  }
}

