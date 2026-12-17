// Fast tests for the game rules in src/game.js (no browser, no Wrangler): node --test test/
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as G from '../src/game.js';
const { distM } = G;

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

/* ---------------- game modes ---------------- */
function modeGame(mode) {
  const k = setup();
  k.say(k.host, { t: 'settings', patch: { mode } });
  k.say(k.host, { t: 'start' });
  k.run(k.r.brief.len + 1000); // modes brief a little longer: there's one more card to read
  k.run(k.R.headStart + 1000);
  return k;
}
// Run the clock while every phone keeps sending its position (so fixes stay fresh).
function hold(k, ms) { for (let s = 0; s < ms; s += 5000) { for (const id of k.ids) { const l = k.r.players[id].loc; k.loc(id, l.lat, l.lng); } k.run(Math.min(5000, ms - s)); } }

test('the host picks a game mode; unknown modes are ignored', () => {
  const k = setup();
  k.say(k.host, { t: 'settings', patch: { mode: 'beacons' } });
  assert.equal(k.r.settings.mode, 'beacons');
  k.say(k.host, { t: 'settings', patch: { mode: 'tag' } });
  assert.equal(k.r.settings.mode, 'beacons');
  const c = modeGame('classic');
  const v = G.view(c.r, c.io, c.R, c.r.players[c.ids[1]]).game;
  assert.equal(v.mode, 'classic'); assert.equal(v.beacons, null); assert.equal(v.exit, null);
});

test('beacons: wisps light all three and win early', () => {
  const k = modeGame('beacons');
  const g = k.r.game, hs = role(k, 'hider');
  assert.equal(g.beacons.length, 3);
  for (const b of g.beacons) assert.ok(distM(b, g.zone) <= g.zone.r, 'beacons start inside the zone');
  const sv = G.view(k.r, k.io, k.R, k.r.players[role(k, 'seeker')[0]]).game;
  assert.equal(sv.beacons.length, 3, 'wanderers see the beacons too');
  // one wisp stands at a beacon for half the time, leaves, and the beacon drains
  k.loc(hs[0], g.beacons[0].lat, g.beacons[0].lng); hold(k, k.R.beaconHold / 2);
  const half = g.beacons[0].prog; assert.ok(half > 0 && !g.beacons[0].lit);
  k.loc(hs[0], g.zone.lat + 0.004, g.zone.lng); hold(k, 10000);
  assert.ok(g.beacons[0].prog < half, 'progress drains when nobody is there');
  // three wisps, one per beacon
  hs.forEach((h, i) => k.loc(h, g.beacons[i].lat, g.beacons[i].lng));
  hold(k, k.R.beaconHold + 5000);
  assert.ok(g.beacons.every(b => b.lit));
  assert.equal(k.r.state, 'over'); assert.equal(g.over, 'hiders'); assert.equal(g.why, 'Every beacon is lit');
});

test('rescue: a glowing wisp relights caught ones; three relights win', () => {
  const k = modeGame('rescue');
  const [seeker] = role(k, 'seeker'), [a, b] = role(k, 'hider'), P = id => k.r.players[id];
  const z = k.r.game.zone;
  for (const id of k.ids) k.loc(id, z.lat, z.lng); // everyone close together
  for (let n = 1; n <= 3; n++) {
    k.say(seeker, { t: 'catch', code: P(a).catchCode });
    assert.equal(P(a).caught, true);
    assert.ok(G.view(k.r, k.io, k.R, P(a)).you.catchCode, 'a caught wisp still has a code to be relit with');
    k.run(1000);
    k.say(b, { t: 'catch', code: P(a).catchCode });
    assert.equal(P(a).caught, false, 'relit');
    assert.equal(k.r.game.rescues, n);
    k.run(1000);
  }
  assert.equal(k.r.state, 'over'); assert.equal(k.r.game.over, 'hiders');
  assert.ok(k.sent(a, 'rescued').length === 3);
});

test('rescue: wanderers can’t relight, and relighting needs to be up close', () => {
  const k = modeGame('rescue');
  const [seeker] = role(k, 'seeker'), [a, b] = role(k, 'hider'), P = id => k.r.players[id];
  const z = k.r.game.zone;
  for (const id of k.ids) k.loc(id, z.lat, z.lng);
  k.say(seeker, { t: 'catch', code: P(a).catchCode });
  k.say(seeker, { t: 'catch', code: P(a).catchCode });
  assert.equal(P(a).caught, true, 'a second scan by the wanderer does nothing');
  k.loc(b, z.lat + 0.004, z.lng); // about 440 m away
  k.say(b, { t: 'catch', code: P(a).catchCode });
  assert.equal(P(a).caught, true);
  assert.match(k.sent(b, 'catchResult').at(-1).text, /too far/);
});

test('escape: the exit opens halfway; two wisps holding it escape', () => {
  const k = modeGame('escape');
  const g = k.r.game, hs = role(k, 'hider');
  hold(k, g.len * k.R.exitAt - g.clock - 10000);
  assert.equal(g.exit, null, 'not open yet');
  hold(k, 15000);
  assert.ok(g.exit, 'open at half time');
  assert.ok(k.sent(role(k, 'seeker')[0], 'hint').some(m => m.kind === 'exit'), 'everyone is told');
  const ex = { ...g.exit };
  k.loc(hs[0], ex.lat, ex.lng); hold(k, k.R.exitHold + 5000);
  assert.equal(k.r.state, 'play', 'one wisp alone can’t escape');
  k.loc(hs[1], g.exit.lat, g.exit.lng); k.loc(hs[0], g.exit.lat, g.exit.lng);
  hold(k, k.R.exitHold + 5000);
  assert.equal(k.r.state, 'over'); assert.equal(g.over, 'hiders'); assert.match(g.why, /escaped/);
});

test('objectives move into a shrinking zone as soon as it starts closing', () => {
  for (let n = 0; n < 20; n++) {
    const k = modeGame('beacons'), g = k.r.game;
    if (!g.next) { g.lastTrig = g.clock - k.R.noCatchShrink; k.run(1000); }
    assert.ok(g.next, 'a shrink is under way');
    for (const b of g.beacons) if (!b.lit) assert.ok(distM(b, g.next) <= g.next.r - k.R.beaconReach + 1, 'unlit beacon inside the coming zone');
  }
});

test('fair start: wisps see the wanderers live during the head start only', () => {
  const k = setup();
  k.say(k.host, { t: 'start' });
  k.run(k.r.brief.len + 1000);
  const [seeker] = role(k, 'seeker'), [wisp] = role(k, 'hider'), P = id => k.r.players[id];
  const z = k.r.game.zone;
  k.loc(seeker, z.lat, z.lng); k.loc(wisp, z.lat + 0.002, z.lng);
  const seen = () => G.view(k.r, k.io, k.R, P(wisp)).positions.filter(p => p.kind === 'seeker');
  assert.equal(seen().length, 1, 'a wisp sees the wanderer during the head start');
  assert.ok(!('pid' in seen()[0]) && seen()[0].id !== seeker, 'only the public id');
  assert.equal(seen()[0].away, 0);
  assert.equal(G.view(k.r, k.io, k.R, P(seeker)).positions.filter(p => p.kind === 'hider').length, 0, 'the wanderer still sees no wisps');
  k.run(k.R.headStart + 1000);
  k.loc(seeker, z.lat, z.lng); k.loc(wisp, z.lat + 0.002, z.lng);
  assert.equal(seen().length, 0, 'gone once the head start ends');
});
