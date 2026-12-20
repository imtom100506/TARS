// Páginas públicas de Condiciones del Servicio y Política de Privacidad que Discord exige para verificar la app.
// Si cambia lo que TARS guarda o a quién envía datos, actualiza también la política.
const UPDATED = '8 de diciembre de 2026';

const STYLE = `body{margin:0;background:#1e1f22;color:#dbdee1;font:16px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:760px;margin:0 auto;padding:40px 20px 64px}h1{color:#fff;font-size:1.9rem;margin:0 0 4px}
h2{color:#fff;font-size:1.2rem;margin:32px 0 8px}p,li{margin:6px 0}ul{padding-left:22px}a{color:#00a8fc}
.meta{color:#949ba4;margin:0 0 24px}nav{margin-bottom:28px}nav a{margin-right:16px}strong{color:#f2f3f5}`;

const page = (title, body) => `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · TARS</title><style>${STYLE}</style></head>
<body><main><nav><a href="/terminos">Condiciones del Servicio</a><a href="/privacidad">Política de Privacidad</a></nav>
<h1>${title}</h1><p class="meta">TARS · bot de Discord · Última actualización: ${UPDATED}</p>
${body}
</main></body></html>`;

const CONTACT = `Para cualquier consulta o solicitud, contacta al staff del servidor de Discord donde está TARS
o al propietario de la aplicación TARS a través de Discord.`;

const TERMS = page('Condiciones del Servicio', `
<p>Estas condiciones regulan el uso de <strong>TARS</strong>, una aplicación (bot) de Discord con asistente de IA,
resúmenes, estadísticas de actividad y moderación para comunidades. Al añadir TARS a un servidor o interactuar con él,
aceptas estas condiciones y la <a href="/privacidad">Política de Privacidad</a>. Si no estás de acuerdo, no uses TARS.</p>

<h2>1. El servicio</h2>
<p>TARS es un proyecto independiente y gratuito. No está afiliado, patrocinado ni respaldado por Discord Inc.
Sus funciones pueden cambiar, limitarse o retirarse en cualquier momento.</p>

<h2>2. Requisitos</h2>
<p>Debes cumplir las <a href="https://discord.com/terms">Condiciones del Servicio de Discord</a>, sus
<a href="https://discord.com/guidelines">Directrices de la Comunidad</a> y la edad mínima exigida por Discord en tu país.
Los administradores que añaden TARS a un servidor son responsables de configurarlo e informar a sus miembros.</p>

<h2>3. Uso aceptable</h2>
<p>No puedes usar TARS para:</p>
<ul>
<li>acosar, amenazar, discriminar o perjudicar a otras personas;</li>
<li>generar o difundir contenido ilegal, sexual explícito, engañoso o que infrinja derechos de terceros;</li>
<li>eludir sus límites de uso, saturarlo con solicitudes o intentar acceder a datos o funciones sin autorización;</li>
<li>manipular sus instrucciones para que actúe contra las reglas del servidor o de Discord.</li>
</ul>

<h2>4. Contenido generado por IA</h2>
<p>Las respuestas y resúmenes se generan automáticamente con modelos de IA de terceros y pueden ser incorrectos,
incompletos o inapropiados. No constituyen asesoramiento profesional (médico, legal, financiero ni de otro tipo).
Verifica la información importante antes de usarla.</p>

<h2>5. Moderación</h2>
<p>TARS puede analizar los mensajes de los canales para aplicar las reglas del servidor, emitir advertencias, avisar al
staff y aplicar sanciones automáticas, como silenciar temporalmente a quien profiera amenazas. La detección automática
puede equivocarse. El staff de cada servidor es responsable de revisar esas decisiones y de las sanciones que aplica
con los comandos de TARS.</p>

<h2>6. Disponibilidad</h2>
<p>TARS se ofrece «tal cual» y «según disponibilidad», sin garantías de ningún tipo. Funciona en planes gratuitos de
alojamiento y de proveedores de IA, por lo que puede tener interrupciones, límites de uso o pérdida de datos.</p>

<h2>7. Limitación de responsabilidad</h2>
<p>En la medida permitida por la ley, el desarrollador de TARS no es responsable de daños directos o indirectos derivados
del uso o la imposibilidad de usar TARS, de sus respuestas o de las acciones de moderación realizadas con él.</p>

<h2>8. Suspensión</h2>
<p>Se puede limitar o retirar el acceso a TARS a cualquier usuario o servidor que incumpla estas condiciones.
Puedes dejar de usarlo en cualquier momento; los administradores pueden expulsarlo de su servidor.</p>

<h2>9. Cambios</h2>
<p>Estas condiciones pueden actualizarse. La fecha de la última actualización figura arriba; seguir usando TARS después
de un cambio implica aceptar la nueva versión.</p>

<h2>10. Contacto</h2>
<p>${CONTACT}</p>
`);

const PRIVACY = page('Política de Privacidad', `
<p>Esta política explica qué datos trata <strong>TARS</strong>, la aplicación (bot) de Discord, para qué los usa, dónde se
guardan y durante cuánto tiempo. TARS no vende datos, no los usa para publicidad y no crea perfiles fuera de las
funciones descritas aquí.</p>

<h2>1. Datos que TARS trata</h2>
<ul>
<li><strong>Mensajes dirigidos a TARS</strong> (<code>!tars</code>, <code>/tars</code> y demás comandos) y sus respuestas,
junto con tu ID y nombre de usuario de Discord, para poder contestarte.</li>
<li><strong>Memoria conversacional</strong>: los últimos turnos de tu conversación con TARS, separados por servidor, canal y
usuario. Se guarda solo en la memoria del proceso: se pierde al reiniciar y puedes borrarla con <code>/reset</code>.</li>
<li><strong>Contexto reciente del canal</strong>: los últimos 15 mensajes de cada canal donde está TARS (con el nombre del
autor), recortados a 500 caracteres y guardados solo en memoria. Se envían a la IA como contexto únicamente si quien pregunta
puede leer el historial de ese canal.</li>
<li><strong>Mensajes que pides resumir o consultar</strong>: cuando lo solicitas, TARS lee mensajes de un canal o foro
(incluidos títulos y embeds) para generar el resumen. Ese contenido no se guarda en la memoria conversacional.</li>
<li><strong>Moderación automática</strong>: TARS analiza los mensajes de los canales del servidor para detectar infracciones
de sus reglas. Para revisarlos puede enviar fragmentos de conversación (texto, nombre e ID del autor, IDs de mensajes y
nombres de adjuntos) al proveedor de IA.</li>
<li><strong>Estadísticas de actividad</strong>: IDs de usuario, conexiones y minutos en canales de voz, número de mensajes y
adjuntos, e ingresos y salidas del servidor. No incluye el contenido de los mensajes. TARS no entra en los canales de
voz ni graba audio.</li>
<li><strong>Miembros y presencia</strong>: cuántas personas están conectadas o desconectadas cuando alguien lo pregunta.
Se reutiliza durante 60 segundos y no se guarda.</li>
<li><strong>Registro de auditoría de Discord</strong>: se consulta cuando alguien con permiso lo pregunta (baneos,
expulsiones, silencios, movimientos).</li>
<li><strong>Datos de moderación</strong>: advertencias (ID de usuario, motivo y fecha), alertas de amenaza, silencios de
texto activos y el registro de acciones del staff y de TARS.</li>
</ul>
<p>Los mensajes privados (MD) a TARS se usan solo para responder y nunca se registran en canales de logs.</p>

<h2>2. Para qué se usan</h2>
<p>Exclusivamente para prestar las funciones de TARS: responder, resumir, mostrar estadísticas del servidor, moderar según
las reglas del servidor, dejar un registro de auditoría para su administración y evitar abusos mediante límites de uso.</p>

<h2>3. Registros visibles para la administración del servidor</h2>
<p>Cada mensaje dirigido a TARS en un servidor y su respuesta literal se registran en un canal privado de administración de
ese servidor, como registro de lo que hace TARS. Las alertas y acciones de moderación se publican en el canal de moderación
del staff, con enlaces a los mensajes implicados. Los MD nunca se registran.</p>

<h2>4. Dónde se guardan y cuánto tiempo</h2>
<ul>
<li>Los datos persistentes se guardan como archivos adjuntos en un canal privado del propio servidor de Discord o, si no hay
canal configurado, en el disco del servicio de alojamiento.</li>
<li>Memoria conversacional y contexto reciente: solo en memoria, hasta que se reinicia el proceso o usas <code>/reset</code>.</li>
<li>Contadores de actividad diarios y por hora: 365 días por defecto.</li>
<li>Eventos de voz y entradas de auditoría guardadas: 45 días.</li>
<li>Advertencias: 7 días. Alertas de amenaza: hasta resolverse y un día más.</li>
<li>Silencios de texto: hasta que vencen o se retiran.</li>
<li>Los mensajes de los canales de logs y de moderación permanecen en Discord hasta que la administración del servidor los
borra.</li>
</ul>

<h2>5. Con quién se comparten</h2>
<ul>
<li><strong>Discord</strong>, plataforma en la que funciona TARS.</li>
<li><strong>Groq</strong> (proveedor principal de IA) y, como respaldo opcional, <strong>Cloudflare Workers AI</strong>: reciben
el texto necesario para generar respuestas, resúmenes y revisiones de moderación.</li>
<li><strong>Render</strong>, servicio de alojamiento donde se ejecuta TARS.</li>
</ul>
<p>Cada proveedor trata los datos según su propia política de privacidad. TARS no comparte datos con nadie más, salvo que lo
exija la ley.</p>

<h2>6. Tus opciones</h2>
<ul>
<li>Usa <code>/reset</code> para borrar tu memoria conversacional con TARS.</li>
<li>Puedes no interactuar con TARS. La moderación y las estadísticas se aplican en los servidores que lo han añadido; si no
estás de acuerdo, habla con su administración.</li>
<li>Puedes pedir el acceso o la eliminación de tus datos guardados escribiendo por los medios de contacto indicados abajo.</li>
</ul>

<h2>7. Seguridad</h2>
<p>Los registros se envían solo a canales privados de administración, los comandos sensibles exigen permisos de Discord y las
credenciales se guardan como secretos del alojamiento. Ningún sistema es completamente seguro.</p>

<h2>8. Menores</h2>
<p>TARS no está dirigido a personas por debajo de la edad mínima que exige Discord y no recopila datos sabiendo que pertenecen
a ellas.</p>

<h2>9. Cambios</h2>
<p>Esta política puede actualizarse cuando cambien las funciones de TARS. La fecha de la última actualización figura arriba.
Consulta también las <a href="/terminos">Condiciones del Servicio</a>.</p>

<h2>10. Contacto</h2>
<p>${CONTACT}</p>
`);

const PAGES = { '/terminos': TERMS, '/terms': TERMS, '/privacidad': PRIVACY, '/privacy': PRIVACY };

module.exports = { legalPage: route => PAGES[route] || null };
