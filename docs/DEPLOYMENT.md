# Despliegue y funcionamiento en Render

TARS se despliega en Render como servicio web a partir del `Dockerfile`. No necesita disco de pago:
el estado vive en adjuntos del canal privado de estado (ver `docs/ARCHITECTURE.md`).

## Imagen

- Base `node:24.24.0-bookworm-slim`; `npm ci --omit=dev` (solo `discord.js` y `dotenv`).
- Copia `src/`, `config/` y `scripts/`; las pruebas, `.env` y `data/` quedan fuera (`.dockerignore`).
- Se ejecuta como el usuario `node` (sin root) con `/app/data` escribible y `TARS_DATA_DIR=/app/data`.
- `HEALTHCHECK` consulta `/ready` cada 30 s (90 s de margen al arrancar).
- `npm start` comprueba antes que Node sea 24.24.0 o una revisión posterior de Node 24
  (`scripts/check-runtime.js`); el contenedor arranca directamente con `node src/index.js`.

## Pasos

1. Crea un servicio web en Render desde el repositorio con entorno Docker.
2. Define los secretos y variables de `docs/CONFIGURATION.md` (como mínimo `DISCORD_TOKEN`,
   `GROQ_API_KEY` y `LOG_CHANNEL_ID`). Render asigna `PORT` y `RENDER_EXTERNAL_URL`.
3. Configura una sola instancia: dos procesos con el mismo token responderían dos veces y competirían
   por los registros de estado.
4. Cada push a la rama desplegada inicia el despliegue automático de Render.

## Endpoints HTTP

| Ruta | Respuesta |
| --- | --- |
| `/`, `/live` | 200 «TARS activo» mientras el proceso HTTP responde. |
| `/ready` | 200 solo con Discord conectado y actividad, mutes y presupuesto validados recientemente; si no, 503. |
| `/terminos`, `/terms`, `/privacidad`, `/privacy` | Condiciones del Servicio y Política de Privacidad que exige Discord. |
| `/metrics` | Métricas de IA en JSON, solo con `TARS_METRICS_TOKEN` y cabecera Bearer (ver `docs/API.md`). |

## Plan gratuito de Render

- **Suspensión por inactividad**: el plan gratuito duerme tras 15 minutos sin tráfico HTTP entrante
  (la conexión con Discord no cuenta). TARS se visita a sí mismo en `RENDER_EXTERNAL_URL/live` cada
  10 minutos. No garantiza disponibilidad ininterrumpida.
- **Tráfico de salida (5 GB/mes)**: el registro de actividad supera 1 MB y cada guardado lo sube entero;
  por eso se guarda cada 10 minutos (y al apagarse) y se sube comprimido con gzip. Una caída abrupta
  puede perder hasta 10 minutos de actividad.
- **CPU compartida**: las operaciones por mensaje se mantienen en microsegundos (ver `docs/OPTIMIZATION.md`).
- **Proveedores**: mantén Groq y Cloudflare en su plan gratuito; el bot no modifica la facturación y
  sus topes internos son preventivos (los límites reales de cada proveedor siguen aplicando).

## Integración continua

`.github/workflows/ci.yml` se ejecuta en cada push y pull request:

1. `npm ci`, `npm run check` (sintaxis de todo el JS y validez de los JSON),
   `npm run test:coverage` y `npm audit --omit=dev --audit-level=low`.
2. Construye la imagen y ejecuta `scripts/smoke-runtime.js` sin red ni credenciales: comprueba que el
   proceso no es root, que `data/` es escribible y que cargan todos los módulos de `src/`.

## Comprobaciones manuales

- `node scripts/check-channel-knowledge.js`: lectura REST de solo lectura de los foros de noticias y
  biblioteca con `DISCORD_TOKEN` (sin gateway, sin enviar mensajes ni llamar a la IA).
- No ejecutes `npm start` en local con el token de producción mientras Render está activo: serían dos
  instancias conectadas al gateway.
