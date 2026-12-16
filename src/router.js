// Wisp - Stay Unseen: request routing for the Pages site.
// The functions/ files hand /ws, /api/*, /media/*, /live/* and /health to route(); everything
// else is the static web app in public/. Game rooms live in the wisp-rooms Worker (src/rooms.js),
// reached through the ROOMS Durable Object binding.
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const randomInt = (lo, hi) => lo + (crypto.getRandomValues(new Uint32Array(1))[0] % (hi - lo));
const randomCode = () => Array.from({ length: 4 }, () => CODE_CHARS[randomInt(0, CODE_CHARS.length)]).join('');
const cleanCode = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
const json = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const room = (env, code) => env.ROOMS.get(env.ROOMS.idFromName(code));

async function claim(env, code) {
  const res = await room(env, code).fetch(`https://room/claim?room=${code}`);
  return res.ok && (await res.json()).ok;
}

export async function route(req, env) {
  const url = new URL(req.url), path = url.pathname;
  if (!env.ROOMS) return json(503, { error: 'The game server is not connected. Deploy the wisp-rooms Worker, then redeploy this site.' });

  if (path === '/ws') {
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
    let code = cleanCode(url.searchParams.get('room'));
    if (url.searchParams.get('room') === 'new') { // reserve a fresh code for a new room
      code = '';
      for (let i = 0; i < 10 && !code; i++) { const c = randomCode(); if (await claim(env, c)) code = c; }
      if (!code) return new Response('Could not create a room', { status: 503 });
    }
    if (code.length !== 4) return new Response('Bad room code', { status: 400 });
    url.searchParams.set('room', code);
    return room(env, code).fetch(new Request(url, req));
  }
  if (path === '/api/upload' || path === '/api/reel') {
    const code = cleanCode(url.searchParams.get('room'));
    if (code.length !== 4) return json(400, { error: 'bad room' });
    return room(env, code).fetch(req);
  }
  if (path.startsWith('/api/live/')) {
    const code = cleanCode(path.slice(10, 14));
    if (code.length !== 4) return json(404, { error: 'This live link has expired.' });
    return room(env, code).fetch(req);
  }
  if (path.startsWith('/media/')) { // /media/<room>/<game>/<file>: a highlight-reel clip, stored in its room
    const code = path.split('/')[2] || '';
    if (!/^[A-Z0-9]{4}$/.test(code)) return new Response('Not found', { status: 404 });
    return room(env, code).fetch(req);
  }
  if (path.startsWith('/live/')) {
    const page = await env.ASSETS.fetch(new Request(new URL('/live', url), req));
    return new Response(page.body, { status: page.status, headers: { ...Object.fromEntries(page.headers), 'Cache-Control': 'no-store' } });
  }
  if (path === '/health') return json(200, { ok: true });
  return new Response('Not found', { status: 404 });
}
