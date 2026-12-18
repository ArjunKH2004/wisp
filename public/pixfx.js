/* WISP pixel effects: one canvas over the page, drawn at one canvas pixel per 8 screen pixels and
   scaled up with image-rendering:pixelated, so every effect is made of the same square blocks as the
   sprites. Frames advance every 100 ms (--frame), the same beat as the flame sheet: nothing is smooth.
   Colours come from the --c-* roles in tokens.css. Reduced motion: every effect is skipped. */
(function () {
  const CELL = 8, FRAME = 100;
  const still = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
  const pick = a => a[Math.floor(Math.random() * a.length)];
  const role = k => getComputedStyle(document.documentElement).getPropertyValue('--c-' + k).trim() || '#fff';
  let cv = null, cx = null, W = 0, H = 0, fx = [], timer = null;

  function ensure() {
    if (!cv) {
      cv = document.createElement('canvas'); cv.className = 'pixfx'; cv.setAttribute('aria-hidden', 'true');
      document.body.appendChild(cv); cx = cv.getContext('2d');
      addEventListener('resize', size);
    }
    if (!cv.isConnected) document.body.appendChild(cv);
    size();
  }
  function size() { if (!cv) return; W = Math.ceil(innerWidth / CELL); H = Math.ceil(innerHeight / CELL); if (cv.width !== W) cv.width = W; if (cv.height !== H) cv.height = H; }
  function run(e) {
    if (still() || document.hidden) return;
    ensure(); fx.push(e); draw();
    if (!timer) timer = setInterval(draw, FRAME);
  }
  function draw() {
    cx.clearRect(0, 0, W, H);
    fx = fx.filter(e => e.step(cx) !== false);
    if (!fx.length) { clearInterval(timer); timer = null; cx.clearRect(0, 0, W, H); }
  }
  // screen point (CSS px) to a canvas cell
  const cell = (x, y) => [Math.floor(x / CELL), Math.floor(y / CELL)];
  const mid = () => { ensure(); return [Math.floor(W / 2), Math.floor(H * 0.4)]; };

  // A screen change: the new screen shows through a sheet of night-coloured blocks that drop away
  // in five frames, the way a sprite flickers in.
  function dissolve() {
    run((() => {
      const c = role('bg'), n = W * H, out = new Uint8Array(n);
      for (let i = 0; i < n; i++) out[i] = rnd(1, 5);
      let f = 0;
      return { step(g) {
        f++; if (f > 5) return false;
        g.fillStyle = c;
        for (let i = 0; i < n; i++) if (out[i] > f) g.fillRect(i % W, (i / W) | 0, 1, 1);
      } };
    })());
  }

  // Blocks thrown out from a point and pulled down: a catch, a relight, a lit beacon.
  function burst(x, y, tones = ['wisp', 'wisp-2', 'text'], count = 28) {
    const [cxl, cyl] = x == null ? mid() : cell(x, y), cols = tones.map(role);
    run((() => {
      const ps = Array.from({ length: count }, () => ({ x: cxl, y: cyl, vx: rnd(-3, 3), vy: rnd(-4, 1), c: pick(cols), life: rnd(5, 9) }));
      return { step(g) {
        let live = 0;
        for (const p of ps) {
          if (p.life-- <= 0) continue; live++;
          g.fillStyle = p.c; g.fillRect(p.x, p.y, 1, 1);
          p.x += p.vx; p.y += p.vy; p.vy += 1; if (p.vx) p.vx -= Math.sign(p.vx) * (Math.random() < 0.3);
        }
        return live > 0;
      } };
    })());
  }

  // Win: blocks fall from the top of the screen and flicker as they go.
  function confetti(tones = ['wisp', 'wisp-2', 'wander', 'safe']) {
    if (still()) return; ensure(); const cols = tones.map(role);
    run((() => {
      const ps = Array.from({ length: Math.max(64, W * 2) }, () => ({ x: rnd(0, W), y: rnd(-H, 0), v: rnd(2, 3), c: pick(cols), s: rnd(0, 1) }));
      let f = 0;
      return { step(g) {
        if (++f > 40) return false;
        for (const p of ps) {
          p.y += p.v; if (f % 2 === p.s) p.x += pick([-1, 0, 1]);
          if (p.y < 0 || p.y >= H || (f + p.s) % 4 === 0) continue; // the flicker: a block skips a frame now and then
          g.fillStyle = p.c; g.fillRect(p.x, p.y, 1, p.v);
        }
      } };
    })());
  }

  // Loss: a thin cold rain of falling streaks.
  function rain() {
    if (still()) return; ensure(); const c = role('text-faint');
    run((() => {
      const ps = Array.from({ length: Math.max(48, W) }, () => ({ x: rnd(0, W), y: rnd(-H / 2, H / 2), v: rnd(2, 3) }));
      let f = 0;
      return { step(g) {
        if (++f > 32) return false;
        g.fillStyle = c;
        for (const p of ps) { p.y += p.v; if (p.y >= 0 && p.y < H) g.fillRect(p.x, p.y, 1, 2); }
      } };
    })());
  }

  // A soft ring of blocks that grows from a point and breaks up: a glimpse, an ability.
  function ring(x, y, tone = 'wisp', max = 8) {
    const [cxl, cyl] = x == null ? mid() : cell(x, y), c = role(tone);
    run((() => {
      let r = 1;
      return { step(g) {
        if (r > max) return false;
        g.fillStyle = c;
        const n = Math.max(8, r * 6);
        for (let i = 0; i < n; i++) { if (Math.random() < r / (max * 1.6)) continue; const a = (i / n) * Math.PI * 2; g.fillRect(Math.round(cxl + Math.cos(a) * r), Math.round(cyl + Math.sin(a) * r), 1, 1); }
        r++;
      } };
    })());
  }

  // a short stepped shake (the zone closing in, being caught)
  function shake(el) {
    if (!el || still()) return;
    el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake');
    el.addEventListener('animationend', () => el.classList.remove('shake'), { once: true });
  }

  // Numbers on the results card roll through random digits for a few frames before they settle.
  function roll(els) {
    if (still()) return;
    els.forEach(el => {
      const end = el.textContent; if (!/\d/.test(end)) return;
      let f = 0;
      const iv = setInterval(() => {
        if (++f > 8 || !el.isConnected) { clearInterval(iv); el.textContent = end; return; }
        el.textContent = end.replace(/\d/g, () => rnd(0, 9));
      }, FRAME);
    });
  }

  // Big count-down digits in the middle of the screen (the last five seconds of the head start).
  function bigCount(text, tone) {
    let el = document.getElementById('pxcount');
    if (!el) { el = document.createElement('div'); el.id = 'pxcount'; el.className = 'pxcount'; el.setAttribute('aria-hidden', 'true'); document.body.appendChild(el); }
    el.textContent = text; el.className = 'pxcount' + (tone ? ' ' + tone : '');
    void el.offsetWidth; el.classList.add('on');
    clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove('on'), FRAME * 8);
  }

  window.PIXFX = { dissolve, burst, confetti, rain, ring, shake, roll, bigCount };
})();
