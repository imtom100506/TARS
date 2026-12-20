# Changelog de TARS

## 2026-12-20

- El registro de actividad ya no reordena ni recorre todo su historial en cada mensaje o evento de
  voz: los contadores se purgan una vez por cambio de día y los eventos al consultar, guardar o
  registrar auditoría. Mismo contenido guardado y mismas respuestas; mucha menos CPU con un año de datos.
- Métricas de IA sin coste de tokens: `[IA:uso]` en el log del proceso por cada solicitud (tokens de
  entrada, salida, en caché y de razonamiento, latencia y error) y `GET /metrics` con
  `TARS_METRICS_TOKEN` (solicitudes, interacciones, errores, promedios, latencia p50/p95 y presupuestos).
- `!tars` ya no envía a la IA el propio mensaje dos veces (como pregunta y dentro del contexto reciente).
- `src/` organizado por áreas (`ai/`, `activity/`, `bot/`, `moderation/`, `storage/`, `infra/`) y
  `src/config.js` para rutas y límites compartidos. Sin cambios de comportamiento.
- README reescrito y documentación técnica en `docs/`.
- Node 24.24.0 (correcciones de seguridad de TLS y HTTP/2) en Docker, CI y `npm start`;
  discord.js 14.28.1, dotenv 18 (en modo silencioso, como antes) y `actions/setup-node` v7.2.0.

## 2026-12-11

- Las advertencias se detienen en 3/3 (7 días). Con 3, `/warn` no registra otra y muestra
  solo a quien lo usó los motivos de las tres; TARS tampoco suma más y avisa al staff.
- `/borrar-advertencias` borra el historial de advertencias de un usuario y lo registra en el
  canal de moderación. Exclusivo del rol Líder (`leaderRoleIds`) y del dueño; exige además
  Moderar miembros.

## 2026-12-08

- Permisos de los comandos del staff: además del rol, cada comando exige el permiso de
  Discord de su acción (Banear, Expulsar, Moderar miembros o Gestionar canales en el canal
  elegido) y queda oculto para quien no lo tiene. Los intentos sin permiso se registran.
- `/unmute` aplica las mismas reglas de objetivo que `/mute`. `!tars mutea`, los apodos y la
  desconexión de voz ya no actúan sobre otro staff, salvo que lo pida el dueño.
- Límite de 10 baneos o expulsiones por persona cada 10 minutos (el dueño está exento).
- `/bloquear` neutraliza también los permisos explícitos de escribir de otros roles y
  miembros, y `/desbloquear` los restaura.
- Un mute de texto impide usar TARS (salvo `/ayuda` y `/reset`). Las respuestas públicas de
  la IA no repiten amenazas, insultos ni contenido prohibido pedidos por el usuario.
- Resumir exige Leer historial en el canal; sin él, la IA no recibe el contexto reciente.
- Canal propio de moderación (`alertChannelId` en `config/automod.json`): alertas, acciones del
  staff y de TARS, y los eventos de `!tars mutea`, `!borrar` y desconexión de voz, en líneas
  legibles. El canal de logs de TARS queda solo para las conversaciones con TARS.
- `!borrar` protege también los registros de estado de la moderación automática.
- Comandos slash para el staff: `/ban`, `/unban`, `/kick`, `/mute` (timeout), `/unmute`,
  `/warn`, `/advertencias`, `/bloquear`, `/desbloquear` y `/modo-lento`. Ocultos para
  quien no tiene Moderar miembros y restringidos por código a los roles de staff y al dueño;
  sin sanciones al dueño, a otro staff ni a roles iguales o superiores.
- Cada acción del staff se registra en el canal de alertas; si había una amenaza pendiente
  sobre ese usuario, la alerta queda atendida y TARS no aplica su timeout automático.
  `/warn` comparte el contador de advertencias de TARS.
- Moderación automática del chat: filtro local en cada mensaje y edición, y revisión
  con IA del contexto (amenazas o insultos mutuos, varias reglas a la vez).
- Respeto: advertencia en el canal, conteo (3 en 7 días = reincidencia) y aviso al staff.
  Orden: solo advertencia. Contenido: borrado y aviso. Publicidad: borra invitaciones
  de Discord a otros servidores. Amenazas: alerta urgente con botones; sin respuesta en
  5 minutos, timeout de 28 días a quienes amenazaron.
- Configuración en `config/automod.json`; presupuesto de IA propio
  (`TARS_AUTOMOD_DAILY_TOKENS`, 90 000 por defecto).

## 2026-11-10

- Consultas bajo demanda de noticias y cursos en sus foros configurados, con
  publicaciones activas/archivadas, embeds de bots, fechas de Chile y enlaces.
- Separación de «resume las noticias» respecto del resumen del chat actual;
  validación de permisos y avisos explícitos de lecturas parciales o fallidas.
- Reconocimiento de «hasta qué hora se quedaron anoche», con respuesta desde
  los eventos de voz guardados, sin inventar la hora de término de una llamada.
- Prueba REST de solo lectura: `node scripts/check-channel-knowledge.js`.

## 2026-10-10

- Comando sin IA `!borrar cantidad` / `!borrar @usuario cantidad`, también `/borrar`:
  hasta 50 mensajes directamente; de 51 a 100 con confirmación del solicitante en 30 segundos.
- Borrado restringido a Líder y Sigma con Gestionar mensajes. Protege fijados y registros
  internos, omite mensajes antiguos y revalida permisos y selección al confirmar.

## 2026-10-09

### Consumo

- Reservas de tokens ajustadas al consumo real informado por el proveedor;
  se conserva la estimación cuando ese dato no está disponible.
### Registros y mantenimiento

- Saldo interno de tokens en `[IA:saldo]` después de cada consulta de IA, incluidos
  errores y bloqueos. `[IA:limite]` identifica el límite alcanzado y su recuperación.
- Guías de configuración consolidadas en un README breve.
## 2026-10-08

### Funciones

- Mute de texto temporal y comando para retirarlo.
- Cambio y restablecimiento de apodos.
- Recuperación de mutes y vencimientos después de reinicios y despliegues.
- Controles de roles, permisos y jerarquía para moderación.

### Respuestas y ayuda

- Respuestas más cortas: hasta 600 caracteres, o 1.500 al pedir detalle.
- Ayuda basada en los comandos implementados y corrección de comandos ficticios.
- Identificación del usuario actual en el contexto de conversación.

### Mantenimiento

- Exclusión de dependencias instaladas del seguimiento de Git.
- Servidor HTTP ligero con las herramientas integradas de Node.js.
- Memoria de conversaciones acotada y reutilización de las entradas recientes.
- Menos actualizaciones repetidas de permisos y escrituras del registro de mutes.
- Limpieza de mensajes de diagnóstico redundantes y actualización de la configuración de ejemplo.
- Pruebas de regresión de IA, comandos, moderación y persistencia.
