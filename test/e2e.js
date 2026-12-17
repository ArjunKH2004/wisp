// End-to-end: 4 browser "phones" play a sped-up game against the Cloudflare Worker running locally
// in Wrangler (the same runtime as production, with Durable Objects simulated on disk).
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const SUBPATH = !!process.env.WISP_SUBPATH;
const APP = SUBPATH ? 'http://127.0.0.1:3113/wisp/' : 'http://127.0.0.1:3111/';
const path = require('path');
const fs = require('fs');
const os = require('os');
// Whole-screen screenshot of a scrolling page: grow the viewport to fit, then put it back.
const full = async (pg, file) => {
  const h = await pg.evaluate(() => { const el = document.querySelector('.scroll'); return el ? el.scrollHeight + 40 : innerHeight; });
  await pg.setViewportSize({ width: 390, height: Math.max(780, Math.min(h, 4000)) }); await new Promise(r => setTimeout(r, 800));
  await pg.screenshot({ path: file }); await pg.setViewportSize({ width: 390, height: 780 });
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const OUT = process.env.SHOTS || '/tmp';
const PHONE_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
(async () => {
  const root = path.join(__dirname, '..');
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'wisp-test-'));
  // Like production: the rooms Worker, and the Pages site bound to it (Wrangler links them locally).
  const run = args => spawn(path.join(root, 'node_modules/.bin/wrangler'), args,
    { cwd: root, env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' }, stdio: ['ignore', 'inherit', 'inherit'], detached: true });
  // Start them one at a time: they share the local storage folder.
  const procs = [run(['dev', '--config', 'test/rooms.test.jsonc', '--port', '3112', '--inspector-port', '9312', '--ip', '127.0.0.1', '--persist-to', state])];
  for (let i = 0; ; i++) {
    try { await fetch('http://127.0.0.1:3112/'); break; } catch (e) {}
    if (i > 120) throw new Error('The rooms Worker did not start'); await sleep(500);
  }
  procs.push(run(['pages', 'dev', 'public', '--port', '3111', '--inspector-port', '9311', '--ip', '127.0.0.1', '--persist-to', state]));
  const stop = () => { for (const p of procs) try { process.kill(-p.pid, 'SIGTERM'); } catch (e) {} };
  process.on('exit', stop);
  for (let i = 0; ; i++) { // wait until the site can reach a room
    try { if ((await fetch('http://127.0.0.1:3111/api/reel?room=TEST')).ok) break; } catch (e) {}
    if (i > 120) throw new Error('Wrangler did not start'); await sleep(500);
  }
  if (SUBPATH && !process.env.PROXY_CONFIG) throw new Error('WISP_SUBPATH needs PROXY_CONFIG');
  if (SUBPATH) { // WISP_SUBPATH=1: run through the kharjun.com proxy Worker, so the app lives under /wisp/
    procs.push(run(['dev', '--config', process.env.PROXY_CONFIG, '--port', '3113', '--inspector-port', '9313', '--ip', '127.0.0.1', '--var', 'TARGET:http://127.0.0.1:3111']));
    for (let i = 0; ; i++) {
      try { if ((await fetch(APP + 'api/reel?room=TEST')).ok) break; } catch (e) {}
      if (i > 120) throw new Error('The proxy Worker did not start'); await sleep(500);
    }
  }
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  { // a desktop browser is asked to open the game on a phone
    const dp = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
    await dp.goto(APP + ''); await dp.waitForSelector('.desktop .qr svg');
    console.log('desktop page:', (await dp.textContent('.desktop h2')).trim()); await dp.screenshot({ path: OUT + '/desktop.png' });
  }
  const base = { lat: 9.9312, lng: 76.2673 };
  const names = ['Asha', 'Maya', 'Arjun', 'Leo'];
  const errors = [];
  const P = [];
  for (let i = 0; i < 4; i++) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 780 }, userAgent: PHONE_UA, isMobile: true, hasTouch: true, deviceScaleFactor: +(process.env.DSF || 1), geolocation: { latitude: base.lat + i * 0.0006, longitude: base.lng + i * 0.0004, accuracy: 8 }, permissions: ['geolocation', 'camera', 'microphone'] });
    await ctx.addInitScript(() => localStorage.setItem('hs:contacts', JSON.stringify([{ name: 'Mom', phone: '+15550100' }, { name: '', phone: '' }])));
    const pg = await ctx.newPage();
    pg.on('pageerror', e => errors.push(names[i] + ': ' + e.message));
    pg.on('console', m => { if (m.type() === 'error' && !/tiles|Failed to load resource|ERR_/.test(m.text())) errors.push(names[i] + ' console: ' + m.text()); });
    await pg.goto(APP + '');
    P.push({ ctx, pg, name: names[i] });
  }
  const [host] = P;
  await sleep(3600); await host.pg.screenshot({ path: OUT + '/home.png' }); // after the wisp has landed
  { // home-screen errors: empty name and a short code, then a code with no room behind it
    const p = P[1];
    await p.pg.fill('#nm', ''); await p.pg.fill('#jc', 'ZZ'); await p.pg.click('#join'); await sleep(200);
    console.log('home errors:', await p.pg.textContent('#nmerr'), '|', await p.pg.textContent('#jcerr'));
    await p.pg.fill('#nm', p.name); await p.pg.fill('#jc', 'QQQQ'); await p.pg.click('#join');
    await p.pg.waitForSelector('#jcerr:not([hidden])', { timeout: 8000 }); console.log('unknown room:', await p.pg.textContent('#jcerr'));
    await p.pg.fill('#nm', ''); await p.pg.click('#join'); await sleep(300); await p.pg.screenshot({ path: OUT + '/home-errors.png' });
  }
  await host.pg.fill('#nm', 'Asha'); await host.pg.click('#create');
  await host.pg.waitForSelector('.codebox'); const code = (await host.pg.textContent('.codebox')).trim();
  console.log('room', code);
  for (const p of P.slice(1)) { await p.pg.fill('#nm', p.name); await p.pg.fill('#jc', code); await p.pg.click('#join'); await p.pg.waitForSelector('.codebox'); }
  await sleep(1500);
  // the host's location becomes the start point automatically, and everyone sees it on the lobby map
  await host.pg.waitForSelector('.startpin', { timeout: 10000 });
  await P[1].pg.waitForSelector('.startpin', { timeout: 10000 });
  await P[1].pg.$eval('#mm', e => e.scrollIntoView()); await sleep(1500); await (await P[1].pg.$('#mm')).screenshot({ path: OUT + '/lobby-map.png' });
  console.log('start point in lobby:', await host.pg.$$eval('.startpin', e => e.length), 'host,', await P[1].pg.$$eval('.startpin', e => e.length), 'player |', (await P[1].pg.textContent('#areactl')).trim().slice(0, 60));
  await host.pg.screenshot({ path: OUT + '/lobby.png' });
  await host.pg.click('#addng'); const mm = await host.pg.$('#mm'); const bb = await mm.boundingBox(); await host.pg.mouse.click(bb.x + bb.width * 0.25, bb.y + bb.height * 0.3); await sleep(600);
  await full(host.pg, OUT + '/lobby-host.png'); await full(P[1].pg, OUT + '/lobby-player.png');
  console.log('players listed:', await P[3].pg.$$eval('.pl', e => e.length));
  // Big screen: the host gets a link and a password; a desktop opens the link and types the password.
  await host.pg.click('#tvb'); await host.pg.waitForSelector('#tvpw'); await sleep(500);
  const tvPw = (await host.pg.textContent('#tvpw')).trim(), tvUrl = (await host.pg.textContent('.tvlink')).trim();
  await host.pg.screenshot({ path: OUT + '/tv-link.png' }); await host.pg.click('#mclose');
  console.log('big screen link:', tvUrl.replace(/^[^/]+/, ''), '| password digits:', tvPw.length);
  const tvCtx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1, reducedMotion: process.env.TV_STILL ? 'reduce' : 'no-preference' });
  const tvp = await tvCtx.newPage();
  const tvFrames = [];
  tvp.on('websocket', w => w.on('framereceived', f => { if (typeof f.payload === 'string') tvFrames.push(f.payload); }));
  tvp.on('pageerror', e => errors.push('TV: ' + e.message));
  await tvp.goto(APP + 'tv?room=' + code);
  await tvp.fill('#pw', '000000'); await tvp.click('.go'); await tvp.waitForSelector('.err');
  console.log('TV with a wrong password:', (await tvp.textContent('.err')).trim());
  await tvp.screenshot({ path: OUT + '/tv-setup.png' });
  await tvp.fill('#pw', tvPw); await tvp.click('.go'); await tvp.waitForSelector('.stage'); await sleep(3000);
  console.log('TV lobby:', (await tvp.textContent('.join .code')).trim(), '|', await tvp.$$eval('.roster.lobby .pl', e => e.length), 'players');
  await tvp.screenshot({ path: OUT + '/tv-lobby.png' });
  const tvShot = async (name, wait = 1200) => { await sleep(wait); await tvp.screenshot({ path: `${OUT}/tv-${name}.png` }); };
  const tvPop = () => tvp.evaluate(() => [...document.querySelectorAll('#pops .pop')].map(p => p.textContent.replace(/\s+/g, ' ').trim()).join(' | '));
  for (let i = 0; i < 6; i++) { await host.pg.click('#lp'); await sleep(250); } // a 90-minute game (108 s at test speed), so screenshots don't run it out
  await host.pg.click('#start');
  // everyone reads how to play first; roles are drawn when the countdown ends
  await sleep(1200);
  console.log('briefing on a phone:', await P[1].pg.$eval('#brief', e => e.textContent.replace(/\s+/g, ' ').trim()).catch(() => '(none)'));
  console.log('briefing on the TV:', await tvp.$eval('#brief', e => e.hidden ? '(hidden)' : e.textContent.replace(/\s+/g, ' ').trim().slice(0, 90)));
  await P[1].pg.screenshot({ path: OUT + '/brief.png' }); await tvp.screenshot({ path: OUT + '/tv-brief.png' });
  await P[1].pg.waitForSelector('#brief', { state: 'detached', timeout: 10000 });
  await sleep(900); console.log('TV pop-up at start:', await tvPop()); await tvShot('start', 0);
  await sleep(1500); // the head start is only 6 s at test speed
  const pins = []; for (const p of P) pins.push(await p.pg.$$eval('.startpin', e => e.length));
  console.log('start point on game maps during head start:', pins.join(','));
  await sleep(2000);
  for (const p of P) { await p.pg.waitForSelector('#dres .badge', { timeout: 8000 }).catch(() => {}); await p.pg.screenshot({ path: `${OUT}/draw-${p.name}.png` }); }
  for (const p of P) { const b = await p.pg.$('#dgo'); if (b) await b.click(); }
  await sleep(500);
  const roles = [];
  for (const p of P) roles.push(await p.pg.textContent('#role'));
  console.log('roles', roles);
  const seeker = P[roles.indexOf('WANDERER')], hidersP = P.filter((_, i) => roles[i] === 'WISP');
  fs.renameSync(`${OUT}/draw-${seeker.name}.png`, OUT + '/draw-seeker.png'); fs.renameSync(`${OUT}/draw-${hidersP[0].name}.png`, OUT + '/draw-hider.png');
  for (const p of P) try { fs.unlinkSync(`${OUT}/draw-${p.name}.png`); } catch (e) {}
  await sleep(1500); await hidersP[0].pg.screenshot({ path: OUT + '/hider.png' });
  // privacy check: seekers must never receive live hider positions
  const leak = await seeker.pg.evaluate(() => [...document.querySelectorAll('.light')].length);
  console.log('hider lights visible to seeker (must be 0):', leak);
  console.log('hider lights visible to a hider:', await hidersP[0].pg.evaluate(() => document.querySelectorAll('.light').length));
  await sleep(9000); // head start + first ping
  console.log('wanderers on a wisp map after the head start (must be 0):', await hidersP[0].pg.evaluate(() => document.querySelectorAll('.tri').length));
  console.log('ping rings on seeker map:', await seeker.pg.evaluate(() => document.querySelectorAll('.ping').length));
  await seeker.pg.screenshot({ path: OUT + '/seeker.png' });
  console.log('TV mid-game:', (await tvp.textContent('#phase')).replace(/\s+/g, ' ').trim(), '| pop-up:', await tvPop()); await tvShot('hunt', 0);
  console.log('TV map: wisps', await tvp.$$eval('.who.wisp', e => e.length), '| wanderers', await tvp.$$eval('.who.wand', e => e.length));
  { // a wisp walks; their marker on the TV follows
    const who = hidersP[2].name;
    const at = () => tvp.evaluate(n => { const el = [...document.querySelectorAll('.who')].find(e => e.querySelector('.lb').textContent.startsWith(n)); if (!el) return null; const r = el.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y)]; }, who);
    const before = await at();
    await hidersP[2].ctx.setGeolocation({ latitude: base.lat + 0.0012, longitude: base.lng + 0.0015, accuracy: 45 }); await sleep(7000);
    console.log('weak GPS on that wisp:', await hidersP[2].pg.$eval('#chips', e => e.textContent.match(/(Weak GPS|GPS very weak)[^A-Z]*/)?.[0] || '(no warning)'));
    await hidersP[2].pg.screenshot({ path: OUT + '/weak-gps.png' });
    const after = await at();
    console.log('TV marker follows a walking wisp:', before && after && (before[0] !== after[0] || before[1] !== after[1]) ? 'yes' : 'NO', before, '->', after);
  }
  // walkie-talkie between hiders
  const t = await hidersP[0].pg.$('#talk'); const tb = await t.boundingBox();
  await hidersP[0].pg.mouse.move(tb.x + 10, tb.y + 10); await hidersP[0].pg.mouse.down(); await sleep(1500); await hidersP[0].pg.mouse.up();
  // POV clip from the seeker
  await seeker.pg.click('#rec'); await sleep(1000); console.log('recording:', (await seeker.pg.textContent('#povbox')).trim() || '(nothing)');
  await sleep(2000); await seeker.pg.click('#rec'); await sleep(1500);
  console.log('after recording, toast:', await seeker.pg.evaluate(() => [...document.querySelectorAll('.toast')].map(t => t.textContent).join(' | ') || '(none)'));
  // catch: hider shows QR, seeker types the code
  await hidersP[0].pg.click('#myqr'); const digits = (await hidersP[0].pg.textContent('.bigcode')).trim();
  await hidersP[0].pg.screenshot({ path: OUT + '/qr.png' }); await hidersP[0].pg.click('#mclose');
  // a catch only counts up close: first try from where the seeker stands, then walk over
  await seeker.pg.click('#scan'); await sleep(500); await seeker.pg.fill('#sc', digits); await seeker.pg.click('#scgo'); await sleep(1200);
  console.log('catch from afar:', await seeker.pg.evaluate(() => [...document.querySelectorAll('.toast')].map(t => t.textContent).pop() || '(no message)'));
  await seeker.pg.click('#mclose').catch(() => {});
  const near = { latitude: base.lat + 0.0003, longitude: base.lng + 0.0003 };
  await seeker.ctx.setGeolocation(near); await hidersP[0].ctx.setGeolocation(near); await sleep(3500);
  await seeker.pg.click('#scan'); await sleep(800); await seeker.pg.screenshot({ path: OUT + '/scan.png' }); await seeker.pg.fill('#sc', digits); await seeker.pg.click('#scgo'); await sleep(1500);
  console.log('TV pop-up after catch:', await tvPop()); await tvShot('catch', 0);
  await sleep(4500); console.log('TV pop-up next:', await tvPop()); await tvShot('shrink', 0);
  console.log('after catch, chips:', await seeker.pg.textContent('#chips'));
  console.log('caught hider role:', await hidersP[0].pg.textContent('#role'));
  await hidersP[0].pg.screenshot({ path: OUT + '/spectator.png' });
  // SOS from the second hider (hold 2 s), pressed while their phone is offline: their own SOS screen shows at once,
  // and the SOS goes out when they're back online
  const sb = await hidersP[1].pg.$('#sosb'); const sbb = await sb.boundingBox();
  await hidersP[1].pg.bringToFront();
  await hidersP[1].ctx.setOffline(true); await sleep(1500);
  await hidersP[1].pg.mouse.move(sbb.x + 30, sbb.y + 30); await hidersP[1].pg.mouse.down(); await sleep(2300); await hidersP[1].pg.mouse.up();
  await sleep(7000);
  console.log('offline SOS screen:', await hidersP[1].pg.$eval('#osos', e => e.textContent.replace(/\s+/g, ' ').trim().slice(0, 140)).catch(() => '(not shown)'));
  await hidersP[1].pg.screenshot({ path: OUT + '/sos-offline.png' });
  await hidersP[1].ctx.setOffline(false);
  await hidersP[1].pg.waitForSelector('#osos', { state: 'detached', timeout: 15000 }).catch(() => console.log('offline SOS screen did not close'));
  await sleep(3000);
  console.log('TV during SOS:', (await tvp.textContent('#sos')).replace(/\s+/g, ' ').trim(), '| SOS marker:', await tvp.$$eval('.who.sos', e => e.length)); await tvShot('sos', 0);
  console.log('host SOS panel:', (await host.pg.textContent('#sos')).replace(/\s+/g, ' ').slice(0, 160));
  await seeker.pg.screenshot({ path: OUT + '/sos-seeker.png' });
  await hidersP[1].pg.screenshot({ path: OUT + '/sos-self.png' });
  const token = await hidersP[1].pg.evaluate(() => { const a = document.querySelector('#copylink'); return a ? 'present' : 'missing'; });
  console.log('live link button:', token);
  const liveHref = await hidersP[1].pg.evaluate(() => { const a = [...document.querySelectorAll('a')].find(x => x.href.startsWith('sms:')); return a ? decodeURIComponent(a.href) : null; });
  console.log('sms link:', liveHref && liveHref.slice(0, 120));
  if (seeker !== host) { await seeker.pg.click('#going'); }
  await sleep(1200);
  // live page for emergency contacts
  const m = liveHref && liveHref.match(/\/live\/([A-Za-z0-9]+)/);
  if (m) { const lp = await (await browser.newContext()).newPage(); await lp.goto(APP + 'live/' + m[1]); await sleep(4000); console.log('live page:', await lp.textContent('#title'), '|', await lp.textContent('#sub')); await lp.screenshot({ path: OUT + '/live.png' }); }
  await host.pg.click('#hsafe'); await sleep(1500);
  await host.pg.click('#resume'); await sleep(1500);
  console.log('game resumed, host clock:', await host.pg.textContent('#clock'));
  // a hider quits: confirm dialog, then they spectate and the game carries on
  await hidersP[1].pg.click('#quit'); await sleep(400); await hidersP[1].pg.screenshot({ path: OUT + '/quit-confirm.png' });
  console.log('quit dialog:', (await hidersP[1].pg.textContent('#modal')).replace(/\s+/g, ' ').slice(0, 110));
  await hidersP[1].pg.click('#qyes'); await sleep(1500);
  console.log('after quitting:', await hidersP[1].pg.textContent('#role'), '| state', await host.pg.evaluate(() => document.querySelector('#clock') ? 'playing' : 'ended'), '| quit button hidden:', await hidersP[1].pg.$eval('#quit', b => b.hidden));
  // let the clock run out
  await host.pg.waitForSelector('.big', { timeout: 180000 });
  for (const p of P) console.log(p.name, 'end:', (await p.pg.textContent('.big').catch(() => '?')));
  await sleep(1500); console.log('TV at the end:', (await tvp.textContent('#over .big')).trim()); await tvShot('over', 0);
  { // the TV shows everyone live, but never gets catch codes, player ids, the SOS link or the safety log
    // (the game's id and no-go area ids are public: no-go areas are drawn on the TV map)
    const pub = f => f.replace(/"game":\{"id"/g, '"game":{"gid"').replace(/\{"id":"[0-9a-f]+","lat"/g, '{"ngid":"x","lat"');
    const PRIV = /"(catchCode|id|pid|token|safety|responders|tvKey)"\s*:/;
    const bad = tvFrames.filter(f => PRIV.test(pub(f)));
    if (bad.length) console.log('private key on the TV:', pub(bad[0]).match(PRIV)[1], pub(bad[0]).slice(Math.max(0, pub(bad[0]).search(PRIV) - 80), pub(bad[0]).search(PRIV) + 40));
    console.log('TV frames:', tvFrames.length, '| with positions:', tvFrames.filter(f => /"positions":\[\{/.test(f)).length, '| with private data (must be 0):', bad.length);
  }
  await sleep(7000);
  await full(host.pg, OUT + '/end.png');
  console.log('reel:', (await host.pg.textContent('#reel')).replace(/\s+/g, ' ').slice(0, 120));
  { // clips come back from the room's storage, whole and in byte ranges (for seeking)
    await host.pg.click('#play', { timeout: 5000 }); await sleep(500);
    const src = await host.pg.$eval('#stage video', v => v.src);
    const whole = await fetch(src), body = new Uint8Array(await whole.arrayBuffer());
    const part = await fetch(src, { headers: { Range: 'bytes=10-109' } }), pb = new Uint8Array(await part.arrayBuffer());
    const same = pb.length === 100 && pb.every((x, i) => x === body[10 + i]);
    const vid = await host.pg.$eval('#stage video', v => new Promise(res => { if (v.readyState >= 1) return res(v.duration); v.onloadedmetadata = () => res(v.duration); v.onerror = () => res('error'); setTimeout(() => res('timeout'), 5000); }));
    console.log('clip from storage:', whole.status, body.length, 'bytes | range', part.status, part.headers.get('content-range'), same ? 'matches' : 'MISMATCH', '| video loads:', vid !== 'error' && vid !== 'timeout');
  }
  console.log('safety log entries:', await host.pg.$$eval('.slog div', e => e.length));
  // everyone leaves: the big screen says the room is closed
  console.log('TV before everyone leaves, closed shown:', await tvp.$eval('#closed', e => !e.hidden));
  for (const p of P) {
    await p.pg.click('#leave2').catch(e => console.log(p.name, 'could not leave:', e.message.split('\n')[0])); await sleep(300);
    if (p === P[0]) { console.log('leave dialog:', (await p.pg.textContent('#modal')).replace(/\s+/g, ' ').trim()); await p.pg.screenshot({ path: OUT + '/leave-confirm.png' }); }
    await p.pg.click('#lyes').catch(e => console.log(p.name, 'no leave confirmation:', e.message.split('\n')[0])); await sleep(400);
  }
  await sleep(2500);
  console.log('TV after everyone left:', await tvp.$eval('#closed', e => e.hidden ? '(not shown)' : e.textContent.replace(/\s+/g, ' ').trim()));
  await tvp.screenshot({ path: OUT + '/tv-closed.png' });
  console.log('ERRORS', errors);
  await browser.close(); stop();
})().catch(e => { console.error(e); process.exit(1); });
