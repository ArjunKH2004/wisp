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
  assert.ok(k.sent(h, 'hint').filter(m => /been still/.test(m.text)).length === 1, 'the still wisp is told once');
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

/* ---------------- events, abilities, last wisp, awards ---------------- */
// A started game with the given settings (events and abilities off unless asked for), past the head start.
function released(patch = {}, opts) {
  const k = setup(opts);
  // a big area: some tests walk a wisp a few hundred metres, which must not take them out of the zone
  k.say(k.host, { t: 'settings', patch: { events: false, abilities: false, area: { ...k.r.settings.area, r: 450 }, ...patch } });
  k.say(k.host, { t: 'start' });
  k.run(k.r.brief.len + 1000);
  k.run(k.R.headStart + 1000);
  for (const id of k.ids) k.loc(id, k.r.players[id].loc.lat, k.r.players[id].loc.lng); // fresh fixes
  return k;
}
// keep everyone's location fresh while time passes
const walk = (k, ms) => { for (let s = 0; s < ms; s += 10e3) { k.run(10e3); for (const id of k.ids) { const p = k.r.players[id]; k.loc(id, p.loc.lat, p.loc.lng); } } };
const pingsFor = (k, seeker) => G.view(k.r, k.io, k.R, k.r.players[seeker]).pings;

test('events: none early, one at a time, never the same twice running, each announced', () => {
  const k = released({ events: true });
  const [seeker] = role(k, 'seeker'), g = k.r.game, seen = [];
  assert.ok(g.eventAt >= k.R.eventFirst, 'no event in the first 10 minutes');
  let last = null;
  for (let i = 0; i < 50 * 6; i++) { walk(k, 10e3); if (g.event && g.event.k !== last) { seen.push(g.event.k); last = g.event.k; } if (!g.event) last = null; if (k.r.state !== 'play') break; }
  assert.ok(seen.length >= 2, 'events happen: ' + seen);
  for (let i = 1; i < seen.length; i++) assert.notEqual(seen[i], seen[i - 1]);
  const hints = k.sent(seeker, 'hint').filter(m => m.kind === 'event');
  assert.ok(hints.length >= seen.length - 1);
});

test('events can be switched off by the host', () => {
  const k = released();
  walk(k, 50 * 60e3);
  assert.ok(!k.box.some(([, m]) => m.kind === 'event'));
});

test('fogfall blurs glimpses; lost signal skips them', () => {
  const k = released();
  const [seeker] = role(k, 'seeker'), g = k.r.game;
  g.event = { k: 'fog', since: g.clock, until: g.clock + 1e9 };
  walk(k, g.nextPing - g.clock + 1000);
  const ps = pingsFor(k, seeker);
  assert.ok(ps.length && ps.every(p => p.fog && p.acc === G.fogSize(k.r.game, k.R).acc));
  g.event = { k: 'lost', since: g.clock, until: g.clock + 1e9 };
  const before = JSON.stringify(pingsFor(k, seeker)), n = g.glimpses;
  walk(k, g.pingEvery + 1000);
  assert.equal(g.glimpses, n, 'no glimpse while the signal is lost');
  assert.equal(JSON.stringify(pingsFor(k, seeker)), before);
});

test('moonlight sends an extra glimpse with headings; echo is an old glimpse for the wanderers only', () => {
  const k = released({ events: true });
  const [seeker] = role(k, 'seeker'), [h] = role(k, 'hider'), g = k.r.game;
  for (let i = 0; i < 12; i++) { k.run(10e3); for (const id of k.ids) k.loc(id, k.r.players[id].loc.lat + (id === h ? 2e-4 : 0)); } // h walks north
  g.eventAt = g.clock; g.eventNext = 'moon';
  k.run(1000);
  assert.equal(g.event.k, 'moon');
  for (let i = 0; i < 4; i++) { k.run(10e3); for (const id of k.ids) k.loc(id, k.r.players[id].loc.lat + (id === h ? 2e-4 : 0)); }
  const mp = pingsFor(k, seeker).find(p => p.name === k.r.players[h].name);
  assert.equal(mp.dir, 'north');
  g.lastEvent = null; g.eventAt = g.clock; g.eventNext = 'echo';
  walk(k, 1000);
  assert.equal(g.event.k, 'echo');
  const echo = pingsFor(k, seeker).find(p => p.echo);
  assert.ok(echo && echo.c <= g.clock - k.R.echoAge);
  assert.ok(!JSON.stringify(G.view(k.r, k.io, k.R, k.r.players[h])).includes('"echo":true'), 'wisps don’t get it');
});

test('every 4th glimpse gives directions, not places', () => {
  const k = released();
  const [seeker] = role(k, 'seeker'), g = k.r.game;
  walk(k, g.nextPing - g.clock + 1000);
  const first = JSON.stringify(pingsFor(k, seeker));
  g.glimpses = 3; walk(k, g.pingEvery);
  assert.equal(JSON.stringify(pingsFor(k, seeker)), first, 'map unchanged');
  assert.ok(k.sent(seeker, 'hint').some(m => m.kind === 'dir' && /Direction glimpse/.test(m.text)));
});

test('abilities: drawn for wisps only, private, and checked by the server', () => {
  const k = setup();
  k.say(k.host, { t: 'start' }); k.run(k.r.brief.len + 1000);
  const [h] = role(k, 'hider'), [seeker] = role(k, 'seeker');
  assert.ok(G.ABILITIES.includes(k.r.players[h].ability.k));
  assert.equal(k.r.players[seeker].ability, null);
  assert.equal(G.view(k.r, k.io, k.R, k.r.players[seeker]).you.ability, null);
  assert.ok(!JSON.stringify(G.view(k.r, k.io, k.R, k.r.players[seeker])).includes('"ability":{'), 'wanderers never see abilities');
  k.say(h, { t: 'ability' });
  assert.equal(k.sent(h, 'abilityResult').pop().ok, false, 'not during the head start');
});

test('veil leaves a wisp out of the next glimpse; afterglow shows an old place', () => {
  const k = released();
  const [seeker] = role(k, 'seeker'), [a, b] = role(k, 'hider'), g = k.r.game;
  const A = k.r.players[a], B = k.r.players[b];
  A.ability = { k: 'veil', left: 1 }; B.ability = { k: 'afterglow', left: 1 };
  walk(k, g.nextPing - g.clock + 1000);
  const old = pingsFor(k, seeker).find(p => p.name === A.name);
  k.say(a, { t: 'ability' }); assert.equal(A.ability.left, 0);
  k.say(a, { t: 'ability' }); assert.equal(k.sent(a, 'abilityResult').pop().ok, false, 'no charges left');
  // B walks 150 m away over a few minutes, then casts afterglow
  for (let i = 0; i < 18; i++) { k.run(10e3); for (const id of k.ids) k.loc(id, k.r.players[id].loc.lat + (id === b ? 8e-5 : 0)); }
  k.say(b, { t: 'ability' }); assert.equal(B.ability.left, 0);
  walk(k, g.nextPing - g.clock + 1000);
  const ps = pingsFor(k, seeker);
  assert.deepEqual(ps.find(p => p.name === A.name), old, 'veiled: the old glimpse stays');
  const bp = ps.find(p => p.name === B.name);
  assert.ok(distM(bp, B.loc) >= k.R.glowGap, 'afterglow: shown well away from where they are');
});

test('kindle senses wanderers nearby without giving their position; drifter resets stillness', () => {
  const k = released();
  const [seeker] = role(k, 'seeker'), [h] = role(k, 'hider'), H = k.r.players[h];
  H.ability = { k: 'kindle', left: 2 };
  k.say(h, { t: 'ability' });
  const m = k.sent(h, 'abilityResult').pop();
  assert.ok(m.ok && /1 wanderer within 150 m/.test(m.text) && !('lat' in m));
  k.loc(seeker, 10.01); k.say(h, { t: 'ability' });
  assert.match(k.sent(h, 'abilityResult').pop().text, /no wanderers/);
  H.ability = { k: 'drifter', left: 2 }; H.still = { lat: 1, lng: 1, c: 0, told: false };
  k.say(h, { t: 'ability' });
  assert.equal(H.still, null); assert.equal(H.ability.left, 1);
});

test('last wisp standing: a quiet minute, then a glimpse every 2 minutes (Classic only)', () => {
  const k = released({}, { players: 3 });
  const [seeker] = role(k, 'seeker'), [a, b] = role(k, 'hider'), g = k.r.game;
  k.say(seeker, { t: 'catch', code: k.r.players[a].catchCode });
  k.run(1000);
  assert.equal(g.final.name, k.r.players[b].name);
  assert.equal(g.pingEvery, Math.min(5 * k.R.MIN, k.R.finalPing));
  assert.ok(g.nextPing >= g.final.quietEnd);
  assert.ok(k.sent(b, 'hint').some(m => m.kind === 'final' && /last wisp/.test(m.text)));
  const r2 = released({ mode: 'rescue' }, { players: 3 });
  const [s2] = role(r2, 'seeker'), [a2] = role(r2, 'hider');
  r2.say(s2, { t: 'catch', code: r2.r.players[a2].catchCode }); r2.run(1000);
  assert.equal(r2.r.game.final, null);
});

test('awards, the match summary and rematch votes', () => {
  const k = released({}, { players: 3 });
  const [seeker] = role(k, 'seeker'), [a, b] = role(k, 'hider');
  for (let i = 0; i < 10; i++) { k.run(5000); k.loc(b, k.r.players[b].loc.lat + 3e-4); }
  k.loc(a, k.r.players[seeker].loc.lat);
  k.say(seeker, { t: 'catch', code: k.r.players[a].catchCode });
  k.say(seeker, { t: 'catch', code: k.r.players[b].catchCode }); // too far: refused
  k.say(k.host, { t: 'endGame' });
  const res = k.r.game.results, by = key => res.awards.find(x => x.k === key);
  assert.deepEqual(by('tracker').names, [k.r.players[seeker].name]);
  assert.deepEqual(by('survivor').names, [k.r.players[b].name]);
  assert.deepEqual(by('phantom').names, [k.r.players[b].name]);
  assert.deepEqual(by('explorer').names, [k.r.players[b].name]);
  assert.ok(res.summary.dist >= 250 && res.summary.catches === 1 && res.summary.left === 1);
  k.say(a, { t: 'vote', v: 'same' }); k.say(b, { t: 'vote', v: 'other' }); k.say(a, { t: 'vote', v: 'lobby' });
  const v = G.view(k.r, k.io, k.R, k.r.players[a]).votes;
  assert.deepEqual(v, { same: 0, other: 1, lobby: 1, mine: 'lobby' });
  const json = JSON.stringify(G.view(k.r, k.io, k.R, k.r.players[a]));
  for (const id of k.ids) assert.ok(!json.includes(id), 'no secret ids in the results');
});

test('head start: 2 minutes by default, host sets 1 to 5, and the first glimpse follows it', () => {
  const k = setup();
  assert.equal(k.r.settings.headMin, 2);
  k.say(k.host, { t: 'settings', patch: { headMin: 9 } }); assert.equal(k.r.settings.headMin, 5);
  k.say(k.host, { t: 'settings', patch: { headMin: 0 } }); assert.equal(k.r.settings.headMin, 1);
  k.say(k.ids[1], { t: 'settings', patch: { headMin: 4 } }); assert.equal(k.r.settings.headMin, 1, 'only the host changes settings');
  k.say(k.host, { t: 'settings', patch: { headMin: 3 } });
  k.say(k.host, { t: 'start' }); k.run(k.R.briefing + 1000);
  const g = k.r.game;
  assert.equal(g.headEnd, 3 * k.R.MIN);
  assert.equal(g.nextPing, 3 * k.R.MIN + k.r.settings.pingMin * k.R.MIN);
  k.run(3 * k.R.MIN - g.clock - 2000); assert.ok(!g.released);
  k.run(4000); assert.ok(g.released);
});

test('play area: campus-sized by default, down to 100 m across, and fog scales with it', () => {
  const k = setup();
  assert.equal(k.r.settings.area.r, G.AREA_DAY);
  assert.equal(G.AREA_DAY * 2, 350);
  k.say(k.host, { t: 'settings', patch: { area: { ...k.r.settings.area, r: 10 } } }); assert.equal(k.r.settings.area.r, 50);
  k.say(k.host, { t: 'settings', patch: { night: true } }); assert.equal(k.r.settings.area.r, G.AREA_NIGHT);
  k.say(k.host, { t: 'settings', patch: { night: false } });
  k.say(k.host, { t: 'start' }); k.run(k.R.briefing + 1000);
  const f = G.fogSize(k.r.game, k.R);
  assert.equal(f.blur, 70); assert.equal(f.acc, 88);
  assert.ok(k.R.minRadius * 2 <= 80);
});
