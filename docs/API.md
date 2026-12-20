# Integración con la API de IA

TARS usa dos instancias del mismo cliente (`src/ai/aiClient.js`):

| Instancia | Creada en | Uso | Espaciado entre llamadas | Presupuesto 24 h |
| --- | --- | --- | --- | --- |
| Chat (`purpose: chat`) | `src/ai/ai.js` | `!tars`, `/tars`, resúmenes, noticias/biblioteca | 10 s por proveedor | 500 solicitudes, 100.000 tokens, 6/min (`TARS_LLM_REQUESTS_PER_MINUTE`) |
| Moderación (`purpose: moderacion`) | `src/index.js` | Revisión de conversaciones de la moderación automática | 3 s por proveedor | 300 solicitudes, 90.000 tokens (`TARS_AUTOMOD_DAILY_TOKENS`), 4/min |

## Proveedores

Ambos usan el endpoint compatible con OpenAI `/chat/completions`, sin streaming, con timeout de 20 s.

| Orden | Proveedor | Variables | Modelo | Parámetros |
| --- | --- | --- | --- | --- |
| 1 | Groq | `GROQ_API_KEY` | `openai/gpt-oss-120b` | `max_completion_tokens: 2048`, `reasoning_effort: low`, `include_reasoning: false` |
| 2 (respaldo) | Cloudflare Workers AI | `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` (32 hex) | `@cf/google/gemma-4-26b-a4b-it` | `max_tokens: 1024` |

El modelo está fijado en el código; `GROQ_MODEL` no se lee.

## Reintentos y respaldo

- Errores 500/502/503/504, fallos de red, JSON inválido, respuesta vacía o cortada (`finish_reason:
  length`) → hasta 2 reintentos con espera de 1–1,5 s y 2–2,5 s (además del espaciado).
- 429 → el proveedor se salta hasta lo que indique `Retry-After` (60 s por defecto).
- 400/401/403/404 → se salta 5 minutos; otros fallos, 30 s.
- Si ningún proveedor responde: `AI_UNAVAILABLE`. Sin credenciales: `AI_CONFIG`.
- Nunca se registran cuerpos ni cabeceras de las respuestas.

## Construcción del prompt (chat)

Orden de los mensajes enviados:

1. **Sistema**: personalidad de TARS + `CAPABILITIES` (ayuda y reglas reales, `src/bot/botCapabilities.js`)
   + una línea fija sobre saludos + `Límite de esta respuesta: N caracteres`. En noticias/biblioteca
   se añaden las reglas de contenido recuperado.
2. **Historial** de esa conversación (no en noticias/biblioteca).
3. **Usuario**: `Contexto del servidor` (recortado a 12.000 caracteres) + `Pregunta` (recortada a 6.000).

El contexto del chat normal contiene el recuento de miembros, la actividad solo si se preguntó por
ella, el nombre e ID del solicitante y los mensajes recientes del canal que el solicitante puede leer
(hasta 15, de 500 caracteres cada uno, sin incluir el propio mensaje `!tars`). Solo cuando el
mensaje habla de horas, fechas, días de la semana o noche/madrugada (`src/bot/timeReply.js`), empieza
con la fecha y hora de Chile, la hora UTC y la de los lugares nombrados (unos 230 caracteres más 50 por
lugar), en formato DD-MM-YYYY. Si además pregunta por países, el mundo o «dónde», añade qué fechas
conviven ahora con sus husos y la hora de cada huso (unos 1.250 caracteres más). No se guarda en el
historial ni va en el prompt de sistema, así que no afecta a la caché de Groq.

### Caché de prompts de Groq

Groq cachea automáticamente el prefijo idéntico de las solicitudes a `openai/gpt-oss-120b`; los
tokens en caché cuestan la mitad y no cuentan para los límites de uso. El prompt de sistema es
idéntico para todos los usuarios y va primero, así que se reutiliza entre conversaciones. Medido el
2026-12-19 con dos consultas reales de usuarios distintos: **~2.490 tokens de entrada** por consulta
sin contexto y **2.304 (93 %) servidos desde caché** en la segunda. Cualquier dato variable debe
añadirse después del prompt fijo para no romper ese prefijo.

## Historial y límites de respuesta

- Conversación = servidor (o DM) + canal + usuario (`conversationScope`). Hasta 500 conversaciones
  en memoria (LRU); cada una guarda como máximo 8 mensajes y 4.000 caracteres (se descartan los
  turnos más antiguos de dos en dos). Se pierde al reiniciar.
- Las respuestas se limitan a 600 caracteres; 1.500 si la petición actual pide detalle («en
  detalle», «paso a paso»…) o es de noticias/biblioteca. Los resúmenes usan 600. Si el modelo se
  excede, se corta en la última frase completa.
- Cola: como máximo 8 consultas pendientes (`AI_BUSY`); una consulta que espera más de 90 s se descarta.
  Las consultas se procesan en serie para conservar el orden del historial.

## Moderación automática

`src/moderation/autoModReview.js` envía un prompt de sistema fijo con las reglas y un mensaje con
hasta 25 mensajes del canal (500 caracteres cada uno, más nombres de adjuntos) marcando con
`[REVISAR]` los sospechosos. La respuesta debe ser JSON; se valida estrictamente y nunca se actúa
sobre alguien que no escribió en la conversación revisada.

## Presupuesto persistente

`src/ai/usageBudget.js` guarda cada intento **antes** de llamar al proveedor, con una reserva de
tokens = bytes del JSON de mensajes + máximo de salida. Si el proveedor informa `usage.total_tokens`,
la reserva se ajusta al consumo real; si no, se conserva la estimación. Los fallos también cuentan.
Al alcanzar un límite responde `AI_BUDGET` con el tiempo de espera. Consola:

- `[IA:limite]`: tope alcanzado, uso, reserva solicitada y hora UTC de recuperación.
- `[IA:saldo]`: tokens restantes del límite interno de 24 h tras cada consulta (no es el saldo de Groq).

## Métricas de consumo

`src/ai/aiMetrics.js` registra, sin llamar a la IA:

- Por solicitud HTTP: proveedor, uso, resultado, código de error, latencia, tokens de entrada, salida,
  total, entrada en caché y razonamiento. Cada solicitud deja una línea `[IA:uso]` en la consola
  (sin contenido de mensajes).
- Por consulta completa (desde la cola): resultado, código (`AI_BUDGET`, `AI_BUSY`, `AI_UNAVAILABLE`…) y latencia.
- Agregados totales, por uso y por proveedor: promedios por solicitud y por consulta correcta y
  latencia media, p50 y p95 (últimas 200 muestras).

Los contadores viven en memoria desde el arranque. `GET /metrics` los devuelve junto con el estado de
ambos presupuestos de 24 h (que sí sobreviven a reinicios). Requiere `TARS_METRICS_TOKEN`:

```powershell
Invoke-RestMethod -Uri https://TU-SERVICIO.onrender.com/metrics -Headers @{ Authorization = "Bearer $env:TARS_METRICS_TOKEN" }
```

Sin token configurado (o con menos de 16 caracteres) la ruta no existe (404); con un token incorrecto
responde 401. El token nunca se acepta en la URL.
