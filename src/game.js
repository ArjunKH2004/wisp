// Wisp - Stay Unseen: the game rules for one room.
// Pure logic over a plain, JSON-serialisable room object. The host environment (the Cloudflare
// Durable Object in worker.js) owns connections, storage and timers, and passes them in as `io`:
//   io.now()                 current time in ms
//   io.send(pid, msg)        send a message to one player, if connected
//   io.isOnline(pid)         whether that player has an open connection
//   io.hex(bytes)            random hex string
//   io.randomInt(lo, hi)     random integer in [lo, hi)
//   io.sosMedia(token, kind, data, t)   keep a piece of the live SOS feed (optional)

export const MAX_PLAYERS = 15;
// Game modes. In every mode the wisps win if one of them is still glowing when time runs out; each mode adds a
// second way for the wisps to win, and gives them a reason to move.
export const MODES = ['classic', 'beacons', 'rescue', 'escape'];

// Play-area radius in metres. The default is about the size of a college campus (Marian Engineering College,
// Trivandrum: about 9.7 ha, the same area as a circle 350 m across); the host can go down to 100 m across.
export const AREA_DAY = 175, AREA_NIGHT = 150, AREA_MIN = 50;
export function makeRules(scale = 1) {
  const MIN = 60e3 * scale;
  return {
    MIN, SCALE: scale,
    maxPlayers: MAX_PLAYERS,
    headStart: 2 * MIN,     // default; the host picks 1 to 5 minutes (settings.headMin)
    noCatchShrink: 7 * MIN,
    catchShrinkPct: 0.20,
    timeShrinkPct: 0.15,
    penaltyPing: MIN / 2,
    offlineAlert: Math.max(3 * MIN, 25e3),
    darkAfter: Math.max(MIN, 15e3),
    minRadius: 40,          // metres: the zone never closes in tighter than 80 m across
    walk: 1.4,
    briefing: Math.max(20e3 * scale, 4e3), // how-to-play cards everyone sees after Start, before roles are drawn (4 cards, 5 s each)
    stillAfter: 3 * MIN,    // a wisp that stays put this long is reported to the wanderers (no location given)
    stillRadius: 25,        // metres: moving less than this counts as staying put
    edgeSlack: 30,          // metres of GPS error forgiven at the zone edge (up to the phone's own accuracy)
    roughFix: 100,          // fixes worse than this many metres don't count for penalties, glimpses or the still hint
    beacons: 3,             // beacons mode: light this many to win
    beaconReach: 20,        // metres (plus up to 20 m of GPS error) from a beacon to light it
    beaconHold: Math.max(30e3 * scale, 3e3), // time spent at a beacon to light it (it drains at half speed when left)
    rescueGoal: 3,          // rescue mode: relight this many caught wisps to win
    exitAt: 0.5,            // escape mode: the exit opens at this share of the game
    exitReach: 25,          // metres (plus up to 20 m of GPS error) from the exit
    exitHold: Math.max(20e3 * scale, 3e3), // two wisps together at the exit this long escape
    exitNeed: 2,
    catchTries: 5,          // wrong catch codes allowed per minute, so codes can't be guessed
    catchReach: 60,         // metres; plus both phones' GPS accuracy (each capped at 100 m)
    // Events: the server changes the conditions for a while, one event at a time, never the same twice in a row.
    eventFirst: 10 * MIN,   // none before this point in the game
    eventGap: 6 * MIN,      // quiet time after an event ends
    eventLead: 0.75 * MIN,  // fog and lost signal start this long before a glimpse, so they cover one
    eventLen: { fog: 1.5 * MIN, lost: 1.5 * MIN, still: 3 * MIN, moon: 0.5 * MIN, echo: MIN },
    echoAge: 2 * MIN,       // an echo is a real glimpse at least this old
    fogBlur: 120,           // metres: how far a glimpse in the fog can be off (at most 40% of the play area's radius)
    fogAcc: 150,            // metres: the uncertainty circle for a fog glimpse (at most half the play area's radius)
    dirEvery: 4,            // every 4th glimpse gives each wisp's direction instead of a location
    // Wisp abilities: one each, drawn at random.
    charges: { veil: 1, drifter: 2, afterglow: 1, kindle: 2 },
    glowAge: 2 * MIN,       // afterglow shows a place you were at least this long ago...
    glowGap: 80,            // ...and at least this many metres from where you are
    kindleReach: 150,       // metres
    trailEvery: MIN / 2,    // the server remembers where each wisp was every 30 s (for echo, afterglow and direction)
    trailKeep: 16,
    // Last wisp standing (Classic): a quiet minute to slip away, then a glimpse every 2 minutes.
    finalQuiet: MIN,
    finalPing: 2 * MIN,
  };
}

/* ---------------- geometry (metres around a reference point) ---------------- */
const M_LAT = 110540;
const mLng = lat => 111320 * Math.cos(lat * Math.PI / 180);
export function distM(a, b) {
  const dy = (a.lat - b.lat) * M_LAT, dx = (a.lng - b.lng) * mLng((a.lat + b.lat) / 2);
  return Math.hypot(dx, dy);
}
function offset(p, dxM, dyM) { return { lat: p.lat + dyM / M_LAT, lng: p.lng + dxM / mLng(p.lat) }; }
const DIRS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
function bearing(a, b) { const x = (b.lng - a.lng) * mLng(a.lat), y = (b.lat - a.lat) * M_LAT; return DIRS[Math.round(((Math.atan2(x, y) * 180 / Math.PI + 360) % 360) / 45) % 8]; }
function randIn(c, r) { const a = Math.random() * 2 * Math.PI, d = Math.sqrt(Math.random()) * r; return offset(c, Math.cos(a) * d, Math.sin(a) * d); }
export function fmt(ms) { const s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }

/* ---------------- room ---------------- */
export function defaultSettings() {
  return { mode: 'classic', seekers: 1, fair: true, night: false, events: true, abilities: true, lenMin: 60, pingMin: 5, headMin: 2, area: null, nogo: [], emergency: '112' };
}
export function newRoom(code, t) {
  return { code, host: null, players: {}, settings: defaultSettings(), state: 'lobby', game: null, sos: null,
    seekerCount: {}, safety: [], created: t, emptySince: null, live: {}, clips: {} };
}
function cleanName(s) { return String(s || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 20) || 'Player'; }

const all = r => Object.values(r.players);
const hiders = r => all(r).filter(p => p.role === 'hider');
const seekers = r => all(r).filter(p => p.role === 'seeker');
const activeSeekers = r => seekers(r).filter(p => !p.quit);
// The last fix good enough to judge someone by (accuracy within R.roughFix), if it's still fresh.
const goodFix = (p, t, R) => p.good && t - p.good.at < R.darkAfter ? p.good : null;
const inNogo = (r, pt) => r.settings.nogo.some(n => distM(pt, n) < n.r);
function log(r, text) { if (r.game) { r.game.log.unshift({ c: r.game.clock, text }); r.game.log.length = Math.min(r.game.log.length, 20); } }
function slog(r, io, text) { r.safety.push({ at: io.now(), text }); }
function toAll(r, io, msg, exceptPid) { for (const p of all(r)) if (p.id !== exceptPid) io.send(p.id, msg); }

/* ---------------- game rules ---------------- */
function cantStart(r) {
  const s = r.settings, n = all(r).length;
  if (n < 3) return 'Need at least 3 players.';
  if (n < s.seekers + 2) return 'Need at least 2 wisps.';
  if (!s.area) return 'Set the play area first.';
  return null;
}
function startGame(r, io, R) {
  const s = r.settings, ps = all(r);
  const err = cantStart(r); if (err) return err;
  // Seeker draw happens here on the server. Fair rotation favours people who have been seeker least.
  const pool = ps.map(p => ({ p, c: s.fair ? (r.seekerCount[p.id] || 0) : 0, x: Math.random() })).sort((a, b) => a.c - b.c || a.x - b.x);
  const chosen = new Set(pool.slice(0, s.seekers).map(o => o.p.id));
  const codes = new Set();
  for (const p of ps) {
    p.role = chosen.has(p.id) ? 'seeker' : 'hider';
    if (p.role === 'seeker') r.seekerCount[p.id] = (r.seekerCount[p.id] || 0) + 1;
    p.caught = false; p.quit = false; p.ping = null; p.still = null; p.lastPen = -1e12; p.partner = null; p.alerted = false;
    p.trail = []; p.veil = false; p.glow = false; p.ability = null; p.caughtAt = null; p.everCaught = false; p.statPt = null;
    p.stat = { dist: 0, catches: 0, rescues: 0, beacons: 0 };
    let c; do { c = String(io.randomInt(1000, 10000)); } while (codes.has(c)); codes.add(c); p.catchCode = c;
  }
  if (s.abilities) for (const h of hiders(r)) { const k = ABILITIES[io.randomInt(0, ABILITIES.length)]; h.ability = { k, left: R.charges[k] }; }
  if (s.night) { // hiders move in pairs at night
    const hs = hiders(r).sort(() => Math.random() - 0.5);
    for (let i = 0; i + 1 < hs.length; i += 2) { hs[i].partner = hs[i + 1].id; hs[i + 1].partner = hs[i].id; }
  }
  const t = io.now(), head = (s.headMin || R.headStart / R.MIN) * R.MIN;
  r.game = { id: io.hex(6), startedAt: t, clock: 0, last: t, len: s.lenMin * R.MIN, headEnd: head, pingEvery: s.pingMin * R.MIN,
    nextPing: head + s.pingMin * R.MIN, zone: { ...s.area }, area: { ...s.area }, start: { lat: s.area.lat, lng: s.area.lng }, next: null, warnEnd: 0, queue: [], lastTrig: head,
    released: false, log: [], catches: [], over: null, endedAt: null };
  r.game.mode = MODES.includes(s.mode) ? s.mode : 'classic'; r.game.rescues = 0; r.game.exit = null;
  r.game.beacons = r.game.mode === 'beacons' ? placeBeacons(r, R) : null;
  r.game.event = null; r.game.lastEvent = null; r.game.echo = null; r.game.glimpses = 0; r.game.final = null; r.game.escaped = null; r.game.results = null;
  planEvent(r.game, R, R.eventFirst);
  r.votes = {};
  r.sos = null; r.state = 'play'; r.safety = [];
  log(r, s.night ? 'Night game. Wisps, go in pairs! Head start: 5 min' : 'Wisps, drift away! Head start: 5 min');
  return null;
}

/* ---------------- game modes: beacons and the exit ---------------- */
// A random spot inside the zone (within `frac` of its radius), out of no-go areas and at least `gap` metres from `avoid`.
function spot(r, z, frac, avoid = [], gap = 0) {
  let best = null, bestD = -1;
  for (let i = 0; i < 60; i++) {
    const c = randIn(z, z.r * frac); if (inNogo(r, c)) continue;
    const d = avoid.length ? Math.min(...avoid.map(a => distM(a, c))) : Infinity;
    if (d >= gap) return c;
    if (d > bestD) { best = c; bestD = d; }
  }
  return best || { lat: z.lat, lng: z.lng };
}
function placeBeacons(r, R) {
  const z = r.game.zone, out = [];
  for (let i = 0; i < R.beacons; i++) { const c = spot(r, z, 0.8, [r.game.start, ...out], z.r * 0.45); out.push({ id: i, lat: c.lat, lng: c.lng, prog: 0, lit: false, by: null }); }
  return out;
}
// The exit sits near the edge of the zone, at a random bearing.
function placeExit(r, z = r.game.zone) {
  for (let i = 0; i < 40; i++) { const a = Math.random() * 2 * Math.PI, c = offset(z, Math.cos(a) * z.r * 0.8, Math.sin(a) * z.r * 0.8); if (!inNogo(r, c)) return c; }
  return spot(r, z, 0.8);
}
function shrink(r, R, pct, why) { const g = r.game; if (g.next) g.queue.push([pct, why]); else startShrink(r, R, pct, why); }
function startShrink(r, R, pct, why) {
  const g = r.game, z = g.zone, nr = Math.max(R.minRadius, z.r * (1 - pct));
  if (nr >= z.r - 1) return;
  // Battle-royale style: the new circle lands at a random spot fully inside the old one, never centred on a no-go area.
  let c = { lat: z.lat, lng: z.lng };
  for (let i = 0; i < 40; i++) { c = randIn(z, z.r - nr); if (!inNogo(r, c)) break; }
  const far = distM(c, z) + z.r - nr;
  const warn = Math.min(4 * R.MIN, Math.max(2 * R.MIN, (far / R.walk + 30) * 1000 * R.SCALE));
  g.next = { lat: c.lat, lng: c.lng, r: nr }; g.warnEnd = g.clock + warn;
  // Objectives that would end up outside the coming zone move into it now, during the warning, so
  // nobody runs for a spot that's about to be shut out (lit beacons stay lit wherever they are).
  const nz = g.next;
  for (const b of g.beacons || []) if (!b.lit && distM(b, nz) > nz.r - R.beaconReach) { const p = spot(r, nz, 0.7, g.beacons.filter(x => x !== b), nz.r * 0.3); b.lat = p.lat; b.lng = p.lng; b.prog = 0; }
  if (g.exit && distM(g.exit, nz) > nz.r) { const p = placeExit(r, nz); g.exit.lat = p.lat; g.exit.lng = p.lng; g.exit.prog = 0; log(r, 'The exit moved with the zone'); }
  log(r, `${why === 'catch' ? 'Catch!' : 'No catch for 7 min.'} Zone shrinks ${Math.round(pct * 100)}% in ${fmt(warn)}`);
}

/* ---------------- glimpses ---------------- */
// Which way a wisp has gone over the last minute, from the trail the server keeps: a compass point, 'still' or null.
function heading(h, at, g, R) {
  const old = (h.trail || []).filter(p => p.c <= g.clock - R.MIN).pop();
  if (!old || !at) return null;
  return distM(old, at) < 30 ? 'still' : bearing(old, at);
}
// Afterglow: the newest place on the trail that is old enough and far enough from where the wisp is now.
function glowSpot(h, at, g, R) {
  return (h.trail || []).slice().reverse().find(p => p.c <= g.clock - R.glowAge && distM(p, at) >= R.glowGap) || null;
}
// Send the wanderers a glimpse of every wisp still glowing. `moon`: the moonlight glimpse, which adds headings.
// Fog scales with the play area, so a small campus game isn't blurred off the map.
export function fogSize(g, R) { const r0 = (g.area || g.zone).r; return { blur: Math.round(Math.min(R.fogBlur, r0 * 0.4)), acc: Math.round(Math.min(R.fogAcc, r0 * 0.5)) }; }
function glimpse(r, io, R, t, moon) {
  const g = r.game, fog = g.event && g.event.k === 'fog';
  for (const h of hiders(r)) {
    if (h.caught || h.quit) continue;
    if (h.veil) { h.veil = false; io.send(h.id, { t: 'hint', kind: 'ability', text: 'Veil: you were left out of that glimpse.' }); continue; }
    const dark = !h.loc || t - h.locAt > R.darkAfter, good = goodFix(h, t, R), at = good || { ...h.loc, acc: h.acc };
    if (dark) { h.ping = h.ping ? { ...h.ping, dark: true } : null; continue; }
    let p = { lat: at.lat, lng: at.lng, c: g.clock, acc: Math.round(Math.min(at.acc || 0, 100)) };
    if (h.glow) {
      h.glow = false; const s = glowSpot(h, at, g, R);
      if (s) { p = { ...p, lat: s.lat, lng: s.lng }; io.send(h.id, { t: 'hint', kind: 'ability', text: `Afterglow: the wanderers saw you where you were ${Math.max(1, Math.round((g.clock - s.c) / R.MIN))} min ago.` }); }
      else { h.ability.left++; io.send(h.id, { t: 'hint', kind: 'ability', text: 'Afterglow fizzled: you hadn’t been far enough away long enough. You keep the charge.' }); }
    }
    if (fog) { const f = fogSize(g, R), j = randIn(p, f.blur); p = { ...p, lat: j.lat, lng: j.lng, acc: f.acc, fog: true }; }
    if (moon) { const d = heading(h, good, g, R); if (d) p.dir = d; }
    h.ping = p;
  }
}
// A regular glimpse, on the ping schedule. Every few glimpses it gives directions instead of places, and while
// the signal is lost it doesn't come at all.
function scheduledGlimpse(r, io, R, t) {
  const g = r.game;
  g.nextPing += g.pingEvery;
  if (g.event && g.event.k === 'lost') { log(r, 'Signal lost: no glimpse this time'); return; }
  g.glimpses++; g.echo = null;
  const fog = g.event && g.event.k === 'fog';
  if (!g.final && !fog && g.glimpses % R.dirEvery === 0) {
    const lines = hiders(r).filter(h => !h.caught && !h.quit).map(h => {
      if (h.veil) { h.veil = false; io.send(h.id, { t: 'hint', kind: 'ability', text: 'Veil: you were left out of that glimpse.' }); return null; }
      const d = heading(h, goodFix(h, t, R), g, R);
      return `${h.name}: ${d === 'still' ? 'holding still' : d ? 'heading ' + d : 'no clear direction'}`;
    }).filter(Boolean);
    for (const k of seekers(r)) if (!k.quit) io.send(k.id, { t: 'hint', kind: 'dir', text: 'Direction glimpse. ' + (lines.join('. ') || 'Nothing to read') + '.' });
    log(r, 'Direction glimpse: which way each wisp is heading, not where they are');
    return;
  }
  glimpse(r, io, R, t, false);
  log(r, fog ? 'A blurred glimpse through the fog' : 'Glimpse of every wisp sent to the wanderers');
}

/* ---------------- events ---------------- */
export const EVENTS = { fog: 'Fogfall', echo: 'Echo', moon: 'Moonlight', lost: 'Lost signal', still: 'Stillness' };
const EVENT_TEXT = {
  fog: 'Glimpses are blurred: each one could be up to 120 m off.',
  echo: 'The wanderers have an old glimpse of a wisp, a few minutes out of date.',
  moon: 'In 30 s the wanderers get an extra glimpse of every wisp, with the way they’re heading.',
  lost: 'No new glimpses until the signal comes back.',
  still: 'Holding still isn’t reported for now.',
};
// Choose the next event and when it starts: no earlier than `after`. Fog and lost signal wait for the glimpse they will cover.
function planEvent(g, R, after) {
  const ks = Object.keys(EVENTS).filter(k => k !== g.lastEvent), k = ks[Math.floor(Math.random() * ks.length)];
  let at = after;
  if (k === 'fog' || k === 'lost') { let p = g.nextPing; while (p - R.eventLead < after) p += g.pingEvery; at = p - R.eventLead; }
  g.eventNext = k; g.eventAt = at;
}
function startEvent(r, io, R, k) {
  const g = r.game;
  if (k === 'echo') {
    const pool = [];
    for (const h of hiders(r)) if (!h.caught && !h.quit) for (const p of h.trail || []) if (p.c <= g.clock - R.echoAge) pool.push(p);
    if (!pool.length) k = g.lastEvent === 'still' ? 'moon' : 'still';
    else { const p = pool[Math.floor(Math.random() * pool.length)]; g.echo = { lat: p.lat, lng: p.lng, c: p.c }; }
  }
  g.event = { k, since: g.clock, until: g.clock + R.eventLen[k] }; g.lastEvent = k;
  const txt = k === 'fog' ? EVENT_TEXT.fog.replace('120 m', fogSize(g, R).blur + ' m') : EVENT_TEXT[k];
  log(r, `${EVENTS[k]}: ${txt}`);
  toAll(r, io, { t: 'hint', kind: 'event', text: `${EVENTS[k]}. ${txt}` });
}
function endEvent(r, io, R, t) {
  const g = r.game, k = g.event.k;
  g.event = null;
  if (k === 'moon') {
    glimpse(r, io, R, t, true); log(r, 'Moonlight glimpse: every wisp, and which way they’re heading');
    for (const p of all(r)) if (!p.quit) io.send(p.id, { t: 'hint', kind: 'moon', text: p.role === 'seeker' ? 'Moonlight glimpse: every wisp, and which way they’re heading.' : 'The moonlight showed the wisps to the wanderers.' });
  } else if (k !== 'echo') { log(r, `${EVENTS[k]} is over`); toAll(r, io, { t: 'hint', kind: 'eventEnd', text: `${EVENTS[k]} is over. Back to normal.` }); }
  planEvent(g, R, g.clock + R.eventGap);
}

/* ---------------- abilities ---------------- */
export const ABILITIES = ['veil', 'drifter', 'afterglow', 'kindle'];
function useAbility(r, io, R, p) {
  const g = r.game, t = io.now(), a = p.ability, no = text => { io.send(p.id, { t: 'abilityResult', ok: false, text }); return {}; };
  if (!a || r.state !== 'play' || p.role !== 'hider' || p.caught || p.quit) return no('You have no ability to use.');
  if (r.sos) return no('Not during an SOS.');
  if (!g.released) return no('Abilities work once the head start is over.');
  if (a.left <= 0) return no('No charges left.');
  if (a.k === 'veil' || a.k === 'afterglow') {
    if (p.veil || p.glow) return no('Already set for the next glimpse.');
    if (a.k === 'veil') p.veil = true; else p.glow = true;
    a.left--;
    io.send(p.id, { t: 'abilityResult', ok: true, text: a.k === 'veil' ? 'Veil ready: you’ll be left out of the next glimpse.' : 'Afterglow ready: the next glimpse will show a place you were a while ago.' });
    return { changed: true, broadcast: true };
  }
  if (a.k === 'drifter') {
    p.still = null; a.left--;
    io.send(p.id, { t: 'abilityResult', ok: true, text: 'Drifter: your stillness is reset. Hold still for 3 more minutes before the wanderers are told.' });
    return { changed: true, broadcast: true };
  }
  // kindle
  const me = goodFix(p, t, R); if (!me) return no('Your GPS is too weak to sense anything. Step into the open.');
  const near = activeSeekers(r).map(k => goodFix(k, t, R)).filter(Boolean).map(f => distM(f, me)).filter(d => d <= R.kindleReach);
  a.left--;
  const close = near.length ? Math.min(...near) : null;
  io.send(p.id, { t: 'abilityResult', ok: true, text: !near.length ? `Kindle: no wanderers within ${R.kindleReach} m.` : `Kindle: ${near.length} wanderer${near.length > 1 ? 's' : ''} within ${R.kindleReach} m. The nearest is ${close < 60 ? 'very close, under 60 m' : 'between 60 and 150 m away'}.` });
  return { changed: true, broadcast: true };
}

/* ---------------- awards ---------------- */
function results(r) {
  const g = r.game, hs = hiders(r), ks = seekers(r), A = [];
  const top = (list, f, min) => { const v = Math.max(min, ...list.map(f)); return list.filter(p => f(p) >= v && f(p) > 0); };
  const add = (k, title, ps, why) => { if (ps.length) A.push({ k, title, names: ps.map(p => p.name), why }); };
  const st = p => p.stat || { dist: 0, catches: 0, rescues: 0, beacons: 0 };
  const life = p => p.caughtAt == null ? g.clock : p.caughtAt, d = p => Math.round(st(p).dist);
  if (hs.length) { const ph = hs.slice().sort((a, b) => life(b) - life(a) || d(b) - d(a))[0]; add('phantom', 'The Phantom', [ph], `Longest glow: ${fmt(life(ph))}`); }
  add('survivor', 'The Survivor', hs.filter(p => !p.everCaught && !p.quit), 'Never caught');
  const tr = top(ks, p => st(p).catches, 1); add('tracker', 'The Tracker', tr, tr.length ? `${st(tr[0]).catches} catch${st(tr[0]).catches > 1 ? 'es' : ''}` : '');
  const ex = top(hs, d, 50); add('explorer', 'The Explorer', ex.slice(0, 1), ex.length ? `${d(ex[0])} m travelled` : '');
  const wa = top(ks, d, 50); add('wanderer', 'The Wanderer', wa.slice(0, 1), wa.length ? `${d(wa[0])} m on the hunt` : '');
  const gu = top(hs, p => st(p).rescues, 1); add('guardian', 'The Guardian', gu, gu.length ? `${st(gu[0]).rescues} relit` : '');
  const lk = top(hs, p => st(p).beacons, 1); add('lightkeeper', 'The Lightkeeper', lk, lk.length ? `${st(lk[0]).beacons} beacon${st(lk[0]).beacons > 1 ? 's' : ''} lit` : '');
  add('escape', 'The Escape Artist', (g.escaped || []).map(id => r.players[id]).filter(Boolean), 'Escaped through the exit');
  const lit = g.beacons ? g.beacons.filter(b => b.lit).length : 0;
  const objectives = g.mode === 'beacons' ? `${lit} of ${g.beacons.length} beacons lit` : g.mode === 'rescue' ? `${g.rescues} relit` : g.mode === 'escape' ? (g.escaped ? 'The wisps escaped' : g.exit ? 'The exit opened, nobody escaped' : 'The exit never opened') : null;
  return { awards: A, summary: { played: g.clock, catches: g.catches.length, left: hs.filter(h => !h.caught).length, total: hs.length,
    dist: Math.round(all(r).reduce((s, p) => s + (p.stat ? p.stat.dist : 0), 0)), objectives } };
}

function endGame(r, io, winner, why) {
  const g = r.game; if (!g || g.over) return;
  g.over = winner; g.why = why || null; g.endedAt = io.now(); r.state = 'over';
  g.event = null; g.results = results(r); r.votes = {};
  log(r, why || (winner === 'seekers' ? 'Every wisp caught' : winner === 'sos' ? 'Game ended for safety' : 'Time’s up'));
}

/** Advance the game by real time. Call about once a second while the room is playing. */
export function tick(r, io, R) {
  const g = r.game, t = io.now();
  if (r.state === 'lobby' && r.brief && t >= r.brief.until) { // how-to-play is over: draw the roles now
    r.brief = null;
    const err = startGame(r, io, R);
    if (err) { io.send(r.host, { t: 'error', text: 'Couldn’t start: ' + err }); return; }
    toAll(r, io, { t: 'draw', seekers: seekers(r).map(k => k.name) });
    return;
  }
  if (!g || r.state !== 'play') return;
  const dt = Math.min(t - g.last, 10e3); g.last = t; // cap: a long gap (restart) must not skip the game ahead
  // Offline check runs on real time, even while paused.
  for (const p of all(r)) {
    const silent = t - p.lastSeen;
    if (silent >= R.offlineAlert && !p.alerted && !p.quit && !(p.role === 'hider' && p.caught)) {
      p.alerted = true; slog(r, io, `${p.name} had no signal for 3 min. Host asked to check on them`);
    }
    if (silent < 15e3 && p.alerted) { p.alerted = false; slog(r, io, `${p.name} back online`); }
  }
  if (r.sos) return; // game clock frozen during an SOS
  g.clock += dt;
  if (!g.released && g.clock >= g.headEnd) { g.released = true; log(r, 'Head start over. The wanderers are out'); }
  const z = g.zone, live = hiders(r).filter(h => !h.caught);
  // the trail: where each wisp was, every 30 s (only the server ever sees it)
  for (const h of live) { const at = goodFix(h, t, R); if (!at) continue; const tr = h.trail || (h.trail = []); const last = tr[tr.length - 1];
    if (!last || g.clock - last.c >= R.trailEvery) { tr.push({ lat: at.lat, lng: at.lng, c: g.clock }); if (tr.length > R.trailKeep) tr.shift(); } }
  if (g.released && r.settings.events) {
    if (g.event && g.clock >= g.event.until) endEvent(r, io, R, t);
    if (!g.event && g.clock >= g.eventAt) startEvent(r, io, R, g.eventNext);
  }
  finalCheck(r, io, R);
  if (g.clock >= g.nextPing) scheduledGlimpse(r, io, R, t);
  // Something for the wanderers between glimpses: they hear when a wisp has stayed put for a while (not where),
  // and that wisp is told, so hiding in one spot all game isn't the best plan.
  if (g.released) for (const h of live) {
    const at = goodFix(h, t, R);
    if (h.quit || !at) continue;
    if (!h.still || distM(at, h.still) > R.stillRadius) { h.still = { lat: at.lat, lng: at.lng, c: g.clock, told: false }; continue; }
    if (!h.still.told && g.clock - h.still.c >= R.stillAfter && !(g.event && g.event.k === 'still')) {
      h.still.told = true; const mins = Math.round(R.stillAfter / R.MIN);
      for (const k of seekers(r)) if (!k.quit) io.send(k.id, { t: 'hint', text: `A wisp hasn’t moved for ${mins} minutes. They’re holding still somewhere.` });
      io.send(h.id, { t: 'hint', text: `You’ve been still for ${mins} minutes, and the wanderers have been told. Time to drift?` });
    }
  }
  if (g.released) for (const h of live) {
    // Outside the zone gives you away, but only on a good fix, and with the phone's GPS error forgiven at the edge.
    const at = goodFix(h, t, R);
    if (at && distM(at, z) > z.r + Math.min(at.acc, R.edgeSlack) && g.clock - h.lastPen >= R.penaltyPing) {
      h.ping = { lat: at.lat, lng: at.lng, c: g.clock, pen: true }; h.lastPen = g.clock;
    }
  }
  if (g.next && g.clock >= g.warnEnd) {
    g.zone = g.next; g.next = null; log(r, `Zone closed in · ${Math.round(g.zone.r * 2)} m across`);
    if (g.queue.length) { const q = g.queue.shift(); startShrink(r, R, q[0], q[1]); }
  }
  if (g.released && g.clock - g.lastTrig >= R.noCatchShrink) { g.lastTrig = g.clock; shrink(r, R, R.timeShrinkPct, 'time'); }
  if (g.released) modeTick(r, io, R, dt, live);
  if (g.clock >= g.len) endGame(r, io, 'hiders');
}

// Last wisp standing, in Classic: when one wisp is left glowing, the endgame starts. They get a quiet minute
// with no glimpse to slip away; after that the wanderers get a glimpse every 2 minutes.
function finalCheck(r, io, R) {
  const g = r.game;
  if (g.final || g.over || !g.released || g.mode !== 'classic' || hiders(r).length < 2) return;
  const lv = hiders(r).filter(h => !h.caught && !h.quit);
  if (lv.length !== 1) return;
  const h = lv[0], quiet = g.clock + R.finalQuiet;
  g.final = { name: h.name, since: g.clock, quietEnd: quiet };
  g.pingEvery = Math.min(g.pingEvery, R.finalPing);
  g.nextPing = quiet + g.pingEvery;
  log(r, `Last wisp standing: ${h.name}`);
  io.send(h.id, { t: 'hint', kind: 'final', text: `You’re the last wisp. Nothing gives you away for the next ${fmt(R.finalQuiet)}: move! After that the wanderers get a glimpse every ${fmt(g.pingEvery)}.` });
  for (const p of all(r)) if (p.id !== h.id) io.send(p.id, { t: 'hint', kind: 'final', text: p.role === 'seeker' ? `Last wisp standing: ${h.name}. From ${fmt(R.finalQuiet)} from now, a glimpse every ${fmt(g.pingEvery)}.` : `Last wisp standing: ${h.name}.` });
}

// Wisps on a good fix within `reach` metres of a point (allowing up to 20 m of their GPS error).
function wispsAt(r, R, live, pt, reach, t) {
  return live.filter(h => { if (h.quit) return false; const at = goodFix(h, t, R); return at && distM(at, pt) <= reach + Math.min(at.acc, 20); });
}
function modeTick(r, io, R, dt, live) {
  const g = r.game, t = io.now();
  if (g.over) return;
  if (g.mode === 'beacons') {
    for (const b of g.beacons) {
      if (b.lit) continue;
      const here = wispsAt(r, R, live, b, R.beaconReach, t);
      if (here.length) { b.prog = Math.min(R.beaconHold, b.prog + dt); b.by = here[0].name; b.byId = here[0].id; } else b.prog = Math.max(0, b.prog - dt / 2);
      if (b.prog >= R.beaconHold) {
        b.lit = true; const n = g.beacons.filter(x => x.lit).length; const lb = r.players[b.byId]; if (lb && lb.stat) lb.stat.beacons++;
        log(r, `${b.by} lit a beacon · ${n} of ${g.beacons.length}`);
        toAll(r, io, { t: 'hint', kind: 'beacon', text: n < g.beacons.length ? `A beacon is lit: ${n} of ${g.beacons.length}.` : 'Every beacon is lit!' });
        if (n === g.beacons.length) return endGame(r, io, 'hiders', 'Every beacon is lit');
      }
    }
  }
  if (g.mode === 'escape') {
    if (!g.exit && g.clock >= g.len * R.exitAt) {
      const c = placeExit(r, g.next || g.zone); g.exit = { lat: c.lat, lng: c.lng, prog: 0 };
      log(r, 'An exit has opened at the edge of the zone');
      toAll(r, io, { t: 'hint', kind: 'exit', text: `An exit has opened. ${R.exitNeed} wisps together there for ${Math.round(R.exitHold / 1000)} s escape and win.` });
    }
    if (g.exit) {
      const here = wispsAt(r, R, live, g.exit, R.exitReach, t), need = Math.min(R.exitNeed, live.filter(h => !h.quit).length);
      if (need > 0 && here.length >= need) g.exit.prog = Math.min(R.exitHold, g.exit.prog + dt); else g.exit.prog = Math.max(0, g.exit.prog - dt);
      if (g.exit.prog >= R.exitHold) { g.escaped = here.map(h => h.id); return endGame(r, io, 'hiders', `${here.map(h => h.name).join(' and ')} escaped`); }
    }
  }
}

// The mode's objectives are public: everyone (wanderers and the TV too) sees the beacons, the exit and the count.
function modeView(g, R) {
  return { mode: g.mode || 'classic',
    beacons: g.beacons ? g.beacons.map(b => ({ id: b.id, lat: b.lat, lng: b.lng, lit: b.lit, prog: Math.round(b.prog / R.beaconHold * 100) / 100 })) : null,
    rescues: g.rescues || 0, rescueGoal: R.rescueGoal,
    exit: g.exit ? { lat: g.exit.lat, lng: g.exit.lng, prog: Math.round(g.exit.prog / R.exitHold * 100) / 100 } : null,
    exitAt: Math.round(g.len * R.exitAt), exitNeed: R.exitNeed,
    event: g.event ? { k: g.event.k, name: EVENTS[g.event.k], until: g.event.until } : null,
    final: g.final ? { name: g.final.name, quietEnd: g.final.quietEnd } : null, pingEvery: g.pingEvery,
    results: g.results || null };
}

/* ---------------- what each player is allowed to see ---------------- */
// A player's id is their secret: whoever sends it in a join *is* that player. So it never leaves the server;
// everyone else knows them by `pub`, a separate random id that only names them.
function pubOf(io, p) { if (!p.pub) p.pub = io.hex(8); return p.pub; }
const pubOfId = (r, io, id) => { const p = r.players[id]; return p ? pubOf(io, p) : null; };
export function view(r, io, R, me) {
  const t = io.now(), g = r.game, s = r.settings, isHost = me.id === r.host, P = p => pubOf(io, p);
  const rules = { maxPlayers: R.maxPlayers, headStart: R.headStart, noCatchShrink: R.noCatchShrink, catchShrinkPct: R.catchShrinkPct,
    timeShrinkPct: R.timeShrinkPct, penaltyPing: R.penaltyPing, offlineAlert: R.offlineAlert, darkAfter: R.darkAfter, minRadius: R.minRadius, walk: R.walk };
  const players = all(r).map(p => ({ id: P(p), name: p.name, role: r.state === 'lobby' ? null : p.role,
    caught: !!p.caught, quit: !!p.quit, online: io.isOnline(p.id), host: p.id === r.host,
    seekerTimes: r.seekerCount[p.id] || 0, hasLoc: !!p.loc }));
  const out = { t: 'state', serverNow: t, code: r.code, state: r.state, brief: r.brief || null, settings: s, players, rules,
    you: { id: P(me), name: me.name, role: r.state === 'lobby' ? null : me.role, caught: !!me.caught, quit: !!me.quit, host: isHost,
      catchCode: r.state === 'play' && me.role === 'hider' && (!me.caught || (g && g.mode === 'rescue' && !me.quit)) ? me.catchCode : null,
      partner: me.partner ? (r.players[me.partner] || {}).name || null : null,
      ability: r.state !== 'lobby' && me.role === 'hider' && me.ability ? { k: me.ability.k, left: me.ability.left, armed: !!(me.veil || me.glow) } : null } };
  if (g) {
    out.game = { id: g.id, clock: g.clock, len: g.len, headEnd: g.headEnd, nextPing: g.nextPing, zone: g.zone, next: g.next, start: g.start,
      warnEnd: g.warnEnd, lastTrig: g.lastTrig, noCatch: R.noCatchShrink, log: g.log.slice(0, 6), catches: g.catches,
      over: g.over, why: g.why || null, startedAt: g.startedAt, paused: !!r.sos,
      left: hiders(r).filter(h => !h.caught).length, total: hiders(r).length, ...modeView(g, R) };
    const pos = [];
    const fresh = p => p.loc && t - p.locAt < R.darkAfter;
    if (r.state === 'play') {
      if (me.role === 'hider' && !me.caught) {
        for (const h of hiders(r)) if (h.loc) pos.push({ id: P(h), name: h.name, lat: h.loc.lat, lng: h.loc.lng, kind: 'hider', caught: h.caught, quit: !!h.quit, dark: !fresh(h), partner: h.id === me.partner });
        // Fair start: during the head start the wisps watch the wanderers live, so they can see nobody leaves the
        // start point early. The moment the head start ends, the wanderers disappear from the wisps' maps.
        if (!g.released) for (const k of seekers(r)) if (k.loc && !k.quit) pos.push({ id: P(k), name: k.name, lat: k.loc.lat, lng: k.loc.lng, kind: 'seeker', dark: !fresh(k), away: g.start ? Math.round(distM(k.loc, g.start)) : null });
      } else if (me.role === 'seeker' && !me.quit) {
        for (const k of seekers(r)) if (k.loc) pos.push({ id: P(k), name: k.name, lat: k.loc.lat, lng: k.loc.lng, kind: 'seeker', dark: !fresh(k) });
        out.pings = hiders(r).filter(h => !h.caught && h.ping).map(h => ({ id: P(h), name: h.name, ...h.ping }));
        if (g.echo) out.pings.push({ id: 'echo', name: 'Echo', echo: true, ...g.echo });
      }
    }
    out.positions = pos;
  }
  if (r.sos) {
    const sp = r.players[r.sos.pid];
    out.sos = { pid: pubOfId(r, io, r.sos.pid), name: sp ? sp.name : '?', state: r.sos.state, how: r.sos.how, silent: r.sos.silent,
      since: r.sos.since, going: r.sos.going.map(i => (r.players[i] || {}).name).filter(Boolean),
      youAreGoing: r.sos.going.includes(me.id) };
    // During an SOS everybody sees the player in trouble, and the responders, live.
    if (sp && sp.loc) out.sos.loc = { lat: sp.loc.lat, lng: sp.loc.lng, acc: sp.acc, at: sp.locAt };
    out.sos.responders = r.sos.going.map(i => r.players[i]).filter(p => p && p.loc && p.id !== me.id).map(p => ({ name: p.name, lat: p.loc.lat, lng: p.loc.lng }));
    if (me.id === r.sos.pid) out.sos.token = r.sos.token;
  }
  if (isHost) {
    out.checks = r.state === 'play' ? all(r).filter(p => p.alerted).map(p => ({ id: P(p), name: p.name })) : [];
    out.safety = r.safety;
  }
  if (r.state === 'over') {
    out.safetyCount = r.safety.length;
    const v = r.votes || {}, n = k => Object.values(v).filter(x => x === k).length;
    out.votes = { same: n('same'), other: n('other'), lobby: n('lobby'), mine: v[me.id] || null };
  }
  return out;
}
export function broadcast(r, io, R) { for (const p of all(r)) if (io.isOnline(p.id)) io.send(p.id, view(r, io, R, p)); }

/**
 * What the host's big screen shows: the zone, the clock, what has happened, and where everyone is,
 * live. It is made for an audience, away from the players: anyone who can see it sees every wisp.
 * It still gets no catch codes, player ids, SOS link, camera or audio, and no safety log.
 */
export function tvView(r, io, R) {
  const g = r.game, s = r.settings, t = io.now();
  const out = { t: 'tv', serverNow: io.now(), code: r.code, state: r.state, brief: r.brief || null,
    settings: { mode: s.mode, area: s.area, nogo: s.nogo, lenMin: s.lenMin, pingMin: s.pingMin, headMin: s.headMin, night: s.night, seekers: s.seekers, events: s.events, abilities: s.abilities },
    players: all(r).map(p => ({ name: p.name, role: r.state === 'lobby' ? null : p.role, caught: !!p.caught, quit: !!p.quit,
      online: io.isOnline(p.id), host: p.id === r.host })) };
  if (g) out.game = { id: g.id, clock: g.clock, len: g.len, headEnd: g.headEnd, nextPing: g.nextPing, pingEvery: g.pingEvery,
    zone: g.zone, next: g.next, start: g.start, warnEnd: g.warnEnd, lastTrig: g.lastTrig, noCatch: R.noCatchShrink,
    released: g.released, log: g.log.slice(0, 10), catches: g.catches.map(c => ({ name: c.name, by: c.by, c: c.c })),
    over: g.over, why: g.why || null, paused: !!r.sos, startedAt: g.startedAt, endedAt: g.endedAt,
    left: hiders(r).filter(h => !h.caught).length, total: hiders(r).length, ...modeView(g, R) };
  const sosPid = r.sos && r.sos.state === 'active' ? r.sos.pid : null;
  out.positions = all(r).map((p, i) => p.loc && { k: i, name: p.name, role: r.state === 'lobby' ? null : p.role, caught: !!p.caught, quit: !!p.quit,
    lat: p.loc.lat, lng: p.loc.lng, dark: t - p.locAt >= R.darkAfter, sos: p.id === sosPid }).filter(Boolean);
  if (r.sos) out.sos = { name: (r.players[r.sos.pid] || {}).name || '?', state: r.sos.state, how: r.sos.how, since: r.sos.since,
    going: r.sos.going.map(i => (r.players[i] || {}).name).filter(Boolean) };
  return out;
}

/**
 * Handle one message from a connection. `conn.pid` is the player behind it (null before they join);
 * `conn.reply(msg)` answers that connection directly. Returns what changed:
 *   { joined: pid }   the connection now belongs to this player
 *   { changed: true } room state changed and should be saved
 */
export function handle(r, io, R, conn, msg) {
  const t = io.now();
  if (msg.t === 'create' || msg.t === 'join') {
    const pid = typeof msg.pid === 'string' && /^[a-f0-9]{32}$/.test(msg.pid) ? msg.pid : io.hex(16);
    if (msg.t === 'create' && !r.host) r.host = pid;
    if (!r.host) { conn.reply({ t: 'error', text: 'No room with that code.' }); return {}; }
    let p = r.players[pid];
    if (!p) {
      if (all(r).length >= R.maxPlayers) { conn.reply({ t: 'error', text: 'This room is full (15 players).' }); return {}; }
      if (r.state !== 'lobby') { conn.reply({ t: 'error', text: 'This game has already started. Wait for the next round.' }); return {}; }
      p = { id: pid, name: cleanName(msg.name), role: null, caught: false, loc: null, locAt: 0, lastSeen: t };
      r.players[pid] = p; pubOf(io, p);
    } else if (msg.name) p.name = cleanName(msg.name);
    p.lastSeen = t; r.emptySince = null;
    conn.reply({ t: 'joined', pid, code: r.code });
    return { joined: pid, changed: true, broadcast: true };
  }
  if (msg.t === 'tv') { // a TV screen linking itself with the code from the host's phone
    if (!r.host) { conn.reply({ t: 'error', closed: true, text: 'There is no open room with that code.' }); return {}; }
    if (!r.tvKey) { conn.reply({ t: 'error', text: 'Wrong room code or password. Check them on the host’s phone, under “Show the game on a TV or laptop”.' }); return {}; }
    if (String(msg.key || '') !== r.tvKey) {
      // Six digits, and five wrong tries throw the code away, so it can't be guessed.
      if (++r.tvFails >= 5) { r.tvKey = null; r.tvFails = 0; }
      conn.reply({ t: 'error', text: 'Wrong room code or password. Check them on the host’s phone, under “Show the game on a TV or laptop”.' }); return { changed: true };
    }
    r.tvFails = 0;
    return { tv: true };
  }
  const p = conn.pid && r.players[conn.pid];
  if (!p) return {};
  p.lastSeen = t;
  const isHost = p.id === r.host, g = r.game;
  const changed = { changed: true, broadcast: true };
  switch (msg.t) {
    case 'loc': {
      const lat = +msg.lat, lng = +msg.lng;
      if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return {};
      const first = !p.loc;
      p.loc = { lat, lng }; p.acc = Math.min(+msg.acc || 0, 9999); p.locAt = t;
      if (p.acc <= R.roughFix) {
        p.good = { lat, lng, acc: p.acc, at: t };
        // distance for the awards: steps bigger than the GPS error, while actually playing
        if (r.state === 'play' && p.stat && !r.sos && !p.quit && !(p.role === 'hider' && p.caught)) {
          const d = p.statPt ? distM(p.statPt, p.good) : 0;
          if (!p.statPt) p.statPt = { lat, lng };
          else if (d >= Math.max(15, p.acc)) { if (d < 400) p.stat.dist += d; p.statPt = { lat, lng }; }
        }
      }
      // A new room starts where the host is: their first location becomes the start point (centre of the first circle).
      if (isHost && r.state === 'lobby' && !r.settings.area) { r.settings.area = { lat, lng, r: r.settings.night ? AREA_NIGHT : AREA_DAY }; return changed; }
      // Lobby lists who has location; everything else is sent with the next tick.
      return first ? changed : {};
    }
    case 'hb': return {};
    case 'tvKey': { // host: get the TV code, or a new one (which unlinks any TV already showing the room)
      if (!isHost) return {};
      if (msg.renew || !r.tvKey) { r.tvKey = String(io.randomInt(100000, 1000000)); r.tvFails = 0; }
      io.send(p.id, { t: 'tvKey', key: r.tvKey, code: r.code });
      return { changed: true, tvReset: !!msg.renew };
    }
    case 'settings': {
      if (!isHost || r.state !== 'lobby' || r.brief) return {}; // settings are locked once the briefing starts
      const s = r.settings, x = msg.patch || {};
      if ('seekers' in x) s.seekers = Math.max(1, Math.min(3, x.seekers | 0));
      if ('fair' in x) s.fair = !!x.fair;
      if ('events' in x) s.events = !!x.events;
      if ('abilities' in x) s.abilities = !!x.abilities;
      if ('mode' in x && MODES.includes(x.mode)) s.mode = x.mode;
      if ('night' in x) { s.night = !!x.night; s.lenMin = s.night ? 40 : 60; if (s.area) s.area.r = s.night ? AREA_NIGHT : AREA_DAY; }
      if ('lenMin' in x) s.lenMin = Math.max(10, Math.min(180, x.lenMin | 0));
      if ('pingMin' in x) s.pingMin = Math.max(1, Math.min(15, x.pingMin | 0));
      if ('headMin' in x) s.headMin = Math.max(1, Math.min(5, x.headMin | 0));
      if ('emergency' in x) s.emergency = String(x.emergency).replace(/[^0-9+]/g, '').slice(0, 6) || '112';
      if ('area' in x && x.area) { const a = x.area; if (isFinite(a.lat) && isFinite(a.lng)) s.area = { lat: +a.lat, lng: +a.lng, r: Math.max(AREA_MIN, Math.min(3000, +a.r || AREA_DAY)) }; }
      if ('nogoAdd' in x && s.nogo.length < 12) { const n = x.nogoAdd; if (n && isFinite(n.lat) && isFinite(n.lng)) s.nogo.push({ id: io.hex(4), lat: +n.lat, lng: +n.lng, r: Math.max(10, Math.min(300, +n.r || 40)) }); }
      if ('nogoRemove' in x) s.nogo = s.nogo.filter(n => n.id !== x.nogoRemove);
      s.seekers = Math.min(s.seekers, Math.max(1, Math.min(3, all(r).length - 2)));
      return changed;
    }
    case 'start': {
      if (!isHost || r.state !== 'lobby' || r.brief) return {};
      const err = cantStart(r);
      if (err) { io.send(p.id, { t: 'error', text: err }); return {}; }
      // Everyone first reads how to play; tick() draws the roles when the briefing ends.
      const len = r.settings.mode && r.settings.mode !== 'classic' ? Math.round(R.briefing * 5 / 4) : R.briefing; // a 5th card for the mode
      r.brief = { until: t + len, len };
      return { ...changed, started: true };
    }
    case 'catch': {
      // Rescue mode: a wisp still glowing scans a caught wisp's code to relight them. Same limits as a catch.
      const rescuing = g && g.mode === 'rescue' && p.role === 'hider' && !p.caught;
      if (r.state !== 'play' || r.sos || (p.role !== 'seeker' && !rescuing) || p.quit || !g.released) { io.send(p.id, { t: 'catchResult', ok: false, text: rescuing || p.role === 'hider' ? 'You can’t relight anyone right now.' : 'You can’t catch anyone right now.' }); return {}; }
      // Wrong codes are limited (a 4-digit code could otherwise be guessed in seconds), and a catch only counts
      // up close: when both phones have a fresh location and are clearly apart, it's refused.
      p.catchFails = (p.catchFails || []).filter(x => t - x < 60e3);
      if (p.catchFails.length >= R.catchTries) {
        const wait = Math.ceil((p.catchFails[0] + 60e3 - t) / 1000);
        io.send(p.id, { t: 'catchResult', ok: false, text: `Too many wrong codes. Try again in ${wait} s.` }); return {};
      }
      const m = String(msg.code || '').match(/(\d{4})/);
      const h = m && hiders(r).find(x => (rescuing ? x.caught && !x.quit : !x.caught) && x.catchCode === m[1]);
      if (!h) { p.catchFails.push(t); io.send(p.id, { t: 'catchResult', ok: false, text: rescuing ? 'That code doesn’t match a caught wisp.' : 'That code doesn’t match any wisp still in the game.' }); return {}; }
      const near = (a, b) => !a.loc || !b.loc || t - a.locAt >= R.darkAfter || t - b.locAt >= R.darkAfter ||
        distM(a.loc, b.loc) <= R.catchReach + Math.min(a.acc || 0, 100) + Math.min(b.acc || 0, 100);
      if (!near(p, h)) { p.catchFails.push(t); io.send(p.id, { t: 'catchResult', ok: false, text: 'You’re too far away. Scan their code up close.' }); return {}; }
      if (rescuing) {
        h.caught = false; h.caughtAt = null; h.lastPen = g.clock; g.rescues++; if (p.stat) p.stat.rescues++;
        log(r, `${p.name} relit ${h.name} · ${g.rescues} of ${R.rescueGoal}`);
        io.send(p.id, { t: 'catchResult', ok: true, text: `You relit ${h.name}!` });
        io.send(h.id, { t: 'rescued', by: p.name });
        toAll(r, io, { t: 'hint', kind: 'rescue', text: `A wisp has been relit: ${g.rescues} of ${R.rescueGoal}.` }, h.id);
        if (g.rescues >= R.rescueGoal) endGame(r, io, 'hiders', `The wisps relit ${R.rescueGoal} of their own`);
        return changed;
      }
      h.caught = true; h.caughtAt = g.clock; h.everCaught = true; h.veil = h.glow = false; if (p.stat) p.stat.catches++; g.catches.push({ name: h.name, by: p.name, at: t, c: g.clock }); g.lastTrig = g.clock;
      log(r, `${p.name} scanned ${h.name}’s QR code`);
      io.send(p.id, { t: 'catchResult', ok: true, text: `You caught ${h.name}!` });
      io.send(h.id, { t: 'caught', by: p.name });
      if (hiders(r).every(x => x.caught)) endGame(r, io, 'seekers'); else shrink(r, R, R.catchShrinkPct, 'catch');
      return changed;
    }
    case 'ptt': { // walkie-talkie: relayed only to your own team
      if (r.state !== 'play' || typeof msg.data !== 'string' || msg.data.length > 600000) return {};
      if (p.quit || (p.role === 'hider' && p.caught)) return {};
      for (const o of all(r)) if (o.id !== p.id && o.role === p.role && !o.quit && !(o.role === 'hider' && o.caught)) io.send(o.id, { t: 'ptt', from: p.name, data: msg.data, mime: String(msg.mime || '').slice(0, 60) });
      return {};
    }
    case 'sos': {
      if (r.state !== 'play' || (r.sos && r.sos.state === 'active')) return {};
      const token = r.code + io.hex(16); // the room code up front lets the live page find this room
      r.sos = { pid: p.id, since: t, state: 'active', silent: !!msg.silent, token, going: [], how: null };
      r.live[token] = { pid: p.id, name: p.name, created: t, endedAt: null };
      slog(r, io, `SOS from ${p.name}${msg.silent ? ' (silent)' : ''}. Game paused for everyone`);
      log(r, `SOS from ${p.name} · game paused`);
      toAll(r, io, { t: 'sosAlarm', name: p.name }, p.id);
      return changed;
    }
    case 'sosmedia': { // live feed from the player in trouble: audio segments and camera frames
      if (!r.sos || r.sos.pid !== p.id || r.sos.state !== 'active') return {};
      if (typeof msg.data !== 'string' || msg.data.length > 900000) return {};
      const kind = msg.kind === 'frame' ? 'frame' : 'audio';
      if (io.sosMedia) io.sosMedia(r.sos.token, kind, msg.data, t);
      toAll(r, io, { t: 'sosmedia', kind, data: msg.data, mime: String(msg.mime || '').slice(0, 60) }, p.id);
      return {};
    }
    case 'going': {
      if (!r.sos || r.sos.state !== 'active' || r.sos.pid === p.id || r.sos.going.includes(p.id)) return {};
      r.sos.going.push(p.id); slog(r, io, `${p.name} is on the way`);
      return changed;
    }
    case 'safe': case 'hostSafe': case 'hostFalse': {
      if (!r.sos || r.sos.state !== 'active') return {};
      if (msg.t === 'safe' && r.sos.pid !== p.id) return {};
      if (msg.t !== 'safe' && !isHost) return {};
      const sp = r.players[r.sos.pid] || { name: '?' };
      r.sos.state = 'resolved'; r.sos.how = msg.t === 'hostFalse' ? 'false' : 'safe';
      slog(r, io, msg.t === 'hostFalse' ? `Host marked ${sp.name}’s SOS as a false alarm` : msg.t === 'safe' ? `${sp.name} marked themselves safe` : `Host marked ${sp.name} safe after checking`);
      const lt = r.live[r.sos.token]; if (lt) lt.endedAt = t;
      return changed;
    }
    case 'resume': {
      if (!isHost || !r.sos || r.sos.state !== 'resolved') return {};
      r.sos = null; if (g) g.last = t; log(r, 'Game resumed by host'); slog(r, io, 'Host resumed the game');
      return changed;
    }
    case 'endGame': {
      if (!isHost || r.state !== 'play') return {};
      if (r.sos) { const lt = r.live[r.sos.token]; if (lt && !lt.endedAt) lt.endedAt = t; r.sos.state = 'resolved'; }
      slog(r, io, 'Host ended the game'); endGame(r, io, r.sos ? 'sos' : 'ended'); r.sos = null;
      return changed;
    }
    case 'checkOk': {
      if (!isHost) return {};
      const o = all(r).find(x => x.pub && x.pub === msg.pid); if (o && o.alerted) { o.alerted = false; o.lastSeen = t; slog(r, io, `Host checked on ${o.name}: OK`); }
      return changed;
    }
    case 'ability': return useAbility(r, io, R, p);
    case 'vote': { // after a game: rematch, another mode, or back to the lobby. The host still decides.
      if (r.state !== 'over' || !['same', 'other', 'lobby'].includes(msg.v)) return {};
      r.votes = r.votes || {}; r.votes[p.id] = msg.v; return changed;
    }
    case 'rematch': {
      if (!isHost || r.state !== 'over') return {};
      r.state = 'lobby'; r.game = null; r.sos = null; r.votes = {};
      for (const o of all(r)) { o.role = null; o.caught = false; o.quit = false; o.ping = null; o.partner = null; }
      for (const o of all(r)) if (!io.isOnline(o.id)) delete r.players[o.id];
      return changed;
    }
    case 'quit': { // leave this round but stay in the room as a spectator
      if (r.state !== 'play' || p.quit || !p.role) return {};
      if (p.role === 'hider' && p.caught) return {};
      if (r.sos) { io.send(p.id, { t: 'error', text: 'You can’t quit while an SOS is open.' }); return {}; }
      p.quit = true;
      if (p.role === 'hider') {
        p.caught = true; p.caughtAt = g.clock; p.ping = null; // out of the game: their light goes off and seekers stop getting pings
        log(r, `${p.name} quit`);
        if (hiders(r).every(x => x.caught)) endGame(r, io, 'seekers', `${p.name}, the last wisp, quit`);
      } else {
        log(r, `${p.name} (wanderer) quit`);
        if (!activeSeekers(r).length) endGame(r, io, 'hiders', `${p.name}, the last wanderer, quit`);
      }
      return changed;
    }
    case 'leave': {
      if (r.state === 'play') return {};
      delete r.players[p.id];
      if (r.host === p.id) { const next = Object.keys(r.players)[0]; r.host = next || r.host; }
      return { ...changed, left: p.id };
    }
  }
  return {};
}

/* ---------------- uploads and the public live page ---------------- */
const SAFE = /^[A-Za-z0-9_-]+$/;

/** Check an upload before storing it. Returns { error } or { key, clip? } */
export function planUpload(r, io, q, contentType) {
  const p = r.players[q.get('pid') || ''];
  const kind = q.get('kind') === 'sos' ? 'sos' : 'pov';
  if (!p) return { status: 403, error: 'not in room' };
  const ext = /mp4/.test(contentType || '') ? 'mp4' : 'webm';
  const file = io.hex(8) + '.' + ext;
  if (kind === 'sos') {
    const token = q.get('token') || '', lt = r.live[token];
    if (!lt || lt.pid !== p.id) return { status: 403, error: 'not your SOS' };
    return { key: `sos/${token}/${file}` };
  }
  const gid = q.get('game') || '';
  if (!r.game || r.game.id !== gid || !SAFE.test(gid)) return { status: 400, error: 'game not found' };
  const t0 = +q.get('t0') || 0, t1 = +q.get('t1') || 0;
  return { key: `pov/${r.code}/${gid}/${file}`, clip: { gid, file, name: p.name, pid: p.id, role: p.role, cam: q.get('cam') === 'front' ? 'front' : 'back', t0, t1 } };
}

export function reel(r, gid) {
  return (r.clips[gid] || []).slice().sort((a, b) => a.t0 - b.t0).map(({ pid, ...c }) => ({ ...c, url: `/media/${r.code}/${gid}/${c.file}` }));
}

/** Data for the emergency contacts' live page, or null once the link has expired. */
export function liveInfo(r, io, token, hasFrame) {
  const lt = r.live[token];
  if (!lt || (lt.endedAt && io.now() - lt.endedAt > 3600e3)) return null;
  const p = r.players[lt.pid];
  return { name: lt.name, active: !lt.endedAt, since: lt.created, endedAt: lt.endedAt,
    loc: p && p.loc ? { lat: p.loc.lat, lng: p.loc.lng, acc: p.acc, at: p.locAt } : null, hasFrame,
    emergency: r.settings.emergency };
}
