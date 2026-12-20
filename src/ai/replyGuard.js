const { scanText } = require('../moderation/autoModFilter');

// La moderación automática ignora los mensajes de bots. Para que nadie la esquive pidiéndole a TARS
// que repita algo, una respuesta pública no puede llevar enlaces peligrosos ni repetir una señal
// (amenaza, insulto o contenido prohibido) que ya venía en la petición. Comparar con la petición
// evita bloquear respuestas normales que solo contienen por azar una palabra de la lista.
function echoedViolation(request, response) {
  const output = scanText(response);
  if (output.certainContent) return 'contenido';
  const input = scanText(request).signals;
  return [...output.signals].find(rule => input.has(rule)) || null;
}

module.exports = { echoedViolation };
