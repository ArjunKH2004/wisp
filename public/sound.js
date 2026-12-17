// WISP sound: everything the game plays is made here with Web Audio (no audio files).
// The handheld-radio filter for walkie-talkie voices, and the chiptune sound effects. app.js decides when to play
// them (and respects the Game sounds setting); this file only knows how they sound.
(() => {
'use strict';
let actx = null;
function ac() { if (!actx) { const C = window.AudioContext || window.webkitAudioContext; if (C) actx = new C(); } return actx; }
// Browsers keep audio locked until the first tap; unlock on any tap.
document.addEventListener('pointerdown', () => { const c = ac(); if (c && c.state !== 'running') c.resume().catch(() => {}); }, true);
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
// Game sounds: tiny chiptune effects synthesised on the spot (no audio files to download).
// Off with the "Game sounds" switch. The SOS alarm and walkie-talkie voices always play, and a silent
// SOS sender's phone stays completely quiet.
const SFX_VOL = 0.12;
const NOTE = n => 440 * Math.pow(2, (n - 69) / 12);
function blip(c, at, f, len, o = {}) {
  const osc = c.createOscillator(), g = c.createGain(), v = SFX_VOL * (o.vol || 1);
  osc.type = o.type || 'square'; osc.frequency.setValueAtTime(f, at);
  if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, at + len);
  g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(v, at + 0.006); g.gain.setValueAtTime(v, at + len * 0.6); g.gain.exponentialRampToValueAtTime(0.0001, at + len);
  osc.connect(g); g.connect(c.destination); osc.start(at); osc.stop(at + len + 0.02);
}
function puff(c, at, len, f, vol = 1) {
  const s = noise(c), lp = filt(c, 'lowpass', f, 0.7), g = c.createGain();
  g.gain.setValueAtTime(SFX_VOL * vol, at); g.gain.exponentialRampToValueAtTime(0.0001, at + len);
  s.connect(lp); lp.connect(g); g.connect(c.destination); s.start(at); s.stop(at + len + 0.02);
}
const tune = (c, at, notes, step, o = {}) => notes.forEach((n, i) => n && blip(c, at + i * step, NOTE(n), o.len || step * 0.9, o));
// The intro's ghoul: a stepped 8-bit wail (pitch snaps to semitones, volume flickers in steps) over a breathy hiss.
// It plays through one gain node, so the landing can fade it out early when the intro is tapped away.
let ghoulOut = null;
function ghoul(c, at) {
  const D = 2.7, STEP = 0.05, out = c.createGain(), pts = [[0, 48], [0.22, 60], [0.4, 55], [0.7, 66], [0.88, 62], [1, 57]];
  out.gain.setValueAtTime(1, at); out.connect(c.destination); ghoulOut = out;
  const curve = x => { let i = 0; while (i < pts.length - 2 && x > pts[i + 1][0]) i++; const [x0, m0] = pts[i], [x1, m1] = pts[i + 1]; const k = (x - x0) / (x1 - x0); return m0 + (m1 - m0) * (0.5 - Math.cos(Math.PI * k) / 2); };
  const voice = (type, shift, vol) => {
    const o = c.createOscillator(), g = c.createGain(); o.type = type;
    for (let s = 0; s <= D; s += STEP) {
      const x = s / D, wob = Math.sin(s * 2 * Math.PI * 5.5) * 0.7;
      o.frequency.setValueAtTime(NOTE(Math.round(curve(x) + wob) + shift), at + s);
      const env = Math.min(1, s / 0.35, (D - s) / 0.7), flick = (Math.floor(s / STEP) % 3 === 2) ? 0.55 : 1;
      g.gain.setValueAtTime(Math.max(0.0001, SFX_VOL * vol * env * flick), at + s);
    }
    g.gain.setValueAtTime(0.0001, at + D);
    o.connect(g); g.connect(out); o.start(at); o.stop(at + D + 0.05);
  };
  voice('square', 0, 0.45); voice('triangle', -12, 0.9);
  const n = noise(c), bp = filt(c, 'bandpass', 700, 0.8), ng = c.createGain();
  ng.gain.setValueAtTime(0.0001, at); ng.gain.exponentialRampToValueAtTime(SFX_VOL * 0.35, at + 0.6); ng.gain.exponentialRampToValueAtTime(0.0001, at + D);
  n.connect(bp); bp.connect(ng); ng.connect(out); n.start(at); n.stop(at + D + 0.05);
}
function hushGhoul() { const c = actx, g = ghoulOut; ghoulOut = null; if (!c || !g) return; g.gain.cancelScheduledValues(c.currentTime); g.gain.setValueAtTime(g.gain.value, c.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + 0.15); }
const SFX = {
  ghoul,
  tap:     (c, t) => blip(c, t, NOTE(84), 0.03, { vol: 0.3 }),
  error:   (c, t) => tune(c, t, [45, 45], 0.09, { len: 0.07, vol: 0.6 }),
  join:    (c, t) => tune(c, t, [76, 81], 0.07, { type: 'triangle', vol: 0.9 }),
  leave:   (c, t) => tune(c, t, [81, 76], 0.07, { type: 'triangle', vol: 0.7 }),
  roll:    (c, t) => { for (let i = 0; i < 16; i++) puff(c, t + i * 0.11, 0.05, 3000, 0.5); },
  wisp:    (c, t) => { tune(c, t, [72, 76, 79, 84, 88], 0.07, { type: 'triangle' }); blip(c, t + 0.35, NOTE(96), 0.3, { type: 'sine', vol: 0.4 }); },
  wander:  (c, t) => tune(c, t, [55, 0, 51], 0.16, { len: 0.22, vol: 0.8 }),
  release: (c, t) => { tune(c, t, [55, 55, 62], 0.13, { len: 0.11 }); blip(c, t + 0.39, NOTE(62), 0.4, { vol: 0.8 }); },
  ping:    (c, t) => { blip(c, t, NOTE(96), 0.35, { type: 'sine', to: NOTE(91) }); blip(c, t + 0.2, NOTE(96), 0.3, { type: 'sine', to: NOTE(91), vol: 0.35 }); },
  warn:    (c, t) => tune(c, t, [76, 72, 76, 72], 0.17, { type: 'triangle', len: 0.14 }),
  shrink:  (c, t) => { blip(c, t, NOTE(79), 0.5, { type: 'triangle', to: NOTE(55) }); blip(c, t + 0.1, NOTE(74), 0.45, { type: 'triangle', to: NOTE(50), vol: 0.5 }); },
  snuff:   (c, t) => { puff(c, t, 0.4, 900); blip(c, t, NOTE(72), 0.35, { type: 'sine', to: NOTE(48), vol: 0.7 }); },
  gotone:  (c, t) => tune(c, t, [72, 79, 84, 91], 0.06, { vol: 0.8 }),
  caught:  (c, t) => { puff(c, t, 0.4, 900); tune(c, t + 0.15, [72, 67, 64, 60], 0.15, { type: 'triangle' }); },
  tick:    (c, t) => blip(c, t, NOTE(90), 0.03, { vol: 0.4 }),
  go:      (c, t) => blip(c, t, NOTE(84), 0.25, { vol: 0.6 }),
  win:     (c, t) => { tune(c, t, [72, 76, 79, 84, 0, 79, 84], 0.1, { type: 'triangle' }); blip(c, t + 0.7, NOTE(88), 0.5, { type: 'triangle' }); },
  lose:    (c, t) => tune(c, t, [67, 63, 60, 0, 55], 0.18, { type: 'triangle', len: 0.2 }),
  resume:  (c, t) => tune(c, t, [79, 84], 0.1, { type: 'triangle', len: 0.2 }),
  light:   (c, t) => { puff(c, t, 0.3, 2400, 0.5); tune(c, t + 0.05, [84, 88, 91, 96], 0.05, { type: 'triangle', vol: 0.7 }); blip(c, t + 0.25, NOTE(100), 0.4, { type: 'sine', vol: 0.3 }); },
  keyup:   (c, t) => tune(c, t, [88, 93], 0.04, { len: 0.035, vol: 0.5 }),
  roger:   (c, t) => tune(c, t, [93, 88], 0.06, { len: 0.05, vol: 0.5 }),
};
window.WISP_SOUND = { ac, radio, RADIO_OPEN, SFX, hushGhoul };
})();
