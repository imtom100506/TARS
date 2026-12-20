# Optimización de TARS

Auditoría del 2026-12-19. Regla seguida: mismas funciones y mismo comportamiento; toda optimización
con riesgo de alterar respuestas quedó documentada aquí sin implementarse.

## Mediciones de partida

| Medida | Valor | Cómo se obtuvo |
| --- | --- | --- |
| Prompt de sistema del chat | 9.972 caracteres (personalidad 1.257 + capacidades 8.432 + instrucciones por consulta) | Script sobre `src/ai/ai.js` |
| Tokens de entrada por consulta de chat sin contexto | ~2.490 | Dos consultas reales a Groq (`usage.prompt_tokens`) |
| Entrada servida desde la caché de Groq en la segunda consulta | 2.304 de 2.483 (93 %) | `prompt_tokens_details.cached_tokens` |
| Tokens de razonamiento (`reasoning_effort: low`) | 6–13 por respuesta | `completion_tokens_details` |
| Relación caracteres/token del prompt en español | ~4,0 | 9.972 caracteres ≈ 2.480 tokens |
| Prompt de la moderación automática | 1.678 caracteres de sistema; hasta ~15.600 por revisión (25 mensajes de 500 caracteres) | Script sobre `autoModReview.js` |
| CPU del registro de actividad con un año de datos | 23,1 ms por mensaje; 46 ms por evento de voz | Benchmark local (365 días, 8.760 horas, 10.000 eventos) |

Las cifras de CPU son de un equipo local con Node 24.19; en la CPU compartida de Render serán mayores.
Las de tokens proceden de solo dos consultas reales: son representativas del prompt fijo, no de una media.

## Optimizaciones implementadas

### 1. Purga incremental del registro de actividad (CPU)

Antes, cada mensaje, cambio de voz o evento recorría todos los días, las ~8.760 horas guardadas (con
un formateo de fecha por hora) y ordenaba hasta 10.000 eventos. Ahora:

- Días y horas solo se purgan cuando cambia el día de corte (una vez al día). Es exacto porque ningún
  contador se crea con fecha anterior al corte.
- Los eventos se purgan antes de leerlos (`events`, `context`), al añadirlos y al guardar; las
  operaciones que no los tocan (mensajes, voz, miembros) ya no los reordenan.

| | Antes | Después |
| --- | --- | --- |
| Por mensaje | 23,1 ms | 0,022 ms |
| Por evento de voz | 46 ms | 2,7 ms |

Equivalencia verificada: la versión anterior y la nueva produjeron guardados y respuestas idénticos en
5 secuencias aleatorias de 3.000 operaciones que cruzan varios cambios de día. Una prueba de
regresión (`test/serverActivity.test.js`) falla con la versión anterior.

### 2. El mensaje `!tars` ya no se envía dos veces (tokens)

El contexto reciente del canal incluía el propio mensaje que activó la consulta, que la IA ya recibe
como «Pregunta». Ahora se omite solo ese mensaje (por su ID). Ahorro: la longitud del mensaje (hasta
500 caracteres, ~125 tokens) en cada consulta de IA con prefijo `!`. Los comandos slash no se veían
afectados. El resto del contexto es idéntico.

### 3. Métricas de consumo sin coste de IA

`src/ai/aiMetrics.js`, líneas `[IA:uso]` y `GET /metrics` (ver `docs/API.md`): tokens de entrada,
salida, caché y razonamiento, solicitudes, errores por código, promedios y latencia (media, p50, p95).
Incluye los tokens de respuestas descartadas por incompletas, que antes no eran visibles.

### 4. Configuración centralizada

`src/config.js` reúne rutas de datos, canal de estado y límites que estaban repetidos en
`index.js`, `textMute.js` y `serverActivity.js`. `TARS_LOG_CHANNELS` se interpreta una vez en lugar
de en cada mensaje revisado por la moderación automática.

### 5. Estructura por dominios y comprobaciones

Módulos agrupados en `ai/`, `activity/`, `bot/`, `moderation/`, `storage/` e `infra/` sin cambiar
sus nombres. La prueba de humo del contenedor carga ahora todos los módulos para detectar `require`
rotos sin conectarse a Discord.

## Lo que ya era eficiente

- Ayuda, comandos inventados, auditoría, recuentos de miembros, cifras de actividad, borrado y
  moderación por comandos se resuelven sin IA.
- Historial acotado (8 mensajes / 4.000 caracteres por conversación) y separado por servidor, canal y usuario.
- Noticias y biblioteca no arrastran historial y limitan el material a 8.000 caracteres.
- El prompt fijo va primero y Groq lo cachea entre usuarios (93 % medido).
- La moderación automática solo consulta a la IA ante señales locales, cada 30 mensajes nuevos de un
  canal, o con al menos 5 sin revisar cuando pasaron 20 minutos desde la última revisión. Usa su
  propio presupuesto.

## Oportunidades no implementadas

Requieren tu aprobación porque pueden cambiar respuestas, costes o garantías. Las estimaciones usan
la relación medida de ~4 caracteres por token.

| Oportunidad | Ahorro estimado | Riesgo |
| --- | --- | --- |
| **Compactar `CAPABILITIES`** (6.890 caracteres además de la ayuda; parte repite la ayuda) | ~250 tokens de entrada por cada 1.000 caracteres eliminados, en cada consulta de chat. Con el 93 % en caché, el ahorro real en coste y límites es menor. | Alto: cada frase corrige un error concreto del modelo (comandos inventados, permisos, cifras). Exige comparar respuestas antes y después. |
| No reintentar el mismo proveedor ante `finish_reason: length` | Hasta 2.048 tokens de salida por reintento | Medio: cambia qué proveedor responde; el reintento a veces sí termina. |
| Reserva de presupuesto en tokens estimados (~bytes/4) en vez de bytes | No ahorra tokens; evita bloqueos prematuros del límite interno | Medio: cambia la matemática del presupuesto. |
| Liberar la reserva de solicitudes fallidas (429, 5xx) | Igual que el anterior | Medio: hoy los fallos cuentan a propósito. |
| Quitar los resúmenes del historial conversacional | Hasta ~1.000 tokens en los turnos siguientes a un resumen | Medio: «¿y qué dijo X?» tras un resumen dejaría de funcionar. |
| Enviar el recuento de miembros solo cuando sea relevante | ~120 tokens por consulta de chat | Medio: la documentación lo usa para preguntas de seguimiento. |
| Reducir el solapamiento de las revisiones de moderación | Parte de ~15.600 caracteres por revisión | Medio: menos contexto puede empeorar la detección de amenazas mutuas. |
| Mover la línea `Límite de esta respuesta` al final | Más aciertos de caché del historial cuando cambia el límite | Bajo-medio: cambia dónde ve el modelo la instrucción. |
| Paralelizar la cola de IA o reducir el espaciado de 10 s | Menos latencia con varios usuarios | Medio: más riesgo de 429 y cambia el orden de los turnos. |
| Comprimir los registros de presupuesto y moderación | Menos tráfico de salida en Render | Bajo: una versión anterior no podría leerlos si se revierte el despliegue. |
| Descargar miembros solo si la IA responde | Una llamada a Discord por consulta de actividad (con caché de 60 s) | Probado y descartado: esa descarga llena la caché de nombres que usa la actividad. |
| Separar el enrutado de `index.js` en un módulo | Mantenibilidad | Bajo, pero exige rehacer el arnés de `test/commands.test.js`. |
