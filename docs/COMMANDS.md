# Comandos de TARS

Todos los comandos existen con prefijo `!` y como comando slash, salvo los del staff (solo slash).
Los comandos slash se registran globalmente al conectar. Las respuestas no mencionan a nadie
(`allowedMentions` vacío) salvo los avisos de la moderación automática. Al conectarse, TARS muestra
la actividad «Observando: Ayudando a la comunidad».

## Comandos generales

| Comando | Qué hace | IA |
| --- | --- | --- |
| `!tars <mensaje>` · `/tars mensaje` | Conversa con TARS. También reconoce las órdenes y consultas de la sección siguiente. | Según la consulta |
| `!ayuda` · `/ayuda` | Lista de comandos reales. `/ayuda` responde en privado. | No |
| `!reset` · `/reset` | Borra tu historial de conversación con TARS, invalida tus consultas pendientes y retira tus mensajes del contexto reciente en memoria. No borra mensajes de Discord ni registros persistidos. `/reset` responde en privado. | No |
| `!ping` · `/ping` | Latencia del gateway. | No |
| `!resumir [1-50]` · `/resumir [cantidad]` | Resume los últimos mensajes humanos del canal (20 por defecto). Exige Ver canal y Leer historial. | Sí |
| `!usuarios [rol]` · `/usuarios [rol]` | Lista conectados o miembros de un rol (sin bots). Solo en servidores. | No |
| `!borrar [@usuario] <1-100>` · `/borrar cantidad [usuario]` | Borra mensajes recientes (ver abajo). | No |

## Consultas dentro de `!tars` / `/tars`

| Ejemplo | Comportamiento |
| --- | --- |
| `!tars resume 30` | Igual que `!resumir 30`. |
| `!tars noticias relevantes de hoy` · `!tars qué cursos hay de Python en biblioteca` | Lee bajo demanda los foros configurados (noticias `1568787404339290202`, biblioteca `1501665090792063067`) y la IA elige hasta 3 publicaciones citando el enlace. |
| `!tars ¿cómo ha ido la actividad del servidor?` | Cifras de actividad respondidas directamente desde los contadores, sin IA. |
| `!tars hasta qué hora se quedaron anoche` | Última salida o presencia de voz observada (20:00–06:00 por defecto), sin IA. |
| `!tars cuánta gente hay en el server` | Recuento de personas, conectadas y bots, sin IA. |
| `!tars qué hora es` · `!tars qué hora es en Tokio` · `!tars qué fecha es hoy` | Hora y fecha calculadas en código, sin IA: Chile (America/Santiago) por defecto y cualquier país o ciudad nombrados, con Chile como referencia. Fechas en formato DD-MM-YYYY. Si la pregunta incluye algo más, responde la IA con la hora calculada. |
| `!tars quién baneó a @usuario` | Auditoría de moderación (privada: efímera en slash, por MD con `!tars`), sin IA. |
| `!tars saca a @usuario del canal de voz` | Desconecta de voz (también `kick`, `expulsa`, `bota`, `desconecta`). No expulsa del servidor. |
| `!tars mutea a @usuario por 10 minutos` · `!tars desmutea a @usuario` | Mute **solo de texto** (hasta 28 días) y su retirada. |
| `!tars cambia el apodo de @usuario a Nuevo` · `!tars quita el apodo de @usuario` | Cambia o restablece el apodo (1–32 caracteres). |
| `!tars comandos` · `!tars ayuda` | Devuelve la ayuda sin IA. Comandos inventados (`analyst`, `purge`, `play`…) reciben una corrección sin IA. |

### Borrado de mensajes (`!borrar` / `/borrar`)

- Exige rol Líder o Sigma (o ser el dueño) y Ver canal, Leer historial y Gestionar mensajes; TARS
  necesita los mismos permisos en el canal.
- Revisa los últimos 100 mensajes anteriores a la invocación; omite fijados, registros internos de
  TARS y mensajes de 14 días o más.
- 1 a 50 se borran directamente; 51 a 100 requieren «sí» o «no» del mismo solicitante en el mismo
  canal antes de 30 segundos. Al confirmar se revalidan permisos y solo se borran los mensajes
  seleccionados originalmente.

### Noticias y biblioteca

- Recorre hilos activos y hasta dos páginas de 100 archivados por foro, elige hasta 20 hilos por
  coincidencia temática y actividad y lee hasta 200 mensajes por hilo. Entrega a la IA hasta ocho
  publicaciones (8.000 caracteres en total) y avisa de lecturas parciales o fallidas.
- Lee texto, títulos, descripciones y campos de embeds (también de bots); los adjuntos solo se
  identifican, no se descargan, y no se visitan enlaces externos.
- Sin fecha, noticias usa el día de hoy en America/Santiago y biblioteca publicaciones recientes.
  Admite `hoy`, `ayer`, días y rangos `YYYY-MM-DD`.
- Solicitante y bot necesitan Ver canal y Leer historial; solo se muestra contenido visible para la
  audiencia del canal donde se pregunta. Estas consultas no se guardan en la memoria conversacional.
- La lectura ocurre al preguntar, no periódicamente, y no promete una búsqueda exhaustiva.

### Recuento de miembros

- Descarga todos los miembros con sus presencias: personas (sin bots), conectadas (en línea, ausente,
  no molestar), desconectadas o invisibles y bots por separado. Discord no distingue invisibles de
  desconectados.
- Reutiliza el recuento durante 60 segundos y comparte las consultas simultáneas. Si la descarga
  falla o queda incompleta lo avisa, sin presentar la caché parcial como total.
- Las preguntas de recuento se responden sin IA; el resto de la conversación recibe estas cifras como
  contexto para preguntas de seguimiento.

### Actividad

- Registra conexiones a voz, participantes únicos, tiempo en voz (no tiempo hablando), mensajes,
  adjuntos e ingresos/salidas de humanos. Cambiar de canal o de mute no cuenta como conexión.
- Períodos: hoy, ayer, anteayer, anoche, últimos N días, esta semana, semana pasada, este mes, mes
  pasado, histórico, fechas `YYYY-MM-DD` y franjas horarias completas («ayer de 20:00 a 23:00»,
  «hoy por hora»). Un período ambiguo pide aclaración en vez de suponer «hoy».
- Rankings de los primeros 3 (los empates se reconocen, sin inventar ganador); desglose diario de
  hasta 14 días con registros y horario de hasta 24 horas. Los totales usan todo el período.
- La respuesta habitual es conversacional; horas, minutos y segundos solo aparecen si se pregunta por
  tiempo. El tiempo sumado entre personas no es la duración de una llamada.
- «Anoche» es de 20:00 del día anterior a 06:00 de hoy en America/Santiago. Las franjas usan horas
  completas (inicio incluido, fin excluido); las horas repetidas por cambio de horario se guardan por
  separado. Los contadores conservan milisegundos.
- Solo muestra canales públicos y el propio canal de la consulta que el solicitante pueda ver.
- Las cifras empiezan con el registro: no reconstruyen actividad anterior ni períodos con el bot
  desconectado. Las sesiones abiertas al arrancar se miden desde ese momento.
- Los eventos de voz y auditoría se guardan 45 días, con un máximo de 5.000 de cada tipo por
  servidor. Un movimiento observado solo se atribuye a alguien si consta en la auditoría.
- Las consultas se responden en el canal donde se hacen; no hay informes periódicos automáticos.

### Auditoría

- Baneos, expulsiones, mutes, ensordecimientos, timeouts, movimientos, desconexiones, entradas y salidas.
- TARS y el solicitante necesitan **Ver registro de auditoría**. Una consulta cada 10 s por usuario;
  caché de 30 s; la primera lectura revisa hasta 1.000 entradas. Discord conserva 45 días.
- Muestra hasta ocho coincidencias. Los eventos de voz observados por TARS solo se muestran si el
  solicitante puede ver todos los canales implicados.

### Moderación con `!tars`

- Mute de texto y apodos exigen un rol autorizado (`config/moderation-roles.json` o
  `TARS_MODERATOR_ROLE_IDS`) y Moderar miembros o Gestionar apodos. TARS necesita Gestionar roles
  (mute) o Gestionar apodos y ambos deben superar al objetivo en jerarquía (el dueño está exento de
  la suya propia).
- El mute de texto bloquea enviar mensajes, publicar y crear hilos en todos los canales, incluido el
  chat de canales de voz; no afecta a la voz y no usa timeout. Se restaura al vencer (revisión cada
  5 s) y tras reinicios.
- La desconexión de voz exige exactamente una mención, rol autorizado y Mover miembros en el canal.
- Nadie modera al dueño ni a sí mismo; solo el dueño actúa sobre otro miembro del staff.

## Comandos del staff (solo slash)

Exigen ser staff (`staffRoleIds` en `config/automod.json`, roles de moderación configurados,
administradores o el dueño) **y** el
permiso de Discord de la acción, que además oculta el comando a quien no lo tiene. Las respuestas son
efímeras y cada acción queda registrada en el canal de moderación.

| Comando | Permiso de Discord | Notas |
| --- | --- | --- |
| `/ban usuario [motivo] [borrar_mensajes 0-7]` | Banear miembros | Avisa por MD si está en el servidor. |
| `/unban usuario [motivo]` | Banear miembros | |
| `/kick usuario [motivo]` | Expulsar miembros | Avisa por MD antes de expulsar. |
| `/mute usuario duracion [motivo]` | Moderar miembros | Timeout de Discord hasta 28 días (`10m`, `2h`, `1d`). |
| `/unmute usuario [motivo]` | Moderar miembros | Retira timeout y mute de texto de TARS. |
| `/warn usuario motivo` | Moderar miembros | Mismo contador que TARS: máximo 3 en 7 días; con 3 no registra otra y muestra los motivos. |
| `/advertencias usuario` | Moderar miembros | Advertencias de los últimos 7 días. |
| `/borrar-advertencias usuario [motivo]` | Moderar miembros | Exclusivo del rol Líder (`leaderRoleIds`) y del dueño. |
| `/bloquear [canal] [motivo]` | Gestionar canales (en el canal) | Solo el staff escribe; neutraliza permisos explícitos de otros y los restaura al desbloquear. |
| `/desbloquear [canal]` | Gestionar canales (en el canal) | |
| `/modo-lento segundos [canal]` | Gestionar canales (en el canal) | 0 a 21.600 s. |

Reglas comunes: nadie se sanciona a sí mismo, al dueño, a otro staff ni a roles iguales o superiores
(el dueño sí puede actuar sobre el staff). Máximo 10 baneos o expulsiones por persona cada 10 minutos
(el dueño está exento). Sancionar a alguien con una alerta de amenaza pendiente la marca como atendida.

## Moderación automática (sin comandos)

- Cada mensaje y edición pasa por un filtro local; los casos dudosos se confirman con IA usando hasta
  25 mensajes del canal como contexto.
- **Regla 1 Respeto**: advertencia en el canal (máximo 3 en 7 días) y aviso al staff.
- **Regla 2 Orden**: solo advertencia por spam (flood, repetición, menciones masivas) o canal equivocado.
- **Regla 3 Contenido**: borra +18, ilegal, phishing, enlaces peligrosos y ejecutables; avisa al staff.
- **Regla 5 Publicidad**: borra invitaciones de Discord a otros servidores.
- **Regla 6 Amenazas**: alerta urgente con botones «Atendido» y «Silenciar ahora»; sin respuesta en
  5 minutos aplica timeout de 28 días a quienes amenazaron.
- El staff está exento. Sin IA disponible no se sanciona a nadie: el staff recibe la sospecha para
  revisarla a mano.

## Restricciones generales

- Quien tiene un mute de texto activo no puede usar TARS salvo `/ayuda` y `/reset`.
- Consultas de texto y `/usuarios`: 6 por usuario y 30 por servidor cada minuto.
- En servidores, TARS no publica una respuesta de IA que repita una amenaza, un insulto, contenido
  prohibido o enlaces peligrosos presentes en la petición; lo registra en el canal de moderación.
- La IA solo redacta texto: ninguna acción se ejecuta porque la IA la anuncie.
