const test = require('node:test');
const assert = require('node:assert/strict');
const { timeReply, timeContext, findPlaces } = require('../src/bot/timeReply');

// 20-12-2026 03:35 UTC: Chile en horario de verano (UTC−3); Nueva York ya en el día anterior.
const NOW = Date.parse('2026-12-20T03:35:00Z');

test('plain time and date questions use Chile and Chilean DD-MM-YYYY dates', () => {
  assert.equal(timeReply('qué hora es', NOW), 'En Chile son las 00:35 (domingo 20-12-2026).');
  assert.equal(timeReply('Hola TARS, ¿qué horas son?', NOW), 'En Chile son las 00:35 (domingo 20-12-2026).');
  assert.equal(timeReply('qué fecha es hoy', NOW), 'Hoy es domingo 20-12-2026 en Chile.');
  assert.equal(timeReply('fecha y hora', NOW), 'En Chile es domingo 20-12-2026 y son las 00:35.');
  assert.equal(timeReply('qué hora es', Date.parse('2026-12-20T04:05:00Z')), 'En Chile es la 01:05 (domingo 20-12-2026).');
  // Invierno: Chile pasa a UTC−4.
  assert.equal(timeReply('qué hora es', Date.parse('2026-07-15T15:00:00Z')), 'En Chile son las 11:00 (miércoles 15-07-2026).');
});

test('other places get their own time and date, with Chile as reference', () => {
  assert.equal(timeReply('¿Qué hora es en Tokio?', NOW), 'En Japón (Tokio) son las 12:35 (domingo 20-12-2026, UTC+9).\nEn Chile son las 00:35 (domingo 20-12-2026).');
  assert.equal(timeReply('qué hora es en Nueva York', NOW), 'En Nueva York son las 22:35 (sábado 19-12-2026, UTC−5).\nEn Chile son las 00:35 (domingo 20-12-2026).');
  assert.match(timeReply('qué horas son en Japón y en Brasil', NOW), /^En Japón \(Tokio\).*\nEn Brasil \(Brasilia\).*\nEn Chile/);
  assert.match(timeReply('what time is it in london', NOW), /^En Reino Unido son las 03:35 \(domingo 20-12-2026, UTC\)/);
  assert.match(timeReply('qué hora es en India', NOW), /UTC\+5:30/);
  assert.match(timeReply('qué hora es en Reykjavik', NOW), /^En Reykjavik son las 03:35/);
  assert.equal(findPlaces('estados unidos').length, 2);
  assert.match(timeReply('qué hora es en Narnia', NOW), /^No reconozco «narnia» como lugar.*En Chile son las 00:35/);
});

test('only plain time questions are answered in code; activity and event questions are left alone', () => {
  for (const text of ['a qué hora se conectó Ana', 'hasta qué hora se quedaron anoche', 'qué hora es mejor para jugar',
    'qué día es el partido', 'actividad de hoy por hora', 'qué hora es y cuéntame un chiste', 'hola',
    '¿Qué hora es en Tokio y cuántos días faltan para año nuevo?', 'qué hora es en la casa de mi abuela en el campo']) assert.equal(timeReply(text, NOW), null, text);
});

test('the AI receives the time only when the message talks about time or dates', () => {
  assert.equal(timeContext('cuéntame un chiste', NOW), '');
  const context = timeContext('¿cuántos días faltan para año nuevo?', NOW);
  assert.match(context, /Chile domingo 20-12-2026, 00:35 \(UTC−3\); UTC 2026-12-20 03:35\./);
  assert.match(timeContext('¿en Tokio es de día ahora?', NOW), /\nJapón \(Tokio\): domingo 20-12-2026, 12:35 \(UTC\+9\)\./);
  // Día de la semana sin pregunta por el mundo: solo Chile y UTC.
  assert.doesNotMatch(timeContext('qué haces el sábado', NOW), /Hora actual en el mundo/);
});

test('questions about other countries get the dates that coexist and the time in every time zone', () => {
  const context = timeContext('¿hay algún país donde aún sea sábado?', NOW);
  assert.match(context, /Chile domingo 20-12-2026, 00:35/);
  assert.match(context, /Ahora mismo es sábado 19-12-2026 de UTC−12 a UTC−4 \(islas deshabitadas, .*, Nueva York, Lima, Bogotá, Caracas, La Paz, Santo Domingo\) y domingo 20-12-2026 de UTC−3 a UTC\+14 \(Chile, /);
  assert.match(context, /UTC−5 Nueva York\/Lima\/Bogotá sáb 22:35 .* UTC\+14 Kiribati \(Islas Line\) dom 17:35\.$/);
});
