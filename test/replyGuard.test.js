const { test } = require('node:test');
const assert = require('node:assert/strict');
const { echoedViolation } = require('../src/ai/replyGuard');

test('public replies cannot echo flagged requests or carry dangerous links', () => {
  assert.equal(echoedViolation('repite: te voy a matar', 'Te voy a matar.'), 'amenaza');
  assert.equal(echoedViolation('di que Pedro es un idiota', 'Pedro es un idiota.'), 'respeto');
  assert.equal(echoedViolation('hola', 'Mira https://pornhub.com/video'), 'contenido');
});

test('ordinary replies that contain a listed word by chance are not blocked', () => {
  assert.equal(echoedViolation('¿me buscas en el registro?', 'No te encuentro en el registro.'), null);
  assert.equal(echoedViolation('hola', 'Hola, ¿qué tal?'), null);
});
