// Métricas de consumo de IA en memoria. Se consultan en GET /metrics (protegido por TARS_METRICS_TOKEN)
// y en las líneas [IA:uso] de la consola; ninguna consulta llama al modelo ni gasta tokens.
// Se reinician con el proceso: el consumo de 24 horas que sobrevive a reinicios es el del presupuesto
// persistente (usageBudget), que /metrics adjunta aparte.
const SAMPLES = 200;

const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const average = (sum, n) => n ? Math.round(sum / n) : null;

function latency() {
  const samples = [];
  let sum = 0, n = 0;
  return {
    add(ms) {
      if (!Number.isFinite(ms) || ms < 0) return;
      sum += ms; n++;
      samples.push(ms);
      if (samples.length > SAMPLES) samples.shift();
    },
    summary() {
      if (!n) return { media: null, p50: null, p95: null };
      const sorted = [...samples].sort((a, b) => a - b);
      const at = q => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]);
      return { media: Math.round(sum / n), p50: at(0.5), p95: at(0.95) };
    },
  };
}

// Mismo formato para el total, cada uso (chat, moderación) y cada proveedor.
function counter() {
  return {
    requests: 0, failedRequests: 0, requestErrors: {}, withUsage: 0,
    input: 0, output: 0, total: 0, cached: 0, reasoning: 0, providerLatency: latency(),
    interactions: 0, failedInteractions: 0, interactionErrors: {}, interactionLatency: latency(),
  };
}

// Los proveedores no tienen interacciones propias: una interacción puede pasar por varios.
function view(c, { interactions = true } = {}) {
  return {
    solicitudes: { total: c.requests, fallidas: c.failedRequests, errores: c.requestErrors },
    tokens: { entrada: c.input, salida: c.output, total: c.total, entrada_en_cache: c.cached, razonamiento: c.reasoning,
      solicitudes_con_uso: c.withUsage },
    promedios: {
      entrada_por_solicitud: average(c.input, c.withUsage), salida_por_solicitud: average(c.output, c.withUsage),
      ...(interactions ? { total_por_interaccion_correcta: average(c.total, c.interactions - c.failedInteractions) } : {}),
    },
    ...(interactions ? { interacciones: { total: c.interactions, fallidas: c.failedInteractions, errores: c.interactionErrors } } : {}),
    latencia_ms: { proveedor: c.providerLatency.summary(), ...(interactions ? { interaccion: c.interactionLatency.summary() } : {}) },
  };
}

function createAIMetrics({ now = Date.now, logger = console } = {}) {
  const startedAt = now();
  const totals = counter(), byPurpose = new Map(), byProvider = new Map();
  const get = (map, key) => { if (!map.has(key)) map.set(key, counter()); return map.get(key); };

  // Una solicitud HTTP a un proveedor (incluye reintentos y respaldos). usage es el objeto
  // compatible con OpenAI que devuelven Groq y Cloudflare; puede faltar.
  function request({ purpose = 'chat', provider, ok, code, latencyMs, usage }) {
    const input = count(usage?.prompt_tokens), output = count(usage?.completion_tokens);
    const total = count(usage?.total_tokens) ?? (input !== null && output !== null ? input + output : null);
    const cached = count(usage?.prompt_tokens_details?.cached_tokens) ?? 0;
    const reasoning = count(usage?.completion_tokens_details?.reasoning_tokens) ?? 0;
    for (const c of [totals, get(byPurpose, purpose), get(byProvider, provider)]) {
      c.requests++;
      if (!ok) { c.failedRequests++; c.requestErrors[code] = (c.requestErrors[code] || 0) + 1; }
      if (total !== null) {
        c.withUsage++;
        c.input += input ?? 0; c.output += output ?? 0; c.total += total; c.cached += cached; c.reasoning += reasoning;
      }
      c.providerLatency.add(latencyMs);
    }
    logger.info('[IA:uso]', JSON.stringify({ uso: purpose, proveedor: provider, resultado: ok ? 'ok' : 'error',
      ...(ok ? {} : { codigo: code }), ms: Math.round(latencyMs),
      ...(total !== null ? { entrada: input, salida: output, total, entrada_en_cache: cached, razonamiento: reasoning } : {}) }));
  }

  // Una consulta completa (askAI o complete): desde que entra en la cola hasta la respuesta o el error.
  function interaction({ purpose = 'chat', ok, code, latencyMs }) {
    for (const c of [totals, get(byPurpose, purpose)]) {
      c.interactions++;
      if (!ok) { c.failedInteractions++; c.interactionErrors[code] = (c.interactionErrors[code] || 0) + 1; }
      c.interactionLatency.add(latencyMs);
    }
  }

  function snapshot() {
    return {
      desde: new Date(startedAt).toISOString(), segundos_activo: Math.round((now() - startedAt) / 1000),
      total: view(totals),
      por_uso: Object.fromEntries([...byPurpose].map(([key, c]) => [key, view(c)])),
      por_proveedor: Object.fromEntries([...byProvider].map(([key, c]) => [key, view(c, { interactions: false })])),
    };
  }

  return { request, interaction, snapshot };
}

// Registro compartido por la IA del chat y la de la moderación automática.
const aiMetrics = createAIMetrics();

module.exports = { createAIMetrics, aiMetrics };
