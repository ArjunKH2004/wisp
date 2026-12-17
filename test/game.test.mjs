// Fast tests for the game rules in src/game.js (no browser, no Wrangler): node --test test/
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as G from '../src/game.js';

// A room with a host and three players, all standing about 10 m apart, with a fake clock and outbox.
function setup({ players = 4 } = {}) {
  const box = [];
  const io = {
    t: 1e12, now() { return this.t; }, hex: n => crypto.randomBytes(n).toString('hex'),
    randomInt: (a, b) => a + crypto.randomInt(b - a), send: (pid, m) => box.push([pid, m]), isOnline: () => true,
  };
  const R = G.makeRules(1), r = G.newRoom('ABCD', io.now());
  const ids = [];
  for (let i = 0; i < players; i++) {
    const pid = crypto.randomBytes(16).toString('hex');
    G.handle(r, io, R, { reply: () => {} }, { t: i ? 'join' : 'create', name: 'P' + i, pid });
    ids.push(pid);
  }
  const as = pid => ({ pid, reply: m => box.push([pid, m]) });
  const say = (pid, msg) => G.handle(r, io, R, as(pid), msg);
  const loc = (pid, lat, lng = 76, acc = 5) => say(pid, { t: 'loc', lat, lng, acc });
  ids.forEach((id, i) => loc(id, 10 + i * 1e-4));
  const run = ms => { for (let s = 0; s < ms; s += 1000) { io.t += 1000; for (const id of ids) r.players[id] && (r.players[id].lastSeen = io.t); G.tick(r, io, R); } };
  const sent = (pid, type) => box.filter(([p, m]) => p === pid && m.t === type).map(([, m]) => m);
  return { r, io, R, ids, say, loc, run, box, sent, host: ids[0] };
}
function started(opts) {
  const k = setup(opts);
  k.say(k.host, { t: 'start' });
  k.run(k.R.briefing + 1000);
  return k;
}
const role = (k, rl) => k.ids.filter(id => k.r.players[id].role === rl);

test('players never see each other’s secret ids', () => {
  const k = setup();
  const v = G.view(k.r, k.io, k.R, k.r.players[k.ids[1]]);
  const json = JSON.stringify(v);
  for (const id of k.ids) assert.ok(!json.includes(id), 'secret id leaked in view');
  assert.equal(v.players.length, 4);
  assert.ok(v.players.every(p => /^[a-f0-9]{16}$/.test(p.id)));
});

test('joining with someone’s public id makes a new player, not them', () => {
  const k = setup();
  const pubHost = G.view(k.r, k.io, k.R, k.r.players[k.ids[1]]).players.find(p => p.host).id;
  const res = G.handle(k.r, k.io, k.R, { reply: () => {} }, { t: 'join', name: 'Mallory', pid: pubHost });
  assert.notEqual(res.joined, k.host);
  assert.equal(k.r.players[k.host].name, 'P0');
});

test('Start shows how to play first, then draws roles', () => {
  const k = setup();
  k.say(k.host, { t: 'start' });
  assert.equal(k.r.state, 'lobby');
  assert.ok(k.r.brief && k.r.brief.until > k.io.now());
  assert.ok(G.view(k.r, k.io, k.R, k.r.players[k.ids[1]]).brief, 'players get the briefing');
  assert.ok(G.tvView(k.r, k.io, k.R).brief, 'the TV gets the briefing');
  assert.deepEqual(k.say(k.host, { t: 'settings', patch: { seekers: 2 } }), {}, 'settings are locked');
  k.run(k.R.briefing - 2000);
  assert.equal(k.r.state, 'lobby');
  k.run(3000);
  assert.equal(k.r.state, 'play');
  assert.equal(k.r.brief, null);
  assert.equal(role(k, 'seeker').length, 1);
  assert.ok(k.box.some(([, m]) => m.t === 'draw'));
});

test('if players leave during the briefing, the game doesn’t start', () => {
  const k = setup({ players: 3 });
  k.say(k.host, { t: 'start' });
  k.say(k.ids[2], { t: 'leave' });
  k.run(k.R.briefing + 1000);
  assert.equal(k.r.state, 'lobby');
  assert.ok(k.sent(k.host, 'error').some(m => /Need at least 3/.test(m.text)));
});

test('catch codes can’t be guessed', () => {
  const k = started();
  k.run(k.R.headStart + 1000);
  const [seeker] = role(k, 'seeker');
  for (let c = 1000; c < 10000; c++) k.say(seeker, { t: 'catch', code: String(c) });
  assert.equal(k.r.state, 'play');
  assert.ok(role(k, 'hider').every(id => !k.r.players[id].caught));
  assert.ok(k.sent(seeker, 'catchResult').some(m => /Too many wrong codes/.test(m.text)));
});

test('a catch counts up close, not from across the zone', () => {
  const k = started();
  k.run(k.R.headStart + 1000);
  const [seeker] = role(k, 'seeker'), [h] = role(k, 'hider');
  const code = k.r.players[h].catchCode;
  k.loc(seeker, 10); k.loc(h, 10.01); // about 1.1 km apart
  k.say(seeker, { t: 'catch', code });
  assert.equal(k.r.players[h].caught, false);
  assert.match(k.sent(seeker, 'catchResult').at(-1).text, /too far/);
  k.loc(h, 10.0002); // about 20 m
  k.say(seeker, { t: 'catch', code });
  assert.equal(k.r.players[h].caught, true);
});

test('a wisp that holds still is reported to the wanderers, without a location', () => {
  const k = started();
  k.run(k.R.headStart + 1000);
  const [h] = role(k, 'hider'), [seeker] = role(k, 'seeker');
  for (let i = 0; i < 5; i++) { k.run(60e3); for (const id of k.ids) k.loc(id, k.r.players[id].loc.lat); }
  const hints = k.sent(seeker, 'hint');
  assert.ok(hints.length >= 1);
  assert.ok(hints.every(m => !('lat' in m)));
  assert.ok(k.sent(h, 'hint').length === 1, 'the still wisp is told once');
});

test('the highlight reel doesn’t carry secret ids', () => {
  const k = started();
  k.r.clips[k.r.game.id] = [{ file: 'a.webm', pid: k.host, name: 'P0', t0: 1, t1: 2 }];
  const out = G.reel(k.r, k.r.game.id);
  assert.equal(out[0].pid, undefined);
  assert.equal(out[0].name, 'P0');
});

// A point `m` metres north of the zone's centre (1° of latitude is about 110.5 km).
const north = (z, m) => z.lat + m / 110540;

test('the zone edge forgives the phone’s GPS error, up to 30 m', () => {
  const k = started();
  k.run(k.R.headStart + 1000);
  const [h] = role(k, 'hider'), z = k.r.game.zone;
  const pen = () => !!(k.r.players[h].ping && k.r.players[h].ping.pen);
  k.loc(h, north(z, z.r + 20), z.lng, 25); k.run(2000);
  assert.equal(pen(), false, '20 m out with ±25 m GPS: not given away');
  k.loc(h, north(z, z.r + 60), z.lng, 10); k.run(2000);
  assert.equal(pen(), true, '60 m out with ±10 m GPS: given away');
});

test('a rough fix (worse than 100 m) never counts against a wisp', () => {
  const k = started();
  k.run(k.R.headStart + 1000);
  const [h] = role(k, 'hider'), z = k.r.game.zone;
  k.run(k.r.game.nextPing - k.r.game.clock - 5000); // just before the next glimpse
  k.loc(h, z.lat, z.lng, 8); // a good fix in the middle
  k.loc(h, north(z, z.r + 400), z.lng, 350); k.run(2000); // then a wild one, far outside
  assert.ok(!(k.r.players[h].ping && k.r.players[h].ping.pen), 'no penalty from a rough fix');
  k.run(5000); // the glimpse
  const p = k.r.players[h].ping;
  assert.ok(p && Math.abs(p.lat - z.lat) < 1e-9, 'the glimpse shows the last good fix');
});
