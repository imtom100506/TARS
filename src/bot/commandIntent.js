const { auditRequested } = require('../activity/serverAudit');
const { parseModeration } = require('../moderation/moderation');
const { isContentQuestion } = require('./channelKnowledge');

// Orden de desconectar de voz: solo al inicio del mensaje.
const KICK_COMMAND = /^(?:tars[, ]+)?(?:por favor[, ]+)?(kick|expulsa|saca|bota|desconecta)\b/i;

// Una orden con mención («expulsa a @x que molesta») se ejecuta aunque use palabras de auditoría;
// sin mención, la frase sigue tratándose como consulta, como antes.
function isAuditQuery(text) {
  const value = String(text ?? '').trim();
  if (isContentQuestion(value) || !auditRequested(value)) return false;
  return !((KICK_COMMAND.test(value) || parseModeration(value)) && /<@!?\d+>/.test(value));
}

module.exports = { KICK_COMMAND, isAuditQuery };
