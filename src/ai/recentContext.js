const { BoundedMap } = require('../storage/boundedMap');
// Últimos 15 mensajes humanos por canal (hasta 500 caracteres cada uno), solo en memoria.
function createRecentContext() {
  const channels = new BoundedMap(200);
  return {
    add(channelId, userId, text, messageId) {
      channels.set(channelId, [...(channels.get(channelId) || []), { userId, messageId, text: text.slice(0, 500) }].slice(-15));
    },
    // excludeMessageId omite el mensaje que originó la consulta: la IA ya lo recibe como pregunta.
    get(channelId, { excludeMessageId } = {}) {
      return (channels.get(channelId) || []).filter(row => !excludeMessageId || row.messageId !== excludeMessageId).map(row => row.text);
    },
    delete(channelId) { channels.delete(channelId); },
    clearUser(userId) {
      for (const [id, rows] of [...channels]) channels.set(id, rows.filter(row => row.userId !== userId));
    },
  };
}
module.exports = { createRecentContext };
