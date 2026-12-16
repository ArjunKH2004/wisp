// Wisp - Stay Unseen on Cloudflare.
// The Worker serves the web app and routes requests; each game room is one Durable Object
// (class Room) that holds the room's WebSockets, runs the game clock and saves its state.
// Clips and SOS recordings go to the optional R2 bucket bound as MEDIA.
import { DurableObject } from 'cloudflare:workers';
import * as G from './game.js';

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const RETAIN_MS = 30 * 864e5;        // SOS recordings and clips are deleted after 30 days
const EMPTY_ROOM_MS = 2 * 3600e3;    // a room nobody is connected to is forgotten after 2 hours
const UPLOAD_LIMIT = 80 * 1024 * 1024;

const hex = n => [...crypto.getRandomValues(new Uint8Array(n))].map(b => b.toString(16).padStart(2, '0')).join('');
const randomInt = (lo, hi) => lo + (crypto.getRandomValues(new Uint32Array(1))[0] % (hi - lo));
const randomCode = () => Array.from({ length: 4 }, () => CODE_CHARS[randomInt(0, CODE_CHARS.length)]).join('');
const cleanCode = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
const json = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const room = (env, code) => env.ROOMS.get(env.ROOMS.idFromName(code));

export default {
  async fetch(req, env) {
    const url = new URL(req.url), path = url.pathname;

    if (path === '/ws') {
      if (req.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
      let code = cleanCode(url.searchParams.get('room'));
      if (url.searchParams.get('room') === 'new') { // reserve a fresh code for a new room
        code = '';
        for (let i = 0; i < 10 && !code; i++) { const c = randomCode(); if (await room(env, c).claim(c)) code = c; }
        if (!code) return new Response('Could not create a room', { status: 503 });
      }
      if (code.length !== 4) return new Response('Bad room code', { status: 400 });
      url.searchParams.set('room', code);
      return room(env, code).fetch(new Request(url, req));
    }
    if (path === '/api/upload' || path === '/api/reel') {
      const code = cleanCode(url.searchParams.get('room'));
      if (code.length !== 4) return json(400, { error: 'bad room' });
      return room(env, code).fetch(req);
    }
    if (path.startsWith('/api/live/')) {
      const code = cleanCode(path.slice(10, 14));
      if (code.length !== 4) return json(404, { error: 'This live link has expired.' });
      return room(env, code).fetch(req);
    }
    if (path.startsWith('/media/')) return serveMedia(req, env, path);
    if (path.startsWith('/live/')) {
      const page = await env.ASSETS.fetch(new Request(new URL('/live', url), req));
      return new Response(page.body, { status: page.status, headers: { ...Object.fromEntries(page.headers), 'Cache-Control': 'no-store' } });
    }
    if (path === '/health') return json(200, { ok: true, clips: !!env.MEDIA });
    return env.ASSETS.fetch(req);
  },
};

/** POV clips from R2, with byte ranges so videos can seek (Safari needs this). */
async function serveMedia(req, env, path) {
  const [, , code, gid, file] = path.split('/');
  if (!env.MEDIA || !/^[A-Z0-9]{4}$/.test(code || '') || !/^[a-f0-9]+$/.test(gid || '') || !/^[a-f0-9]+\.(webm|mp4)$/.test(file || '')) return new Response('Not found', { status: 404 });
  const key = `pov/${code}/${gid}/${file}`;
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.get('Range') || '');
  const head = await env.MEDIA.head(key);
  if (!head) return new Response('Not found', { status: 404 });
  const size = head.size, type = file.endsWith('.mp4') ? 'video/mp4' : 'video/webm';
  const base = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' };
  if (m) {
    let start = m[1] ? +m[1] : 0, end = m[2] ? +m[2] : size - 1;
    if (!m[1] && m[2]) { start = Math.max(0, size - +m[2]); end = size - 1; }
    if (start >= size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    end = Math.min(end, size - 1);
    const obj = await env.MEDIA.get(key, { range: { offset: start, length: end - start + 1 } });
    return new Response(obj.body, { status: 206, headers: { ...base, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1) } });
  }
  const obj = await env.MEDIA.get(key);
  return new Response(obj.body, { headers: { ...base, 'Content-Length': String(size) } });
}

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
        if (this.env.MEDIA) this.ctx.waitUntil(this.env.MEDIA.put(`sos/${token}/${t}-${kind}.${kind === 'frame' ? 'jpg' : 'bin'}`, b64bytes(data)).catch(() => {}));
      },
    };
    ctx.blockConcurrencyWhile(async () => {
      this.r = (await ctx.storage.get('room')) || null;
      this.media = (await ctx.storage.get('media')) || []; // [{ prefix, at }] stored objects to delete after 30 days
    });
  }

  socketsOf(pid) {
    return this.ctx.getWebSockets().filter(ws => ws.readyState === 1 && (ws.deserializeAttachment() || {}).pid === pid);
  }
  anyoneOnline() { return this.ctx.getWebSockets().some(ws => ws.readyState === 1 && (ws.deserializeAttachment() || {}).pid); }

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
      if (!this.env.MEDIA) return json(503, { error: 'Clip storage is turned off on this server.' });
      const plan = G.planUpload(r, this.io, url.searchParams, req.headers.get('Content-Type'));
      if (plan.error) return json(plan.status, { error: plan.error });
      const len = +req.headers.get('Content-Length') || 0;
      if (len > UPLOAD_LIMIT) return json(413, { error: 'too large' });
      const body = len ? req.body : await req.arrayBuffer(); // R2 needs a known length
      await this.env.MEDIA.put(plan.key, body, { httpMetadata: { contentType: req.headers.get('Content-Type') || 'video/webm' } });
      if (plan.clip) {
        const { gid, ...clip } = plan.clip;
        (r.clips[gid] = r.clips[gid] || []).push(clip);
        await this.save();
        await this.remember(`pov/${r.code}/${gid}/`);
      }
      return json(200, { ok: true });
    }
    return new Response('Not found', { status: 404 });
  }

  async webSocketMessage(ws, data) {
    if (typeof data !== 'string') return;
    let msg; try { msg = JSON.parse(data); } catch (e) { return; }
    const att = ws.deserializeAttachment() || {};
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
    if (msg.t === 'sos' && r.sos && this.env.MEDIA) await this.remember(`sos/${r.sos.token}/`);
    if (res.changed) await this.save();
    if (res.started || res.joined) await this.schedule();
    if (res.broadcast) G.broadcast(r, this.io, this.R);
  }

  async webSocketClose(ws, code) {
    try { ws.close(code === 1005 || code === 1006 ? 1000 : code, 'bye'); } catch (e) {}
    await this.dropped();
  }
  async webSocketError() { await this.dropped(); }

  async dropped() {
    const r = this.r; if (!r || !r.host) return;
    if (!this.anyoneOnline()) { r.emptySince = Date.now(); await this.save(); await this.schedule(); }
    G.broadcast(r, this.io, this.R);
  }

  async alarm() {
    const r = this.r, t = Date.now();
    if (r && r.state === 'play') {
      G.tick(r, this.io, this.R);
      G.broadcast(r, this.io, this.R);
      if (++this.ticks % 10 === 0 || r.state !== 'play') await this.save();
      return this.schedule();
    }
    // Housekeeping: forget empty rooms; delete stored media after 30 days.
    if (r && r.emptySince && t - r.emptySince >= EMPTY_ROOM_MS && !this.anyoneOnline()) {
      this.r = null; await this.ctx.storage.delete('room');
    }
    const due = this.media.filter(m => t - m.at >= RETAIN_MS);
    if (due.length && this.env.MEDIA) {
      for (const m of due) {
        let cursor;
        do {
          const list = await this.env.MEDIA.list({ prefix: m.prefix, cursor });
          if (list.objects.length) await this.env.MEDIA.delete(list.objects.map(o => o.key));
          cursor = list.truncated ? list.cursor : undefined;
        } while (cursor);
      }
    }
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
