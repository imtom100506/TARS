const { test } = require('node:test');
const assert = require('node:assert/strict');
const { inviteCodes, scanText, createSpamTracker } = require('../src/moderation/autoModFilter');
const { buildReview, parseVerdict } = require('../src/moderation/autoModReview');
const { createAutoMod } = require('../src/moderation/autoMod');

const GUILD = '100', ALERT = '900', CHANNEL = '500';
const config = { [GUILD]: { alertChannelId: ALERT, staffRoleIds: ['77'], threatWaitMinutes: 5, threatTimeoutDays: 28 } };

function setup({ verdict = { infracciones: [] }, fail = false, inviteGuild = 'otro' } = {}) {
  const sent = { channel: [], alert: [] }, deleted = [], timeouts = [], edits = [], timers = [];
  let clock = 1_000_000;
  const alertChannel = {
    id: ALERT, isTextBased: () => true,
    async send(payload) { sent.alert.push(payload); return { id: `a${sent.alert.length}` }; },
    messages: { async fetch(id) { return { id, content: sent.alert[0].content, async edit(payload) { edits.push(payload); } }; } },
  };
  const members = new Map();
  const guild = { id: GUILD, ownerId: 'owner', members: { async fetch(id) {
    if (!members.has(id)) members.set(id, { id, moderatable: true, roles: { cache: { some: () => false } }, permissions: { has: () => false },
      async timeout(ms, reason) { timeouts.push({ id, ms, reason }); } });
    return members.get(id);
  } } };
  const channel = { id: CHANNEL, name: 'general', guild,
    async send(payload) { sent.channel.push(payload); },
    messages: { async fetch(id) { return { async delete() { deleted.push(id); } }; } } };
  const client = { async fetchInvite() { return { guild: { id: inviteGuild } }; },
    channels: { cache: new Map([[CHANNEL, channel]]), async fetch(id) { return id === ALERT ? alertChannel : channel; } },
    guilds: { cache: new Map([[GUILD, guild]]) } };
  const calls = [];
  const autoMod = createAutoMod({ client, config, now: () => clock,
    complete: async messages => { calls.push(messages); if (fail) throw Object.assign(new Error('x'), { code: 'AI_BUDGET' }); return JSON.stringify(verdict); },
    setTimer: (fn, ms) => { timers.push({ fn, ms }); } });
  const message = (id, authorId, content, extra = {}) => ({ id, content, guild, channel, channelId: CHANNEL, url: `u/${id}`,
    author: { id: authorId, username: `user${authorId}`, bot: false }, member: { id: authorId, displayName: `user${authorId}`,
      roles: { cache: { some: fn => (extra.roles || []).some(role => fn({ id: role })) } }, permissions: { has: () => false } },
    mentions: { users: { size: 0 } }, attachments: new Map(), ...extra });
  const runTimers = async () => { while (timers.length) await timers.shift().fn(); await new Promise(resolve => setImmediate(resolve)); };
  return { autoMod, sent, deleted, timeouts, edits, timers, calls, message, runTimers, advance: ms => { clock += ms; } };
}

test('detecta invitaciones, amenazas, insultos y enlaces peligrosos', () => {
  assert.deepEqual(inviteCodes('entra a https://discord.gg/abc123 o discord.com/invite/xyz'), ['abc123', 'xyz']);
  assert.ok(scanText('te voy a matar').signals.has('amenaza'));
  assert.ok(scanText('eres un conchetumare').signals.has('respeto'));
  assert.equal(scanText('https://dlscord-gift.com/nitro').certainContent, true);
  assert.equal(scanText('https://pornhub.com/x').certainContent, true);
  assert.equal(scanText('mira https://www.youtube.com/watch?v=1').signals.size, 0);
  assert.equal(scanText('https://discord.com/channels/1/2').signals.size, 0);
});

test('los enlaces legítimos con "discord" no se borran como phishing; las imitaciones sí', () => {
  for (const url of ['https://discord.js.org/docs', 'https://discordjs.guide', 'https://discordstatus.com', 'https://discord.gift/abc',
    'https://discord.dev', 'https://discord.new/abc', 'https://discordpy.readthedocs.io/en/stable/']) {
    assert.equal(scanText(url).signals.size, 0, url);
  }
  for (const url of ['https://dlscord.com/login', 'https://discord-nitro.com', 'https://discordgift.ru', 'https://disc0rd-gift.com',
    'https://discord.com.ru/login', 'https://steamcommunity.com.ru/id']) {
    assert.equal(scanText(url).certainContent, true, url);
  }
  // Dudosos: no se borran al instante; la IA los revisa con el contexto.
  for (const url of ['https://discord.fandom.com/wiki', 'http://192.168.1.1/admin', 'https://bit.ly/x']) {
    const result = scanText(url);
    assert.equal(result.certainContent, false, url);
    assert.ok(result.signals.has('contenido'), url);
  }
});

test('detecta flood y mensajes repetidos', () => {
  let time = 0;
  const check = createSpamTracker({ now: () => time });
  const send = content => check({ guildId: 'g', userId: 'u', channelId: 'c', content });
  assert.equal(send('hola a todos'), null);
  time += 1000; assert.equal(send('hola a todos'), null);
  time += 1000; assert.equal(send('hola a todos'), 'mensajes repetidos');
});

test('solo acepta infracciones de autores presentes en la conversación', () => {
  const messages = [{ id: '1', authorId: 'a', authorName: 'A', content: 'hola' }, { id: '2', authorId: 'b', authorName: 'B', content: 'x' }];
  const verdict = parseVerdict('```json\n{"infracciones":[{"usuario_id":"a","reglas":["amenaza","inventada"],"gravedad":"alta","mensaje_ids":["1","2"],"motivo":"m"},' +
    '{"usuario_id":"zzz","reglas":["respeto"],"mensaje_ids":["1"]}]}\n```', messages);
  assert.deepEqual(verdict, [{ userId: 'a', rules: ['amenaza'], messageIds: ['1'], severity: 'alta', reasons: ['m'] }]);
  assert.match(buildReview({ channelName: 'general', messages, focusIds: ['2'] })[1].content, /\[2\] B \(b\) \[REVISAR\]/);
});

test('borra invitaciones a otros servidores y respeta las del propio', async () => {
  const foreign = setup();
  await foreign.autoMod.handleMessage(foreign.message('1', 'u1', 'únanse https://discord.gg/abc'));
  assert.deepEqual(foreign.deleted, ['1']);
  // Sin alerta al staff: solo una línea de registro en el canal de moderación.
  assert.equal(foreign.sent.alert.length, 1);
  assert.match(foreign.sent.alert[0].content, /TARS\*\* borró una invitación a otro servidor de <@u1>/);
  assert.deepEqual(foreign.sent.alert[0].allowedMentions, { parse: [] });
  const own = setup({ inviteGuild: GUILD });
  await own.autoMod.handleMessage(own.message('1', 'u1', 'https://discord.gg/abc'));
  assert.deepEqual(own.deleted, []);
});

test('el staff está exento', async () => {
  const env = setup();
  await env.autoMod.handleMessage(env.message('1', 'mod', 'https://discord.gg/abc', { roles: ['77'] }));
  assert.deepEqual(env.deleted, []);
});

test('amenazas mutuas: alerta urgente y timeout a ambos si nadie responde', async () => {
  const env = setup({ verdict: { infracciones: [
    { usuario_id: 'a', reglas: ['amenaza', 'respeto'], gravedad: 'alta', mensaje_ids: ['1'], motivo: 'amenaza de muerte' },
    { usuario_id: 'b', reglas: ['amenaza'], gravedad: 'alta', mensaje_ids: ['2'], motivo: 'responde amenazando' }] } });
  await env.autoMod.handleMessage(env.message('1', 'a', 'te voy a matar'));
  await env.autoMod.handleMessage(env.message('2', 'b', 'yo te mato primero'));
  await env.runTimers();
  const alert = env.sent.alert[0];
  assert.match(alert.content, /ALERTA URGENTE/);
  assert.match(alert.content, /<@&77>/);
  assert.match(alert.content, /<@a>.*<@b>|<@b>.*<@a>/s);
  assert.deepEqual(alert.allowedMentions.roles, ['77']);
  assert.equal(alert.components.length, 1);
  assert.match(env.sent.channel[0].content, /Amenazas/);
  assert.equal(env.timeouts.length, 0);
  await env.runTimers();
  assert.deepEqual(env.timeouts.map(item => item.id).sort(), ['a', 'b']);
  assert.equal(env.timeouts[0].ms, 28 * 86400000);
});

test('"Atendido" cancela el timeout automático', async () => {
  const env = setup({ verdict: { infracciones: [{ usuario_id: 'a', reglas: ['amenaza'], gravedad: 'alta', mensaje_ids: ['1'], motivo: 'm' }] } });
  await env.autoMod.handleMessage(env.message('1', 'a', 'te voy a matar'));
  await env.runTimers();
  const threat = env.autoMod.state().threats[0];
  const replies = [];
  const handled = await env.autoMod.handleInteraction({ isButton: () => true, customId: `automod:ack:${threat.id}`, guild: { id: GUILD, ownerId: 'owner' },
    user: { id: 'mod', username: 'mod' }, member: { id: 'mod', roles: { cache: { some: fn => fn({ id: '77' }) } }, permissions: { has: () => false } },
    async deferReply() {}, async editReply(payload) { replies.push(payload.content); }, async reply() {} });
  assert.equal(handled, true);
  assert.match(replies[0], /Atendido/);
  await env.runTimers();
  assert.equal(env.timeouts.length, 0);
});

test('"Silenciar ahora" exige Moderar miembros a quien lo pulsa', async () => {
  const env = setup({ verdict: { infracciones: [{ usuario_id: 'a', reglas: ['amenaza'], gravedad: 'alta', mensaje_ids: ['1'], motivo: 'm' }] } });
  await env.autoMod.handleMessage(env.message('1', 'a', 'te voy a matar'));
  await env.runTimers();
  const threat = env.autoMod.state().threats[0];
  const press = async allowed => {
    const replies = [];
    await env.autoMod.handleInteraction({ isButton: () => true, customId: `automod:mute:${threat.id}`, guild: { id: GUILD, ownerId: 'owner' },
      user: { id: 'mod', username: 'mod' }, member: { id: 'mod', roles: { cache: { some: fn => fn({ id: '77' }) } },
        permissions: { has: permission => allowed && permission === require('discord.js').PermissionFlagsBits.ModerateMembers } },
      async deferReply() {}, async editReply(payload) { replies.push(payload.content); }, async reply(payload) { replies.push(payload.content); } });
    return replies[0];
  };
  assert.match(await press(false), /Moderar miembros/);
  assert.equal(env.timeouts.length, 0);
  assert.equal(threat.status, 'pendiente');
  assert.ok(env.sent.alert.some(payload => /<@mod> intentó usar \*\*Silenciar ahora\*\*/.test(payload.content)));
  assert.match(await press(true), /Silenciado por orden de <@mod>/);
  assert.deepEqual(env.timeouts.map(item => item.id), ['a']);
});

test('respeto confirmado cuenta advertencias y menciona al staff en la tercera', async () => {
  const env = setup();
  const guild = { id: GUILD };
  const channel = { id: CHANNEL, guild, async send(payload) { env.sent.channel.push(payload); } };
  for (let i = 1; i <= 3; i++) {
    await env.autoMod.apply(guild, channel, [{ userId: 'a', rules: ['respeto'], messageIds: [String(i)], severity: 'media', reasons: ['insulto'] }], { confirmed: true });
  }
  assert.match(env.sent.channel[2].content, /Advertencia 3\/3/);
  assert.doesNotMatch(env.sent.alert[0].content, /<@&77>/);
  assert.match(env.sent.alert[2].content, /Reincidencia/);
  assert.match(env.sent.alert[2].content, /<@&77>/);
});

test('sin IA no advierte ni silencia: pide revisión manual', async () => {
  const env = setup({ fail: true });
  await env.autoMod.handleMessage(env.message('1', 'a', 'te voy a matar'));
  await env.runTimers();
  assert.equal(env.sent.channel.length, 0);
  assert.match(env.sent.alert[0].content, /revisión manual/);
  await env.runTimers();
  assert.equal(env.timeouts.length, 0);
});

test('orden: solo advierte por spam, sin avisar al staff', async () => {
  const env = setup();
  for (let i = 1; i <= 3; i++) await env.autoMod.handleMessage(env.message(String(i), 'a', 'compren mi wea'));
  assert.equal(env.sent.channel.length, 1);
  assert.match(env.sent.channel[0].content, /usa cada canal para lo que fue creado/);
  assert.equal(env.sent.alert.length, 1);
  assert.match(env.sent.alert[0].content, /TARS\*\* advirtió a <@a> por 2️⃣ Orden .*mensajes repetidos/);
  assert.doesNotMatch(env.sent.alert[0].content, /Aviso de moderación|ALERTA/);
});
