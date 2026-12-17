(() => {
'use strict';
/* ================= helpers ================= */
const $ = s => document.querySelector(s);
const app = $('#app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const fmt = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const LS = {
  get(k, d) { try { const v = JSON.parse(localStorage.getItem('hs:' + k)); return v ?? d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('hs:' + k, JSON.stringify(v)); } catch (e) {} },
  del(k) { try { localStorage.removeItem('hs:' + k); } catch (e) {} },
};
const hex = n => [...crypto.getRandomValues(new Uint8Array(n))].map(b => b.toString(16).padStart(2, '0')).join('');
const M_LAT = 110540, mLng = lat => 111320 * Math.cos(lat * Math.PI / 180);
const distM = (a, b) => Math.hypot((a.lng - b.lng) * mLng((a.lat + b.lat) / 2), (a.lat - b.lat) * M_LAT);
const offset = (p, dx, dy) => ({ lat: p.lat + dy / M_LAT, lng: p.lng + dx / mLng(p.lat) });
const DIRS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
const dirTo = (a, b) => { const x = (b.lng - a.lng) * mLng(a.lat), y = (b.lat - a.lat) * M_LAT; const ang = (Math.atan2(x, y) * 180 / Math.PI + 360) % 360; return DIRS[Math.round(ang / 45) % 8]; };
const circle = (c, r, n = 72) => { const pts = []; for (let i = 0; i <= n; i++) { const a = i / n * 2 * Math.PI, p = offset(c, Math.cos(a) * r, Math.sin(a) * r); pts.push([p.lng, p.lat]); } return pts; };
const b64 = blob => new Promise(res => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1] || ''); fr.readAsDataURL(blob); });
const gUM = c => navigator.mediaDevices && navigator.mediaDevices.getUserMedia ? navigator.mediaDevices.getUserMedia(c) : Promise.reject(new Error('No camera access'));
const pickMime = list => { if (!window.MediaRecorder) return ''; for (const m of list) if (MediaRecorder.isTypeSupported(m)) return m; return ''; };
const audioMime = () => pickMime(['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus']);
const videoMime = () => pickMime(['video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']);
let toastT;
function toast(text, ms = 3500) { let t = $('#toast'); if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); } t.textContent = text; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, ms); }

/* ================= identity and preferences ================= */
let pid = LS.get('pid', '');
if (!/^[a-f0-9]{32}$/.test(pid)) { pid = hex(16); LS.set('pid', pid); }
const prefs = { name: LS.get('name', ''), contacts: LS.get('contacts', [{ name: '', phone: '' }, { name: '', phone: '' }]), sosMode: LS.get('sosMode', 'loud'), cam: LS.get('cam', 'environment') };
const savePrefs = () => { LS.set('name', prefs.name); LS.set('contacts', prefs.contacts); LS.set('sosMode', prefs.sosMode); LS.set('cam', prefs.cam); };
let room = LS.get('room', null);
let pendingDraw = null;
const joinParam = (new URLSearchParams(location.search).get('join') || '').toUpperCase().slice(0, 4);

/* ================= connection ================= */
let ws = null, S = null, recvAt = 0, clockOffset = 0, screen = '';
const serverNow = () => Date.now() + clockOffset;
// Each room lives on its own server instance, so the connection is opened for a room:
// ?room=CODE to join, ?room=new to create one (the server picks the code).
let creating = false, retryT = null;
function connect() {
  clearTimeout(retryT);
  if (ws) { ws.onclose = null; try { ws.close(); } catch (e) {} ws = null; }
  if (!room && !creating) return render();
  const sock = ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws?room=' + (room || 'new'));
  sock.onopen = () => { send(room ? { t: 'join', code: room, pid, name: prefs.name } : { t: 'create', pid, name: prefs.name }); render(); };
  sock.onmessage = e => { let m; try { m = JSON.parse(e.data); } catch (err) { return; } onMsg(m); };
  sock.onclose = () => { if (ws !== sock) return; ws = null; if (room || creating) retryT = setTimeout(connect, 1500); if (S) update(); else render(); };
}
function disconnect() { creating = false; clearTimeout(retryT); if (ws) { ws.onclose = null; try { ws.close(); } catch (e) {} ws = null; } }
function send(m) { if (ws && ws.readyState === 1) { ws.send(JSON.stringify(m)); return true; } return false; }
const online = () => ws && ws.readyState === 1;

function onMsg(m) {
  switch (m.t) {
    case 'joined': room = m.code; creating = false; LS.set('room', room); break;
    case 'state': {
      const prevState = S && S.state, prevSos = S && S.sos;
      S = m; recvAt = Date.now(); clockOffset = m.serverNow - Date.now();
      if (prevState === 'play' && m.state === 'over') onGameOver();
      onSosChange(prevSos, m.sos);
      render(); break;
    }
    case 'error': if (!S) { room = null; LS.del('room'); disconnect(); } toast(m.text, 5000); render(); break;
    // The draw arrives just before the game state; show it once the game screen (and your role) is there.
    case 'draw': pendingDraw = m.seekers; if (screen === 'play' && S.you.role) { showDraw(pendingDraw); pendingDraw = null; } break;
    case 'tvKey': showTvLink(m.key); break;
    case 'catchResult': toast(m.text); if (m.ok) closeModal(); break;
    case 'caught': toast(`${m.by} caught you. You're a spectator now.`, 6000); vibrate([200, 100, 200]); break;
    case 'ptt': queueAudio(m.data, m.mime, `${m.from} is talking`); break;
    case 'sosAlarm': startAlarm(m.name); break;
    case 'sosmedia':
      if (m.kind === 'frame') { sosFrame = 'data:image/jpeg;base64,' + m.data; const img = $('#sosimg'); if (img) { img.src = sosFrame; img.hidden = false; } const st = $('#sosstat'); if (st) st.textContent = 'camera and audio'; }
      else queueAudio(m.data, m.mime, null);
      break;
  }
}

/* ================= location ================= */
let myLoc = null, geoId = null, geoErr = '', lastSent = 0, lastSentLoc = null;
function startGeo() {
  if (geoId != null) return;
  if (!navigator.geolocation) { geoErr = 'This browser has no location support.'; return; }
  geoId = navigator.geolocation.watchPosition(p => {
    myLoc = { lat: p.coords.latitude, lng: p.coords.longitude, acc: Math.round(p.coords.accuracy) }; geoErr = '';
    sendLoc(false);
  }, e => { geoErr = e.code === 1 ? 'Location permission is off. Allow it in your browser settings.' : 'Can’t get your location yet.'; geoId = e.code === 1 ? null : geoId; update(); },
  { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
}
function sendLoc(force) {
  if (!myLoc || !S) return;
  const t = Date.now(), fast = sosSelf();
  const moved = lastSentLoc ? distM(myLoc, lastSentLoc) : 1e9;
  if (force || t - lastSent > (fast ? 2000 : 5000) || (moved > 6 && t - lastSent > 1500)) {
    if (send({ t: 'loc', lat: myLoc.lat, lng: myLoc.lng, acc: myLoc.acc })) { lastSent = t; lastSentLoc = myLoc; }
  }
}
setInterval(() => { if (!S) return; sendLoc(false); if (Date.now() - lastSent > 10000) send({ t: 'hb' }); }, 2000);

/* ================= audio: unlock, walkie-talkie playback, SOS siren ================= */
let actx = null;
function ac() { if (!actx) { const C = window.AudioContext || window.webkitAudioContext; if (C) actx = new C(); } return actx; }
document.addEventListener('pointerdown', () => { const c = ac(); if (c && c.state !== 'running') c.resume().catch(() => {}); }, true);
const audioQ = []; let audioBusy = false;
function queueAudio(data, mime, label) { audioQ.push({ data, mime, label }); if (!audioBusy) nextAudio(); }
async function nextAudio() {
  const item = audioQ.shift(); if (!item) { audioBusy = false; return; }
  audioBusy = true; if (item.label) toast(item.label, 2500);
  const bytes = Uint8Array.from(atob(item.data), c => c.charCodeAt(0));
  const c = ac();
  const url = () => URL.createObjectURL(new Blob([bytes], { type: item.mime || 'audio/webm' }));
  if (!c || c.state !== 'running') { // audio still locked: plain playback, no filter
    const u = url(), a = new Audio(u); a.onended = () => { URL.revokeObjectURL(u); nextAudio(); };
    a.play().catch(() => { toast('Tap anywhere to hear audio'); audioBusy = false; });
    return;
  }
  const r = radio(c), done = () => { r.close(); setTimeout(nextAudio, 240); };
  try {
    const buf = await c.decodeAudioData(bytes.buffer.slice(0));
    const src = c.createBufferSource(); src.buffer = buf; src.connect(r.input); src.onended = done; src.start(c.currentTime + RADIO_OPEN);
  } catch (e) { // some browsers can't decode the clip in Web Audio (Safari and webm): route an <audio> through the same filter
    const u = url(), a = new Audio(u);
    try { c.createMediaElementSource(a).connect(r.input); } catch (err) {}
    a.onended = () => { URL.revokeObjectURL(u); done(); };
    setTimeout(() => a.play().catch(() => { r.close(); toast('Tap anywhere to hear audio'); audioBusy = false; }), RADIO_OPEN * 1000);
  }
}

// Walkie-talkie voice: everything heard over the radio goes through a handheld-radio filter.
// Voice band only (320 Hz to 3 kHz), a push in the upper mids, soft overdrive, hard compression,
// a low hiss under it, and a burst of squelch as the channel opens and again as it closes.
const RADIO_OPEN = 0.16; // seconds of squelch before the voice starts
let noiseBuf = null;
function noise(c) {
  if (!noiseBuf) { noiseBuf = c.createBuffer(1, c.sampleRate, c.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
  const s = c.createBufferSource(); s.buffer = noiseBuf; s.loop = true; return s;
}
function filt(c, type, f, q, gain) { const b = c.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; if (gain) b.gain.value = gain; return b; }
function squelch(c, at, len) {
  const s = noise(c), bp = filt(c, 'bandpass', 2200, 0.6), g = c.createGain();
  g.gain.setValueAtTime(0.18, at); g.gain.setValueAtTime(0.18, at + len * 0.6); g.gain.exponentialRampToValueAtTime(0.001, at + len);
  s.connect(bp); bp.connect(g); g.connect(c.destination); s.start(at); s.stop(at + len + 0.02);
}
function radio(c) {
  const t = c.currentTime;
  const hp = filt(c, 'highpass', 320, 0.7), hp2 = filt(c, 'highpass', 320, 0.7);
  const mid = filt(c, 'peaking', 1800, 1.2, 8);
  const lp = filt(c, 'lowpass', 3000, 0.7), lp2 = filt(c, 'lowpass', 3000, 0.7);
  const drive = c.createWaveShaper(), n = 1024, curve = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = i * 2 / n - 1; curve[i] = Math.tanh(x * 4) / Math.tanh(4); }
  drive.curve = curve; drive.oversample = '2x';
  const comp = c.createDynamicsCompressor(); comp.threshold.value = -30; comp.knee.value = 6; comp.ratio.value = 12; comp.attack.value = 0.002; comp.release.value = 0.12;
  const out = c.createGain(); out.gain.value = 0.9;
  hp.connect(hp2); hp2.connect(mid); mid.connect(drive); drive.connect(lp); lp.connect(lp2); lp2.connect(comp); comp.connect(out); out.connect(c.destination);
  const hiss = noise(c), hb = filt(c, 'bandpass', 2600, 0.5), hg = c.createGain(); hg.gain.value = 0.02;
  hiss.connect(hb); hb.connect(hg); hg.connect(c.destination); hiss.start(t);
  squelch(c, t, RADIO_OPEN);
  let closed = false;
  return {
    input: hp,
    close() {
      if (closed) return; closed = true;
      const e = c.currentTime; squelch(c, e, 0.2); hg.gain.setTargetAtTime(0, e + 0.12, 0.03); hiss.stop(e + 0.3);
      setTimeout(() => { try { hp.disconnect(); out.disconnect(); hg.disconnect(); } catch (err) {} }, 600);
    },
  };
}
let alarm = null;
function startAlarm(name) {
  if (alarm) return;
  vibrate([600, 200, 600, 200, 600]);
  if ('Notification' in window && Notification.permission === 'granted' && document.hidden) { try { new Notification('SOS: ' + name + ' needs help', { body: 'Open the game to see their live location.', tag: 'sos', requireInteraction: true }); } catch (e) {} }
  const c = ac(); alarm = { on: true };
  if (!c) return;
  const o = c.createOscillator(), g = c.createGain(); o.type = 'square'; g.gain.value = 0.15; o.connect(g); g.connect(c.destination); o.start();
  let up = true; alarm.osc = o; alarm.iv = setInterval(() => { o.frequency.setTargetAtTime(up ? 1250 : 650, c.currentTime, 0.08); up = !up; vibrate(300); }, 450);
}
function stopAlarm() { if (!alarm) return; clearInterval(alarm.iv); try { alarm.osc && alarm.osc.stop(); } catch (e) {} alarm = null; vibrate(0); }
function vibrate(p) { try { navigator.vibrate && navigator.vibrate(p); } catch (e) {} }

/* ================= wake lock: keep the screen on during a game ================= */
let wake = null;
async function keepAwake() { try { if ('wakeLock' in navigator && !wake && document.visibilityState === 'visible') { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); } } catch (e) {} }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { if (S && S.state === 'play') keepAwake(); sendLoc(true); } });

/* ================= brand ================= */
// The WISP mark and the night map live in wisp-map.js, shared with the TV screen.
const { WORDMARK, CREDITS, EMPTY, makeMap, setData, line, fc, drawZones } = window.WISP;
const BRAND = (h = 92) => `<div class="lockup">${WORDMARK(h)}<p class="tag">Stay Unseen.</p></div>`;

/* ================= maps (wisp-map.js) ================= */
// HTML markers, keyed; only touched when something changes
function mark(map, key, ll, html, keep) {
  keep.add(key);
  let m = map._marks.get(key);
  if (!m) { const el = document.createElement('div'); el.className = 'mk'; m = { mk: new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat([ll.lng, ll.lat]).addTo(map), el, html: '' }; map._marks.set(key, m); }
  m.mk.setLngLat([ll.lng, ll.lat]);
  if (m.html !== html) { m.el.innerHTML = html; m.html = html; }
}
function sweep(map, keep) { for (const [k, m] of map._marks) if (!keep.has(k)) { m.mk.remove(); map._marks.delete(k); } }
function fitZone(map, z, pad = 30) { if (!z) return; const a = offset(z, -z.r, -z.r), b = offset(z, z.r, z.r); map.fitBounds([[a.lng, a.lat], [b.lng, b.lat]], { padding: pad, duration: 600 }); }
const START_MARK = '<div class="lb t-wander">Start</div><div class="startpin">★</div>';
// Map label; tone is a colour role: wisp, wander, dim, danger or safe.
const lb = (t, tone) => `<div class="lb t-${tone}">${esc(t)}</div>`;

/* ================= render ================= */
function render() {
  const want = !S ? 'home' : S.state;
  if (want !== screen) {
    teardown();
    screen = want;
    if (want === 'home') buildHome();
    else if (want === 'lobby') buildLobby();
    else if (want === 'play') buildGame();
    else if (want === 'over') buildEnd();
  }
  update();
  if (pendingDraw && screen === 'play') { const d = pendingDraw; pendingDraw = null; showDraw(d); }
}
function update() {
  if (screen === 'lobby') updateLobby();
  else if (screen === 'play') updateGame();
  else if (screen === 'over') updateEnd();
  else if (screen === 'home') { const b = $('#conn'); if (b) b.textContent = (room || creating) && !online() ? 'Connecting to the game server…' : ''; }
}
let maps = [];
function teardown() { maps.forEach(m => { try { m.remove(); } catch (e) {} }); maps = []; closeModal(); }
setInterval(() => { if (screen === 'play') updateGame(); }, 250);

/* ---------------- home ---------------- */
function buildHome() {
  app.innerHTML = `<div class="scroll home">
    ${BRAND()}
    <p class="lede">Real-world hide and seek after dark. Wisps glow on each other's maps. Wanderers only catch a glimpse of where the wisps were, every few minutes. The zone closes in every time a light goes out.</p>
    <label class="small" for="nm">Your name</label>
    <input id="nm" maxlength="20" autocomplete="nickname" value="${esc(prefs.name)}" placeholder="What should others call you?">
    <div class="card"><h3>Join a room</h3>
      <div class="row"><input id="jc" class="grow" maxlength="4" autocapitalize="characters" placeholder="Room code" value="${esc(joinParam)}" class="grow codein"><button class="btn go fit" id="join">Join</button></div>
    </div>
    <button id="create" class="full">Create a new room</button>
    <p class="small mt-2">You'll be asked for location. Keep this page open and the screen on during a game: browsers stop sharing location when the page is in the background.</p>
    <p class="small" id="conn"></p>
    ${CREDITS}
  </div>`;
  const nameOk = () => { prefs.name = $('#nm').value.trim().slice(0, 20); savePrefs(); if (!prefs.name) { toast('Enter your name first'); $('#nm').focus(); return false; } return true; };
  $('#join').onclick = () => { if (!nameOk()) return; const c = $('#jc').value.toUpperCase().trim(); if (c.length !== 4) return toast('Room codes have 4 characters'); room = c; LS.set('room', c); connect(); startGeo(); };
  $('#create').onclick = () => { if (!nameOk()) return; room = null; creating = true; connect(); startGeo(); };
  $('#jc').onkeydown = e => { if (e.key === 'Enter') $('#join').click(); };
}

/* ---------------- lobby ---------------- */
let lob = null;
function buildLobby() {
  startGeo();
  lob = { mode: null, nogoR: 40, fitted: false, setKey: '' };
  app.innerHTML = `<div class="scroll">
    <div class="row between"><div><div class="small">Room code</div><div class="code">${esc(S.code)}</div></div>
      <div class="row"><button id="share">Invite</button><button id="leave" class="ghost">Leave</button></div></div>
    <button id="tvb" class="tvb" hidden>Big screen: show this game on a TV or laptop</button>
    <h3>Players <span class="small" id="pcount"></span></h3>
    <div class="pls" id="pls"></div>
    <p class="small mt-1" id="locst"></p>
    <h3>Play area</h3>
    <div class="minimap" id="mm"></div>
    <div id="areactl" class="set mt-1"></div>
    <h3>Game settings</h3>
    <div id="gs" class="card set"></div>
    <h3>Your safety</h3>
    <div class="card set">
      <p class="small">If you press SOS, you can text these people a live-location link in one tap. They're stored on this phone only.</p>
      ${prefs.contacts.map((c, i) => `<div class="row"><input id="cn${i}" class="grow" placeholder="Contact ${i + 1} name" value="${esc(c.name)}"><input id="cp${i}" class="grow" type="tel" placeholder="Phone number" value="${esc(c.phone)}"></div>`).join('')}
      <div class="r"><span>When I press SOS</span><span class="seg"><button id="mL">Loud</button><button id="mS">Silent</button></span></div>
      <p class="small" id="modehelp"></p>
      <button id="alerts">Allow SOS alerts and sound</button>
    </div>
    <div id="starter" class="mt-3"></div>
  </div>`;
  $('#leave').onclick = () => { send({ t: 'leave' }); leaveRoom(); };
  $('#tvb').onclick = () => { if (!send({ t: 'tvKey' })) toast('Not connected to the game server'); };
  $('#share').onclick = async () => {
    const url = location.origin + '/?join=' + S.code;
    try { if (navigator.share) { await navigator.share({ title: 'Wisp - Stay Unseen', text: `Join my game of Wisp. Room code ${S.code}`, url }); return; } } catch (e) { return; }
    try { await navigator.clipboard.writeText(url); toast('Invite link copied'); } catch (e) { toast(url, 8000); }
  };
  prefs.contacts.forEach((c, i) => { $('#cn' + i).oninput = e => { c.name = e.target.value; savePrefs(); }; $('#cp' + i).oninput = e => { c.phone = e.target.value; savePrefs(); }; });
  const mode = () => { $('#mL').setAttribute('aria-pressed', prefs.sosMode === 'loud'); $('#mS').setAttribute('aria-pressed', prefs.sosMode === 'silent');
    $('#modehelp').textContent = prefs.sosMode === 'silent' ? 'Silent: your phone stays quiet and shows almost nothing. Everyone else still gets the full alarm and your live location.' : 'Loud: your phone shows the alert and the buttons to call for help.'; };
  $('#mL').onclick = () => { prefs.sosMode = 'loud'; savePrefs(); mode(); };
  $('#mS').onclick = () => { prefs.sosMode = 'silent'; savePrefs(); mode(); };
  mode();
  $('#alerts').onclick = async () => {
    const c = ac(); if (c) c.resume().catch(() => {});
    if ('Notification' in window && Notification.permission === 'default') { try { await Notification.requestPermission(); } catch (e) {} }
    try { const st = await gUM({ audio: true, video: true }); st.getTracks().forEach(t => t.stop()); } catch (e) {}
    toast('Alerts, sound, camera and microphone are ready'); $('#alerts').textContent = 'Alerts ready';
  };
  const c0 = (S.settings.area) || myLoc || { lat: 20, lng: 0 };
  const map = makeMap($('#mm'), c0, S.settings.area || myLoc ? 15 : 1.5); maps.push(map); lob.map = map;
  map.on('click', e => {
    if (!S || !isHost()) return;
    const ll = { lat: e.lngLat.lat, lng: e.lngLat.lng };
    if (lob.mode === 'centre') { send({ t: 'settings', patch: { area: { ...ll, r: S.settings.area ? S.settings.area.r : (S.settings.night ? 300 : 450) } } }); lob.mode = null; lob.fitted = false; }
    else if (lob.mode === 'nogo') { send({ t: 'settings', patch: { nogoAdd: { ...ll, r: lob.nogoR } } }); lob.mode = null; }
    lob.setKey = ''; updateLobby();
  });
}
const isHost = () => S && S.you && S.you.host;
function leaveRoom() { room = null; LS.del('room'); S = null; disconnect(); render(); }
function updateLobby() {
  if (!lob || !S) return;
  const s = S.settings, host = isHost();
  $('#tvb').hidden = !host;
  $('#pcount').textContent = `${S.players.length} of ${S.rules.maxPlayers}`;
  $('#pls').innerHTML = S.players.map(p => `<div class="pl${p.id === S.you.id ? ' me' : ''}"><i class="${p.online ? 'on' : ''}"></i><span>${esc(p.name)}${p.host ? ' · host' : ''}${p.hasLoc ? '' : ' <span class="small">(no location)</span>'}</span></div>`).join('');
  $('#locst').textContent = myLoc ? `Your location is on (±${myLoc.acc} m).` : geoErr || 'Waiting for your location…';
  // play area controls
  const key = JSON.stringify([s, host, lob.mode, lob.nogoR, !!myLoc]);
  if (key !== lob.setKey) {
    lob.setKey = key;
    const a = s.area;
    $('#areactl').innerHTML = host ? `
      <div class="row"><button id="useme" ${myLoc ? '' : 'disabled'}>Start from my location</button><button id="tapc" aria-pressed="${lob.mode === 'centre'}">${lob.mode === 'centre' ? 'Tap the map…' : 'Move start point'}</button></div>
      <p class="small">★ The start point is the centre of the play area. Everyone meets there: wisps drift away from it, and wanderers wait there during the head start.</p>
      ${a ? `<label class="small" for="rad">Play area: ${Math.round(a.r * 2)} m across</label><input id="rad" type="range" min="100" max="1500" step="25" value="${a.r}">` : '<p class="small">Set the start point first. It’s set to your location once your phone finds it.</p>'}
      <div class="row"><button id="addng" aria-pressed="${lob.mode === 'nogo'}">${lob.mode === 'nogo' ? 'Tap the map…' : 'Add a no-go area'}</button><label class="small" for="ngr">size ${lob.nogoR * 2} m</label><input id="ngr" class="grow" type="range" min="10" max="150" step="5" value="${lob.nogoR}"></div>
      ${s.nogo.length ? `<div class="row">${s.nogo.map((n, i) => `<button class="ghost" data-ng="${esc(n.id)}">Remove no-go ${i + 1}</button>`).join('')}</div>` : '<p class="small">Mark roads, water, private land or anywhere unsafe as no-go areas.</p>'}`
      : `<p class="small">${a ? `★ Meet at the start point on the map. Play area ${Math.round(a.r * 2)} m across, ${s.nogo.length} no-go area${s.nogo.length === 1 ? '' : 's'}. The host sets this.` : 'Waiting for the host to set the start point.'}</p>`;
    if (host) {
      const um = $('#useme'); if (um) um.onclick = () => { send({ t: 'settings', patch: { area: { lat: myLoc.lat, lng: myLoc.lng, r: s.area ? s.area.r : (s.night ? 300 : 450) } } }); lob.fitted = false; };
      $('#tapc').onclick = () => { lob.mode = lob.mode === 'centre' ? null : 'centre'; lob.setKey = ''; updateLobby(); };
      $('#addng').onclick = () => { lob.mode = lob.mode === 'nogo' ? null : 'nogo'; lob.setKey = ''; updateLobby(); };
      $('#ngr').onchange = e => { lob.nogoR = +e.target.value; lob.setKey = ''; updateLobby(); };
      const rad = $('#rad'); if (rad) rad.onchange = e => { send({ t: 'settings', patch: { area: { ...s.area, r: +e.target.value } } }); lob.fitted = false; };
      document.querySelectorAll('[data-ng]').forEach(b => b.onclick = () => send({ t: 'settings', patch: { nogoRemove: b.dataset.ng } }));
    }
    // game settings
    const maxSk = Math.max(1, Math.min(3, S.players.length - 2));
    $('#gs').innerHTML = host ? `
      <div class="r"><span>Wanderers</span><span class="step"><button id="skm" aria-label="Fewer wanderers">−</button><b>${s.seekers}</b><button id="skp" aria-label="More wanderers" ${s.seekers >= maxSk ? 'disabled' : ''}>+</button></span></div>
      <div class="r"><span>Wanderer draw</span><span class="seg"><button id="fr" aria-pressed="${s.fair}">Fair rotation</button><button id="pr" aria-pressed="${!s.fair}">Pure random</button></span></div>
      <div class="r"><span>Night mode</span><span class="seg"><button id="nOff" aria-pressed="${!s.night}">Off</button><button id="nOn" aria-pressed="${s.night}">On</button></span></div>
      <div class="r"><span>Game length</span><span class="step"><button id="lm" aria-label="Shorter">−</button><b>${s.lenMin}</b><button id="lp" aria-label="Longer">+</button></span></div>
      <div class="r"><span>Ping every (min)</span><span class="step"><button id="pm" aria-label="More often">−</button><b>${s.pingMin}</b><button id="pp" aria-label="Less often">+</button></span></div>
      <div class="r"><label for="em">Emergency number</label><input id="em" class="w-num" type="tel" value="${esc(s.emergency)}"></div>
      ${s.night ? '<p class="small note">Night mode: wisps are paired up and should stay together. Pick a well-lit area.</p>' : ''}`
      : `<p class="small">${s.seekers} wanderer${s.seekers > 1 ? 's' : ''} (${s.fair ? 'fair rotation' : 'pure random'}) · ${s.lenMin} min game · ping every ${s.pingMin} min${s.night ? ' · night mode, wisps in pairs' : ''} · emergency number ${esc(s.emergency)}</p>`;
    if (host) {
      const P = patch => send({ t: 'settings', patch });
      $('#skm').onclick = () => P({ seekers: s.seekers - 1 }); $('#skp').onclick = () => P({ seekers: s.seekers + 1 });
      $('#fr').onclick = () => P({ fair: true }); $('#pr').onclick = () => P({ fair: false });
      $('#nOff').onclick = () => P({ night: false }); $('#nOn').onclick = () => P({ night: true });
      $('#lm').onclick = () => P({ lenMin: s.lenMin - 5 }); $('#lp').onclick = () => P({ lenMin: s.lenMin + 5 });
      $('#pm').onclick = () => P({ pingMin: s.pingMin - 1 }); $('#pp').onclick = () => P({ pingMin: s.pingMin + 1 });
      $('#em').onchange = e => P({ emergency: e.target.value });
    }
    // start
    const n = S.players.length, why = n < 3 ? 'Need at least 3 players.' : n < s.seekers + 2 ? 'Need at least 2 wisps.' : !s.area ? 'Set the start point first.' : '';
    $('#starter').innerHTML = host ? `<button class="go" id="start" ${why ? 'disabled' : ''}>Start and draw wanderers</button><p class="small mt-1">${why || 'Wanderers are drawn at random by the server.'}</p>`
      : '<p class="small">Waiting for the host to start. Wanderers are drawn at random when the game starts.</p>';
    const st = $('#start'); if (st) st.onclick = () => send({ t: 'start' });
  }
  // map overlays
  const map = lob.map;
  drawZones(map, s.area, null, s.nogo);
  const keep = new Set();
  if (s.area) mark(map, 'start', s.area, START_MARK, keep);
  if (myLoc) mark(map, 'me', myLoc, lb('You', 'wander') + '<div class="dot medot"></div>', keep);
  sweep(map, keep);
  if (!lob.fitted && map.loaded && s.area) { lob.fitted = true; fitZone(map, s.area, 20); }
  else if (!lob.fitted && !s.area && myLoc) { lob.fitted = true; map.jumpTo({ center: [myLoc.lng, myLoc.lat], zoom: 15 }); }
}

/* ---------------- seeker draw reveal ---------------- */
function showDraw(names) {
  const all = S ? S.players.map(p => p.name) : names;
  // The game starts with the lights going out: the wordmark's flame snuffs while the wanderers are drawn.
  modal(`${WORDMARK(92, 'out')}<div class="small">Lights out. Drawing wanderers…</div><div class="drawn" id="drawn"></div><div id="dres"></div>`);
  let k = 0; const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const iv = setInterval(() => {
    const el = $('#drawn'); if (!el) return clearInterval(iv);
    if (k++ < (reduce ? 0 : 16)) { el.textContent = all[Math.floor(Math.random() * all.length)]; return; }
    clearInterval(iv);
    const role = S && S.you.role;
    el.textContent = 'Wanderers: ' + names.join(', ');
    $('#dres').innerHTML = `<div class="badge ${role === 'seeker' ? 'seeker' : 'hider'}">You're a ${role === 'seeker' ? 'Wanderer' : 'Wisp'}</div>
      <p class="dim">${role === 'seeker' ? 'Wait at the start point ★. The wisps have a 5 minute head start, and your first glimpse of where they are comes after that.' : `Leave the start point ★. You have 5 minutes to vanish.${S && S.you.partner ? ` Night mode: stay with your partner, ${esc(S.you.partner)}.` : ''} Wanderers can't see you, and you can't see them.`}</p>
      <button class="go" id="dgo">${role === 'seeker' ? 'Ready' : 'Drift away'}</button>`;
    $('#dgo').onclick = closeModal;
    vibrate(200);
  }, 110);
}

/* ---------------- game ---------------- */
let gm = null, sosFrame = null;
function buildGame() {
  startGeo(); keepAwake();
  gm = { userMovedAt: 0, zoneKey: '', fitted: false, sosKey: '', sosFlew: false, banKey: '', mainKey: '' };
  app.innerHTML = `<div class="hud"><div class="row between"><span class="row"><b>${esc(S.code)}</b><span id="role" class="role"></span></span><span class="row"><b id="clock"></b><button id="quit" class="quitb">Quit</button></span></div><div class="chips" id="chips"></div></div>
    <div class="mapwrap"><div id="map"></div><div id="ban"></div>
      <button class="sosb" id="sosb" aria-label="SOS. Hold for 2 seconds or tap 3 times"><span>SOS</span></button>
      <button class="recenter" id="rc" aria-label="Show the whole zone">◎</button><div id="povbox"></div><div id="quiet"></div></div>
    <div class="sheet"><div id="main"></div>
      <div class="btns"><button class="talk" id="talk" aria-pressed="false">Hold to talk</button><button class="rec" id="rec" aria-pressed="false">Record POV</button><button id="cam"></button></div>
      <div class="feed" id="feed"></div></div>
    <div id="sos" hidden role="alertdialog" aria-live="assertive"></div>`;
  const z = S.game.zone;
  const map = makeMap($('#map'), z, 15); maps.push(map); gm.map = map;
  map.on('dragstart', () => { gm.userMovedAt = Date.now(); });
  map.on('load', () => { fitZone(map, S.game.zone); });
  $('#rc').onclick = () => { gm.userMovedAt = 0; fitZone(map, S.game.zone); };
  bindSos($('#sosb'));
  bindTalk($('#talk'));
  $('#quit').onclick = confirmQuit;
  $('#rec').onclick = () => { if (pov) stopPov(); else startPov(); };
  const camLbl = () => { $('#cam').textContent = prefs.cam === 'user' ? 'Front cam' : 'Back cam'; };
  $('#cam').onclick = async () => { prefs.cam = prefs.cam === 'user' ? 'environment' : 'user'; savePrefs(); camLbl(); if (pov) { stopPov(); startPov(); } };
  camLbl();
}
function gameClock() { const g = S.game; return g.clock + (g.paused || S.state !== 'play' ? 0 : Date.now() - recvAt); }
function updateGame() {
  if (!gm || !S || !S.game) return;
  const g = S.game, you = S.you, c = gameClock(), map = gm.map, sos = S.sos;
  const role = you.quit || (you.role === 'hider' && you.caught) ? 'spectator' : you.role;
  $('#quit').hidden = role === 'spectator' || !!sos; // no quitting while an SOS is open
  const loud = sos && !(sos.pid === you.id && sos.silent);
  const r = $('#role'); r.textContent = ({ hider: 'WISP', seeker: 'WANDERER', spectator: 'SPECTATOR' })[role] || role.toUpperCase(); r.className = 'role ' + role;
  $('#clock').textContent = g.paused && loud ? 'Paused' : fmt(g.len - c) + ' left';
  const chips = [`Wisps ${g.left}/${g.total}`];
  if (S.settings.night) chips.push('Night mode');
  chips.push(c < g.headEnd ? `Head start ${fmt(g.headEnd - c)}` : `Next ping ${fmt(g.nextPing - c)}`);
  chips.push(`Zone ${Math.round(g.zone.r * 2)} m`);
  let ch = chips.map(x => `<span class="chip">${x}</span>`).join('');
  if (g.next) ch += `<span class="chip warn">Zone shrinks in ${fmt(g.warnEnd - c)}</span>`;
  else if (c >= g.headEnd) ch += `<span class="chip">No catch → shrink in ${fmt(g.noCatch - (c - g.lastTrig))}</span>`;
  const chEl = $('#chips'); if (chEl.innerHTML !== ch) chEl.innerHTML = ch;

  // banners (one at a time, most important first)
  let b = '';
  const inZone = myLoc && distM(myLoc, g.zone) <= g.zone.r, inNogo = myLoc && S.settings.nogo.some(n => distM(myLoc, n) < n.r);
  if (!loud) {
    if (isHost() && S.checks && S.checks.length) { const k = S.checks[0]; b = `<div class="banner y">${esc(k.name)}'s phone has had no signal for 3 min. Check on them.<br><button data-chk="${esc(k.id)}">${esc(k.name)} is OK</button></div>`; }
    else if (!online()) b = '<div class="banner">Reconnecting to the game server…</div>';
    else if (!myLoc) b = `<div class="banner">${esc(geoErr || 'Waiting for your location…')}</div>`;
    else if (role === 'spectator') b = you.quit ? '<div class="banner y">You quit this round. You’re spectating, and SOS still works.</div>' : '<div class="banner y">You’ve been caught. Spectating: wisp lights and wisp chat are off.</div>';
    else if (role === 'seeker' && c < g.headEnd) b = `<div class="banner">Wait at the start point ★. Wisps are scattering · ${fmt(g.headEnd - c)}</div>`;
    else if (role === 'hider' && !inZone) b = '<div class="banner">You’re outside the zone. Wanderers get your location every 30 s.</div>';
    else if (role === 'hider' && inNogo) b = '<div class="banner">This is a no-go area. Move out of it.</div>';
    else if (role === 'hider' && g.next && distM(myLoc, g.next) > g.next.r) b = `<div class="banner y">Move inside the dashed circle before ${fmt(g.warnEnd - c)}</div>`;
  }
  if (b !== gm.banKey) { gm.banKey = b; $('#ban').innerHTML = b; const k = $('[data-chk]'); if (k) k.onclick = () => send({ t: 'checkOk', pid: k.dataset.chk }); }

  // main action
  let main = '';
  if (loud) main = '<p class="small">Game paused for safety.</p>';
  else if (role === 'hider') main = `<button class="go" id="myqr">Show my catch QR code</button>`;
  else if (role === 'seeker') main = c < g.headEnd ? `<button class="go seek" disabled>Catching opens in ${fmt(g.headEnd - c)}</button>` : `<button class="go seek" id="scan">Scan a wisp’s QR code</button>`;
  else main = '<p class="small">You’re out. Watch the zone, and keep your phone on in case someone needs help.</p>';
  if (main !== gm.mainKey) { gm.mainKey = main; $('#main').innerHTML = main; const q = $('#myqr'); if (q) q.onclick = showMyQr; const sc = $('#scan'); if (sc) sc.onclick = openScanner; }
  $('#talk').disabled = role === 'spectator' || !!loud;
  $('#sosb').disabled = !!sos;
  const feed = g.log.slice(0, 3).map(l => `<div><span class="t">${fmt(l.c)}</span>${esc(l.text)}</div>`).join('');
  const fe = $('#feed'); if (fe.innerHTML !== feed) fe.innerHTML = feed;

  // map: zones
  const zk = JSON.stringify([g.zone, g.next, S.settings.nogo]);
  if (zk !== gm.zoneKey) { const prev = gm.zoneKey; gm.zoneKey = zk; drawZones(map, g.zone, g.next, S.settings.nogo); if (prev && Date.now() - gm.userMovedAt > 20000 && !sos) fitZone(map, g.zone); }
  // map: markers (the server only sends what this player may see)
  const keep = new Set();
  if (g.start && c < g.headEnd) mark(map, 'start', g.start, START_MARK, keep);
  for (const p of S.positions || []) {
    if (p.id === you.id) continue;
    if (p.kind === 'hider') mark(map, 'h' + p.id, p, lb(p.name + (p.quit ? ' · quit' : p.caught ? ' · caught' : p.dark ? ' · no signal' : '') + (p.partner ? ' · partner' : ''), p.caught || p.dark ? 'dim' : 'wisp') + `<div class="dot ${p.caught ? 'caughtd' : 'light' + (p.dark ? ' dark' : '')}"></div>`, keep);
    else mark(map, 's' + p.id, p, lb(p.name + (p.dark ? ' · no signal' : ''), 'wander') + '<div class="tri"></div>', keep);
  }
  for (const p of S.pings || []) {
    const age = Math.floor((c - p.c) / 60000);
    mark(map, 'p' + p.id, p, lb(`${p.name} · ${p.dark ? 'went dark' : p.pen ? 'outside!' : age < 1 ? 'now' : age + 'm ago'}`, p.pen || p.dark ? 'danger' : 'wisp') + `<div class="ping${p.pen || p.dark ? ' pen' : ''}${age < 1 ? ' new' : ''}" style="opacity:${Math.max(0.4, 1 - age * 0.12).toFixed(2)}"></div>`, keep);
  }
  if (myLoc) mark(map, 'me', myLoc, lb('You', 'wander') + '<div class="dot medot"></div>', keep);
  if (sos && sos.state === 'active') {
    if (sos.loc && sos.pid !== you.id) mark(map, 'sos', sos.loc, lb('SOS · ' + sos.name, 'danger') + '<div class="sosd"></div>', keep);
    (sos.responders || []).forEach((p, i) => mark(map, 'r' + i, p, lb(p.name, 'safe') + '<div class="resp"></div>', keep));
  }
  sweep(map, keep);
  setData(map, 'link', loud && sos.state === 'active' && sos.loc && myLoc && sos.pid !== you.id ? fc([line([[myLoc.lng, myLoc.lat], [sos.loc.lng, sos.loc.lat]])]) : EMPTY);
  if (loud && sos.loc && sos.pid !== you.id && !gm.sosFlew) { gm.sosFlew = true; map.flyTo({ center: [sos.loc.lng, sos.loc.lat], zoom: 17, padding: { bottom: map.getContainer().clientHeight * 0.5 } }); }
  if (!sos) gm.sosFlew = false;
  updateSosPanel(loud);
  // POV status
  const rb = $('#rec'); rb.setAttribute('aria-pressed', !!pov); rb.textContent = pov ? `Stop · ${fmt(serverNow() - pov.t0)}` : 'Record POV';
  rb.disabled = !!sos;
}

/* ---------------- catch: QR for hiders, scanner for seekers ---------------- */
let modalCleanup = null;
function modal(html) { closeModal(); const m = document.createElement('div'); m.className = 'modal'; m.id = 'modal'; m.setAttribute('role', 'dialog'); m.innerHTML = html; document.body.appendChild(m); return m; }
function closeModal() { if (modalCleanup) { const f = modalCleanup; modalCleanup = null; f(); } const m = $('#modal'); if (m) m.remove(); }
function confirmQuit() {
  if (!S || !S.game) return;
  const you = S.you, seekersLeft = S.players.filter(p => p.role === 'seeker' && !p.quit).length;
  const last = you.role === 'seeker' && seekersLeft <= 1 ? 'You’re the last wanderer, so the game ends and the wisps win.'
    : you.role === 'hider' && S.game.left <= 1 ? 'You’re the last wisp still glowing, so the game ends.' : 'The game carries on without you.';
  modal(`<h2>Quit this game?</h2><p class="dim">You’ll watch as a spectator for the rest of this round, and you can play the rematch. ${last}</p>
    <p class="small">SOS still works after you quit.</p>
    <div class="row"><button class="go danger fit" id="qyes">Quit</button><button class="ghost" id="qno">Keep playing</button></div>`);
  $('#qyes').onclick = () => { if (pov) stopPov(); send({ t: 'quit' }); closeModal(); };
  $('#qno').onclick = closeModal;
}
// Host only: a shareable link for a TV or laptop, plus a password that is never put in the link.
function showTvLink(key) {
  const url = location.origin + '/tv?room=' + S.code;
  modal(`<h2>Big screen</h2>
    <p class="small dialog-w">Open this link on a TV or laptop and type the password. It shows the zone, the clock, every catch and everyone moving live, for an audience. Keep it out of the players’ sight.</p>
    <div class="tvlink"><span>${esc(url.replace(/^https?:\/\//, ''))}</span></div>
    <div class="small">Password</div><div class="bigcode" id="tvpw">${esc(key)}</div>
    <div class="row dialog-w"><button class="go grow" id="tvshare">Share link</button></div>
    <button class="ghost dialog-w" id="tvnew">New password (unlinks screens)</button>
    <button class="ghost dialog-w" id="mclose">Done</button>`);
  $('#mclose').onclick = closeModal;
  $('#tvnew').onclick = () => send({ t: 'tvKey', renew: true });
  $('#tvshare').onclick = async () => {
    try { if (navigator.share) { await navigator.share({ title: 'WISP big screen', text: `WISP room ${S.code} on the big screen. Password: ask the host.`, url }); return; } } catch (e) { return; }
    try { await navigator.clipboard.writeText(url); toast('Link copied. Give the password separately.'); } catch (e) { toast(url, 8000); }
  };
}
function showMyQr() {
  const code = S.you.catchCode; if (!code) return;
  const qr = qrcode(0, 'M'); qr.addData(`HS:${S.code}:${code}`); qr.make();
  modal(`<h2>Show this to the wanderer</h2><div class="qr">${qr.createSvgTag({ cellSize: 8, margin: 2, scalable: true })}</div>
    <div class="small">If their camera can't read it, they can type:</div><div class="bigcode">${esc(code)}</div>
    <button class="go dialog-w" id="mclose">Hide it again</button>`);
  $('#mclose').onclick = closeModal;
}
async function openScanner() {
  if (pov) stopPov();
  const m = modal(`<h2>Scan the wisp’s code</h2><div class="scanner"><video id="sv" playsinline muted></video></div>
    <p class="small" id="sh">Point your camera at the QR code on their screen.</p>
    <div class="row dialog-w"><input id="sc" class="grow" inputmode="numeric" maxlength="4" placeholder="Or type the 4 digits"><button class="coral" id="scgo">Catch</button></div>
    <button class="ghost" id="mclose">Cancel</button>`);
  $('#mclose').onclick = closeModal;
  $('#scgo').onclick = () => { const v = $('#sc').value.trim(); if (/^\d{4}$/.test(v)) send({ t: 'catch', code: v }); else toast('Type the 4-digit code'); };
  let stream = null, stop = false, iv = null;
  modalCleanup = () => { stop = true; clearInterval(iv); if (stream) stream.getTracks().forEach(t => t.stop()); };
  try { stream = await gUM({ video: { facingMode: 'environment' }, audio: false }); } catch (e) { $('#sh').textContent = 'Camera not available. Type the code instead.'; return; }
  if (stop) { stream.getTracks().forEach(t => t.stop()); return; }
  const v = $('#sv'); v.srcObject = stream; v.play().catch(() => {});
  const det = 'BarcodeDetector' in window ? new BarcodeDetector({ formats: ['qr_code'] }) : null;
  const cv = document.createElement('canvas'), cx = cv.getContext('2d', { willReadFrequently: true });
  let busy = false, lastSent = '';
  iv = setInterval(async () => {
    if (busy || stop || !v.videoWidth) return; busy = true;
    try {
      let text = null;
      if (det) { const r = await det.detect(v); if (r[0]) text = r[0].rawValue; }
      else { const w = 480, h = Math.round(v.videoHeight / v.videoWidth * w); cv.width = w; cv.height = h; cx.drawImage(v, 0, 0, w, h); const r = jsQR(cx.getImageData(0, 0, w, h).data, w, h); if (r) text = r.data; }
      if (text && text !== lastSent) { const mm = text.match(/^HS:([A-Z0-9]{4}):(\d{4})$/); if (mm && mm[1] === S.code) { lastSent = text; vibrate(100); send({ t: 'catch', code: mm[2] }); } else if (!mm) $('#sh').textContent = 'That isn’t a hide and seek code.'; }
    } catch (e) {}
    busy = false;
  }, 250);
  return m;
}

/* ---------------- walkie-talkie (team only, relayed by the server) ---------------- */
let ptt = null;
function bindTalk(btn) {
  const down = async e => {
    e.preventDefault(); if (ptt || btn.disabled) return;
    const me = ptt = { cancel: false };
    btn.setAttribute('aria-pressed', 'true'); btn.textContent = 'Talking… release';
    try {
      const st = await gUM({ audio: true });
      if (me.cancel) { st.getTracks().forEach(t => t.stop()); ptt = null; return; }
      const mime = audioMime(), mr = new MediaRecorder(st, mime ? { mimeType: mime } : {}), chunks = [];
      mr.ondataavailable = ev => { if (ev.data.size) chunks.push(ev.data); };
      mr.onstop = async () => { st.getTracks().forEach(t => t.stop()); const blob = new Blob(chunks, { type: mr.mimeType || mime }); if (blob.size > 800) send({ t: 'ptt', data: await b64(blob), mime: blob.type }); };
      mr.start(); me.mr = mr; me.timer = setTimeout(up, 15000);
    } catch (err) { toast('Microphone not available'); reset(); }
  };
  const reset = () => { ptt = null; btn.setAttribute('aria-pressed', 'false'); btn.textContent = 'Hold to talk'; };
  const up = () => { const p = ptt; if (!p) return; p.cancel = true; clearTimeout(p.timer); if (p.mr && p.mr.state !== 'inactive') p.mr.stop(); reset(); };
  btn.addEventListener('pointerdown', down); btn.addEventListener('pointerup', up); btn.addEventListener('pointerleave', up); btn.addEventListener('pointercancel', up);
  btn.addEventListener('contextmenu', e => e.preventDefault());
}

/* ---------------- POV recording and upload ---------------- */
const POV_MAX_MS = 30000; // clips are kept in the room's storage, so they stay short
let pov = null;
let povStarting = false; // the camera can take a few seconds to open; ignore taps until it does
async function startPov() {
  if (pov || povStarting || !S || !S.game) return;
  povStarting = true;
  try {
    const st = await gUM({ video: { facingMode: prefs.cam, width: { ideal: 720 } }, audio: true });
    const mime = videoMime(), mr = new MediaRecorder(st, mime ? { mimeType: mime, videoBitsPerSecond: 1000000, audioBitsPerSecond: 64000 } : {}), chunks = [];
    mr.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    mr.start(1000);
    pov = { mr, st, chunks, t0: serverNow(), cam: prefs.cam === 'user' ? 'front' : 'back', game: S.game.id, code: S.code, timer: setTimeout(stopPov, POV_MAX_MS) };
    $('#povbox').innerHTML = `<div class="pov"><video id="pv" playsinline muted autoplay></video><b>● REC · 30 s max</b></div>`;
    const v = $('#pv'); v.srcObject = st; v.play().catch(() => {});
  } catch (e) { toast('Camera not available'); }
  finally { povStarting = false; }
}
function stopPov() {
  const p = pov; if (!p) return; pov = null; clearTimeout(p.timer);
  const box = $('#povbox'); if (box) box.innerHTML = '';
  const t1 = serverNow();
  p.mr.onstop = () => { p.st.getTracks().forEach(t => t.stop()); const blob = new Blob(p.chunks, { type: p.mr.mimeType || 'video/webm' }); if (t1 - p.t0 > 2000) upload(blob, { kind: 'pov', room: p.code, game: p.game, t0: p.t0, t1, cam: p.cam }, 'Clip saved for the highlight reel'); };
  try { p.mr.stop(); } catch (e) {}
}
async function upload(blob, q, okText) {
  if (blob.size > (q.kind === 'sos' ? 32 : 8) * 1024 * 1024) { toast('That recording is too big to save.'); return false; } // the room's per-file limits
  const qs = new URLSearchParams({ ...q, pid }).toString();
  for (let i = 0; i < 4; i++) {
    try { const r = await fetch('/api/upload?' + qs, { method: 'POST', headers: { 'Content-Type': blob.type || 'video/webm' }, body: blob }); if (r.ok) { if (okText) toast(okText); return true; } if (r.status === 413 || r.status === 507) { toast(r.status === 507 ? 'This room’s storage is full, so the recording wasn’t saved.' : 'That recording is too big to save.'); return false; } } catch (e) {}
    await new Promise(r => setTimeout(r, 2000 * (i + 1)));
  }
  toast('Couldn’t upload a recording. Check your connection.'); return false;
}

/* ---------------- SOS ---------------- */
let sosCap = null;
const sosSelf = () => !!(S && S.sos && S.sos.pid === S.you.id && S.sos.state === 'active');
function bindSos(btn) {
  let st = 0, iv = null, taps = [];
  const clear = () => { clearInterval(iv); iv = null; btn.style.setProperty('--p', '0%'); };
  const fire = () => { clear(); taps = []; if (S && S.state === 'play' && !S.sos) { send({ t: 'sos', silent: prefs.sosMode === 'silent' }); vibrate(prefs.sosMode === 'silent' ? 0 : [100, 50, 100]); } };
  const tapOnce = () => { const n = performance.now(); taps = taps.filter(t => n - t < 1300); taps.push(n); if (taps.length >= 3) fire(); };
  btn.addEventListener('pointerdown', e => { e.preventDefault(); if (btn.disabled) return; st = performance.now(); clearInterval(iv); iv = setInterval(() => { const p = (performance.now() - st) / 2000; btn.style.setProperty('--p', Math.min(100, p * 100) + '%'); if (p >= 1) fire(); }, 30); });
  // Also fire on release after a full 2 s hold, in case the timer was slowed down (busy or throttled phone).
  const up = () => { if (!iv) return; const held = performance.now() - st; clear(); if (held >= 2000) fire(); else if (held < 400) tapOnce(); };
  btn.addEventListener('pointerup', up); btn.addEventListener('pointerleave', up); btn.addEventListener('pointercancel', up);
  btn.addEventListener('click', e => { if (e.detail === 0) tapOnce(); }); // keyboard
  btn.addEventListener('contextmenu', e => e.preventDefault());
}
function onSosChange(prev, cur) {
  const mineNow = cur && S.you && cur.pid === S.you.id && cur.state === 'active';
  if (mineNow && !sosCap) startSosCapture(cur.token);
  if (!mineNow && sosCap) stopSosCapture();
  if (!cur || cur.state !== 'active') { stopAlarm(); if (!cur) sosFrame = null; }
  if (cur && !prev) { if (pov) stopPov(); if (ptt) ptt.cancel = true; }
}
async function startSosCapture(token) {
  const cap = sosCap = { token, stopped: false };
  sendLoc(true);
  if (pov) stopPov(); closeModal();
  let st = null;
  try { st = await gUM({ video: { facingMode: 'environment', width: { ideal: 640 } }, audio: true }); } catch (e) { try { st = await gUM({ audio: true }); } catch (e2) { st = null; } }
  if (!st || cap.stopped) { if (st) st.getTracks().forEach(t => t.stop()); return; }
  cap.st = st;
  // The full recording is saved in 5-minute files, at a modest quality, so each fits the room's storage limits.
  const part = () => {
    if (cap.stopped) return;
    try {
      const mime = videoMime(), opts = { videoBitsPerSecond: 600000, audioBitsPerSecond: 48000 };
      const mr = new MediaRecorder(st, mime && st.getVideoTracks().length ? { ...opts, mimeType: mime } : opts), ch = [];
      mr.ondataavailable = e => { if (e.data.size) ch.push(e.data); };
      mr.onstop = () => { const b = new Blob(ch, { type: mr.mimeType || 'video/webm' }); if (b.size) upload(b, { kind: 'sos', room: S ? S.code : room, token: cap.token }, cap.stopped ? 'SOS recording saved privately' : ''); part(); };
      mr.start(2000); cap.full = { mr };
      cap.pt = setTimeout(() => { if (mr.state !== 'inactive') mr.stop(); }, 5 * 60000);
    } catch (e) {}
  };
  part();
  const aud = new MediaStream(st.getAudioTracks());
  const seg = () => {
    if (cap.stopped || !aud.getTracks().length) return;
    let mr; try { const m = audioMime(); mr = new MediaRecorder(aud, m ? { mimeType: m } : {}); } catch (e) { return; }
    const ch = []; mr.ondataavailable = e => { if (e.data.size) ch.push(e.data); };
    mr.onstop = async () => { const b = new Blob(ch, { type: mr.mimeType }); if (b.size > 300) send({ t: 'sosmedia', kind: 'audio', data: await b64(b), mime: b.type }); };
    mr.start(); setTimeout(() => { if (mr.state !== 'inactive') mr.stop(); seg(); }, 4000);
  };
  seg();
  if (st.getVideoTracks().length) {
    const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.srcObject = st; v.play().catch(() => {});
    const cv = document.createElement('canvas');
    cap.fi = setInterval(() => { if (!v.videoWidth) return; const w = 480, h = Math.round(v.videoHeight / v.videoWidth * w); cv.width = w; cv.height = h; cv.getContext('2d').drawImage(v, 0, 0, w, h); send({ t: 'sosmedia', kind: 'frame', data: cv.toDataURL('image/jpeg', 0.6).split(',')[1], mime: 'image/jpeg' }); }, 3000);
  }
}
function stopSosCapture() {
  const cap = sosCap; if (!cap) return; sosCap = null; cap.stopped = true; clearInterval(cap.fi); clearTimeout(cap.pt);
  const end = () => { if (cap.st) cap.st.getTracks().forEach(t => t.stop()); };
  if (cap.full && cap.full.mr.state !== 'inactive') {
    cap.full.mr.addEventListener('stop', end);
    try { cap.full.mr.stop(); } catch (e) { end(); }
  } else end();
}
function smsLink(phone, body) { const ua = navigator.userAgent; const sep = /iPhone|iPad|Mac/.test(ua) ? '&' : '?'; return `sms:${encodeURIComponent(phone.replace(/[^0-9+]/g, ''))}${sep}body=${encodeURIComponent(body)}`; }
function updateSosPanel(loud) {
  const el = $('#sos'), q = $('#quiet'), sos = S.sos, you = S.you, num = S.settings.emergency || '112', host = isHost();
  // silent SOS: almost nothing on the sender's screen
  const qh = sos && sos.pid === you.id && sos.silent ? (sos.state === 'active' ? '<div class="quiet">sent<button id="qsafe">I’m safe</button></div>' : host ? '<div class="quiet">closed<button id="qres">Resume</button></div>' : '') : '';
  if (q.dataset.k !== qh) { q.dataset.k = qh; q.innerHTML = qh; const a = $('#qsafe'); if (a) a.onclick = () => send({ t: 'safe' }); const b = $('#qres'); if (b) b.onclick = () => send({ t: 'resume' }); }
  if (!loud) { el.hidden = true; el.dataset.k = ''; return; }
  el.hidden = false;
  const mine = sos.pid === you.id;
  const key = JSON.stringify([sos.pid, sos.state, sos.how, host, sos.youAreGoing, !!alarm, mine, num]);
  if (el.dataset.k !== key) {
    el.dataset.k = key;
    const call = `<a class="btn white" href="tel:${esc(num)}">Call ${esc(num)}</a>`;
    if (sos.state === 'resolved') {
      el.innerHTML = `<div class="kick">SOS closed</div><h2>${mine ? 'You’re' : esc(sos.name) + ' is'} ${sos.how === 'false' ? 'OK · false alarm' : 'safe'}</h2>
        ${host ? '<p class="small">Resume when everyone is back in position, or end the game.</p><div class="acts"><button class="go" id="resume">Resume game</button><button class="ghost" id="endg">End game</button></div>' : '<p class="small">Waiting for the host to resume or end the game.</p>'}`;
    } else if (mine) {
      const link = location.origin + '/live/' + sos.token;
      const body = `SOS from ${you.name} during a game of Wisp (real-world hide and seek). Live location: ${link}`;
      const cs = prefs.contacts.filter(c => c.phone.trim());
      el.innerHTML = `<div class="kick">SOS ACTIVE · sharing live</div><h2>Help is on the way</h2>
        <p class="small">Everyone in the room can see your live location and hear and see your phone's camera feed.</p>
        <div class="acts">${call}<button class="go" id="safe">I’m safe</button></div>
        <h3>Text your emergency contacts</h3>
        <div class="row">${cs.length ? cs.map(c => `<a class="btn ghost" href="${esc(smsLink(c.phone, body))}">Text ${esc(c.name || c.phone)}</a>`).join('') : '<p class="small">No emergency contacts saved on this phone.</p>'}<button class="ghost" id="copylink">Copy live link</button></div>
        <p class="small" id="goers"></p>`;
      const cl = $('#copylink'); if (cl) cl.onclick = async () => { try { await navigator.clipboard.writeText(link); toast('Live link copied'); } catch (e) { toast(link, 9000); } };
    } else {
      el.innerHTML = `<div class="kick">SOS · GAME PAUSED</div><h2>${esc(sos.name)} needs help</h2>
        <p><b id="sosd"></b> · location live</p>
        <div class="livebox"><i></i><b>LIVE</b> · <span id="sosstat">${sosFrame ? 'camera and audio' : 'waiting for the feed…'}</span><img id="sosimg" alt="Live camera view from ${esc(sos.name)}" ${sosFrame ? `src="${sosFrame}"` : 'hidden'}></div>
        <p class="small">Go in pairs, not alone. If it looks serious, call ${esc(num)} first.</p>
        <p class="small" id="goers"></p>
        <div class="acts">${call}<button class="go" id="going" ${sos.youAreGoing ? 'disabled' : ''}>${sos.youAreGoing ? 'You’re on the way' : 'I’m going with a buddy'}</button>
        ${alarm ? '<button class="ghost" id="silence">Silence alarm</button>' : ''}
        ${host ? '<button class="ghost" id="hsafe">Mark safe (host)</button><button class="ghost" id="hfalse">False alarm (host)</button>' : ''}</div>`;
    }
    const on = (id, f) => { const e = $('#' + id); if (e) e.onclick = f; };
    on('safe', () => send({ t: 'safe' })); on('going', () => { send({ t: 'going' }); stopAlarm(); });
    on('silence', () => { stopAlarm(); el.dataset.k = ''; });
    on('hsafe', () => send({ t: 'hostSafe' })); on('hfalse', () => send({ t: 'hostFalse' }));
    on('resume', () => send({ t: 'resume' })); on('endg', () => send({ t: 'endGame' }));
  }
  const d = $('#sosd'); if (d) d.textContent = sos.loc && myLoc ? `${Math.round(distM(myLoc, sos.loc))} m ${dirTo(myLoc, sos.loc)} of you` : sos.loc ? 'Turn on your location to see the distance' : 'Waiting for their location';
  const gEl = $('#goers'); if (gEl) gEl.textContent = sos.going.length ? 'On the way: ' + sos.going.join(', ') : 'Nobody has said they’re on the way yet.';
}

/* ---------------- end of game ---------------- */
function onGameOver() { if (pov) stopPov(); if (sosCap) stopSosCapture(); stopAlarm(); }
let endState = null;
function buildEnd() {
  const g = S.game, w = g.over;
  const left = S.players.filter(p => p.role === 'hider' && !p.caught).map(p => p.name);
  const head = w === 'seekers' ? 'Wanderers win' : w === 'hiders' ? 'Wisps win' : w === 'sos' ? 'Ended for safety' : 'Game ended';
  endState = { reelKey: '' };
  app.innerHTML = `<div class="scroll">
    <div class="small">Game over · ${fmt(g.clock)} played</div>
    <div class="big ${w === 'hiders' || w === 'seekers' || w === 'sos' ? w : 'ended'}">${head}</div>
    <p class="dim">${g.why ? esc(g.why) + '. ' : ''}${w === 'sos' ? 'The host ended the game after an SOS.' : left.length ? 'Still hidden: ' + left.map(esc).join(', ') : 'Every wisp was found.'}</p>
    <div id="safety"></div>
    <h3>Highlight reel</h3><div id="reel"><p class="small">Collecting everyone’s clips…</p></div>
    <h3>Caught, in order</h3>
    <div class="caughts">${g.catches.map((x, i) => `<div><b>${i + 1}</b><span>${esc(x.name)}</span><span class="small">by ${esc(x.by)}</span></div>`).join('') || '<p class="small">Nobody</p>'}</div>
    <div id="again" class="mt-3"></div>
    <button class="ghost full" id="leave2">Leave room</button>
  </div>`;
  $('#leave2').onclick = () => { send({ t: 'leave' }); leaveRoom(); };
  loadReel(); setTimeout(loadReel, 6000); setTimeout(loadReel, 15000);
}
function updateEnd() {
  const sf = $('#safety');
  if (sf) { const h = isHost() && S.safety && S.safety.length ? `<h3>Safety log</h3><div class="slog">${S.safety.map(x => `<div>${new Date(x.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · ${esc(x.text)}</div>`).join('')}</div><p class="small">Only the host sees this. SOS recordings are stored privately and deleted after 30 days.</p>` : ''; if (sf.dataset.k !== h) { sf.dataset.k = h; sf.innerHTML = h; } }
  const ag = $('#again');
  if (ag) { const h = isHost() ? '<button class="go" id="rematch">Rematch in the same room</button>' : '<p class="small">Waiting for the host to start a rematch.</p>'; if (ag.dataset.k !== h) { ag.dataset.k = h; ag.innerHTML = h; const b = $('#rematch'); if (b) b.onclick = () => send({ t: 'rematch' }); } }
}
async function loadReel() {
  if (!S || !S.game || screen !== 'over') return;
  let clips = [];
  try { const r = await fetch(`/api/reel?room=${encodeURIComponent(S.code)}&game=${encodeURIComponent(S.game.id)}`); clips = (await r.json()).clips || []; } catch (e) { return; }
  const el = $('#reel'); if (!el) return;
  const key = clips.map(c => c.file).join(); if (key === endState.reelKey && clips.length) return; endState.reelKey = key;
  if (!clips.length) { el.innerHTML = '<p class="small">No clips yet. Clips recorded with “Record POV” appear here as they upload.</p>'; return; }
  const T0 = S.game.startedAt, T = Math.max(1, Math.max(...clips.map(c => c.t1)) - T0), by = {};
  clips.forEach(c => (by[c.name] = by[c.name] || []).push(c));
  const lanes = Object.keys(by).map(n => `<div class="lane"><span>${esc(n)}</span><div class="track">${by[n].map(c => `<span class="${c.role === 'hider' ? 'hider' : 'seeker'}" style="left:${Math.max(0, (c.t0 - T0) / T * 100).toFixed(2)}%;width:${Math.max(0.8, (c.t1 - c.t0) / T * 100).toFixed(2)}%"></span>`).join('')}</div></div>`).join('');
  // Overlapping clips play side by side; everything else plays one after another in timeline order.
  const groups = []; for (const c of clips) { const g = groups[groups.length - 1]; if (g && c.t0 < g.end && g.clips.length < 3) { g.clips.push(c); g.end = Math.max(g.end, c.t1); } else groups.push({ clips: [c], end: c.t1 }); }
  el.innerHTML = `${lanes}<p class="small">${clips.length} clip${clips.length > 1 ? 's' : ''} from ${Object.keys(by).length} player${Object.keys(by).length > 1 ? 's' : ''}. Overlapping moments play side by side.</p>
    <div class="reel" id="stage"></div><p class="small" id="cap"></p><div class="row"><button class="go fit" id="play">Play the reel</button><button class="ghost" id="rl">Refresh</button></div>`;
  $('#rl').onclick = () => { endState.reelKey = ''; loadReel(); };
  $('#play').onclick = () => playReel(groups, T0);
}
function playReel(groups, T0) {
  let i = 0; const stage = $('#stage'), cap = $('#cap');
  const next = () => {
    if (i >= groups.length) { cap.textContent = 'That’s the reel.'; return; }
    const g = groups[i++];
    cap.textContent = `${fmt(g.clips[0].t0 - T0)} · ` + g.clips.map(c => `${c.name} (${c.role}, ${c.cam} cam)`).join(' + ');
    stage.innerHTML = g.clips.map((c, k) => `<video src="${esc(c.url)}" playsinline ${k ? 'muted' : ''}></video>`).join('');
    const vids = [...stage.querySelectorAll('video')]; let done = 0;
    vids.forEach(v => { v.onended = v.onerror = () => { if (++done === vids.length) next(); }; v.play().catch(() => { v.controls = true; }); });
  };
  next();
}

/* ================= boot ================= */
// Wisp is played outdoors on phones. On a desktop, show a QR code to open it on a phone instead.
// Tablets count as mobile. Add ?desktop=1 to the URL to open the game on a computer anyway (for testing).
function onPhone() {
  const ua = navigator.userAgent;
  if (navigator.userAgentData && navigator.userAgentData.mobile) return true;
  if (/Android|iPhone|iPad|iPod|Mobile|Silk|Kindle/i.test(ua)) return true;
  if (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) return true; // iPad in desktop mode
  return matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches;
}
if (!onPhone() && !/[?&]desktop=1\b/.test(location.search)) {
  const url = location.origin + '/';
  const qr = qrcode(0, 'M'); qr.addData(url); qr.make();
  // Desktop: the page spans the whole window (not the phone-width column), so nothing scrolls in mid-screen.
  $('#app').classList.add('wide');
  $('#app').innerHTML = `<div class="scroll desktop"><div class="dwrap">${BRAND()}
    <div class="card dcard"><div class="dtext"><h2>Open Wisp on your phone</h2>
    <p class="dim">Wisp is real-world hide and seek. It needs your phone’s GPS, camera and walkie-talkie, so it only runs on mobile.</p>
    <p class="small">Scan the code with your phone’s camera, or open <b>${esc(location.host)}</b> in its browser.</p></div>
    <div class="qr">${qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true })}</div></div>${CREDITS}</div></div>`;
  return;
}
connect();
render();
if (room) startGeo();
})();
