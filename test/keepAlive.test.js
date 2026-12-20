const { test } = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const keepAlive = require("../src/infra/keepAlive");

test("native HTTP health endpoint supports GET/HEAD and rejects other paths", async t => {
  const server = keepAlive(0);
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  await once(server, "listening");
  const url = `http://127.0.0.1:${server.address().port}`;
  const response = await fetch(url + "/?health=1");
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "TARS activo");
  const head = await fetch(url, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
  assert.equal((await fetch(url + "/missing")).status, 404);
  assert.equal((await fetch(url, { method: "POST" })).status, 404);
});

test('serves the public Terms of Service and Privacy Policy pages required by Discord', async t => {
  const server = keepAlive(0);
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}`;
  for (const [route, title] of [['/terminos', 'Condiciones del Servicio'], ['/terms/', 'Condiciones del Servicio'],
    ['/privacidad', 'Política de Privacidad'], ['/privacy?x=1', 'Política de Privacidad']]) {
    const response = await fetch(url + route);
    assert.equal(response.status, 200, route);
    assert.match(response.headers.get('content-type'), /^text\/html/);
    const html = await response.text();
    assert.match(html, new RegExp(`<h1>${title}</h1>`));
    assert.doesNotMatch(html, /\$\{|undefined/);
  }
  const head = await fetch(url + '/privacidad', { method: 'HEAD' });
  assert.equal(head.status, 200); assert.equal(await head.text(), '');
  assert.equal((await fetch(url + '/privacidad', { method: 'POST' })).status, 404);
  assert.equal((await fetch(url + '/', { method: 'GET' })).status, 200);
});

test('readiness fails closed until dependencies recover, while liveness stays available', async t => {
  let ready = false;
  const server = keepAlive(0, { ready: () => { if (ready === 'error') throw Error('storage'); return ready; } });
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(url + '/ready')).status, 503);
  assert.equal((await fetch(url + '/live')).status, 200);
  ready = true; const ok = await fetch(url + '/ready');
  assert.equal(ok.status, 200); assert.equal(ok.headers.get('cache-control'), 'no-store');
  ready = 'error'; assert.equal((await fetch(url + '/ready')).status, 503);
  ready = false; assert.equal((await fetch(url + '/ready', { method: 'HEAD' })).status, 503);
});

test('/metrics stays hidden without a strong token and requires the bearer header', async t => {
  const start = options => { const server = keepAlive(0, options); t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); })); return server; };
  const metrics = () => ({ total: { tokens: { total: 42 } } });
  const disabled = start({ metrics, metricsToken: undefined });
  const weak = start({ metrics, metricsToken: 'corto' });
  const enabled = start({ metrics, metricsToken: 'token-de-prueba-largo' });
  await Promise.all([disabled, weak, enabled].map(server => once(server, 'listening')));
  const url = server => `http://127.0.0.1:${server.address().port}/metrics`;
  assert.equal((await fetch(url(disabled))).status, 404);
  assert.equal((await fetch(url(weak), { headers: { Authorization: 'Bearer corto' } })).status, 404);
  const denied = await fetch(url(enabled));
  assert.equal(denied.status, 401); assert.equal(denied.headers.get('cache-control'), 'no-store');
  assert.doesNotMatch(await denied.text(), /42/);
  assert.equal((await fetch(url(enabled) + '?token=token-de-prueba-largo')).status, 401, 'El token nunca se acepta en la URL');
  assert.equal((await fetch(url(enabled), { headers: { Authorization: 'Bearer otro-token-equivocado' } })).status, 401);
  const ok = await fetch(url(enabled), { headers: { Authorization: 'Bearer token-de-prueba-largo' } });
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('content-type'), /^application\/json/);
  assert.deepEqual(await ok.json(), { total: { tokens: { total: 42 } } });
  assert.equal((await fetch(url(enabled), { method: 'POST', headers: { Authorization: 'Bearer token-de-prueba-largo' } })).status, 404);
});

test('self-ping visits the public /live URL periodically and is off without RENDER_EXTERNAL_URL', async () => {
  const logs = [];
  const logger = { error: (...args) => logs.push(['error', ...args]), warn: (...args) => logs.push(['warn', ...args]) };
  assert.equal(keepAlive.selfPing(undefined, { logger }), null);
  assert.equal(keepAlive.selfPing('no es una url', { logger }), null);
  assert.equal(keepAlive.selfPing('ftp://tars.example', { logger }), null);
  assert.equal(logs.filter(([level]) => level === 'error').length, 2);

  const calls = [];
  let fail = false;
  const fetchImpl = async (url, options) => {
    calls.push({ url: String(url), options });
    if (fail) throw Error('sin red');
    return { text: async () => 'TARS activo' };
  };
  const pinger = keepAlive.selfPing('https://tars.example.onrender.com', { intervalMs: 5, fetchImpl, logger });
  try {
    while (calls.length < 2) await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(calls[0].url, 'https://tars.example.onrender.com/live');
    assert.ok(calls[0].options.signal instanceof AbortSignal);
    fail = true;
    await pinger.ping();
    assert.deepEqual(logs.at(-1), ['warn', '[keepalive] Falló el auto-ping:', 'sin red']);
  } finally { pinger.stop(); }
  const count = calls.length;
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(calls.length, count);
});
