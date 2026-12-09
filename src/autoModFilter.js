// Filtro local, instantáneo y sin IA. Marca sospechas; la IA confirma con contexto
// salvo en las señales inequívocas (invitaciones, dominios +18 y phishing).

const normalize = text => String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[013457@$]/g, c => ({ 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's' })[c])
  .replace(/(.)\1{2,}/g, '$1$1');

const INVITE = /(?:https?:\/\/)?(?:www\.)?(?:discord(?:app)?\.com\/invite|discord\.gg|discord\.me|dsc\.gg)\/([a-z0-9-]{2,32})/gi;
function inviteCodes(text) {
  return [...String(text || '').matchAll(INVITE)].map(match => match[1]);
}

const URL_PATTERN = /\bhttps?:\/\/([^\s/<>]+)[^\s<>]*/gi;
function linkHosts(text) {
  return [...String(text || '').matchAll(URL_PATTERN)].map(match => match[1].toLowerCase().replace(/^www\./, '').replace(/:\d+$/, ''));
}

const NSFW_HOSTS = /(?:^|\.)(?:pornhub|xvideos|xnxx|xhamster|redtube|youporn|onlyfans|fansly|rule34|e-hentai|nhentai|hentaihaven|chaturbate|stripchat|brazzers|spankbang|eporner|motherless)\.[a-z.]+$/;
const SHORTENERS = /^(?:bit\.ly|tinyurl\.com|cutt\.ly|is\.gd|goo\.gl|shorturl\.at|rb\.gy|t\.ly|ow\.ly|tiny\.cc|rebrand\.ly|bl\.ink|grabify\.link|iplogger\.(?:org|com|ru)|2no\.co|yip\.su|ps3cfw\.com)$/;
const OFFICIAL = /(?:^|\.)(?:discord\.com|discord\.gg|discordapp\.com|discordapp\.net|discord\.media|discord\.gift|discord\.new|discord\.dev|discordstatus\.com|discordmerch\.com|dis\.gd|steamcommunity\.com|steampowered\.com)$/;
// Documentación conocida de librerías para bots: no es de Discord, pero es legítima.
const TRUSTED = /^(?:discord\.js\.org|discordjs\.guide|discordjs\.dev|discordpy\.readthedocs\.io)$/;
// Imitaciones típicas de Discord/Steam para robar cuentas ("dlscord", "discorcl", "steamcomminuty"...).
const LOOKALIKE = /(?:d[il1|]s+c[o0]r+[cdl]|d[il1]sc[o0]rd-?(?:gift|nitro|app)|discrod|disocrd|steam?c[o0]m+[uiy]n[il1]t[yi]|stearn|steamcommunlty|nitro-?(?:gift|free|drop))/;
// Un dominio oficial con otro sufijo ("discord.com.ru") es inequívoco.
const DISGUISED_OFFICIAL = /(?:^|\.)discord(?:app)?\.(?:com|gg|net|gift|media)\./;
const IP_HOST = /^\d{1,3}(?:\.\d{1,3}){3}$/;
// "discord" bien escrito en un dominio desconocido (wikis, herramientas) no prueba una estafa: se revisa con IA.
// Sí son inequívocos las faltas de ortografía y los señuelos de regalo ("discord-nitro", "discordgift").
const certainLookalike = host => DISGUISED_OFFICIAL.test(host) || LOOKALIKE.test(host.replace(/discord(?!-?(?:gift|nitro|app))/g, '·'));

const PHISHING_TEXT = /\b(?:nitro (?:gratis|free|regalo)|free nitro|steam (?:gift|regalo)|gana (?:robux|skins|nitro)|robux gratis|skins gratis)\b/;
const NSFW_TEXT = /\b(?:porno?|pornografia|xxx|nudes?|packs? (?:hot|xxx|\+18)|hentai|cp|pedo(?:filo|filia)?|zoofilia|onlyfans|desnud[oa]s?)\b/;
const ILLEGAL_TEXT = /\b(?:vendo (?:droga|coca|marihuana|armas?|cuentas robadas)|tarjetas clonadas|carding|doxx?(?:eo|ear)?|swat(?:ting|eo))\b/;

const THREAT_TEXT = new RegExp('\\b(?:' + [
  'te (?:voy|vamos) a (?:matar|mata|pegar|reventar|cagar a palos|sacar la cresta|apunalar|acuchillar|disparar|quemar|buscar|violar|romper|partir)',
  'te (?:mato|reviento|apunalo|rompo|parto|quemo|violo|disparo)',
  'los? (?:voy|vamos) a (?:matar|buscar|pegar|reventar)',
  'se donde vives?', 'se donde (?:estudias|trabajas)', 'tu direccion', 'te encuentro', 'ojala te mueras', 'muerete',
  'matate', 'suicidate', 'kys', 'kill yourself', 'i will kill you', 'te voy a doxx?ear', 'voy a filtrar tus? (?:fotos|datos)',
  'un balazo', 'te pego un tiro', 'cuidate cuando salgas', 'vas a ver lo que te pasa',
].join('|') + ')\\b');

// Lista amplia a propósito: solo dispara la revisión; la IA distingue la broma del ataque.
const TOXIC_TEXT = new RegExp('\\b(?:' + [
  'hijo de (?:puta|perra)', 'hdp', 'conchetumadre', 'conchetumare', 'ctm', 'csm', 'conchesumadre', 'chucha tu madre', 'tu madre',
  'maricon', 'maraco', 'fleto', 'puto', 'puta', 'perra', 'zorra', 'culiao', 'culiado', 'aweonao', 'ahueonao', 'saco wea', 'sacowea',
  'imbecil', 'idiota', 'estupido', 'retrasado', 'retrasada', 'mongolico', 'mongolica', 'subnormal', 'autista de mierda', 'mogolico',
  'negro de mierda', 'indio de mierda', 'sudaca', 'veneco', 'peruano culiao', 'boliviano de mierda', 'judio de mierda', 'nazi',
  'gordo asqueroso', 'gorda asquerosa', 'nadie te quiere', 'das asco', 'eres basura', 'basura humana', 'callate', 'cierra el hocico',
  'de mierda', 'nigga', 'nigger', 'faggot', 'retard',
].join('|') + ')\\b');

function scanText(content) {
  const text = normalize(content);
  const hosts = linkHosts(content);
  const signals = new Set();
  if (THREAT_TEXT.test(text)) signals.add('amenaza');
  if (TOXIC_TEXT.test(text)) signals.add('respeto');
  if (NSFW_TEXT.test(text) || ILLEGAL_TEXT.test(text)) signals.add('contenido');
  let certainContent = false;
  for (const host of hosts) {
    if (NSFW_HOSTS.test(host)) { signals.add('contenido'); certainContent = true; }
    else if (OFFICIAL.test(host) || TRUSTED.test(host)) continue;
    else if (certainLookalike(host)) { signals.add('contenido'); certainContent = true; }
    // Dudosos (acortadores, IPs, "discord" en un dominio desconocido): la IA decide con el contexto.
    else if (SHORTENERS.test(host) || IP_HOST.test(host) || host.includes('discord')) signals.add('contenido');
  }
  if (hosts.length && PHISHING_TEXT.test(text)) { signals.add('contenido'); certainContent = true; }
  return { signals, certainContent };
}

function scanAttachments(attachments = []) {
  // Discord marca automáticamente algunos adjuntos; ejecutables nunca tienen sentido en un chat.
  return attachments.some(file => /\.(?:exe|scr|bat|cmd|msi|vbs|ps1|jar|apk)$/i.test(file.name || '')) ? 'contenido' : null;
}

function createSpamTracker({ now = Date.now, floodCount = 6, floodWindowMs = 8000, repeatCount = 3, repeatWindowMs = 60000 } = {}) {
  const users = new Map();
  function prune(time) {
    for (const [key, list] of users) {
      const kept = list.filter(entry => time - entry.time < repeatWindowMs);
      if (kept.length) users.set(key, kept); else users.delete(key);
    }
  }
  let lastPrune = 0;
  return function check({ guildId, userId, channelId, content, mentions = 0 }) {
    const time = now();
    if (time - lastPrune > 60000) { prune(time); lastPrune = time; }
    const key = `${guildId}:${userId}`;
    const text = normalize(content).replace(/\s+/g, ' ').trim();
    const list = (users.get(key) || []).filter(entry => time - entry.time < repeatWindowMs);
    list.push({ time, channelId, text });
    users.set(key, list.slice(-30));
    if (mentions >= 5) return 'menciones masivas';
    if (list.filter(entry => entry.channelId === channelId && time - entry.time < floodWindowMs).length >= floodCount) return 'flood';
    if (text.length >= 4 && list.filter(entry => entry.text === text).length >= repeatCount) return 'mensajes repetidos';
    return null;
  };
}

module.exports = { normalize, inviteCodes, linkHosts, scanText, scanAttachments, createSpamTracker };
