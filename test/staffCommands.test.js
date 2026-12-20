const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PermissionFlagsBits: P } = require('discord.js');
const { createStaffCommands } = require('../src/moderation/staffCommands');
const { createAutoMod } = require('../src/moderation/autoMod');

const GUILD = '100', ALERT = '900', STAFF_ROLE = '77', LEADER_ROLE = '78';
const config = { [GUILD]: { alertChannelId: ALERT, staffRoleIds: [STAFF_ROLE, LEADER_ROLE], leaderRoleIds: [LEADER_ROLE], threatWaitMinutes: 5, threatTimeoutDays: 28 } };

// stale imita a discord.js: editar escribe en Discord pero la caché solo cambia al volver a leer el canal.
function overwrites({ stale = false } = {}) {
  const cache = new Map(), real = stale ? new Map() : cache;
  const bits = names => Object.keys(names).reduce((sum, name) => sum | P[name], 0n);
  const make = (id, type, allow, deny) => ({ id, type, allow: { bitfield: allow, has: bit => (allow & bit) === bit }, deny: { bitfield: deny, has: bit => (deny & bit) === bit } });
  return { cache, real, calls: [],
    refresh() { if (stale) { cache.clear(); for (const [id, value] of real) cache.set(id, value); } },
    async edit(id, values, options = {}) {
      this.calls.push(['edit', id, values, options.type]);
      const current = cache.get(id) || make(id, options.type ?? 0, 0n, 0n);
      let allow = current.allow.bitfield, deny = current.deny.bitfield;
      for (const [name, value] of Object.entries(values)) {
        allow &= ~P[name]; deny &= ~P[name];
        if (value === true) allow |= P[name];
        if (value === false) deny |= P[name];
      }
      real.set(id, make(id, current.type, allow, deny));
    },
    async delete(id) { this.calls.push(['delete', id]); real.delete(id); },
    seed(id, allow, deny, type = 0) { cache.set(id, make(id, type, bits(allow), bits(deny))); real.set(id, cache.get(id)); } };
}

const STAFF_PERMISSIONS = [P.BanMembers, P.KickMembers, P.ModerateMembers, P.ManageChannels, P.ViewChannel];
const ALL = Object.values(P);
const grants = list => permission => (Array.isArray(permission) ? permission : [permission]).every(bit => list.includes(bit));

function setup({ now, staleCache = false } = {}) {
  const records = [], dms = [], bans = new Map(), calls = [], channelPosts = [];
  const role = position => ({ comparePositionTo: other => position - other.position, position });
  const member = (id, { position = 1, staff = false, leader = false, admin = false, timedOut = false, perms = staff || leader ? STAFF_PERMISSIONS : [] } = {}) => ({
    id, user: { id }, roles: { highest: role(position), cache: { some: fn => [...(staff ? [STAFF_ROLE] : []), ...(leader ? [LEADER_ROLE] : [])].some(roleId => fn({ id: roleId })) } },
    perms: admin ? ALL : perms, permissions: { has: grants(admin ? ALL : perms) },
    bannable: true, kickable: true, moderatable: !admin, isCommunicationDisabled: () => timedOut,
    async kick(reason) { calls.push(['kick', id, reason]); },
    async timeout(ms, reason) { calls.push(['timeout', id, ms, reason]); },
  });
  const members = new Map([
    ['mod', member('mod', { position: 10, staff: true })], ['leader', member('leader', { position: 15, leader: true })], ['user', member('user', { position: 1 })],
    ['muted', member('muted', { position: 1, timedOut: true })], ['othermod', member('othermod', { position: 5, staff: true })],
    ['highuser', member('highuser', { position: 20 })], ['owner', member('owner', { position: 30, perms: ALL })], ['pleb', member('pleb', { position: 2 })],
    ['junior', member('junior', { position: 8, staff: true, perms: [P.ModerateMembers, P.ViewChannel] })],
    ...Array.from({ length: 11 }, (_, i) => [`raider${i}`, member(`raider${i}`, { position: 1 })]),
  ]);
  const permissionOverwrites = overwrites({ stale: staleCache });
  const textChannel = { id: 'c1', permissionOverwrites, isThread: () => false, rate: null,
    permissionsFor: subject => ({ has: grants(subject.channelPerms || subject.perms || []) }),
    async send(payload) { channelPosts.push(payload); }, async setRateLimitPerUser(seconds) { this.rate = seconds; } };
  const guild = { id: GUILD, name: 'The Goats', ownerId: 'owner', roles: { cache: new Map([[STAFF_ROLE, {}]]) },
    members: { me: { id: 'tars' }, async fetch({ user }) { if (!members.has(user)) throw { code: 10007 }; return members.get(user); },
      async ban(id, options) { bans.set(id, options); calls.push(['ban', id, options]); } },
    bans: { async fetch({ user }) { if (!bans.has(user)) throw { code: 10026 }; return bans.get(user); },
      async remove(id, reason) { if (!bans.has(id)) throw { code: 10026 }; bans.delete(id); calls.push(['unban', id, reason]); } } };
  const alertChannel = { id: ALERT, isTextBased: () => true, async send(payload) { records.push(payload); return { id: `a${records.length}` }; },
    messages: { async fetch(id) { return { id, content: records[0]?.content || '', async edit(payload) { records.push({ edited: payload.content }); } }; } } };
  textChannel.guild = guild;
  guild.channels = { async fetch(id, options) { assert.equal(id, textChannel.id); assert.equal(options.force, true); permissionOverwrites.refresh(); return textChannel; } };
  const client = { channels: { cache: new Map(), fetch: async () => alertChannel }, guilds: { cache: new Map([[GUILD, guild]]) } };
  const timers = [];
  const autoMod = createAutoMod({ client, config, complete: async () => '{"infracciones":[]}', setTimer: fn => timers.push(fn) });
  const textUnmutes = [];
  const staff = createStaffCommands({ autoMod, ...(now ? { now } : {}), textMutes: { async unmute(_, id) { textUnmutes.push(id); return id === 'user' || id === 'othermod'; } } });
  async function run(commandName, { actor = 'mod', user, motivo, duracion, borrar, segundos } = {}) {
    const replies = [];
    await staff.handle({ commandName, guild, channel: textChannel, user: { id: actor, username: actor },
      options: { getUser: () => user ? { id: user, async send(payload) { dms.push([user, payload.content]); } } : null,
        getString: name => ({ motivo, duracion })[name] ?? null,
        getInteger: name => ({ borrar_mensajes: borrar, segundos })[name] ?? null, getChannel: () => null },
      async deferReply(options) { assert.equal(options.flags, 64); }, async editReply(payload) { replies.push(payload.content); } });
    return replies[0];
  }
  return { run, autoMod, staff, records, dms, calls, bans, channelPosts, textChannel, permissionOverwrites, textUnmutes, timers, members };
}

test('cada comando del staff queda oculto para quien no tiene el permiso de Discord de su acción', () => {
  const { staff } = setup();
  const names = staff.definitions.map(definition => definition.name).sort();
  assert.deepEqual(names, ['advertencias', 'ban', 'bloquear', 'borrar-advertencias', 'desbloquear', 'kick', 'modo-lento', 'mute', 'unban', 'unmute', 'warn']);
  const expected = { ban: P.BanMembers, unban: P.BanMembers, kick: P.KickMembers, mute: P.ModerateMembers, unmute: P.ModerateMembers,
    warn: P.ModerateMembers, advertencias: P.ModerateMembers, 'borrar-advertencias': P.ModerateMembers, bloquear: P.ManageChannels, desbloquear: P.ManageChannels, 'modo-lento': P.ManageChannels };
  for (const definition of staff.definitions) assert.equal(definition.toJSON().default_member_permissions, String(expected[definition.name]), definition.name);
});

test('el rol de staff no basta: TARS no presta sus permisos y registra el intento', async () => {
  const env = setup();
  assert.match(await env.run('ban', { actor: 'junior', user: 'user' }), /Banear miembros/);
  assert.match(await env.run('unban', { actor: 'junior', user: 'user' }), /Banear miembros/);
  assert.match(await env.run('kick', { actor: 'junior', user: 'user' }), /Expulsar miembros/);
  assert.match(await env.run('bloquear', { actor: 'junior' }), /Gestionar canales/);
  assert.match(await env.run('modo-lento', { actor: 'junior', segundos: 30 }), /Gestionar canales/);
  assert.equal(env.calls.length, 0);
  assert.equal(env.textChannel.rate, null);
  assert.equal(env.permissionOverwrites.calls.length, 0);
  assert.ok(env.records.some(record => /<@junior> intentó usar \*\*\/ban\*\* sin el permiso Banear miembros/.test(record.content)));
  assert.ok(env.records.some(record => /<@junior> intentó usar \*\*\/bloquear\*\* en <#c1>/.test(record.content)));
  assert.match(await env.run('mute', { actor: 'junior', user: 'user', duracion: '10m' }), /silenciado/);
});

test('los comandos de canal miran el permiso en el canal elegido, no en el servidor', async () => {
  const env = setup();
  env.members.get('mod').channelPerms = [P.ViewChannel];
  assert.match(await env.run('modo-lento', { segundos: 30 }), /Gestionar canales en ese canal/);
  assert.equal(env.textChannel.rate, null);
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

test('/unmute sigue las reglas de objetivo: ni a sí mismo, ni a otro staff, ni a un rol superior', async () => {
  const env = setup();
  assert.match(await env.run('unmute', { user: 'mod' }), /ti mismo/);
  assert.match(await env.run('unmute', { user: 'othermod' }), /otro miembro del staff/);
  assert.match(await env.run('unmute', { user: 'highuser' }), /rol inferior/);
  assert.deepEqual(env.textUnmutes, []);
  assert.match(await env.run('unmute', { actor: 'owner', user: 'othermod' }), /mute de texto retirado/);
});

test('límite de 10 baneos o expulsiones cada 10 minutos por persona; el dueño queda exento', async () => {
  let time = 0;
  const env = setup({ now: () => time });
  for (let i = 0; i < 10; i++) assert.match(await env.run(i % 2 ? 'kick' : 'ban', { user: `raider${i}` }), /baneado|expulsado/);
  assert.match(await env.run('ban', { user: 'raider10' }), /límite de 10/);
  assert.equal(env.bans.has('raider10'), false);
  assert.ok(env.records.some(record => /<@mod> alcanzó el límite.*\*\*\/ban\*\* sobre <@raider10> no se ejecutó/.test(record.content)));
  assert.match(await env.run('ban', { actor: 'owner', user: 'raider10' }), /baneado/);
  time += 10 * 60000;
  assert.match(await env.run('kick', { user: 'user' }), /expulsado/);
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

test('con 3/3 /warn no suma otra: responde solo al staff con los motivos y no avisa en el canal', async () => {
  const env = setup();
  for (const motivo of ['spam', 'insultos', 'flood']) await env.run('warn', { user: 'user', motivo });
  const posts = env.channelPosts.length, records = env.records.length;
  const reply = await env.run('warn', { user: 'user', motivo: 'cuarta' });
  assert.match(reply, /ya fue advertido 3 veces/);
  assert.match(reply, /3\/3/);
  assert.match(reply, /<@mod>: spam[\s\S]*<@mod>: insultos[\s\S]*<@mod>: flood/);
  assert.doesNotMatch(reply, /4\/3|cuarta/);
  assert.equal(env.autoMod.recentWarnings(GUILD, 'user').length, 3);
  assert.equal(env.channelPosts.length, posts, 'No se publica nada en el canal');
  assert.equal(env.records.length, records, 'No se registra una advertencia nueva');
  // TARS tampoco pasa de 3: avisa al staff sin sumar otra.
  const sent = [];
  await env.autoMod.apply({ id: GUILD }, { id: 'c1', async send(payload) { sent.push(payload); } },
    [{ userId: 'user', rules: ['respeto'], messageIds: ['m9'], severity: 'media', reasons: ['insulto'] }], { confirmed: true });
  assert.equal(env.autoMod.recentWarnings(GUILD, 'user').length, 3);
  assert.match(sent[0].content, /Ya tiene 3\/3 advertencias/);
  assert.match(env.records.at(-1).content, /3\/3 \(límite alcanzado/);
  assert.match(await env.run('advertencias', { user: 'user' }), /3\/3 · límite alcanzado/);
});

test('/borrar-advertencias es exclusivo de Líder: reinicia el contador, lo registra y respeta la jerarquía', async () => {
  const env = setup();
  await env.run('warn', { user: 'user', motivo: 'spam' });
  await env.run('warn', { user: 'user', motivo: 'flood' });
  assert.match(await env.run('borrar-advertencias', { user: 'user' }), /exclusivo del rol Líder/);
  assert.ok(env.records.some(record => /<@mod> intentó usar \*\*\/borrar-advertencias\*\* sin el rol Líder/.test(record.content || '')));
  assert.equal(env.autoMod.recentWarnings(GUILD, 'user').length, 2);
  assert.match(await env.run('borrar-advertencias', { actor: 'leader', user: 'user', motivo: 'apelación aceptada' }), /borrado \(2 advertencias\).*0\/3/);
  assert.ok(env.records.some(record => /\*\*\/borrar-advertencias\*\* · <@leader> borró 2 advertencias de <@user> · motivo: apelación aceptada/.test(record.content || '')));
  assert.match(await env.run('advertencias', { user: 'user' }), /no tiene advertencias/);
  assert.match(await env.run('warn', { user: 'user', motivo: 'otra' }), /1\/3/);
  assert.match(await env.run('borrar-advertencias', { actor: 'leader', user: 'pleb' }), /no tiene advertencias/);
  assert.match(await env.run('borrar-advertencias', { actor: 'leader', user: 'leader' }), /ti mismo/);
  assert.match(await env.run('borrar-advertencias', { actor: 'leader', user: 'highuser' }), /rol inferior/);
  assert.match(await env.run('borrar-advertencias', { actor: 'pleb', user: 'user' }), /solo para el staff/);
  assert.equal(env.autoMod.recentWarnings(GUILD, 'user').length, 1);
  assert.match(await env.run('borrar-advertencias', { actor: 'owner', user: 'user' }), /borrado \(1 advertencia\)/);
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

test('/bloquear neutraliza otros roles y miembros con permiso explícito de escribir y /desbloquear los restaura', async () => {
  const env = setup();
  env.permissionOverwrites.seed('vip', { SendMessages: true, AttachFiles: true }, {});
  env.permissionOverwrites.seed('friend', { SendMessages: true }, { CreatePublicThreads: true }, 1);
  env.permissionOverwrites.seed('quiet', {}, { SendMessages: true });
  assert.match(await env.run('bloquear'), /bloqueado/);
  const cache = env.permissionOverwrites.cache;
  assert.equal(cache.get('vip').allow.has(P.SendMessages), false);
  assert.equal(cache.get('vip').allow.has(P.AttachFiles), true, 'Solo se tocan los permisos de escribir');
  assert.equal(cache.get('friend').allow.has(P.SendMessages), false);
  assert.ok(env.permissionOverwrites.calls.some(call => call[1] === 'friend' && call[3] === 1), 'Un miembro se edita como miembro');
  assert.equal(env.permissionOverwrites.calls.some(call => call[1] === 'quiet'), false);
  assert.match(await env.run('desbloquear'), /desbloqueado/);
  assert.equal(cache.get('vip').allow.has(P.SendMessages), true);
  assert.equal(cache.get('friend').allow.has(P.SendMessages), true);
  assert.equal(cache.get('friend').deny.has(P.CreatePublicThreads), true);
  assert.equal(cache.get('quiet').deny.has(P.SendMessages), true);
});

test('/desbloquear lee los permisos reales aunque discord.js no actualice la caché al editar', async () => {
  const env = setup({ staleCache: true });
  env.permissionOverwrites.seed(GUILD, { SendMessages: true }, {});
  assert.match(await env.run('bloquear'), /bloqueado/);
  assert.equal(env.permissionOverwrites.real.has(STAFF_ROLE), true);
  assert.equal(env.permissionOverwrites.cache.has(STAFF_ROLE), false, 'La caché todavía no ve el permiso creado');
  assert.match(await env.run('desbloquear'), /desbloqueado/);
  assert.equal(env.permissionOverwrites.real.has(STAFF_ROLE), false, 'Se borra el permiso que creó /bloquear');
  assert.equal(env.permissionOverwrites.real.get(GUILD).allow.has(P.SendMessages), true);
  assert.equal(env.permissionOverwrites.real.get(GUILD).deny.bitfield, 0n);
});

test('/modo-lento ajusta y desactiva', async () => {
  const env = setup();
  assert.match(await env.run('modo-lento', { segundos: 30 }), /30 segundos/);
  assert.equal(env.textChannel.rate, 30);
  assert.match(await env.run('modo-lento', { segundos: 0 }), /desactivado/);
});
