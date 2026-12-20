# Arquitectura de TARS

TARS es un único proceso Node.js 24 (CommonJS) basado en discord.js 14. No usa base de datos ni
disco de pago: el estado persistente se guarda como adjuntos de mensajes en un canal privado de
Discord. Un servidor HTTP mínimo atiende la salud del servicio, las páginas legales y las métricas.

```mermaid
flowchart LR
  D[Discord Gateway] -->|eventos| I[src/index.js]
  I --> B[bot/: comandos, permisos, intenciones]
  I --> M[moderation/: automod, staff, mutes]
  I --> A[activity/: actividad, auditoría, miembros]
  I --> AI[ai/: cliente LLM, prompt, presupuesto, métricas]
  AI -->|HTTPS| G[Groq] & C[Cloudflare Workers AI]
  M --> AI
  M & A & AI --> S[storage/: adjuntos en Discord o disco]
  I --> H[infra/: HTTP, logs, RADAR]
```

## Estructura de carpetas

| Ruta | Responsabilidad |
| --- | --- |
| `src/index.js` | Punto de entrada y raíz de composición: crea el cliente, conecta servicios, registra comandos slash y enruta eventos. |
| `src/config.js` | Lectura centralizada del entorno: carpeta de datos, canal de estado, límites y canales de logs. |
| `src/ai/` | Integración con la IA: prompt de TARS (`ai.js`), cliente con reintentos y respaldo (`aiClient.js`, `aiRetry.js`), límites de respuesta (`responsePolicy.js`), presupuesto persistente (`usageBudget.js`), métricas (`aiMetrics.js`), alcance de conversación (`conversationScope.js`), contexto reciente del canal (`recentContext.js`) y filtro de respuestas públicas (`replyGuard.js`). |
| `src/activity/` | Registro de actividad por servidor, día y hora (`serverActivity.js`), interpretación de preguntas y respuestas sin IA (`activityQuery.js`, `activityHours.js`, `activityReply.js`, `naturalActivity.js`, `voiceEnd.js`), auditoría (`serverAudit.js`) y recuento de miembros (`serverMembers.js`). |
| `src/bot/` | Superficie de comandos: ayuda y capacidades reales (`botCapabilities.js`), utilidades (`commandUtils.js`), intenciones (`commandIntent.js`), límites por usuario y servidor (`requestLimits.js`), permisos y visibilidad (`accessPolicy.js`) y lectura de noticias/biblioteca (`channelKnowledge.js`). |
| `src/moderation/` | Moderación automática (`autoMod.js`, `autoModFilter.js`, `autoModReview.js`), comandos del staff (`staffCommands.js`), moderación por `!tars` (`moderation.js`), mute de texto (`textMute.js`), borrado (`deleteMessages.js`) y desconexión de voz (`disconnectMember.js`). |
| `src/storage/` | Almacenes: adjunto de Discord con gzip opcional (`muteStore.js`, usado por todos los registros, no solo mutes), archivo local atómico (`fileStore.js`) y mapa LRU acotado (`boundedMap.js`). |
| `src/infra/` | Servidor HTTP y auto-ping (`keepAlive.js`), páginas legales (`legalPages.js`), log operacional en Discord (`operationalLog.js`) y presencia opcional de RADAR (`radarPresence.cjs`). |
| `config/` | IDs de servidor, roles y canal de moderación (JSON). |
| `scripts/` | Comprobaciones: versión de Node, sintaxis, humo del contenedor y lectura REST de Discord. |
| `test/` | Pruebas con `node:test`, sin dependencias externas. |

Los módulos exportan fábricas (`createX`) que reciben sus dependencias (cliente, almacén, reloj,
`fetch`), lo que permite probarlos sin red ni Discord. `index.js` es el único que las conecta.

## Flujo de una consulta `!tars` o `/tars`

1. `messageCreate` o `interactionCreate` construye un `ctx` común (`user`, `guild`, `channel`, `reply`).
2. Se comprueba el mute de texto del solicitante (salvo `/ayuda` y `/reset`).
3. `execute()` resuelve la intención **sin IA** cuando puede: ayuda y comandos inventados
   (`commandReply`), auditoría (`isAuditQuery`), borrado, moderación (`parseModeration`),
   desconexión de voz (`KICK_COMMAND`), recuento de miembros y cifras de actividad (`activityReply`).
4. Solo si hace falta, aplica los límites por minuto (`requestLimits`) y llama a la IA con un contexto
   acotado: recuento del servidor, actividad (si se preguntó), solicitante y mensajes recientes visibles.
5. `askAI` serializa la consulta, reserva presupuesto, llama a Groq (o a Cloudflare como respaldo),
   recorta la respuesta y guarda el turno en el historial de esa conversación.
6. `publicReply` bloquea respuestas que repitan amenazas, insultos o contenido prohibido de la petición.
7. El log operacional registra mensaje y respuesta en el canal privado de logs (nunca DMs).

## Eventos y tareas en segundo plano

| Evento / tarea | Uso |
| --- | --- |
| `messageCreate` | Actividad, moderación automática, contexto reciente y comandos `!`. |
| `messageUpdate` | Vuelve a revisar mensajes editados con la moderación automática. |
| `interactionCreate` | Comandos slash y botones de alertas de amenaza. |
| `voiceStateUpdate` | Tiempo en voz y eventos de voz para auditoría. |
| `guildMemberAdd/Remove`, `guildCreate`, `shardReady/Resume/Disconnect` | Actividad: ingresos/salidas, sesiones y pausas sin conexión. |
| `guildAuditLogEntryCreate` | Guarda entradas de auditoría. |
| `channelCreate` | Aplica mutes de texto activos a canales nuevos. |
| Cada 5 s | Restaura mutes de texto vencidos (solo memoria salvo vencimientos). |
| Cada 60 s | Comprueba el almacén de presupuesto y revisa canales inactivos de la moderación automática. |
| Cada 10 min | Guarda la actividad (comprimida) y hace auto-ping a `/live` en Render. |
| `SIGTERM`/`SIGINT` | Guarda la actividad (máximo 10 s) y cierra. |

## Persistencia

Con `TARS_STATE_CHANNEL_ID` o `LOG_CHANNEL_ID`, cada registro es un mensaje propio del bot con un
adjunto JSON, protegido frente a `!borrar`:

| Mensaje marcador | Adjunto | Contenido |
| --- | --- | --- |
| `TARS · Registro de mutes de texto · No borrar` | `tars-text-mutes.json` | Mutes de texto y permisos originales. |
| `TARS · Actividad del servidor · No borrar` | `tars-activity.json.gz` | Contadores diarios/horarios y eventos (gzip). |
| `TARS · Presupuesto IA · No borrar` | `tars-usage.json` | Reservas de la IA del chat (24 h). |
| `TARS · Presupuesto moderación · No borrar` | `tars-automod-usage.json` | Reservas de la IA de moderación (24 h). |
| `TARS · Moderación automática · No borrar` | `tars-automod.json` | Advertencias, alertas de amenaza y bloqueos de canal. |

Sin canal configurado se usan archivos en `TARS_DATA_DIR` (por defecto `data/`). Ningún almacén
sobrescribe un registro que no pudo leer.

## Decisiones técnicas

- **Colas en serie** (`queue = task.catch(...)`) en IA, presupuesto, actividad y mutes: evitan
  escrituras concurrentes sin bloqueos ni dependencias.
- **Mapas acotados** (`BoundedMap`, LRU) para historiales, límites y cachés: la memoria no crece con
  el número de usuarios.
- **Respuestas deterministas sin IA** para cifras (actividad, miembros, auditoría, ayuda): no
  gastan tokens y no pueden inventar números.
- **Prefijo de prompt estable**: Groq cachea automáticamente el prefijo idéntico (ver `docs/API.md`).
- **Purga incremental de actividad**: los días/horas solo se purgan cuando cambia el día de corte y los
  eventos antes de leerlos o guardarlos (ver `docs/OPTIMIZATION.md`).
- **`index.js` sigue concentrando el enrutado de comandos**: las pruebas de `test/commands.test.js`
  ejecutan `index.js` en un `vm` sustituyendo sus `require`. Separar el enrutador exige primero
  inyectar sus dependencias; se deja como mejora futura.
