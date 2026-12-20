// Hora y fecha calculadas en código: Chile (America/Santiago) por defecto y cualquier lugar reconocido.
// Fechas en formato chileno DD-MM-YYYY. Las preguntas simples se responden sin IA; en la conversación,
// la IA recibe la hora solo cuando el mensaje habla de horas, fechas o días.
const CHILE = { name: 'Chile', zone: 'America/Santiago' };
// alias normalizados (sin tildes) | zona IANA | nombre. Países con varias zonas: capital o ciudad principal.
const PLACES = `
chile,santiago,santiago de chile|America/Santiago|Chile
punta arenas,magallanes|America/Punta_Arenas|Punta Arenas
isla de pascua,rapa nui|Pacific/Easter|Isla de Pascua
argentina,buenos aires|America/Argentina/Buenos_Aires|Argentina
brasil,brazil,brasilia,sao paulo,rio de janeiro|America/Sao_Paulo|Brasil (Brasilia)
peru,lima|America/Lima|Perú
colombia,bogota|America/Bogota|Colombia
ecuador,quito,guayaquil|America/Guayaquil|Ecuador
venezuela,caracas|America/Caracas|Venezuela
bolivia,la paz|America/La_Paz|Bolivia
paraguay,asuncion|America/Asuncion|Paraguay
uruguay,montevideo|America/Montevideo|Uruguay
mexico,ciudad de mexico,mexico city,cdmx,mexico df,guadalajara,monterrey|America/Mexico_City|México (Ciudad de México)
cuba,la habana,habana|America/Havana|Cuba
republica dominicana,santo domingo|America/Santo_Domingo|República Dominicana
puerto rico|America/Puerto_Rico|Puerto Rico
costa rica|America/Costa_Rica|Costa Rica
panama|America/Panama|Panamá
guatemala|America/Guatemala|Guatemala
el salvador|America/El_Salvador|El Salvador
honduras|America/Tegucigalpa|Honduras
nicaragua|America/Managua|Nicaragua
estados unidos,eeuu,ee uu,usa,eua|America/New_York|Estados Unidos (Nueva York)
estados unidos,eeuu,ee uu,usa,eua|America/Los_Angeles|Estados Unidos (Los Ángeles)
nueva york,new york,miami,washington,florida,boston|America/New_York|Nueva York
chicago,texas,houston,dallas|America/Chicago|Chicago
denver|America/Denver|Denver
los angeles,california,san francisco,las vegas,seattle|America/Los_Angeles|Los Ángeles
hawai,hawaii,honolulu|Pacific/Honolulu|Hawái
alaska|America/Anchorage|Alaska
canada,toronto,ottawa,montreal|America/Toronto|Canadá (Toronto)
vancouver|America/Vancouver|Vancouver
espana,madrid,barcelona|Europe/Madrid|España
canarias,islas canarias|Atlantic/Canary|Canarias
reino unido,inglaterra,londres,london,uk,escocia|Europe/London|Reino Unido
irlanda,dublin|Europe/Dublin|Irlanda
portugal,lisboa,lisbon|Europe/Lisbon|Portugal
francia,paris|Europe/Paris|Francia
alemania,berlin|Europe/Berlin|Alemania
italia,roma,rome|Europe/Rome|Italia
paises bajos,holanda,amsterdam|Europe/Amsterdam|Países Bajos
belgica,bruselas,brussels|Europe/Brussels|Bélgica
suiza,zurich,ginebra|Europe/Zurich|Suiza
austria,viena,vienna|Europe/Vienna|Austria
suecia,estocolmo,stockholm|Europe/Stockholm|Suecia
noruega,oslo|Europe/Oslo|Noruega
dinamarca,copenhague,copenhagen|Europe/Copenhagen|Dinamarca
finlandia,helsinki|Europe/Helsinki|Finlandia
polonia,varsovia,warsaw|Europe/Warsaw|Polonia
grecia,atenas,athens|Europe/Athens|Grecia
ucrania,kiev,kyiv|Europe/Kyiv|Ucrania
rusia,moscu,moscow|Europe/Moscow|Rusia (Moscú)
turquia,estambul,istanbul|Europe/Istanbul|Turquía
israel,jerusalen,jerusalem,tel aviv|Asia/Jerusalem|Israel
arabia saudita,arabia saudi,riad,riyadh|Asia/Riyadh|Arabia Saudita
emiratos,emiratos arabes,dubai,abu dabi|Asia/Dubai|Emiratos Árabes (Dubái)
iran,teheran,tehran|Asia/Tehran|Irán
india,nueva delhi,delhi,bombay,mumbai|Asia/Kolkata|India
pakistan|Asia/Karachi|Pakistán
nepal,katmandu,kathmandu|Asia/Kathmandu|Nepal
china,pekin,beijing,shanghai|Asia/Shanghai|China
hong kong|Asia/Hong_Kong|Hong Kong
taiwan,taipei|Asia/Taipei|Taiwán
corea,corea del sur,seul,seoul|Asia/Seoul|Corea del Sur
japon,japan,tokio,tokyo,osaka,kioto|Asia/Tokyo|Japón (Tokio)
filipinas,manila|Asia/Manila|Filipinas
indonesia,yakarta,jakarta|Asia/Jakarta|Indonesia (Yakarta)
tailandia,bangkok|Asia/Bangkok|Tailandia
vietnam|Asia/Ho_Chi_Minh|Vietnam
singapur,singapore|Asia/Singapore|Singapur
malasia,kuala lumpur|Asia/Kuala_Lumpur|Malasia
australia,sidney,sydney,canberra,melbourne|Australia/Sydney|Australia (Sídney)
perth|Australia/Perth|Perth
nueva zelanda,auckland|Pacific/Auckland|Nueva Zelanda
egipto,el cairo,cairo|Africa/Cairo|Egipto
sudafrica,johannesburgo|Africa/Johannesburg|Sudáfrica
nigeria,lagos|Africa/Lagos|Nigeria
marruecos,casablanca|Africa/Casablanca|Marruecos
kenia,nairobi|Africa/Nairobi|Kenia
utc,gmt|UTC|UTC`;

const normalize = text => String(text ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
  .replace(/[^a-z0-9+ ]+/g, ' ').replace(/\s+/g, ' ').trim();

let aliases;
// alias → lugares (Estados Unidos tiene dos), del alias más largo al más corto.
function placeIndex() {
  if (aliases) return aliases;
  const map = new Map();
  const add = (alias, place) => map.set(alias, [...(map.get(alias) || []), place]);
  for (const line of PLACES.trim().split('\n')) {
    const [names, zone, name] = line.split('|');
    for (const alias of names.split(',')) add(alias, { zone, name });
  }
  // Cualquier otra ciudad de la base de zonas horarias (en inglés): «kathmandu», «reykjavik»…
  for (const zone of Intl.supportedValuesOf('timeZone')) {
    if (zone.startsWith('Etc/')) continue;
    const name = zone.split('/').at(-1).replace(/_/g, ' ');
    const alias = normalize(name);
    if (alias.length > 3 && !map.has(alias)) add(alias, { zone, name });
  }
  aliases = [...map].sort((a, b) => b[0].length - a[0].length);
  return aliases;
}

// Lugares nombrados en el texto, en el orden en que aparecen y sin repetir zona (máximo 4).
function matchPlaces(text) {
  let rest = ` ${normalize(text)} `;
  const found = [];
  for (const [alias, places] of placeIndex()) {
    const position = rest.indexOf(` ${alias} `);
    if (position < 0) continue;
    rest = rest.slice(0, position) + ' ' + '_'.repeat(alias.length) + ' ' + rest.slice(position + alias.length + 2);
    for (const place of places) found.push({ ...place, position });
  }
  const places = found.sort((a, b) => a.position - b.position)
    .filter((place, i, all) => all.findIndex(other => other.zone === place.zone) === i)
    .slice(0, 4).map(({ zone, name }) => ({ zone, name }));
  // Lo que no es lugar ni conector: si queda algo, la pregunta no es solo de hora.
  const leftover = rest.replace(/_+/g, ' ').split(' ').filter(word => word && !CONNECTORS.has(word));
  return { places, leftover };
}
const CONNECTORS = new Set(['y', 'e', 'o', 'en', 'de', 'del', 'la', 'el', 'los', 'las', 'and', 'or', 'in', 'ahora', 'alla', 'aca', 'ahi', 'hoy']);
const findPlaces = text => matchPlaces(text).places;

const formats = new Map();
function parts(date, zone) {
  if (!formats.has(zone)) formats.set(zone, new Intl.DateTimeFormat('es-CL', { timeZone: zone, weekday: 'long', day: '2-digit',
    month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'shortOffset' }));
  const p = Object.fromEntries(formats.get(zone).formatToParts(date).map(part => [part.type, part.value]));
  const offset = /^GMT(?:[+-]0)?$/.test(p.timeZoneName) ? 'UTC' : p.timeZoneName.replace('GMT', 'UTC').replace('-', '−');
  return { weekday: p.weekday, date: `${p.day}-${p.month}-${p.year}`, time: `${p.hour}:${p.minute}`, hour: Number(p.hour), offset };
}
const at = t => `${t.hour === 1 ? 'es la' : 'son las'} ${t.time}`;

// Contexto para la IA: solo cuando el mensaje habla de tiempo (o nombra un lugar junto a una hora).
const TIME_TOPIC = /\b(horas?|horarios?|reloj|fechas?|dias?|hoy|manana|ayer|anoche|semanas?|mes|meses|ano|anos|faltan?|zona horaria|time|date|today|tomorrow)\b/;
function timeContext(text, now = Date.now()) {
  if (!TIME_TOPIC.test(normalize(text))) return '';
  const date = new Date(now);
  const chile = parts(date, CHILE.zone);
  const lines = [`Fecha y hora actuales (calculadas por TARS; úsalas solo si la pregunta lo requiere, en formato DD-MM-YYYY y con la hora de Chile salvo que pregunten por otro lugar): Chile ${chile.weekday} ${chile.date}, ${chile.time} (${chile.offset}); UTC ${date.toISOString().slice(0, 16).replace('T', ' ')}.`];
  for (const place of findPlaces(text).filter(place => place.zone !== CHILE.zone)) {
    const t = parts(date, place.zone);
    lines.push(`${place.name}: ${t.weekday} ${t.date}, ${t.time} (${t.offset}).`);
  }
  return lines.join('\n');
}

// Preguntas que son solo de hora o fecha: «qué hora es», «qué hora es en Tokio», «qué fecha es hoy».
const FILLER = /^(?:(?:hola|oye|ey|hey|buenas|buenos dias|buenas tardes|buenas noches|tars|amigo|bro|porfa|por favor|disculpa|una pregunta|y)\s+)+|(?:\s+(?:por favor|porfa|pls|plis|gracias|tars))+$/g;
const ASK = '(?:(?:me )?(?:dices|dime|sabes|tienes|puedes decirme|podrias decirme|me puedes decir|me podrias decir) )?';
const WHEN = '(?: (?:ahora mismo|ahora|ahorita|actualmente|exactamente|en este momento|alla|ahi|aca|aqui|hoy))*';
const WHERE = '(?: (?:en|de|in) (.+))?';
const TIME_ONLY = new RegExp(`^${ASK}(?:(?:que|q|k) horas? (?:es|son|seria|sera|tienen|tenemos|hay|marca)|(?:la )?hora(?: actual| exacta| local)?|what time is it|what s the time|what is the time)${WHEN}${WHERE}$`);
const TIME_FIRST = /^(?:en|de) (.+?) (?:que|q|k) horas? (?:es|son)(?: ahora| ahorita)?$/;
const DATE_ONLY = new RegExp(`^${ASK}(?:(?:que|q) (?:fecha|dia) es|(?:en |a )?(?:que|q) (?:fecha|dia) estamos|(?:que|q) dia (?:tenemos|es hoy)|(?:la )?fecha(?: de hoy| actual)?|hoy que (?:fecha|dia) es|(?:en )?(?:que|q) ano estamos|what s the date|what is the date|what day is it|what day is today)${WHEN}${WHERE}$`);
const BOTH = new RegExp(`^${ASK}(?:(?:que|q) (?:fecha y hora|hora y fecha|dia y hora) (?:es|son)|(?:la )?(?:fecha y hora|hora y fecha))${WHEN}${WHERE}$`);

function timeReply(text, now = Date.now()) {
  const q = normalize(text).replace(FILLER, '').trim();
  let kind, where;
  let match = q.match(BOTH);
  if (match) [kind, where] = ['ambas', match[1]];
  else if ((match = q.match(TIME_ONLY) || q.match(TIME_FIRST))) [kind, where] = ['hora', match[1]];
  else if ((match = q.match(DATE_ONLY))) [kind, where] = ['fecha', match[1]];
  else return null;
  const date = new Date(now);
  const { places, leftover } = where ? matchPlaces(where) : { places: [], leftover: [] };
  // «Qué hora es en Tokio y cuántos días faltan…»: hay otra pregunta; mejor que responda la IA.
  if (leftover.length && (places.length || leftover.length > 3)) return null;
  const describe = (place, withOffset) => {
    const t = parts(date, place.zone);
    const offset = withOffset ? `, ${t.offset}` : '';
    if (kind === 'hora') return `En ${place.name} ${at(t)} (${t.weekday} ${t.date}${offset}).`;
    if (kind === 'fecha') return `En ${place.name} es ${t.weekday} ${t.date}${withOffset ? ` (${t.offset})` : ''}.`;
    return `En ${place.name} es ${t.weekday} ${t.date} y ${at(t)}${withOffset ? ` (${t.offset})` : ''}.`;
  };
  const others = places.filter(place => place.zone !== CHILE.zone);
  if (!others.length) {
    const unknown = where && !places.length ? `No reconozco «${String(where).slice(0, 40)}» como lugar; prueba con una ciudad o un país. ` : '';
    if (kind === 'fecha' && !unknown) return `Hoy es ${parts(date, CHILE.zone).weekday} ${parts(date, CHILE.zone).date} en Chile.`;
    return unknown + describe(CHILE, false);
  }
  return [...others.map(place => describe(place, true)), describe(CHILE, false)].join('\n');
}

module.exports = { timeReply, timeContext, findPlaces };
