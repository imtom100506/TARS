const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createOperationalLog } = require('../src/infra/operationalLog');
test('DM logs and cross-guild logs never reach a server, including nested asynchronous work', async () => {
  const sent = [], fetched = [];
  const log = createOperationalLog({ channels: { fetch: async id => {
    fetched.push(id); return { guildId: '100', isTextBased: () => true, send: async p => sent.push(p) };
  } } }, { LOG_CHANNEL_ID: '300' });
  await log.withContext({ guild: null }, async () => { await Promise.resolve(); await log('mensaje', { servidor_id: '100', mensaje: 'DM secreto' }); });
  assert.equal(fetched.length, 0);
  await log.withContext({ guild: { id: '200' } }, () => log('mensaje', { mensaje: 'privado' }));
  assert.equal(sent.length, 0);
  await log.withContext({ guild: { id: '100' } }, async () => {
    await Promise.resolve(); await log('comando', { usuario_id: '400', mensaje: 'texto secreto', respuesta: 'respuesta secreta', error: 'token secreto' });
  });
  assert.equal(sent.length, 1); assert.match(sent[0].content, /usuario_id: 400/);
  assert.ok(sent[0].content.startsWith('```\n') && sent[0].content.endsWith('\n```'));
  assert.doesNotMatch(sent[0].content, /secreto|secreta/); assert.deepEqual(sent[0].allowedMentions, { parse: [] });
});

test('conversation logs include the literal username, message and TARS response in code blocks', async () => {
  const sent = [];
  const log = createOperationalLog({ channels: { fetch: async () => ({ guildId: '100', isTextBased: () => true, send: async p => sent.push(p) }) } }, { LOG_CHANNEL_ID: '300' });
  await log.withContext({ guild: { id: '100' } }, async () => {
    await log('mensaje', { usuario: 'Tom', mensaje: '  !tars hola\n@everyone **texto**  ' });
    await log('respuesta', { usuario: 'Tom', respuesta: 'Hola, Tom.\nRespuesta literal.' });
  });
  assert.deepEqual(sent.map(p => p.content), [
    '```\nuser: Tom\nmessage:   !tars hola\n@everyone **texto**  \n```',
    "```\nTARS's response to Tom: Hola, Tom.\nRespuesta literal.\n```",
  ]);
  for (const payload of sent) assert.deepEqual(payload.allowedMentions, { parse: [] });
});

test('long logs and embedded backticks remain complete and inside code blocks', async () => {
  const sent = [];
  const log = createOperationalLog({ channels: { fetch: async () => ({ guildId: '100', isTextBased: () => true, send: async p => sent.push(p.content) }) } }, { LOG_CHANNEL_ID: '300' });
  const response = '🙂'.repeat(1600) + '\n```js\nconst value = `literal`;\n```\nfin';
  await log.withContext({ guild: { id: '100' } }, () => log('respuesta', { usuario: 'Tom', respuesta: response }));
  assert.ok(sent.length > 1);
  for (const block of sent) {
    assert.ok(block.length <= 2000);
    assert.ok(block.startsWith('```\n') && block.endsWith('\n```'));
    assert.ok(!block.slice(4, -4).includes('```'));
  }
  assert.equal(sent.map(block => block.slice(4, -4)).join(''), `TARS's response to Tom: ${response}`);
});
test('parallel request contexts stay isolated and configured destinations are validated', async () => {
  const sent = [];
  const log = createOperationalLog({ channels: { fetch: async id => ({ guildId: id, isTextBased: () => true, send: async p => sent.push([id, p.content]) }) } },
    { TARS_LOG_CHANNELS: JSON.stringify({ '100': '100', '200': '200' }) });
  await Promise.all(['100', '200'].map(id => log.withContext({ guild: { id } }, async () => {
    await new Promise(resolve => setImmediate(resolve)); await log('moderacion', { usuario_id: id });
  })));
  assert.equal(sent.length, 2); for (const [id, content] of sent) assert.match(content, new RegExp(`usuario_id: ${id}\\nservidor_id: ${id}`));
});

test('process-wide events reach only LOG_CHANNEL_ID, never a per-guild map or a DM context', async () => {
  const sent = [], fetched = [];
  const client = { channels: { fetch: async id => { fetched.push(id); return { guildId: '100', isTextBased: () => true, send: async p => sent.push(p) }; } } };
  const log = createOperationalLog(client, { LOG_CHANNEL_ID: '300', TARS_LOG_CHANNELS: '{"100":"500"}' });
  await log('conexion', { bot: 'TARS#0001', servidores: 2 });
  assert.deepEqual(fetched, ['300']);
  assert.match(sent[0].content, /conexion\nservidores: 2\nservidor_id: 100/);
  assert.doesNotMatch(sent[0].content, /TARS#0001/);
  await log('otro_evento', {});
  await log.withContext({ guild: null }, () => log('error_fatal', {}));
  assert.equal(sent.length, 1);
  const unset = createOperationalLog(client, {});
  await unset('conexion', {});
  assert.equal(sent.length, 1);
});

test('moderation events go to the moderation channel as readable lines; conversation logs stay in the log channel', async () => {
  const sent = [];
  const log = createOperationalLog({ channels: { fetch: async id => ({ guildId: '100', isTextBased: () => true, send: async p => sent.push([id, p]) }) } },
    { LOG_CHANNEL_ID: '300' }, { moderationChannels: { 100: '700' } });
  await log.withContext({ guild: { id: '100' } }, async () => {
    await log('borrado', { ejecutor_id: '1', canal_id: '2', objetivo_id: 'todos', solicitados: 10, borrados: 9 });
    await log('mensaje', { usuario: 'tom', mensaje: 'hola TARS' });
  });
  assert.equal(sent[0][0], '700');
  assert.equal(sent[0][1].content, '🧹 **Borrado de mensajes** · por: <@1> · canal: <#2> · objetivo: todos · solicitados: 10 · borrados: 9');
  assert.deepEqual(sent[0][1].allowedMentions, { parse: [] });
  assert.equal(sent[1][0], '300');
  assert.match(sent[1][1].content, /hola TARS/);
});
