# Configuración

La configuración procede de variables de entorno (`.env` en local, secretos en Render) y de dos JSON
en `config/`. `src/config.js` centraliza la lectura de las variables que usa la raíz de composición.
Nunca subas `.env` ni pegues secretos en issues, logs o documentación.

## Variables de entorno

| Variable | Obligatoria | Por defecto | Uso |
| --- | --- | --- | --- |
| `DISCORD_TOKEN` | Sí | — | Token del bot. Una sola instancia conectada por token. |
| `GROQ_API_KEY` | Sí* | — | Proveedor principal de IA. |
| `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID` | No | — | Respaldo de IA; se activa con ambos valores (ID de 32 caracteres hex). |
| `LOG_CHANNEL_ID` | Recomendada | — | Canal privado de administración: logs de conversación con TARS y eventos del proceso. Nunca recibe DMs. También es el canal de estado si no hay `TARS_STATE_CHANNEL_ID`. |
| `TARS_LOG_CHANNELS` | No | `{}` | JSON servidor → canal de logs, p. ej. `{"guild_id":"channel_id"}`. Cada canal debe pertenecer a su servidor. |
| `TARS_STATE_CHANNEL_ID` | No | `LOG_CHANNEL_ID` | Canal privado donde se guardan los registros de estado como adjuntos. |
| `TARS_DATA_DIR` | No | `data/` | Solo sin canal de estado: carpeta en disco persistente. |
| `TARS_MODERATOR_ROLE_IDS` | No | `config/moderation-roles.json` | IDs de roles autorizados separados por comas (reemplaza el JSON). |
| `TARS_ACTIVITY_RETENTION_DAYS` | No | `365` | Retención de contadores diarios/horarios (1–3650). Los eventos se conservan 45 días. |
| `TARS_LLM_REQUESTS_PER_MINUTE` | No | `6` | Respuestas de IA del chat por minuto (1–60). |
| `TARS_AUTOMOD_DAILY_TOKENS` | No | `90000` | Tokens de 24 h de la moderación automática. |
| `TARS_METRICS_TOKEN` | No | — | Activa `GET /metrics` con `Authorization: Bearer <token>`. Mínimo 16 caracteres; usa un valor aleatorio largo. |
| `PORT` | No | `3000` | Puerto HTTP (Render lo asigna). |
| `RENDER_EXTERNAL_URL` | No | — | Lo define Render; activa el auto-ping a `/live` cada 10 minutos. |
| `RADAR_DISCORD_TOKEN` | No | — | Conecta el bot RADAR en el mismo proceso (sin intents privilegiados). |

\* Sin ningún proveedor de IA, las funciones sin IA siguen funcionando y las consultas de IA responden
«Falta configurar el acceso a la IA».

`GROQ_MODEL` no se lee: el modelo está fijado en `src/ai/aiClient.js`.

Para generar un token de métricas aleatorio en PowerShell:

```powershell
$bytes = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes); [Convert]::ToBase64String($bytes)
```

## `config/automod.json`

Por servidor:

| Clave | Uso |
| --- | --- |
| `alertChannelId` | Canal de moderación: alertas, acciones del staff y de TARS, eventos de `!tars mutea`, `!borrar` y desconexión de voz. |
| `staffRoleIds` | Roles de staff: exentos de la moderación automática, pueden usar los comandos del staff y se mencionan en alertas urgentes. |
| `leaderRoleIds` | Roles con acceso a `/borrar-advertencias`. |
| `threatWaitMinutes` | Minutos antes del timeout automático por amenaza (5). |
| `threatTimeoutDays` | Días de timeout por amenaza (máximo 28). |

Un servidor sin entrada en este archivo no tiene moderación automática.

## `config/moderation-roles.json`

Servidor → IDs de roles autorizados para `!tars mutea`, apodos, desconexión de voz y `!borrar`
(actualmente Líder y Sigma). Revisa estos IDs si recreas los roles.

## Valores fijados en el código

- Foros de noticias y biblioteca: `SOURCES` en `src/bot/channelKnowledge.js`.
- Nombres de roles mostrados en la ayuda: `MODERATOR_ROLES` en `src/bot/botCapabilities.js`
  (solo texto; la autorización real usa los IDs anteriores).
- Zona horaria de actividad y fechas: `America/Santiago`.

## Discord Developer Portal

En Bot deben estar activados **Message Content Intent**, **Server Members Intent** y
**Presence Intent**. El código solicita además Guilds, Guild Messages, Direct Messages,
Guild Voice States y Guild Moderation (no privilegiados).

Permisos que usa TARS según la función: Ver canales, Enviar mensajes, Leer historial, Gestionar
mensajes (borrado y automod), Gestionar roles (mute de texto y `/bloquear`), Gestionar apodos,
Mover miembros, Moderar miembros (timeouts), Banear y Expulsar miembros, Gestionar canales (modo
lento) y Ver registro de auditoría.
