# TARS

Asistente de Discord con IA para la comunidad The Goats: conversación con personalidad propia,
resúmenes, consultas de noticias y cursos, estadísticas de actividad, auditoría y moderación
automática y manual.

Repositorio: [imtom100506/TARS](https://github.com/imtom100506/TARS). Paquete npm `tars`.
Se despliega con Docker en Render y no necesita un computador personal encendido.

## Características

- **Conversación con IA** (`!tars` / `/tars`): personalidad de TARS, memoria corta por servidor,
  canal y usuario, y contexto reciente del canal que el solicitante puede leer.
- **Resúmenes** de los últimos 1–50 mensajes de un canal.
- **Noticias y biblioteca**: lectura bajo demanda de dos foros, con enlaces a las fuentes.
- **Actividad del servidor**: voz, mensajes, ingresos y rankings por día u hora, respondidos desde
  contadores, sin IA.
- **Auditoría**: baneos, expulsiones, mutes, timeouts y movimientos, en privado.
- **Moderación automática** del chat con filtro local y confirmación por IA (respeto, orden,
  contenido, publicidad y amenazas con alerta urgente).
- **Herramientas del staff**: `/ban`, `/kick`, `/mute`, `/warn`, `/bloquear`, `/modo-lento`…, mute
  solo de texto, apodos, desconexión de voz y borrado de mensajes.
- **Operación**: logs de conversación en un canal privado, estado persistente sin base de datos,
  presupuesto de IA, métricas de consumo y páginas legales para Discord.

## Arquitectura

```text
src/
├── index.js        Punto de entrada: cliente de Discord, eventos y enrutado de comandos
├── config.js       Variables de entorno y rutas de datos
├── ai/             Prompt, cliente Groq/Cloudflare, reintentos, presupuesto y métricas
├── activity/       Actividad, auditoría y recuento de miembros
├── bot/            Ayuda, intenciones, límites, permisos y noticias/biblioteca
├── moderation/     Moderación automática, comandos del staff, mutes, borrado y voz
├── storage/        Almacenes en Discord o en disco y caché LRU
└── infra/          Servidor HTTP, páginas legales, logs operacionales y RADAR
config/             IDs de roles y canal de moderación por servidor
scripts/            Comprobaciones de versión, sintaxis, contenedor y lectura de Discord
test/               Pruebas con node:test
docs/               Documentación técnica
```

Detalle en [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Requisitos

- Node.js 24.24.0 o una revisión posterior de Node 24 (`.node-version`).
- Una aplicación de Discord con **Message Content**, **Server Members** y **Presence Intent**.
- Una clave de Groq (Cloudflare Workers AI es un respaldo opcional).

## Instalación y ejecución local

```powershell
npm ci
```

```powershell
Copy-Item .env.example .env
```

Completa `.env` y ejecuta:

```powershell
npm start
```

No uses en local el mismo token que la instancia de Render mientras esté activa: habría dos bots
respondiendo. Para desarrollar, usa una aplicación de Discord de pruebas.

Comprobaciones:

```powershell
npm run check
```

```powershell
npm test
```

```powershell
npm run test:coverage
```

## Configuración

| Variable | Uso |
| --- | --- |
| `DISCORD_TOKEN` | Token del bot (obligatorio). |
| `GROQ_API_KEY` | Proveedor principal de IA. |
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | Respaldo de IA opcional. |
| `LOG_CHANNEL_ID` | Canal privado de logs de conversación y, por defecto, de estado. |
| `TARS_STATE_CHANNEL_ID`, `TARS_LOG_CHANNELS`, `TARS_DATA_DIR` | Ubicación del estado y de los logs. |
| `TARS_MODERATOR_ROLE_IDS` | Roles autorizados (reemplaza `config/moderation-roles.json`). |
| `TARS_ACTIVITY_RETENTION_DAYS`, `TARS_LLM_REQUESTS_PER_MINUTE`, `TARS_AUTOMOD_DAILY_TOKENS` | Retención y límites. |
| `TARS_METRICS_TOKEN` | Activa `GET /metrics` con autenticación Bearer. |
| `RADAR_DISCORD_TOKEN` | Presencia opcional del bot RADAR en el mismo proceso. |

Valores por defecto, `config/automod.json` y permisos de Discord en
[docs/CONFIGURATION.md](docs/CONFIGURATION.md).

## Comandos

| Comando | Descripción |
| --- | --- |
| `!tars` · `/tars` | Habla con TARS; también resume, consulta noticias, actividad, miembros y auditoría, y ejecuta mute de texto, apodos y desconexión de voz. |
| `!ayuda` · `/ayuda` | Comandos disponibles. |
| `!reset` · `/reset` | Borra tu historial con TARS. |
| `!ping` · `/ping` | Latencia. |
| `!resumir` · `/resumir` | Resume de 1 a 50 mensajes (20 por defecto). |
| `!usuarios` · `/usuarios` | Conectados o miembros de un rol. |
| `!borrar` · `/borrar` | Borra de 1 a 100 mensajes; más de 50 requiere confirmación. |
| `/ban` `/unban` `/kick` `/mute` `/unmute` `/warn` `/advertencias` `/borrar-advertencias` `/bloquear` `/desbloquear` `/modo-lento` | Comandos del staff, cada uno con su permiso de Discord. |

Reglas, permisos y ejemplos en [docs/COMMANDS.md](docs/COMMANDS.md).

## Integraciones

- **Discord** (discord.js 14): gateway con intents de mensajes, miembros, presencias, voz y
  moderación; REST para comandos slash, auditoría y adjuntos de estado.
- **Groq** (`openai/gpt-oss-120b`) y **Cloudflare Workers AI** (`@cf/google/gemma-4-26b-a4b-it`) como
  respaldo: reintentos, presupuesto de 24 h, caché de prompts y métricas en [docs/API.md](docs/API.md).
- **Render**: despliegue Docker, `/live`, `/ready`, auto-ping y límites del plan gratuito en
  [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).
- **RADAR** (opcional): con `RADAR_DISCORD_TOKEN`, el bot RADAR se conecta en el mismo proceso sin
  intents privilegiados; sus publicaciones siguen en Cloudflare.

## Privacidad y registros

- Los logs operacionales registran **a propósito** cada mensaje dirigido a TARS en un servidor y su
  respuesta literal, además de metadatos de moderación y errores. Deben ir a un canal privado de
  administración. Los mensajes privados (DMs) nunca se registran. Los eventos de todo el proceso
  (conexión, errores fatales) van solo a `LOG_CHANNEL_ID`.
- Las acciones de moderación van al canal de moderación de `config/automod.json`, no al de logs.
- El registro de actividad guarda agregados (sin contenido de mensajes ni audio). Las métricas de IA
  solo contienen cifras.
- Las páginas `/terminos` y `/privacidad` describen los datos que trata TARS; actualízalas si cambia
  lo que se guarda o a quién se envía.

## Despliegue

Render construye el `Dockerfile` en cada push a la rama desplegada. Configura los secretos de
`.env.example` en Render y mantén una sola instancia por token. Más en
[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Documentación

- [Arquitectura](docs/ARCHITECTURE.md)
- [Comandos](docs/COMMANDS.md)
- [Integración con la IA](docs/API.md)
- [Configuración](docs/CONFIGURATION.md)
- [Despliegue](docs/DEPLOYMENT.md)
- [Optimización](docs/OPTIMIZATION.md)
- [Changelog](CHANGELOG.md)
