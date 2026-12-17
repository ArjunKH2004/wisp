// WISP: the night map and the brand mark, shared by the phone app (app.js) and the TV screen (tv.js).
(() => {
'use strict';
const M_LAT = 110540, mLng = lat => 111320 * Math.cos(lat * Math.PI / 180);
const offset = (p, dx, dy) => ({ lat: p.lat + dy / M_LAT, lng: p.lng + dx / mLng(p.lat) });
const circle = (c, r, n = 72) => { const pts = []; for (let i = 0; i <= n; i++) { const a = i / n * 2 * Math.PI, p = offset(c, Math.cos(a) * r, Math.sin(a) * r); pts.push([p.lng, p.lat]); } return pts; };
const FLAME = 'M38 6C40 15 50 21 50 33.5A12 12 0 0 1 26 33.5C26 25 33 22 34 15C35.5 19 37 21 38 6Z';
// The brand mark is the burning pixel flame (sprite sheet in /sprites, styled by .pxflame).
// The wordmark: "wisp" with a live flame as the dot of the i (letters in /sprites/wordmark.png, 146x91,
// drawn by tools/make-sprites.py). Height in CSS px; multiples of 91 keep every pixel square.
// Add the class "out" to snuff the flame.
const WORDMARK = (h = 91, cls = '') => `<span class="wordmark ${cls}" style="--h:${h}px" role="img" aria-label="WISP"><span class="wmflame"></span></span>`;
// Maker credit, shown on the home, desktop and TV linking screens (never during play).
const SOCIALS = [['kharjun.com', 'https://kharjun.com/'], ['LinkedIn', 'https://www.linkedin.com/in/kharjun/'], ['Behance', 'https://www.behance.net/arjunkh'], ['Instagram', 'https://www.instagram.com/a.rjunnn._/']];
const CREDITS = `<nav class="credits" aria-label="Made by"><span>Made by</span><div>${SOCIALS.map(([t, u]) => `<a href="${u}" target="_blank" rel="noopener">${t}</a>`).join('<i aria-hidden="true">·</i>')}</div></nav>`;
const LOGO = (size = 44) => `<span class="pxflame logo" style="--s:${size}px" aria-hidden="true"></span>`;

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

window.WISP = { M_LAT, mLng, offset, circle, FLAME, LOGO, WORDMARK, CREDITS, STYLE, BLANK, EMPTY, makeMap, setData, poly, line, fc, nightMap, drawZones };
})();
