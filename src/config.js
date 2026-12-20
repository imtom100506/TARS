// Configuración del entorno en un solo lugar. Cada función recibe env (por defecto process.env) y lo lee
// al llamarse, no al importar, para que pruebas y scripts puedan inyectar valores. Ver docs/CONFIGURATION.md.
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

// Archivo local de estado. Solo se usa sin canal de estado: TARS_DATA_DIR o <proyecto>/data.
const dataPath = (file, env = process.env) => path.join(env.TARS_DATA_DIR || path.join(ROOT, 'data'), file);

// Canal privado cuyos adjuntos guardan mutes, actividad, presupuestos y moderación automática.
const stateChannelId = (env = process.env) => env.TARS_STATE_CHANNEL_ID || env.LOG_CHANNEL_ID;

// Respuestas de IA por minuto del chat: entero de 1 a 60; 6 por defecto.
function llmRequestsPerMinute(env = process.env) {
  const value = Number(env.TARS_LLM_REQUESTS_PER_MINUTE);
  return Number.isInteger(value) && value > 0 && value <= 60 ? value : 6;
}

// Tokens diarios de la moderación automática: 90 000 por defecto.
function automodDailyTokens(env = process.env) {
  const value = Number(env.TARS_AUTOMOD_DAILY_TOKENS);
  return value > 0 ? value : 90000;
}

// Canales de logs y de estado de un servidor: la moderación automática no los revisa.
// TARS_LOG_CHANNELS se interpreta una vez; un JSON inválido se ignora como antes.
function logChannelResolver(env = process.env) {
  let mapped = {};
  try { mapped = JSON.parse(env.TARS_LOG_CHANNELS || '{}') || {}; } catch { mapped = {}; }
  return guildId => [env.LOG_CHANNEL_ID, env.TARS_STATE_CHANNEL_ID, mapped[guildId]].filter(Boolean);
}

module.exports = { ROOT, dataPath, stateChannelId, llmRequestsPerMinute, automodDailyTokens, logChannelResolver };
