// WISP: the night map and the brand mark, shared by the phone app (app.js) and the TV screen (tv.js).
(() => {
'use strict';
const M_LAT = 110540, mLng = lat => 111320 * Math.cos(lat * Math.PI / 180);
const offset = (p, dx, dy) => ({ lat: p.lat + dy / M_LAT, lng: p.lng + dx / mLng(p.lat) });
const circle = (c, r, n = 72) => { const pts = []; for (let i = 0; i <= n; i++) { const a = i / n * 2 * Math.PI, p = offset(c, Math.cos(a) * r, Math.sin(a) * r); pts.push([p.lng, p.lat]); } return pts; };
const FLAME = 'M38 6C40 15 50 21 50 33.5A12 12 0 0 1 26 33.5C26 25 33 22 34 15C35.5 19 37 21 38 6Z';
// The brand mark is the burning pixel flame (sprite sheet in /sprites, styled by .pxflame).
// The wordmark: "wisp" with a live flame as the dot of the i (letters in /sprites/wordmark.png, 146x92,
// drawn by tools/make-sprites.py). Height in CSS px; multiples of 92 keep every pixel square.
// Add the class "out" to snuff the flame.
const WORDMARK = (h = 92, cls = '') => `<span class="wordmark ${cls}" style="--wm-h:${h}px" role="img" aria-label="WISP"><span class="wmflame"></span></span>`;
// Entry animation: a wisp drifts up from the bottom of the screen, wanders, and settles on the i of the
// wordmark, which lights up as it lands; the rest of the screen fades in after. `root` holds a .lockup.
// Once per page load; skipped with reduced motion; a tap anywhere finishes it at once.
let introPlayed = false;
function introWisp(root, onLand, onStart) {
  const wm = root && root.querySelector('.lockup .wordmark'), slot = wm && wm.querySelector('.wmflame');
  if (!slot || introPlayed || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  introPlayed = true;
  root.classList.add('intro'); wm.classList.add('unlit');
  const fly = document.createElement('span'); fly.className = 'pxflame wispfly'; fly.setAttribute('aria-hidden', 'true');
  document.body.appendChild(fly);
  const go = () => {
    const r = slot.getBoundingClientRect(), W = innerWidth, H = innerHeight, px = v => Math.round(v) + 'px';
    fly.style.width = px(r.width); fly.style.height = px(r.height);
    // a loose, wandering path that ends exactly on the flame's place above the i
    const path = [[W * 0.24, H + r.height, 0.4, 0], [W * 0.78, H * 0.7, 0.5, 0.26], [W * 0.2, H * 0.5, 0.6, 0.52], [r.left + r.width * 1.6, r.top + r.height * 1.2, 0.8, 0.78], [r.left, r.top, 1, 1]];
    if (onStart) onStart();
    const anim = fly.animate(path.map(([x, y, sc, off], i) => ({ transform: `translate(${px(x)},${px(y)}) scale(${sc})`, opacity: i ? 1 : 0, offset: off, easing: 'ease-in-out' })), { duration: 2800, fill: 'forwards' });
    const land = () => {
      removeEventListener('pointerdown', skip, true);
      fly.remove(); wm.classList.remove('unlit'); wm.classList.add('lit'); root.classList.add('intro-done');
      if (onLand) onLand();
    };
    const skip = () => anim.finish();
    anim.onfinish = land; addEventListener('pointerdown', skip, true);
  };
  // measure once the fonts are in, because the text around the wordmark can move it
  (document.fonts ? document.fonts.ready : Promise.resolve()).then(() => requestAnimationFrame(go));
}
// Maker credit, shown on the home, desktop and TV linking screens (never during play).
const SOCIALS = [['kharjun.com', 'https://kharjun.com/'], ['LinkedIn', 'https://www.linkedin.com/in/kharjun/'], ['Behance', 'https://www.behance.net/arjunkh'], ['Instagram', 'https://www.instagram.com/a.rjunnn._/']];
const CREDITS = `<nav class="credits" aria-label="Made by"><p class="by">made by K H Arjun</p><div>${SOCIALS.map(([t, u]) => `<a href="${u}" target="_blank" rel="noopener">${t}</a>`).join('')}</div></nav>`;

// How to play: three short cards. Everyone sees them after the host presses Start, before roles are drawn
// (phones and the TV), and the home screen can open them any time. `s` is the room's settings, if known.
// Game modes. Every mode: the wisps win if one of them is still glowing when time runs out. Each adds a second way.
const MODES = {
  classic: { name: 'Classic', ico: 'flame', short: 'Survive until time runs out.', goal: 'Wisps win if one of them is still glowing when time runs out.' },
  beacons: { name: 'Beacons', ico: 'beacon', short: 'Or light all 3 beacons.', goal: 'Three beacons are on the map. Stand at one for 30 s to light it. Light all three and the wisps win, even before time runs out. Wanderers see the beacons too.' },
  rescue: { name: 'Rescue', ico: 'flame', short: 'Or relight 3 caught wisps.', goal: 'A caught wisp isn’t out for good: a wisp still glowing can relight them by scanning their code up close. Three relights and the wisps win.' },
  escape: { name: 'Escape', ico: 'exit', short: 'Or two wisps escape together.', goal: 'Halfway through, an exit opens near the edge of the zone. Two wisps standing at it together for 20 s escape, and the wisps win.' },
};
// Wisp abilities (one each, drawn at random) and the events the server can run. Shown on phones and the TV.
const ABILITY = {
  veil: { name: 'Veil', text: 'Leave yourself out of the next glimpse.' },
  drifter: { name: 'Drifter', text: 'Reset your stillness: hold still 3 more minutes before the wanderers are told.' },
  afterglow: { name: 'Afterglow', text: 'The next glimpse shows a place you were a few minutes ago, not where you are.' },
  kindle: { name: 'Kindle', text: 'Sense how many wanderers are within 150 m, and how close the nearest is.' },
};
const EVENT = { fog: 'Fogfall', echo: 'Echo', moon: 'Moonlight', lost: 'Lost signal', still: 'Stillness' };
const modeOf = s => MODES[s && s.mode] ? s.mode : 'classic';
function HOWTO(s) {
  const ping = s && s.pingMin ? `every ${s.pingMin} min` : 'every few minutes', m = modeOf(s);
  const cards = [
    { ico: 'flame', title: 'Wisps hide', text: `Most of you are wisps, with a ${(s && s.headMin) || 2}-minute head start to slip away, watching the wanderers wait at the start. Wisps see each other live. You win if one of you is still glowing when time runs out.` },
    { ico: 'wander', title: 'Wanderers hunt', text: 'To catch a wisp, a wanderer scans the QR code on the wisp’s phone, up close. Everyone stays inside the dashed circle: it closes in after catches, and when nobody is caught for a while.' },
    // Spelled out so nobody is surprised: wanderers DO see where the wisps are, at set moments.
    { ico: 'ping', title: 'Wanderers see you', text: `Wisps: ${ping}, the wanderers see where every one of you is on their map, and the mark stays there until the next glimpse. Step outside the circle and they see you every 30 s.${s && s.events === false ? '' : ' Some events, like Moonlight, give them an extra glimpse.'} Between glimpses, they can’t see you.` },
    { ico: 'sos', title: 'Stay safe', text: 'Hold SOS for 2 seconds or tap it 3 times: the game pauses and everyone sees where you are. Stay off roads, water and no-go areas.' },
  ];
  if (m !== 'classic') cards.splice(2, 0, { ico: MODES[m].ico, title: MODES[m].name + ' mode', text: MODES[m].goal });
  return cards;
}
const howCard = (c, cls = '') => `<div class="howcard${cls}"><i class="howico ${c.ico}" aria-hidden="true"></i><h2>${c.title}</h2><p>${c.text}</p></div>`;

const STYLE = 'https://tiles.openfreemap.org/styles/fiord';
const BLANK = { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#111D32' } }] };
const EMPTY = { type: 'FeatureCollection', features: [] };
// pixel: map pixels per CSS pixel. Below the screen's own density the canvas is scaled up without smoothing
// (.maplibregl-canvas is image-rendering: pixelated), which gives the map the same chunky grid as the rest of WISP.
function makeMap(el, center, zoom, pixel = 1) {
  const map = new maplibregl.Map({ container: el, style: STYLE, center: [center.lng, center.lat], zoom, pixelRatio: Math.min(pixel, window.devicePixelRatio || 1), attributionControl: { compact: true }, pitchWithRotate: false, dragRotate: false });
  map.touchZoomRotate.disableRotation();
  map._ov = {};
  map.on('style.load', () => {
    nightMap(map);
    const add = (id, src, layer) => { if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: map._ov[id] || EMPTY }); map.addLayer({ id: id + '-' + layer.type + (layer.k || ''), source: id, ...layer }); };
    // Outside the zone the night closes in; the zone edge is a soft line of light.
    add('shade', null, { type: 'fill', paint: { 'fill-color': '#08161B', 'fill-opacity': 0.66 } });
    add('nogo', null, { type: 'fill', paint: { 'fill-color': '#FF626B', 'fill-opacity': 0.2 } });
    add('nogo', null, { type: 'line', k: 'l', paint: { 'line-color': '#FF626B', 'line-width': 1.5, 'line-dasharray': [2, 1.5] } });
    add('zone', null, { type: 'line', k: 'g', paint: { 'line-color': '#9DEBFA', 'line-width': 10, 'line-opacity': 0.16, 'line-blur': 6 } });
    add('zone', null, { type: 'line', paint: { 'line-color': '#9DEBFA', 'line-width': 2 } });
    add('next', null, { type: 'line', paint: { 'line-color': '#E3F5FF', 'line-width': 1.75, 'line-opacity': 0.85, 'line-dasharray': [3, 2.5] } });
    add('acc', null, { type: 'fill', paint: { 'fill-color': '#E3F5FF', 'fill-opacity': 0.08 } });
    add('acc', null, { type: 'line', k: 'l', paint: { 'line-color': '#E3F5FF', 'line-width': 1, 'line-opacity': 0.4 } });
    // how sure a glimpse is: a faint cyan circle around it (wider in the fog)
    add('unc', null, { type: 'fill', paint: { 'fill-color': '#9DEBFA', 'fill-opacity': 0.08 } });
    add('unc', null, { type: 'line', k: 'l', paint: { 'line-color': '#9DEBFA', 'line-width': 1, 'line-opacity': 0.35, 'line-dasharray': [2, 2] } });
    add('link', null, { type: 'line', paint: { 'line-color': '#E3F5FF', 'line-width': 2, 'line-dasharray': [2, 2] } });
  });
  let ok = false; map.on('load', () => { ok = true; });
  setTimeout(() => { if (!ok) { map.setStyle(BLANK); } }, 8000); // offline or tiles blocked: keep the overlays on a plain background
  map.on('error', e => { if (!ok && e && e.error && /style|fetch|Failed/i.test(String(e.error.message || ''))) { ok = true; map.setStyle(BLANK); } });
  map._marks = new Map();
  return map;
}
function setData(map, id, data) { map._ov[id] = data; const s = map.getSource(id); if (s) s.setData(data); }
const poly = rings => ({ type: 'Feature', geometry: { type: 'Polygon', coordinates: rings } });
const line = coords => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: coords } });
const fc = feats => ({ type: 'FeatureCollection', features: feats.filter(Boolean) });
// Recolour the base map to the WISP palette, keeping roads, water and labels clearly readable.
function nightMap(map) {
  const set = (id, prop, v) => { try { map.setPaintProperty(id, prop, v); } catch (e) {} };
  for (const l of map.getStyle().layers || []) {
    const id = l.id;
    if (l.type === 'background') set(id, 'background-color', '#121F36');
    else if (id === 'water') set(id, 'fill-color', '#070C18');
    else if (id === 'waterway') set(id, 'line-color', '#0F1E33');
    else if (id === 'building') { set(id, 'fill-color', '#1B3150'); set(id, 'fill-opacity', 0.75); }
    else if (id === 'park' || id.startsWith('landcover')) set(id, 'fill-color', '#11292F');
    else if (id.startsWith('landuse')) set(id, 'fill-opacity', 0);
    else if (l.type === 'line' && /highway_(motorway|major)/.test(id) && /casing|inner/.test(id)) set(id, 'line-color', /casing/.test(id) ? '#46668F' : '#2B4568');
    else if (l.type === 'line' && /highway_(minor|path)/.test(id)) set(id, 'line-color', id.includes('path') ? '#2A4262' : '#34507A');
    else if (l.type === 'symbol') { set(id, 'text-color', /place_(city|town)/.test(id) ? '#C9DDEB' : '#8A9BB8'); set(id, 'text-halo-color', '#090F1C'); }
  }
}
function drawZones(map, zone, next, nogo) {
  const WORLD = [[-179, -85], [179, -85], [179, 85], [-179, 85], [-179, -85]];
  setData(map, 'shade', zone ? fc([poly([WORLD, circle(zone, zone.r).reverse()])]) : EMPTY);
  setData(map, 'zone', zone ? fc([line(circle(zone, zone.r))]) : EMPTY);
  setData(map, 'next', next ? fc([line(circle(next, next.r))]) : EMPTY);
  setData(map, 'nogo', fc((nogo || []).map(n => poly([circle(n, n.r, 40)]))));
}

// Where the app lives (https://wisp-68o.pages.dev/ or https://kharjun.com/wisp/): every link, socket and
// fetch is built from it, so the same files work at a domain's root or under a path.
const ROOT = new URL('.', document.currentScript.src).href;
const WS_ROOT = ROOT.replace(/^http/, 'ws');
const SHOW_ROOT = ROOT.replace(/^https?:\/\//, '').replace(/\/$/, '');
// Big libraries load only when needed, so the home screen opens fast on mobile data: the map (1 MB) for the
// lobby and game, the QR reader (250 KB) only on phones without a built-in barcode detector.
const loaded = {};
function need(src) {
  if (!loaded[src]) loaded[src] = new Promise((ok, fail) => {
    const css = src.endsWith('.css'), el = document.createElement(css ? 'link' : 'script');
    if (css) { el.rel = 'stylesheet'; el.href = ROOT + src; } else { el.src = ROOT + src; el.async = true; }
    el.onload = ok; el.onerror = () => { delete loaded[src]; el.remove(); fail(new Error('Could not load ' + src)); };
    // library styles go first, so WISP's own styles still win
    if (css) { const first = document.querySelector('link[rel=stylesheet]'); document.head.insertBefore(el, first); } else document.head.appendChild(el);
  });
  return loaded[src];
}
const loadMap = () => window.maplibregl ? Promise.resolve() : Promise.all([need('vendor/maplibre-gl.css'), need('vendor/maplibre-gl.js')]);
const loadQR = () => window.jsQR ? Promise.resolve() : need('vendor/jsQR.js');
// How sure your phone is of where you are: a faint circle around your own dot (hidden when it's tight).
function drawAcc(map, me) { setData(map, 'acc', me && me.acc >= 10 ? fc([poly([circle(me, Math.min(me.acc, 500), 48)])]) : EMPTY); }
window.WISP = { MODES, ABILITY, EVENT, modeOf, drawAcc, ROOT, loadMap, loadQR, WS_ROOT, SHOW_ROOT, HOWTO, howCard, M_LAT, mLng, offset, circle, FLAME, WORDMARK, introWisp, CREDITS, STYLE, BLANK, EMPTY, makeMap, setData, poly, line, fc, nightMap, drawZones };
})();
