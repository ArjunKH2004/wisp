// WISP big screen: the host's shareable link (/tv?room=CODE) plus a password shows the room on a TV
// or desktop for an audience. It is read-only: the map shows the zone closing in and everyone moving live, the panel
// shows who is still glowing, and big pop-ups mark every catch, zone change and other major moment.
(() => {
'use strict';
const { WORDMARK, CREDITS, makeMap, drawZones } = window.WISP;
const $ = s => document.querySelector(s);
const FX = window.PIXFX; // pixel effects (pixfx.js)
const tv = $('#tv');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const fmt = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const store = { get() { try { return JSON.parse(localStorage.getItem('wisp:tv')) || null; } catch (e) { return null; } },
  set(v) { try { localStorage.setItem('wisp:tv', JSON.stringify(v)); } catch (e) {} }, del() { try { localStorage.removeItem('wisp:tv'); } catch (e) {} } };
const cleanCode = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
// Pixel sprites (see /sprites and tools/make-sprites.py): a burning flame, or the grey outline of one that went out.
const flame = (cls = '') => cls === 'dead' ? '<span class="fl pxdead" aria-hidden="true"></span>' : `<span class="fl pxflame ${cls}" aria-hidden="true"></span>`;
const names = list => list.length <= 1 ? list.join('') : list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1];

/* ================= linking ================= */
let link = null, ws = null, S = null, recvAt = 0, retryT = null;
const fromUrl = cleanCode(new URLSearchParams(location.search).get('room'));
const saved = store.get();
if (saved && (!fromUrl || saved.room === fromUrl)) link = saved;

function setup(msg) {
  disconnect(); S = null; built = false; map = null;
  const room = fromUrl || (link && link.room) || '';
  tv.className = 'setup';
  tv.innerHTML = `<form class="card" id="f" autocomplete="off">
    <div class="lockup">${WORDMARK(92)}<p class="tag">stay unseen</p></div>
    <h2>Show a game on this screen</h2>
    <p class="dim">The host finds the link and password on their phone, in the room lobby under <b>Show the game on a TV or laptop</b>. It's made for an audience: everyone appears on the map, moving live.</p>
    <label for="rc">Room code</label><input id="rc" maxlength="4" value="${esc(room)}" placeholder="ABCD" required>
    <label for="pw">Password</label><input id="pw" inputmode="numeric" maxlength="6" placeholder="6 digits" required ${room ? 'autofocus' : ''}>
    ${msg ? `<p class="err" role="alert">${esc(msg)}</p>` : ''}
    <button class="go">Show the game</button>
    ${CREDITS}
  </form>`;
  if (!room) $('#rc').focus();
  WISP.introWisp(tv);
  $('#f').onsubmit = e => {
    e.preventDefault();
    const r = cleanCode($('#rc').value), k = $('#pw').value.replace(/\D/g, '');
    if (r.length !== 4 || k.length !== 6) { setup('Enter the 4-character room code and the 6-digit password.'); return; }
    link = { room: r, key: k }; store.set(link); connect();
  };
}

function connect() {
  clearTimeout(retryT); disconnect();
  if (!built) { tv.className = 'setup'; tv.innerHTML = `<div class="card"><div class="lockup">${WORDMARK(92)}<p class="tag">Connecting…</p></div></div>`; }
  const sock = ws = new WebSocket(WISP.WS_ROOT + 'ws?room=' + link.room);
  sock.onopen = () => sock.send(JSON.stringify({ t: 'tv', key: link.key }));
  sock.onmessage = e => { let m; try { m = JSON.parse(e.data); } catch (err) { return; } onMsg(m); };
  sock.onclose = e => {
    if (ws !== sock) return; ws = null;
    if (e.code === 4001) { link = null; store.del(); setup('The host made a new password, so this screen was unlinked.'); return; }
    if (e.code === 4002) { closedFinal(); return; }
    if (link) { setConn(false); retryT = setTimeout(connect, 2000); }
  };
}
function disconnect() { clearTimeout(retryT); if (ws) { ws.onclose = null; try { ws.close(); } catch (e) {} ws = null; } }

function onMsg(m) {
  if (m.t === 'error') { if (m.closed && (built || (saved && link === saved))) { closedFinal(); return; } link = null; store.del(); setup(m.text.replace('under Big screen', 'under “Show the game on a TV or laptop”')); return; } // (older servers still say “Big screen”)
  if (m.t !== 'tv') return;
  const prev = S; S = m; recvAt = Date.now();
  if (!built) build();
  setConn(true);
  events(prev, m);
  update();
}

/* ================= layout ================= */
let built = false, map = null, startMk = null, zoneKey = '', fitKey = '';
function build() {
  built = true; people.clear();
  tv.className = 'live';
  tv.innerHTML = `<div class="stage">
    <div class="mapbox">
      <div id="map"></div>
      <div class="mtop"><div class="chip brandchip">${WORDMARK(40)}<span id="rcode"></span></div><div id="phase" class="phase"></div><button id="fs" class="chip fsb">Full screen</button></div>
      <div id="sos" class="sos" hidden></div>
      <div id="over" class="over" hidden></div>
      <div id="brief" class="tvbrief" hidden></div>
      <div id="pops" class="pops" aria-live="polite"></div>
      <div id="mini" class="mini" aria-live="polite"></div>
      <div id="zinfo" class="zinfo"></div>
      <div id="conn" class="conn" hidden>Reconnecting…</div>
      <div id="closed" class="closed" hidden></div>
    </div>
    <aside class="panel" id="panel"></aside>
  </div>`;
  const c = S.settings.area || { lat: 20, lng: 0 };
  map = makeMap($('#map'), c, S.settings.area ? 15 : 1.5, 0.5);
  ['dragPan', 'scrollZoom', 'boxZoom', 'keyboard', 'doubleClickZoom', 'touchZoomRotate'].forEach(h => map[h] && map[h].disable());
  const el = document.createElement('div'); el.className = 'startpin'; el.innerHTML = '<span>Start</span><i>★</i>';
  startMk = new maplibregl.Marker({ element: el, anchor: 'bottom' });
  map.on('load', () => { zoneKey = ''; fitKey = ''; drawMap(); });
  $('#fs').onclick = () => { const d = document.documentElement; (document.fullscreenElement ? document.exitFullscreen() : d.requestFullscreen()).catch(() => {}); };
  document.addEventListener('fullscreenchange', () => { $('#fs').textContent = document.fullscreenElement ? 'Exit full screen' : 'Full screen'; });
  keepAwake();
}
const setConn = ok => { const c = $('#conn'); if (c) c.hidden = ok; };

/* ================= room closed ================= */
// The room is closed when nobody is left in it, or nobody has been connected for a minute.
// If players come back, the screen picks the game up again by itself.
const CLOSE_AFTER = 60e3;
let lastOnline = Date.now();
function isClosed() {
  if (!S) return false;
  if (S.players.some(p => p.online)) { lastOnline = Date.now(); return false; }
  return !S.players.length || Date.now() - lastOnline >= CLOSE_AFTER;
}
const closedCard = (code, final) => `<div class="card"><div class="lockup">${WORDMARK(92)}<p class="tag">stay unseen</p></div>
  <div class="big ended">Room closed</div>
  <p>${final ? `Room ${esc(code)} has closed.` : `Everyone has left room ${esc(code)}.`}</p>
  <p class="dim">${final ? 'Start a new room on a phone, then link this screen with its password.' : 'If players come back, the game shows here again.'}</p>
  <button class="go" id="another">Show another room</button>${CREDITS}</div>`;
function closedFinal() {
  const code = link ? link.room : '';
  disconnect(); link = null; store.del(); S = null; built = false; map = null;
  tv.className = 'setup closedpage'; tv.innerHTML = closedCard(code, true);
  $('#another').onclick = () => setup();
}
setInterval(() => { if (S && built) update(); }, 5000);

/* ================= live values ================= */
const live = () => S && S.game && S.state === 'play' && !S.game.paused;
const clock = () => !S || !S.game ? 0 : S.game.clock + (live() ? Date.now() - recvAt : 0);
const host = () => { const h = S.players.find(p => p.host); return h ? h.name : 'the host'; };

function drawMap() {
  if (!map) return;
  const g = S.game, s = S.settings;
  const zone = g && S.state !== 'lobby' ? g.zone : s.area, next = g && S.state === 'play' ? g.next : null;
  const zk = JSON.stringify([zone, next, s.nogo]);
  if (zk !== zoneKey) { zoneKey = zk; drawZones(map, zone, next, s.nogo); }
  const start = g ? g.start : s.area;
  if (start && (S.state === 'lobby' || (g && clock() < g.headEnd + 60e3))) startMk.setLngLat([start.lng, start.lat]).addTo(map); else startMk.remove();
  // Frame the whole zone, and the next one while it is closing in.
  if (zone) {
    const fk = JSON.stringify([zone.lat, zone.lng, zone.r]);
    if (fk !== fitKey) {
      fitKey = fk;
      const { offset } = window.WISP, a = offset(zone, -zone.r, -zone.r), b = offset(zone, zone.r, zone.r);
      const box = $('.mapbox').getBoundingClientRect(), pad = Math.round(Math.min(box.width, box.height) * 0.09);
      map.fitBounds([[a.lng, a.lat], [b.lng, b.lat]], { padding: { top: pad + 50, bottom: pad + 40, left: pad, right: pad }, duration: reduced ? 0 : 1600 });
    }
  }
}

// Everyone, live: wisps are flames, wanderers moonlight diamonds, the caught grey, an SOS red.
// Markers glide to each new position rather than jumping.
const people = new Map();
function drawPeople() {
  if (!map) return;
  const keep = new Set();
  for (const p of S.positions || []) {
    const key = p.k + ':' + p.name; keep.add(key);
    const kind = p.sos ? 'sos' : S.state === 'lobby' ? 'lobby' : p.role === 'seeker' ? (p.quit ? 'gone' : 'wand') : p.caught ? 'gone' : 'wisp';
    const html = `<div class="lb">${esc(p.name)}${p.dark ? ' · no signal' : ''}</div>${kind === 'wisp' ? `<b class="glow">${flame('lit')}</b>` : '<i></i>'}`;
    let m = people.get(key);
    if (!m) {
      const el = document.createElement('div');
      m = { el, html: '', cls: '', at: [p.lng, p.lat], mk: new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat([p.lng, p.lat]).addTo(map) };
      people.set(key, m);
    }
    const cls = 'who ' + kind + (p.dark ? ' dark' : '');
    if (m.cls !== cls) { m.el.className = cls; m.cls = cls; }
    if (m.html !== html) { m.el.innerHTML = html; m.html = html; }
    if (m.to ? m.to[0] !== p.lng || m.to[1] !== p.lat : m.at[0] !== p.lng || m.at[1] !== p.lat) glide(m, [p.lng, p.lat]);
  }
  for (const [key, m] of people) if (!keep.has(key)) { m.mk.remove(); people.delete(key); }
  drawGoals();
}
// Game-mode objectives: beacons and the exit sit still, so they are plain markers.
const goals = new Map();
function drawGoals() {
  const g = S.game, keep = new Set(), pct = v => Math.round(v * 100) + '%';
  const put1 = (key, at, html, cls) => {
    keep.add(key); let m = goals.get(key);
    if (!m) { const el = document.createElement('div'); m = { el, html: '', mk: new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat([at.lng, at.lat]).addTo(map) }; goals.set(key, m); }
    m.mk.setLngLat([at.lng, at.lat]); m.el.className = 'goal ' + cls;
    if (m.html !== html) { m.el.innerHTML = html; m.html = html; }
  };
  if (g && S.state !== 'lobby') {
    for (const b of g.beacons || []) put1('b' + b.id, b, `<div class="lb">${b.lit ? 'Lit' : b.prog > 0 ? 'Beacon ' + pct(b.prog) : 'Beacon'}</div><i></i>`, 'beacon' + (b.lit ? ' lit' : ''));
    if (g.exit) put1('exit', g.exit, `<div class="lb">${g.exit.prog > 0 ? 'Exit ' + pct(g.exit.prog) : 'Exit'}</div><i></i>`, 'exit');
  }
  for (const [key, m] of goals) if (!keep.has(key)) { m.mk.remove(); goals.delete(key); }
}
function modeLine(g, c) {
  const ev = g.event ? `<div class="sec"><div class="lbl">Event</div><p><span class="hi">${esc(g.event.name)}</span>${g.event.k === 'echo' ? '' : ` · <span class="mono">${fmt(g.event.until - c)}</span>`}</p></div>` : '';
  const fin = g.final ? `<div class="sec"><div class="lbl">Last wisp standing</div><p><span class="hi">${esc(g.final.name)}</span></p></div>` : '';
  return ev + fin + modeOnly(g, c);
}
function modeOnly(g, c) {
  const M = WISP.MODES[g.mode]; if (!M || g.mode === 'classic') return '';
  let v = '';
  if (g.mode === 'beacons' && g.beacons) v = `<span class="hi">${g.beacons.filter(b => b.lit).length}</span> of ${g.beacons.length} beacons lit`;
  if (g.mode === 'rescue') v = `<span class="hi">${g.rescues}</span> of ${g.rescueGoal} wisps relit`;
  if (g.mode === 'escape') v = g.exit ? `The exit is open${g.exit.prog > 0 ? ' · <span class="hi">' + Math.round(g.exit.prog * 100) + '%</span>' : ''}` : `The exit opens in <span class="mono">${fmt(g.exitAt - c)}</span>`;
  return `<div class="sec"><div class="lbl">${esc(M.name)} mode</div><p>${v}</p></div>`;
}
function glide(m, to) {
  const from = m.mk.getLngLat().toArray(), t0 = performance.now(), dur = reduced ? 0 : 900;
  m.to = to;
  const step = now => {
    if (m.to !== to) return;
    const k = dur ? Math.min(1, (now - t0) / dur) : 1, e = 1 - Math.pow(1 - k, 3);
    m.mk.setLngLat([from[0] + (to[0] - from[0]) * e, from[1] + (to[1] - from[1]) * e]);
    if (k < 1) requestAnimationFrame(step); else { m.at = to; m.to = null; }
  };
  requestAnimationFrame(step);
}

const cache = {};
function put(id, html) { if (cache[id] === html) return; cache[id] = html; const el = document.getElementById(id); if (el) el.innerHTML = html; }

function update() {
  if (!S || !built) return;
  const g = S.game, st = S.state, c = clock();
  $('#rcode').textContent = 'Room ' + S.code;
  const cl = $('#closed'), shut = isClosed();
  if (shut && cl.hidden) { cl.innerHTML = closedCard(S.code, false); $('#another').onclick = () => { link = null; store.del(); setup(); }; clearPops(); }
  cl.hidden = !shut;
  drawMap();
  drawPeople();
  drawBrief();

  // phase banner at the top of the map
  let ph = '';
  if (st === 'lobby') ph = `<b>Gathering</b><span>${S.players.length} of 15 in the room</span>`;
  else if (st === 'over') ph = `<b>Game over</b><span>${fmt((g.endedAt || 0) - g.startedAt)} played</span>`;
  else if (g.paused) ph = `<b class="red">Paused for safety</b>`;
  else if (c < g.headEnd) ph = `<b>Head start</b><span>The wanderers set out in <em class="mono">${fmt(g.headEnd - c)}</em></span>`;
  else ph = `<b>The hunt is on</b><span>${g.left} of ${g.total} wisps still glowing</span>`;
  put('phase', ph);

  // zone line under the map
  let zi = '';
  if (g && st === 'play') {
    const z = g.zone;
    if (g.next) zi = `<span class="pill warn">Zone closing to ${Math.round(g.next.r * 2)} m in <em class="mono">${fmt(g.warnEnd - c)}</em></span>`;
    else if (c >= g.headEnd) zi = `<span class="pill">Zone ${Math.round(z.r * 2)} m across</span><span class="pill">No catch → shrinks in <em class="mono">${fmt(g.lastTrig + g.noCatch - c)}</em></span>`;
    else zi = `<span class="pill">Zone ${Math.round(z.r * 2)} m across</span>`;
    if (c >= g.headEnd) zi += `<span class="pill">Next glimpse <em class="mono">${fmt(g.nextPing - c)}</em></span>`;
  } else if (st === 'lobby' && S.settings.area) zi = `<span class="pill">★ Start point · play area ${Math.round(S.settings.area.r * 2)} m across</span>${S.settings.nogo.length ? `<span class="pill nogo">${S.settings.nogo.length} no-go area${S.settings.nogo.length > 1 ? 's' : ''}</span>` : ''}`;
  else if (st === 'lobby') zi = `<span class="pill">Waiting for ${esc(host())} to set the start point</span>`;
  put('zinfo', zi);

  // SOS banner
  const sos = $('#sos'), sv = S.sos;
  if (sv) {
    sos.hidden = false; sos.className = 'sos ' + sv.state;
    put('sos', sv.state === 'active'
      ? `<div class="kick">SOS</div><h2>Game paused for safety</h2><p>${esc(sv.name)} asked for help. ${sv.going.length ? `On the way: ${esc(names(sv.going))}.` : 'They show in red on the map.'}</p>`
      : `<div class="kick">Resolved</div><h2>${sv.how === 'false' ? 'False alarm' : esc(sv.name) + ' is safe'}</h2><p>Waiting for ${esc(host())} to resume the game.</p>`);
  } else sos.hidden = true;

  // game over
  const ov = $('#over');
  if (st === 'over' && g) {
    ov.hidden = false;
    const w = g.over, head = w === 'seekers' ? 'Wanderers win' : w === 'hiders' ? 'Wisps win' : w === 'sos' ? 'Ended for safety' : 'Game ended';
    const left = S.players.filter(p => p.role === 'hider' && !p.caught).map(p => p.name);
    put('over', `<div class="card"><div class="big ${w}">${head}</div>
      <p>${g.why ? esc(g.why) + '. ' : ''}${w === 'sos' ? 'The host ended the game after an SOS.' : left.length ? 'Still glowing: ' + esc(names(left)) : 'Every wisp was found.'}</p>
      <p class="dim">${fmt((g.endedAt || 0) - g.startedAt)} played · ${g.catches.length} caught · rematch in the same room any time</p></div>`);
  } else ov.hidden = true;

  panel(c);
}

// After the host presses Start: the how-to-play cards, side by side, with the countdown to the draw.
function drawBrief() {
  const el = $('#brief'), b = S.state === 'lobby' ? S.brief : null;
  if (!b) { el.hidden = true; el.dataset.on = ''; return; }
  if (!el.dataset.on) {
    el.dataset.on = '1';
    el.innerHTML = `<div class="tvbrief-in"><div class="lbl">How to play</div><div class="howrow">${WISP.HOWTO(S.settings).map(c => WISP.howCard(c)).join('')}</div>
      <p class="dim">Roles are drawn in <b id="bleft"></b></p></div>`;
  }
  el.hidden = false;
  const left = Math.max(0, b.until - (S.serverNow + (Date.now() - recvAt)));
  $('#bleft').textContent = Math.ceil(left / 1000) + ' s';
}
function panel(c) {
  const g = S.game, st = S.state, P = S.players;
  if (st === 'lobby') {
    const url = WISP.ROOT + '?join=' + S.code;
    const qr = qrcode(0, 'M'); qr.addData(url); qr.make();
    const s = S.settings;
    put('panel', `<div class="sec join"><div class="lbl">Join on your phone</div><div class="code">${esc(S.code)}</div>
      <div class="qr">${qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true })}</div><p class="dim">${esc(WISP.SHOW_ROOT)} · room code ${esc(S.code)}</p></div>
      <div class="sec"><div class="lbl">In the room · ${P.length}/15</div><div class="roster lobby">${P.map(p => `<div class="pl${p.online ? '' : ' off'}" data-n="${esc(p.name)}"><i></i>${esc(p.name)}${p.host ? '<small>host</small>' : ''}</div>`).join('')}</div></div>
      <div class="sec"><div class="lbl">This game</div><p>${s.mode && s.mode !== 'classic' ? `<b>${esc(WISP.MODES[s.mode].name)} mode.</b> ${esc(WISP.MODES[s.mode].goal)} ` : ''}${s.seekers} wanderer${s.seekers > 1 ? 's' : ''}, drawn at random · ${s.lenMin} min · a glimpse every ${s.pingMin} min${s.events ? ' · events on' : ''}${s.abilities ? ' · wisp abilities' : ''}${s.night ? ' · night mode, wisps in pairs' : ''}</p><p class="dim">Waiting for ${esc(host())} to start.</p></div>`);
    markNew();
    return;
  }
  const wisps = P.filter(p => p.role === 'hider'), wand = P.filter(p => p.role === 'seeker');
  const left = g.len - c, pct = Math.min(100, c / g.len * 100);
  const marks = g.catches.map(k => `<i style="left:${(k.c / g.len * 100).toFixed(2)}%" title="${esc(k.name)}"></i>`).join('');
  put('panel', `<div class="sec clock"><div class="lbl">${st === 'over' ? 'Final time' : g.paused ? 'Paused' : 'Time left'}</div><div class="time mono" id="tl"></div>
      <div class="bar"><span id="tbar"></span><b style="left:${(g.headEnd / g.len * 100).toFixed(2)}%"></b>${marks}</div></div>
    ${modeLine(g, c)}<div class="sec"><div class="lbl">Wisps · <span class="hi">${g.left}</span> of ${g.total} glowing</div>
      <div class="roster wisps">${wisps.map(p => `<div class="w${p.caught ? ' out' : ''}" data-n="${esc(p.name)}">${flame(p.caught ? 'dead' : 'lit')}<span>${esc(p.name)}</span>${p.quit ? '<small>quit</small>' : p.caught ? '<small>caught</small>' : ''}</div>`).join('')}</div></div>
    <div class="sec"><div class="lbl">Wanderers</div><div class="roster wand">${wand.map(p => `<div class="k${p.quit ? ' out' : ''}"><i></i><span>${esc(p.name)}</span>${p.quit ? '<small>quit</small>' : ''}</div>`).join('')}</div></div>
    <div class="sec feed"><div class="lbl">What's happened</div>${g.log.slice(0, 7).map(l => `<div><span class="mono">${fmt(l.c)}</span>${esc(l.text)}</div>`).join('')}</div>`);
  $('#tl').textContent = st === 'over' ? fmt(Math.min(c, g.len)) : fmt(left);
  $('#tbar').style.width = pct.toFixed(2) + '%';
}
function markNew() { // a little rise for people who have just joined
  for (const el of document.querySelectorAll('.roster.lobby .pl')) { const n = el.dataset.n; if (!seen.has(n)) { seen.add(n); if (seenReady) el.classList.add('new'); } }
  seenReady = true;
}
const seen = new Set(); let seenReady = false;
setInterval(() => { if (S && built && (S.state === 'play' || S.brief)) update(); }, 250);

/* ================= major moments ================= */
// Big moments get a full card over the map, one at a time; smaller ones a short note at the top.
const queue = []; let showing = false;
function pop(o, first) { if (first) queue.unshift(o); else queue.push(o); if (!showing) nextPop(); }
// SOS and the final result take the whole map: drop anything still waiting to pop up.
function clearPops() { queue.length = 0; for (const el of document.querySelectorAll('#pops .pop, #mini .note')) el.remove(); showing = false; }
function nextPop() {
  const o = queue.shift(); if (!o) { showing = false; return; }
  showing = true;
  const el = document.createElement('div');
  el.className = 'pop ' + o.kind;
  el.innerHTML = `<div class="art">${o.art || ''}</div><div class="txt"><div class="kick">${esc(o.kick)}</div><h2>${esc(o.title)}</h2>${o.line ? `<p>${esc(o.line)}</p>` : ''}</div>`;
  $('#pops').appendChild(el);
  const hold = queue.length ? 2600 : reduced ? 4000 : 4600; // quicker when several moments land together
  setTimeout(() => { if (!el.isConnected) return; el.classList.add('bye'); setTimeout(() => { if (!el.isConnected) return; el.remove(); nextPop(); }, reduced ? 0 : 500); }, hold);
}
function note(text, kind = '') {
  const el = document.createElement('div'); el.className = 'note ' + kind; el.textContent = text;
  $('#mini').appendChild(el); setTimeout(() => { el.classList.add('bye'); setTimeout(() => el.remove(), 500); }, 3800);
}
const ART = {
  catch: '<div class="snuff"><span class="pxsnuff"></span></div>',
  shrink: '<div class="rings"><i></i><i></i></div>',
  closed: '<div class="rings done"><i></i></div>',
  out: '<div class="lantern"><i></i></div>',
  start: `<div class="spark">${flame('s2')}${flame('lit')}${flame('s3')}</div>`,
  safe: '<div class="ok">✓</div>',
};

function events(a, b) {
  if (!a || !b.game) return;
  const g = b.game, pg = a.game;
  if (a.state === 'lobby' && b.state === 'play') {
    const ws = b.players.filter(p => p.role === 'seeker').map(p => p.name);
    pop({ kind: 'start', kick: 'The game begins', title: 'Wisps, drift away', line: `Wanderer${ws.length > 1 ? 's' : ''}: ${names(ws)}. They set out when the head start ends.`, art: ART.start });
    return;
  }
  if (!pg || pg.id !== g.id) return;
  for (const k of g.catches.slice(pg.catches.length)) {
    pop({ kind: 'catch', kick: 'A light goes out', title: `${k.by} caught ${k.name}`, line: g.left ? `${g.left} of ${g.total} wisps still glowing` : 'That was the last wisp.', art: ART.catch }, true);
    FX && FX.burst(null, null, ['wander', 'text-faint', 'text'], 48);
  }
  for (const p of b.players) { const o = a.players.find(x => x.name === p.name); if (o && !o.quit && p.quit) pop({ kind: 'quit', kick: p.role === 'seeker' ? 'A wanderer turns back' : 'A light fades', title: `${p.name} left the game`, line: '', art: p.role === 'seeker' ? ART.out : ART.catch }); }
  if (!pg.released && g.released) pop({ kind: 'out', kick: 'Head start over', title: 'The wanderers are out', line: 'Catching is open. Stay unseen.', art: ART.out });
  if (!pg.next && g.next) pop({ kind: 'shrink', kick: 'The zone is closing', title: `Down to ${Math.round(g.next.r * 2)} m`, line: `Wisps outside the dashed circle in ${fmt(g.warnEnd - g.clock)} give themselves away.`, art: ART.shrink });
  else if (pg.next && pg.zone.r !== g.zone.r) {
    pop({ kind: 'zclosed', kick: 'The zone has closed', title: `${Math.round(g.zone.r * 2)} m across`, line: g.next ? 'And it’s already closing again.' : '', art: ART.closed });
    if (FX) FX.shake($('#map'));
  }
  if (g.event && (!pg.event || pg.event.k !== g.event.k)) note(`${g.event.name} has begun`);
  if (pg.event && !g.event && pg.event.k !== 'echo') note(`${pg.event.name} is over`, 'ok');
  if (!pg.final && g.final) pop({ kind: 'out', kick: 'The endgame', title: `Last wisp standing: ${g.final.name}`, line: 'One light left. The wanderers close in.', art: ART.out }, true);
  if (g.nextPing > pg.nextPing && g.released) note('A glimpse of every wisp was sent to the wanderers');
  if (a.state === 'play' && b.state === 'over' && FX) { if (g.over === 'hiders') FX.confetti(['wisp', 'wisp-2', 'text']); else if (g.over === 'seekers') FX.confetti(['wander', 'text', 'safe']); }
  if ((!a.sos && b.sos) || (a.state === 'play' && b.state === 'over')) { clearPops(); return; }
  if (a.sos && a.sos.state === 'active' && b.sos && b.sos.state === 'resolved') note(b.sos.how === 'false' ? 'False alarm. Waiting for the host' : `${b.sos.name} is safe`, 'ok');
  if (a.sos && !b.sos && b.state === 'play') pop({ kind: 'resume', kick: 'Back on', title: 'The game resumes', line: '', art: ART.safe });
}

/* ================= keep the screen on, hide the cursor ================= */
let wake = null;
async function keepAwake() { try { if ('wakeLock' in navigator && !wake && document.visibilityState === 'visible') { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); } } catch (e) {} }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && built) keepAwake(); });
let idleT; document.addEventListener('mousemove', () => { document.body.classList.remove('idle'); clearTimeout(idleT); idleT = setTimeout(() => document.body.classList.add('idle'), 3000); });

if (link) connect(); else setup();
})();
