// Screenshots of each game mode in a real (sped-up) game, for previews. Not part of the test suite.
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const path = require('path'), fs = require('fs'), os = require('os');
const APP = 'http://127.0.0.1:3111/', OUT = process.env.SHOTS || '/tmp';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
(async () => {
  const root = path.join(__dirname, '..'), state = fs.mkdtempSync(path.join(os.tmpdir(), 'wisp-pv-'));
  const run = a => spawn(path.join(root, 'node_modules/.bin/wrangler'), a, { cwd: root, env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' }, stdio: 'ignore', detached: true });
  const procs = [run(['dev', '--config', 'test/rooms.test.jsonc', '--port', '3112', '--inspector-port', '9312', '--ip', '127.0.0.1', '--persist-to', state])];
  for (let i = 0; ; i++) { try { await fetch('http://127.0.0.1:3112/'); break; } catch (e) {} if (i > 120) throw 'worker'; await sleep(500); }
  procs.push(run(['pages', 'dev', 'public', '--port', '3111', '--inspector-port', '9311', '--ip', '127.0.0.1', '--persist-to', state]));
  process.on('exit', () => { for (const p of procs) try { process.kill(-p.pid, 'SIGTERM'); } catch (e) {} });
  for (let i = 0; ; i++) { try { if ((await fetch(APP + 'api/reel?room=TEST')).ok) break; } catch (e) {} if (i > 120) throw 'pages'; await sleep(500); }
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const errors = [];
  const base = { lat: 9.9312, lng: 76.2673 }, names = ['Asha', 'Maya', 'Arjun', 'Leo'];
  const shot = (pg, f) => pg.screenshot({ path: `${OUT}/${f}.png` });
  for (const mode of (process.env.MODES || 'beacons,rescue,escape').split(',')) {
    const P = [];
    for (let i = 0; i < 4; i++) {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 780 }, userAgent: UA, isMobile: true, hasTouch: true, deviceScaleFactor: 2,
        geolocation: { latitude: base.lat + i * 0.0003, longitude: base.lng + i * 0.0002, accuracy: 8 }, permissions: ['geolocation', 'camera', 'microphone'] });
      const pg = await ctx.newPage();
      pg.on('pageerror', e => errors.push(mode + ' ' + names[i] + ': ' + e.message));
      const me = { ctx, pg, name: names[i], S: null, at: { latitude: base.lat + i * 0.0003, longitude: base.lng + i * 0.0002, accuracy: 8 } };
      pg.on('websocket', w => w.on('framereceived', f => { try { const m = JSON.parse(f.payload); if (m.game) me.S = m; } catch (e) {} }));
      await pg.goto(APP); P.push(me);
    }
    // phones keep reporting where they are (a real phone's GPS does; Playwright's only fires on a change)
    const go = (p, lat, lng) => { p.at = { latitude: lat + (Math.random() - 0.5) * 1e-6, longitude: lng, accuracy: 6 }; return p.ctx.setGeolocation(p.at); };
    let alive = true; (async () => { while (alive) { for (const p of P) await go(p, p.at.latitude, p.at.longitude).catch(() => {}); await sleep(1000); } })();
    await sleep(3600);
    const host = P[0];
    await host.pg.fill('#nm', host.name); await host.pg.click('#create'); await host.pg.waitForSelector('.codebox');
    const code = (await host.pg.textContent('.codebox')).trim();
    for (const p of P.slice(1)) { await p.pg.fill('#nm', p.name); await p.pg.fill('#jc', code); await p.pg.click('#join'); await p.pg.waitForSelector('.codebox'); }
    await host.pg.waitForSelector('.startpin', { timeout: 10000 });
    await host.pg.click(`[data-mode="${mode}"]`); await sleep(1200);
    await host.pg.evaluate(() => document.querySelector('.modepick').scrollIntoView({ block: 'center' })); await sleep(400);
    await shot(host.pg, `${mode}-lobby-host`);
    await P[1].pg.evaluate(() => { const e = [...document.querySelectorAll('.help')].find(x => /mode\./.test(x.textContent)); if (e) e.scrollIntoView({ block: 'center' }); }); await sleep(400);
    await shot(P[1].pg, `${mode}-lobby-player`);
    // TV
    await host.pg.click('#tvb'); await host.pg.waitForSelector('#tvpw'); const pw = (await host.pg.textContent('#tvpw')).trim(); await host.pg.click('#mclose');
    const tv = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
    tv.on('pageerror', e => errors.push(mode + ' TV: ' + e.message));
    await tv.goto(APP + 'tv?room=' + code); await tv.fill('#pw', pw); await tv.click('.go'); await tv.waitForSelector('.stage'); await sleep(2500);
    await shot(tv, `${mode}-tv-lobby`);
    for (let i = 0; i < 6; i++) { await host.pg.click('#lp'); await sleep(200); } // 90 minutes: 108 s at test speed
    await host.pg.click('#start');
    await P[1].pg.waitForSelector('#brief', { timeout: 8000 });
    // wait for the mode card to be the one showing, if the cards rotate
    for (let i = 0; i < 40; i++) { const t = await P[1].pg.$eval('#brief', e => e.textContent).catch(() => ''); if (/beacon|relight|exit/i.test(t)) break; await sleep(250); }
    await sleep(600); await shot(P[1].pg, `${mode}-brief`);
    await P[1].pg.waitForSelector('#brief', { state: 'detached', timeout: 20000 });
    for (const p of P) await p.pg.waitForSelector('#dres .badge', { timeout: 10000 }).catch(() => {});
    for (const p of P) { const b = await p.pg.$('#dgo'); if (b) await b.click(); }
    await sleep(800);
    const roles = []; for (const p of P) roles.push(await p.pg.textContent('#role'));
    const seeker = P[roles.indexOf('WANDERER')], W = P.filter((_, i) => roles[i] === 'WISP');
    console.log(mode, 'roles', roles.join(' '));
    await sleep(7000); // past the head start
    if (mode === 'beacons') {
      console.log('beacons on TV:', await tv.evaluate(() => document.querySelectorAll('.goal.beacon').length));
      const S = W[0].S, b0 = S && S.game.beacons[0];
      if (b0) { await go(W[0], b0.lat, b0.lng); await go(W[1], S.game.beacons[1].lat, S.game.beacons[1].lng); }
      await sleep(1400); await shot(W[0].pg, 'beacons-game-wisp');
      await sleep(1000); await shot(tv, 'beacons-tv-game');
      await sleep(2500); await shot(W[0].pg, 'beacons-lit-wisp'); await shot(tv, 'beacons-tv-lit');
      await shot(seeker.pg, 'beacons-game-wanderer');
    }
    if (mode === 'rescue') {
      // bring everyone together, then the wanderer catches a wisp
      for (const p of P) await go(p, base.lat, base.lng);
      await sleep(1500);
      await shot(W[0].pg, 'rescue-game-wisp');
      await W[0].pg.click('#myqr'); const digits = (await W[0].pg.textContent('.bigcode')).trim(); await W[0].pg.click('#mclose');
      await seeker.pg.click('#scan'); await sleep(500); await seeker.pg.fill('#sc', digits); await seeker.pg.click('#scgo'); await sleep(2500);
      await W[0].pg.click('#mclose').catch(() => {}); await sleep(600);
      await shot(W[0].pg, 'rescue-caught-wisp');
      await W[0].pg.click('#myqr'); await sleep(500); await shot(W[0].pg, 'rescue-caught-code'); await W[0].pg.click('#mclose');
      await W[1].pg.click('#relight'); await sleep(600); await W[1].pg.fill('#sc', digits); await shot(W[1].pg, 'rescue-relight-scan');
      await W[1].pg.click('#scgo'); await sleep(1200); await W[1].pg.click('#mclose').catch(() => {});
      await sleep(300); await shot(W[0].pg, 'rescue-relit-wisp'); await shot(W[1].pg, 'rescue-relit-rescuer');
      await sleep(1000); await shot(tv, 'rescue-tv-game');
    }
    if (mode === 'escape') {
      await shot(W[0].pg, 'escape-before-wisp');
      let s; for (let i = 0; i < 80; i++) { s = W[0].S; if (s && s.game.exit) break; await sleep(500); }
      console.log('exit:', !!(s && s.game.exit));
      await sleep(1500); await shot(W[0].pg, 'escape-open-wisp'); await shot(tv, 'escape-tv-open');
      let held = false;
      for (let i = 0; i < 40 && W[0].S.state === 'play'; i++) { // follow the exit if the zone moves it
        const e = W[0].S.game.exit; for (const w of W.slice(0, 2)) await go(w, e.lat, e.lng);
        await sleep(500);
        if (!held && W[0].S.game.exit && W[0].S.game.exit.prog > 0.3) { held = true; await shot(W[0].pg, 'escape-holding-wisp'); await shot(tv, 'escape-tv-holding'); }
      }
      await sleep(1500); await shot(W[0].pg, 'escape-end-wisp'); await shot(tv, 'escape-tv-end');
    }
    alive = false; await sleep(1200);
    for (const p of P) await p.ctx.close(); await tv.context().close();
  }
  console.log('ERRORS', JSON.stringify(errors));
  await browser.close(); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
