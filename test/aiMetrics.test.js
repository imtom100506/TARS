const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createAIMetrics } = require('../src/ai/aiMetrics');
const { createAI } = require('../src/ai/aiClient');

const quiet = () => { const lines = []; return { lines, info: (...args) => lines.push(args) }; };

test('metrics aggregate tokens, cache, errors and latency per purpose and provider', () => {
  let time = 0; const logger = quiet();
  const metrics = createAIMetrics({ now: () => time, logger });
  metrics.request({ purpose: 'chat', provider: 'Groq', ok: true, latencyMs: 800,
    usage: { prompt_tokens: 2000, completion_tokens: 100, total_tokens: 2100, prompt_tokens_details: { cached_tokens: 1800 },
      completion_tokens_details: { reasoning_tokens: 40 } } });
  metrics.request({ purpose: 'moderacion', provider: 'Groq', ok: false, code: 'http_429', latencyMs: 200 });
  metrics.request({ purpose: 'moderacion', provider: 'Cloudflare', ok: true, latencyMs: 400, usage: { prompt_tokens: 500, completion_tokens: 50 } });
  metrics.interaction({ purpose: 'chat', ok: true, latencyMs: 900 });
  metrics.interaction({ purpose: 'moderacion', ok: true, latencyMs: 700 });
  metrics.interaction({ purpose: 'chat', ok: false, code: 'AI_BUDGET', latencyMs: 5 });
  time = 61000;
  const snapshot = metrics.snapshot();
  assert.equal(snapshot.segundos_activo, 61);
  assert.deepEqual(snapshot.total.tokens, { entrada: 2500, salida: 150, total: 2650, entrada_en_cache: 1800, razonamiento: 40, solicitudes_con_uso: 2 });
  assert.deepEqual(snapshot.total.solicitudes, { total: 3, fallidas: 1, errores: { http_429: 1 } });
  assert.deepEqual(snapshot.total.interacciones, { total: 3, fallidas: 1, errores: { AI_BUDGET: 1 } });
  assert.equal(snapshot.total.promedios.entrada_por_solicitud, 1250);
  assert.equal(snapshot.total.promedios.total_por_interaccion_correcta, 1325);
  assert.equal(snapshot.por_uso.chat.tokens.total, 2100);
  assert.equal(snapshot.por_proveedor.Cloudflare.tokens.total, 550, 'Sin total_tokens se suma entrada y salida');
  assert.equal(snapshot.por_proveedor.Groq.interacciones, undefined, 'Los proveedores no tienen interacciones propias');
  assert.deepEqual(snapshot.total.latencia_ms.proveedor, { media: 467, p50: 400, p95: 800 });
  // Cada solicitud deja una línea de consola sin contenido de mensajes.
  assert.equal(logger.lines.length, 3);
  assert.equal(logger.lines[0][0], '[IA:uso]');
  assert.deepEqual(JSON.parse(logger.lines[1][1]), { uso: 'moderacion', proveedor: 'Groq', resultado: 'error', codigo: 'http_429', ms: 200 });
});

test('an empty registry reports nulls instead of invented averages', () => {
  const snapshot = createAIMetrics({ logger: quiet() }).snapshot();
  assert.equal(snapshot.total.promedios.entrada_por_solicitud, null);
  assert.deepEqual(snapshot.total.latencia_ms.interaccion, { media: null, p50: null, p95: null });
});

test('the AI client records usage, discarded incomplete replies, failures and queue outcomes', async () => {
  const metrics = createAIMetrics({ logger: quiet() });
  const replies = [
    { usage: { prompt_tokens: 900, completion_tokens: 2048, total_tokens: 2948 }, choices: [{ message: { content: 'cortada' }, finish_reason: 'length' }] },
    { usage: { prompt_tokens: 900, completion_tokens: 20, total_tokens: 920 }, choices: [{ message: { content: 'Hola.' }, finish_reason: 'stop' }] },
  ];
  const ai = createAI({ env: { GROQ_API_KEY: 'test' }, systemPrompt: 'TARS', wait: async () => {}, spacingMs: 0, metrics, purpose: 'chat',
    fetchImpl: async () => new Response(JSON.stringify(replies.shift())) });
  assert.equal(await ai.askAI('u', 'hola'), 'Hola.');
  const ok = metrics.snapshot().total;
  assert.deepEqual(ok.solicitudes, { total: 2, fallidas: 1, errores: { incompleta: 1 } });
  assert.equal(ok.tokens.total, 3868, 'La respuesta descartada también consumió tokens');
  assert.deepEqual(ok.interacciones, { total: 1, fallidas: 0, errores: {} });

  const failing = createAI({ env: { GROQ_API_KEY: 'test' }, systemPrompt: 'TARS', wait: async () => {}, spacingMs: 0, metrics, purpose: 'moderacion',
    fetchImpl: async () => new Response('{}', { status: 401 }) });
  await assert.rejects(failing.complete([{ role: 'user', content: 'x' }]), { code: 'AI_UNAVAILABLE' });
  const moderation = metrics.snapshot().por_uso.moderacion;
  assert.deepEqual(moderation.solicitudes.errores, { http_401: 1 });
  assert.deepEqual(moderation.interacciones.errores, { AI_UNAVAILABLE: 1 });
});

test('a failing metrics registry never breaks an AI reply', async () => {
  const broken = { request() { throw Error('roto'); }, interaction() { throw Error('roto'); } };
  const ai = createAI({ env: { GROQ_API_KEY: 'test' }, systemPrompt: 'TARS', wait: async () => {}, spacingMs: 0, metrics: broken,
    fetchImpl: async () => new Response(JSON.stringify({ choices: [{ message: { content: 'Sigo aquí.' }, finish_reason: 'stop' }] })) });
  assert.equal(await ai.askAI('u', 'hola'), 'Sigo aquí.');
});
