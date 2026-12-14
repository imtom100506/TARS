const { createServer } = require("node:http");
const { legalPage } = require("./legalPages");

function keepAlive(port = process.env.PORT || 3000, { ready = () => false } = {}) {
  const server = createServer((req, res) => {
    const route = req.url.split("?")[0].replace(/(.)\/+$/, "$1");
    const legal = ["GET", "HEAD"].includes(req.method) ? legalPage(route) : null;
    if (legal) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=3600",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'", "X-Content-Type-Options": "nosniff" });
      return void res.end(req.method === "HEAD" ? undefined : legal);
    }
    const found = ['/', '/live', '/ready'].includes(route) && ["GET", "HEAD"].includes(req.method);
    let available = false;
    try { available = ready() === true; } catch { /* Fail closed. */ }
    const status = !found ? 404 : route === '/ready' && !available ? 503 : 200;
    res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
    res.end(!found ? "No encontrado" : route === '/ready' ? available ? 'Listo' : 'No disponible' : "TARS activo");
  });
  server.on("error", error => console.error("Error del servidor HTTP:", error.message));
  server.listen(Number(port));
  return server;
}

// Render duerme el plan gratuito tras 15 minutos sin tráfico HTTP entrante; la conexión con Discord no cuenta.
// Visitar la URL pública (Render define RENDER_EXTERNAL_URL) pasa por su proxy y mantiene el servicio despierto.
function selfPing(baseUrl = process.env.RENDER_EXTERNAL_URL, { intervalMs = 10 * 60 * 1000, fetchImpl = globalThis.fetch, logger = console } = {}) {
  if (!baseUrl) return null;
  let target;
  try { target = new URL("/live", baseUrl); } catch { target = null; }
  if (!target || !["http:", "https:"].includes(target.protocol)) {
    logger.error("[keepalive] RENDER_EXTERNAL_URL no es una URL válida; auto-ping desactivado.");
    return null;
  }
  const ping = () => fetchImpl(target, { signal: AbortSignal.timeout(30000), headers: { "User-Agent": "TARS keep-alive" } })
    .then(response => response.text())
    .catch(error => logger.warn("[keepalive] Falló el auto-ping:", error.message));
  const timer = setInterval(ping, intervalMs);
  timer.unref();
  return { ping, stop: () => clearInterval(timer) };
}

module.exports = Object.assign(keepAlive, { selfPing });
