const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PermissionFlagsBits: P } = require('discord.js');
const { createStaffCommands } = require('../src/staffCommands');
const { createAutoMod } = require('../src/autoMod');

const GUILD = '100', ALERT = '900', STAFF_ROLE = '77';
const config = { [GUILD]: { alertChannelId: ALERT, staffRoleIds: [STAFF_ROLE], threatWaitMinutes: 5, threatTimeoutDays: 28 } };

function overwrites() {
  const cache = new Map();
  const bits = names => Object.keys(names).reduce((sum, name) => sum | P[name], 0n);
  const make = (allow, deny) => ({ allow: { bitfield: allow, has: bit => (allow & bit) === bit }, deny: { bitfield: deny, has: bit => (deny & bit) === bit } });
  return { cache, calls: [],
    async edit(id, values) {
      this.calls.push(['edit', id, values]);
      const current = cache.get(id) || make(0n, 0n);
      let allow = current.allow.bitfield, deny = current.deny.bitfield;
      for (const [name, value] of Object.entries(values)) {
        allow &= ~P[name]; deny &= ~P[name];
        if (value === true) allow |= P[name];
        if (value === false) deny |= P[name];
      }
      cache.set(id, make(allow, deny));
    },
    async delete(id) { this.calls.push(['delete', id]); cache.delete(id); },
    seed(id, allow, deny) { cache.set(id, make(bits(allow), bits(deny))); } };
}

function setup() {
  const records = [], dms = [], bans = new Map(), calls = [], channelPosts = [];
  const role = position => ({ comparePositionTo: other => position - other.position, position });
  const member = (id, { position = 1, staff = false, admin = false, timedOut = false } = {}) => ({
    id, user: { id }, roles: { highest: role(position), cache: { some: fn => staff && fn({ id: STAFF_ROLE }) } },
    permissions: { has: permission => admin && permission === P.Administrator },
    bannable: true, kickable: true, moderatable: !admin, isCommunicationDisabled: () => timedOut,
    async kick(reason) { calls.push(['kick', id, reason]); },
    async timeout(ms, reason) { calls.push(['timeout', id, ms, reason]); },
  });
  const members = new Map([
    ['mod', member('mod', { position: 10, staff: true })], ['user', member('user', { position: 1 })],
    ['muted', member('muted', { position: 1, timedOut: true })], ['othermod', member('othermod', { position: 5, staff: true })],
    ['highuser', member('highuser', { position: 20 })], ['owner', member('owner', { position: 30 })], ['pleb', member('pleb', { position: 2 })],
  ]);
  const permissionOverwrites = overwrites();
  const textChannel = { id: 'c1', permissionOverwrites, isThread: () => false, rate: null,
    async send(payload) { channelPosts.push(payload); }, async setRateLimitPerUser(seconds) { this.rate = seconds; } };
  const guild = { id: GUILD, name: 'The Goats', ownerId: 'owner', roles: { cache: new Map([[STAFF_ROLE, {}]]) },
    members: { me: { id: 'tars' }, async fetch({ user }) { if (!members.has(user)) throw { code: 10007 }; return members.get(user); },
      async ban(id, options) { bans.set(id, options); calls.push(['ban', id, options]); } },
    bans: { async fetch({ user }) { if (!bans.has(user)) throw { code: 10026 }; return bans.get(user); },
      async remove(id, reason) { if (!bans.has(id)) throw { code: 10026 }; bans.delete(id); calls.push(['unban', id, reason]); } } };
  const alertChannel = { id: ALERT, isTextBased: () => true, async send(payload) { records.push(payload); return { id: `a${records.length}` }; },
    messages: { async fetch(id) { return { id, content: records[0]?.content || '', async edit(payload) { records.push({ edited: payload.content }); } }; } } };
  const client = { channels: { cache: new Map(), fetch: async () => alertChannel }, guilds: { cache: new Map([[GUILD, guild]]) } };
  const timers = [];
  const autoMod = createAutoMod({ client, config, complete: async () => '{"infracciones":[]}', setTimer: fn => timers.push(fn) });
  const textUnmutes = [];
  const staff = createStaffCommands({ autoMod, textMutes: { async unmute(_, id) { textUnmutes.push(id); return id === 'user'; } } });
  async function run(commandName, { actor = 'mod', user, motivo, duracion, borrar, segundos } = {}) {
    const replies = [];
    await staff.handle({ commandName, guild, channel: textChannel, user: { id: actor, username: actor },
      options: { getUser: () => user ? { id: user, async send(payload) { dms.push([user, payload.content]); } } : null,
        getString: name => ({ motivo, duracion })[name] ?? null,
        getInteger: name => ({ borrar_mensajes: borrar, segundos })[name] ?? null, getChannel: () => null },
      async deferReply(options) { assert.equal(options.flags, 64); }, async editReply(payload) { replies.push(payload.content); } });
    return replies[0];
  }
  return { run, autoMod, staff, records, dms, calls, bans, channelPosts, textChannel, permissionOverwrites, textUnmutes, timers };
}

test('todos los comandos del staff quedan ocultos para quien no tiene Moderar miembros', () => {
  const { staff } = setup();
  const names = staff.definitions.map(definition => definition.name).sort();
  assert.deepEqual(names, ['advertencias', 'ban', 'bloquear', 'desbloquear', 'kick', 'modo-lento', 'mute', 'unban', 'unmute', 'warn']);
  for (const definition of staff.definitions) assert.equal(definition.toJSON().default_member_permissions, String(P.ModerateMembers));
});

test('solo el staff puede usarlos', async () => {
  const env = setup();
  assert.match(await env.run('ban', { actor: 'pleb', user: 'user' }), /solo para el staff/);
  assert.equal(env.calls.length, 0);
});

test('jerarquía: ni a sí mismo, ni al dueño, ni a otro staff, ni a un rol superior', async () => {
  const env = setup();
  assert.match(await env.run('ban', { user: 'mod' }), /ti mismo/);
  assert.match(await env.run('kick', { user: 'owner' }), /dueño/);
  assert.match(await env.run('mute', { user: 'othermod', duracion: '10m' }), /otro miembro del staff/);
  assert.match(await env.run('warn', { user: 'highuser', motivo: 'x' }), /rol inferior/);
  assert.equal(env.calls.length, 0);
});

test('/ban avisa por MD, banea, registra en el canal del staff y atiende la alerta de amenaza pendiente', async () => {
  const env = setup();
  await env.autoMod.apply({ id: GUILD }, { id: 'c1', async send() {} }, [{ userId: 'user', rules: ['amenaza'], messageIds: ['m1'], severity: 'alta', reasons: ['amenaza'] }], { confirmed: true });
  assert.equal(env.autoMod.state().threats[0].status, 'pendiente');
  const reply = await env.run('ban', { user: 'user', motivo: 'amenazas', borrar: 1 });
  assert.match(reply, /baneado/);
  assert.match(reply, /atendida/);
  assert.match(env.dms[0][1], /baneado de \*\*The Goats\*\*.*amenazas/);
  assert.equal(env.bans.get('user').deleteMessageSeconds, 86400);
  assert.match(env.bans.get('user').reason, /amenazas — por mod/);
  assert.equal(env.autoMod.state().threats[0].status, 'atendido');
  assert.ok(env.records.some(record => /Atendido: <@mod> aplicó \/ban/.test(record.edited || '')));
  assert.ok(env.records.some(record => /\*\*\/ban\*\* · <@mod> baneó a <@user>/.test(record.content || '')));
  assert.match(await env.run('ban', { user: 'user' }), /ya está baneado/);
  for (const timer of env.timers) await timer();
  assert.equal(env.calls.filter(call => call[0] === 'timeout').length, 0);
});

test('/ban acepta IDs de usuarios que no están en el servidor y /unban lo revierte', async () => {
  const env = setup();
  assert.match(await env.run('ban', { user: 'ausente' }), /baneado/);
  assert.equal(env.dms.length, 0);
  assert.match(await env.run('unban', { user: 'ausente', motivo: 'apelación' }), /Baneo retirado/);
  assert.match(await env.run('unban', { user: 'ausente' }), /no está baneado/);
});

test('/kick, /mute y /unmute', async () => {
  const env = setup();
  assert.match(await env.run('kick', { user: 'user', motivo: 'spam' }), /expulsado/);
  assert.match(await env.run('mute', { user: 'user', duracion: 'mucho' }), /Duración inválida/);
  assert.match(await env.run('mute', { user: 'user', duracion: '2h', motivo: 'flood' }), /silenciado por 2h/);
  assert.deepEqual(env.calls.find(call => call[0] === 'timeout').slice(1, 3), ['user', 7200000]);
  assert.match(await env.run('unmute', { user: 'muted' }), /timeout retirado/);
  assert.match(await env.run('unmute', { user: 'user' }), /mute de texto retirado/);
  assert.match(await env.run('unmute', { user: 'pleb' }), /no tiene timeout ni mute/);
});

test('/warn comparte contador con TARS, avisa en el canal y alerta reincidencia; /advertencias las lista', async () => {
  const env = setup();
  await env.autoMod.apply({ id: GUILD }, { id: 'c1', async send() {} }, [{ userId: 'user', rules: ['respeto'], messageIds: ['m1'], severity: 'media', reasons: ['insulto'] }], { confirmed: true });
  assert.match(await env.run('warn', { user: 'user', motivo: 'faltas de respeto' }), /2\/3/);
  assert.match(env.channelPosts[0].content, /Advertencia 2\/3 del staff: faltas de respeto/);
  assert.deepEqual(env.channelPosts[0].allowedMentions.users, ['user']);
  assert.match(await env.run('warn', { user: 'user', motivo: 'otra vez' }), /reincidencia/);
  assert.ok(env.records.some(record => /Reincidencia/.test(record.content || '') && /<@&77>/.test(record.content)));
  const list = await env.run('advertencias', { user: 'user' });
  assert.match(list, /3\/3/);
  assert.match(list, /TARS \(automática\)/);
  assert.match(list, /<@mod>: otra vez/);
  assert.match(await env.run('advertencias', { user: 'pleb' }), /no tiene advertencias/);
});

test('/bloquear deja escribir solo al staff y /desbloquear restaura los permisos exactos', async () => {
  const env = setup();
  env.permissionOverwrites.seed(GUILD, { SendMessages: true }, {});
  assert.match(await env.run('bloquear', { motivo: 'pelea' }), /bloqueado/);
  assert.equal(env.permissionOverwrites.cache.get(GUILD).deny.has(P.SendMessages), true);
  assert.equal(env.permissionOverwrites.cache.get(STAFF_ROLE).allow.has(P.SendMessages), true);
  assert.match(await env.run('bloquear'), /ya está bloqueado/);
  assert.match(await env.run('desbloquear'), /desbloqueado/);
  assert.equal(env.permissionOverwrites.cache.get(GUILD).allow.has(P.SendMessages), true);
  assert.equal(env.permissionOverwrites.cache.has(STAFF_ROLE), false);
  assert.match(await env.run('desbloquear'), /no fue bloqueado/);
});

test('/modo-lento ajusta y desactiva', async () => {
  const env = setup();
  assert.match(await env.run('modo-lento', { segundos: 30 }), /30 segundos/);
  assert.equal(env.textChannel.rate, 30);
  assert.match(await env.run('modo-lento', { segundos: 0 }), /desactivado/);
});
