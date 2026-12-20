const { SlashCommandBuilder, PermissionFlagsBits: P, InteractionContextType, ChannelType } = require('discord.js');
const { parseDuration } = require('./moderation');
const { BoundedMap } = require('../storage/boundedMap');

// Cada comando exige el rol de staff y, además, el permiso de Discord de su acción: TARS no presta sus
// propios permisos. El mismo permiso oculta el comando a quien no lo tiene.
const REQUIRED = { ban: 'BanMembers', unban: 'BanMembers', kick: 'KickMembers', mute: 'ModerateMembers', unmute: 'ModerateMembers',
  warn: 'ModerateMembers', advertencias: 'ModerateMembers', 'borrar-advertencias': 'ModerateMembers', bloquear: 'ManageChannels', desbloquear: 'ManageChannels', 'modo-lento': 'ManageChannels' };
const PERMISSION_NAMES = { BanMembers: 'Banear miembros', KickMembers: 'Expulsar miembros', ModerateMembers: 'Moderar miembros', ManageChannels: 'Gestionar canales' };
// Los comandos de canal comprueban el permiso en el canal elegido, no en todo el servidor.
const CHANNEL_COMMANDS = new Set(['bloquear', 'desbloquear', 'modo-lento']);
// Comandos reservados al rol Líder (leaderRoleIds en config/automod.json) y al dueño.
const LEADER_COMMANDS = new Set(['borrar-advertencias']);
// Freno ante una cuenta de staff comprometida: baneos y expulsiones por persona en una ventana corta.
const SANCTION_LIMIT = 10, SANCTION_WINDOW_MS = 10 * 60000;
const base = (name, description) => new SlashCommandBuilder().setName(name).setDescription(description)
  .setDefaultMemberPermissions(P[REQUIRED[name]]).setContexts(InteractionContextType.Guild);
const user = (description = 'Usuario') => option => option.setName('usuario').setDescription(description).setRequired(true);
const reason = (required = false) => option => option.setName('motivo').setDescription('Motivo (queda registrado)').setMaxLength(400).setRequired(required);
const TEXT_CHANNELS = [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildVoice, ChannelType.GuildForum];
const channel = option => option.setName('canal').setDescription('Canal (por defecto, el actual)').addChannelTypes(...TEXT_CHANNELS);

const DEFINITIONS = [
  base('ban', 'Staff: banea a un usuario del servidor').addUserOption(user('Usuario o ID a banear')).addStringOption(reason())
    .addIntegerOption(option => option.setName('borrar_mensajes').setDescription('Borrar sus mensajes de los últimos días (0 a 7)').setMinValue(0).setMaxValue(7)),
  base('unban', 'Staff: retira el baneo de un usuario').addUserOption(user('Usuario o ID a desbanear')).addStringOption(reason()),
  base('kick', 'Staff: expulsa a un usuario del servidor').addUserOption(user('Usuario a expulsar')).addStringOption(reason()),
  base('mute', 'Staff: timeout de Discord (no puede escribir, reaccionar ni hablar)').addUserOption(user('Usuario a silenciar'))
    .addStringOption(option => option.setName('duracion').setDescription('Ejemplos: 10m, 2h, 1d (máximo 28 días)').setRequired(true).setMaxLength(20))
    .addStringOption(reason()),
  base('unmute', 'Staff: retira el timeout (y el mute de texto de TARS, si existe)').addUserOption(user('Usuario')).addStringOption(reason()),
  base('warn', 'Staff: advertencia; mismo contador que TARS (máximo 3 en 7 días)').addUserOption(user('Usuario a advertir')).addStringOption(reason(true)),
  base('advertencias', 'Staff: muestra las advertencias de un usuario en los últimos 7 días').addUserOption(user('Usuario')),
  base('borrar-advertencias', 'Líder: borra el historial de advertencias de un usuario').addUserOption(user('Usuario')).addStringOption(reason()),
  base('bloquear', 'Staff: impide escribir en un canal a todos excepto al staff').addChannelOption(channel).addStringOption(reason()),
  base('desbloquear', 'Staff: restaura un canal bloqueado con /bloquear').addChannelOption(channel),
  base('modo-lento', 'Staff: segundos de espera entre mensajes (0 lo desactiva)')
    .addIntegerOption(option => option.setName('segundos').setDescription('0 a 21600 (6 horas)').setMinValue(0).setMaxValue(21600).setRequired(true))
    .addChannelOption(channel),
];
const NAMES = new Set(DEFINITIONS.map(definition => definition.name));
const LOCK_BITS = ['SendMessages', 'SendMessagesInThreads', 'CreatePublicThreads', 'CreatePrivateThreads'];
const STAFF_BITS = ['SendMessages', 'SendMessagesInThreads'];
const fail = message => Object.assign(new Error(message), { userFacing: true });
// Rechazo que además queda registrado en el canal de moderación.
const deny = (message, record) => Object.assign(fail(message), { record });
const clip = (text, max) => text.length > max ? `${text.slice(0, max - 1)}…` : text;
const warningLines = list => list.map(entry => `• <t:${Math.floor(entry.time / 1000)}:R> — ` +
  `${entry.by === 'TARS' ? 'TARS (automática)' : `<@${entry.by}>`}: ${clip(entry.reason || 'sin detalle', 200)}`).join('\n');

function createStaffCommands({ autoMod, textMutes, staffRoleIds = guildId => autoMod.staffRoles(guildId),
  leaderRoleIds = guildId => autoMod.leaderRoles(guildId), now = Date.now }) {
  const isStaff = (member, guild) => member?.id === guild.ownerId || autoMod.isStaff(member, guild);
  const isLeader = (member, guild) => {
    const roles = leaderRoleIds(guild.id);
    return member?.id === guild.ownerId || !!member?.roles?.cache?.some(role => roles.includes(role.id));
  };
  const sanctions = new BoundedMap(500);

  function checkSanctionLimit(guild, actor, name, targetId) {
    if (actor.id === guild.ownerId) return;
    const key = `${guild.id}:${actor.id}`, time = now();
    const recent = (sanctions.get(key) || []).filter(at => time - at < SANCTION_WINDOW_MS);
    if (recent.length >= SANCTION_LIMIT) {
      sanctions.set(key, recent);
      throw deny(`Alcanzaste el límite de ${SANCTION_LIMIT} baneos o expulsiones en 10 minutos. Espera o pide al dueño que continúe.`,
        `🚫 <@${actor.id}> alcanzó el límite de ${SANCTION_LIMIT} baneos/expulsiones en 10 minutos: **/${name}** sobre <@${targetId}> no se ejecutó.`);
    }
    sanctions.set(key, [...recent, time]);
  }

  function checkTarget(guild, actor, member) {
    if (member.id === actor.id) throw fail('No puedes usar esto sobre ti mismo.');
    if (member.id === guild.ownerId) throw fail('No se puede sancionar al dueño del servidor.');
    if (member.id === guild.members.me?.id) throw fail('No puedo aplicarme sanciones a mí mismo.');
    if (actor.id !== guild.ownerId && isStaff(member, guild)) throw fail('No puedes sancionar a otro miembro del staff.');
    if (actor.id !== guild.ownerId && actor.roles.highest.comparePositionTo(member.roles.highest) <= 0) {
      throw fail('Solo puedes sancionar a miembros con un rol inferior al tuyo.');
    }
  }

  async function fetchMember(guild, id, required = true) {
    try { return await guild.members.fetch({ user: id, force: true }); }
    catch (error) {
      if (error.code === 10007 || error.code === 10013) { if (required) throw fail('Ese usuario no está en el servidor.'); return null; }
      throw error;
    }
  }

  // El aviso privado nunca bloquea la sanción: MD cerrados o lentos se ignoran.
  async function notifyPrivately(target, text) {
    await Promise.race([target.send({ content: text, allowedMentions: { parse: [] } }).catch(() => {}), new Promise(resolve => setTimeout(resolve, 5000).unref?.())]);
  }

  function targetChannel(interaction, actor) {
    const selected = interaction.options.getChannel('canal') || interaction.channel;
    if (!selected?.permissionOverwrites || selected.isThread?.()) throw fail('Elige un canal de texto, voz o foro del servidor (no un hilo).');
    if (!selected.permissionsFor?.(actor)?.has([P.ViewChannel, P.ManageChannels])) {
      throw deny('Necesitas Ver canal y Gestionar canales en ese canal.',
        `⛔ <@${actor.id}> intentó usar **/${interaction.commandName}** en <#${selected.id}> sin Gestionar canales allí.`);
    }
    return selected;
  }

  async function run(interaction, guild, actor, motivo, auditReason) {
    const name = interaction.commandName;
    const target = interaction.options.getUser('usuario');
    const by = `<@${actor.id}>`;
    // Cada acción queda en el canal de moderación como una línea legible.
    const finish = async (summary, record) => {
      if (record) await autoMod.recordStaffAction(guild.id, record);
      return summary;
    };
    const acknowledged = async userId => {
      const count = await autoMod.acknowledgeUser(guild.id, userId, interaction.user, `/${name}`);
      return count ? ' La alerta de amenaza pendiente quedó marcada como atendida.' : '';
    };

    if (name === 'ban') {
      const member = await fetchMember(guild, target.id, false);
      if (member) {
        checkTarget(guild, actor, member);
        if (!member.bannable) throw fail('TARS no puede banear a ese usuario por jerarquía de roles.');
      }
      const existing = await guild.bans.fetch({ user: target.id, force: true }).catch(error => { if (error.code === 10026) return null; throw error; });
      if (existing) throw fail('Ese usuario ya está baneado.');
      checkSanctionLimit(guild, actor, name, target.id);
      if (member) await notifyPrivately(target, `Has sido baneado de **${guild.name}**. Motivo: ${motivo}`);
      const days = interaction.options.getInteger('borrar_mensajes') ?? 0;
      await guild.members.ban(target.id, { reason: auditReason, deleteMessageSeconds: days * 86400 });
      const note = await acknowledged(target.id);
      return finish(`🔨 <@${target.id}> baneado.${note}`, `🔨 **/ban** · ${by} baneó a <@${target.id}>${days ? ` (borró ${days} día(s) de mensajes)` : ''} · motivo: ${motivo}`, target.id);
    }
    if (name === 'unban') {
      try { await guild.bans.remove(target.id, auditReason); }
      catch (error) { if (error.code === 10026) throw fail('Ese usuario no está baneado.'); throw error; }
      return finish(`✅ Baneo retirado a <@${target.id}>.`, `✅ **/unban** · ${by} desbaneó a <@${target.id}> · motivo: ${motivo}`, target.id);
    }
    if (name === 'kick') {
      const member = await fetchMember(guild, target.id);
      checkTarget(guild, actor, member);
      if (!member.kickable) throw fail('TARS no puede expulsar a ese usuario por jerarquía de roles.');
      checkSanctionLimit(guild, actor, name, target.id);
      await notifyPrivately(target, `Has sido expulsado de **${guild.name}**. Motivo: ${motivo}`);
      await member.kick(auditReason);
      const note = await acknowledged(target.id);
      return finish(`👢 <@${target.id}> expulsado.${note}`, `👢 **/kick** · ${by} expulsó a <@${target.id}> · motivo: ${motivo}`, target.id);
    }
    if (name === 'mute') {
      const label = interaction.options.getString('duracion').trim();
      const duration = parseDuration(label);
      if (!duration) throw fail('Duración inválida. Usa un número entero con unidad, entre 1 segundo y 28 días: `30m`, `2h`, `1d`, `10 minutos`.');
      const member = await fetchMember(guild, target.id);
      checkTarget(guild, actor, member);
      if (!member.moderatable) throw fail('TARS no puede silenciar a ese usuario (jerarquía o es administrador).');
      await member.timeout(duration, auditReason);
      const note = await acknowledged(target.id);
      return finish(`🔇 <@${target.id}> silenciado por ${label}.${note}`, `🔇 **/mute** · ${by} silenció a <@${target.id}> por ${label} · motivo: ${motivo}`, target.id);
    }
    if (name === 'unmute') {
      const member = await fetchMember(guild, target.id);
      // Retirar un silencio sigue las mismas reglas que aplicarlo: nadie se lo quita a sí mismo ni a otro staff.
      checkTarget(guild, actor, member);
      const results = [];
      if (member.isCommunicationDisabled()) {
        if (!member.moderatable) throw fail('TARS no puede modificar a ese usuario por jerarquía de roles.');
        await member.timeout(null, auditReason);
        results.push('timeout retirado');
      }
      if (await textMutes?.unmute?.(guild, target.id, auditReason).catch(() => false)) results.push('mute de texto retirado');
      if (!results.length) throw fail('Ese usuario no tiene timeout ni mute de texto activo.');
      return finish(`🔊 <@${target.id}>: ${results.join(' y ')}.`, `🔊 **/unmute** · ${by} quitó el silencio a <@${target.id}> (${results.join(' y ')}) · motivo: ${motivo}`, target.id);
    }
    const limit = autoMod.warningLimit;
    if (name === 'warn') {
      const member = await fetchMember(guild, target.id);
      checkTarget(guild, actor, member);
      const count = await autoMod.addWarning(guild, interaction.channel, target.id, interaction.user, motivo);
      // En el límite no se suma nada: solo quien ejecutó el comando ve el aviso (respuesta efímera).
      if (!count) {
        return `⛔ <@${target.id}> ya fue advertido ${limit} veces en los últimos 7 días (${limit}/${limit}). No se registró otra advertencia.\n` +
          `**Motivos:**\n${warningLines(autoMod.recentWarnings(guild.id, target.id))}\n` +
          'Puedes aplicar otra sanción (/mute, /kick o /ban) o reiniciar su historial con /borrar-advertencias.';
      }
      await interaction.channel?.send({ content: `⚠️ <@${target.id}> — Advertencia ${count}/${limit} del staff: ${clip(motivo, 300)}`, allowedMentions: { users: [target.id] } }).catch(() => {});
      return finish(`⚠️ Advertencia registrada a <@${target.id}> (${count}/${limit} en 7 días).${count >= limit ? ' Se avisó al staff por reincidencia.' : ''}`,
        `⚠️ **/warn** · ${by} advirtió a <@${target.id}> (${count}/${limit}) · motivo: ${motivo}`, target.id);
    }
    if (name === 'advertencias') {
      const list = autoMod.recentWarnings(guild.id, target.id);
      if (!list.length) return `<@${target.id}> no tiene advertencias en los últimos 7 días.`;
      return `**Advertencias de <@${target.id}> (últimos 7 días): ${list.length}/${limit}${list.length >= limit ? ' · límite alcanzado' : ''}**\n` + warningLines(list);
    }
    if (name === 'borrar-advertencias') {
      // Quitar advertencias sigue las reglas de objetivo; si ya no está en el servidor, no hay jerarquía que revisar.
      const member = await fetchMember(guild, target.id, false);
      if (member) checkTarget(guild, actor, member);
      const count = await autoMod.clearWarnings(guild.id, target.id);
      if (!count) throw fail(`<@${target.id}> no tiene advertencias en los últimos 7 días.`);
      const label = `${count} advertencia${count === 1 ? '' : 's'}`;
      return finish(`🧹 Historial de advertencias de <@${target.id}> borrado (${label}). Su contador vuelve a 0/${limit}.`,
        `🧹 **/borrar-advertencias** · ${by} borró ${label} de <@${target.id}> · motivo: ${motivo}`);
    }
    if (name === 'bloquear') {
      const selected = targetChannel(interaction, actor);
      const locks = autoMod.locks();
      if (locks[selected.id]) throw fail('Ese canal ya está bloqueado. Usa /desbloquear.');
      const snapshot = id => {
        const overwrite = selected.permissionOverwrites.cache.get(id);
        return { id, existed: !!overwrite, bits: Object.fromEntries(LOCK_BITS.map(bit => [bit, overwrite?.allow.has(P[bit]) ? true : overwrite?.deny.has(P[bit]) ? false : null])) };
      };
      const roles = staffRoleIds(guild.id).filter(id => guild.roles.cache.has(id));
      // Un rol o miembro con permiso explícito de escribir anularía el bloqueo de @everyone: se neutraliza también.
      const others = [...selected.permissionOverwrites.cache.values()].filter(overwrite => overwrite.id !== guild.id &&
        !roles.includes(overwrite.id) && LOCK_BITS.some(bit => overwrite.allow.has(P[bit])));
      // Guardar el estado anterior antes de tocar nada para poder restaurarlo exactamente.
      locks[selected.id] = { guildId: guild.id, targets: [snapshot(guild.id), ...roles.map(snapshot),
        ...others.map(overwrite => ({ ...snapshot(overwrite.id), type: overwrite.type }))] };
      await autoMod.saveState();
      try {
        for (const id of roles) await selected.permissionOverwrites.edit(id, Object.fromEntries(STAFF_BITS.map(bit => [bit, true])), { type: 0, reason: auditReason });
        for (const overwrite of others) {
          await selected.permissionOverwrites.edit(overwrite.id, Object.fromEntries(LOCK_BITS.filter(bit => overwrite.allow.has(P[bit])).map(bit => [bit, null])),
            { type: overwrite.type, reason: auditReason });
        }
        await selected.permissionOverwrites.edit(guild.id, Object.fromEntries(LOCK_BITS.map(bit => [bit, false])), { type: 0, reason: auditReason });
      } catch (error) {
        await restoreLock(selected, locks[selected.id], auditReason).catch(() => {});
        delete locks[selected.id];
        await autoMod.saveState();
        throw error;
      }
      await selected.send?.({ content: `🔒 Canal bloqueado temporalmente por el staff. Motivo: ${clip(motivo, 300)}`, allowedMentions: { parse: [] } }).catch(() => {});
      return finish(`🔒 <#${selected.id}> bloqueado. Solo el staff puede escribir. Usa /desbloquear para restaurarlo.`,
        `🔒 **/bloquear** · ${by} bloqueó <#${selected.id}> · motivo: ${motivo}`);
    }
    if (name === 'desbloquear') {
      const selected = targetChannel(interaction, actor);
      const locks = autoMod.locks();
      if (!locks[selected.id]) throw fail('Ese canal no fue bloqueado con /bloquear.');
      await restoreLock(selected, locks[selected.id], auditReason);
      delete locks[selected.id];
      await autoMod.saveState();
      await selected.send?.({ content: '🔓 Canal desbloqueado. Ya se puede escribir con normalidad.', allowedMentions: { parse: [] } }).catch(() => {});
      return finish(`🔓 <#${selected.id}> desbloqueado.`, `🔓 **/desbloquear** · ${by} desbloqueó <#${selected.id}>`);
    }
    if (name === 'modo-lento') {
      const selected = targetChannel(interaction, actor);
      if (typeof selected.setRateLimitPerUser !== 'function') throw fail('Ese canal no admite modo lento.');
      const seconds = interaction.options.getInteger('segundos');
      await selected.setRateLimitPerUser(seconds, auditReason);
      const text = seconds ? `${seconds} segundos entre mensajes` : 'desactivado';
      return finish(`🐢 Modo lento en <#${selected.id}>: ${text}.`, `🐢 **/modo-lento** · ${by} en <#${selected.id}>: ${text}`);
    }
    throw fail('Comando desconocido.');
  }

  async function restoreLock(selected, lock, auditReason) {
    // Discord.js no actualiza la caché al editar permisos: se lee el estado real antes y después.
    const fresh = async () => (await selected.guild?.channels.fetch(selected.id, { force: true }).catch(() => null)) || selected;
    let channel = await fresh();
    for (const target of lock.targets) {
      if (!channel.permissionOverwrites.cache.get(target.id)) continue;
      // Los bloqueos anteriores a este cambio solo guardaban roles (tipo 0).
      await channel.permissionOverwrites.edit(target.id, target.bits, { type: target.type ?? 0, reason: auditReason });
      if (target.existed) continue;
      channel = await fresh();
      const remaining = channel.permissionOverwrites.cache.get(target.id);
      if (remaining && remaining.allow.bitfield === 0n && remaining.deny.bitfield === 0n) {
        await channel.permissionOverwrites.delete(target.id, auditReason);
      }
    }
  }

  async function handle(interaction) {
    await interaction.deferReply({ flags: 64 });
    const reply = content => interaction.editReply({ content: clip(content, 1900), allowedMentions: { parse: [] } });
    const guild = interaction.guild;
    if (!guild) return reply('Este comando solo funciona dentro del servidor.');
    try {
      const actor = await guild.members.fetch({ user: interaction.user.id, force: true });
      if (!isStaff(actor, guild)) {
        await autoMod.recordStaffAction(guild.id, `⛔ <@${actor.id}> intentó usar **/${interaction.commandName}** sin rol de staff.`);
        return reply('Este comando es solo para el staff (Líder, Admin y rangos de moderación).');
      }
      if (LEADER_COMMANDS.has(interaction.commandName) && !isLeader(actor, guild)) {
        throw deny(`/${interaction.commandName} es exclusivo del rol Líder.`,
          `⛔ <@${actor.id}> intentó usar **/${interaction.commandName}** sin el rol Líder.`);
      }
      const permission = REQUIRED[interaction.commandName];
      if (permission && !CHANNEL_COMMANDS.has(interaction.commandName) && !actor.permissions.has(P[permission])) {
        throw deny(`Necesitas el permiso «${PERMISSION_NAMES[permission]}» de Discord para usar /${interaction.commandName}.`,
          `⛔ <@${actor.id}> intentó usar **/${interaction.commandName}** sin el permiso ${PERMISSION_NAMES[permission]}.`);
      }
      const motivo = (interaction.options.getString('motivo') || 'Sin motivo indicado').trim();
      const auditReason = clip(`${motivo} — por ${interaction.user.username} (${interaction.user.id}) vía TARS`, 500);
      return reply(await run(interaction, guild, actor, motivo, auditReason));
    } catch (error) {
      if (error.userFacing) {
        if (error.record) await autoMod.recordStaffAction(guild.id, error.record).catch(() => {});
        return reply(error.message);
      }
      console.error('[staff]', interaction.commandName, error.message);
      await autoMod.recordStaffAction(guild.id, `❌ **/${interaction.commandName}** de <@${interaction.user.id}> falló (código ${error.code || 'desconocido'}).`).catch(() => {});
      if (error.code === 50013 || error.code === 50001) return reply('Discord rechazó la acción. Revisa los permisos y la jerarquía del rol de TARS.');
      return reply('No pude completar la acción. Inténtalo de nuevo.');
    }
  }

  return { definitions: DEFINITIONS, handles: name => NAMES.has(name), handle };
}

module.exports = { createStaffCommands, STAFF_COMMAND_NAMES: NAMES };
