const { SlashCommandBuilder, PermissionFlagsBits: P, InteractionContextType, ChannelType } = require('discord.js');
const { parseDuration } = require('./moderation');

// Oculto para quien no tenga Moderar miembros; todos los roles de staff lo tienen. El código exige además el rol.
const base = (name, description) => new SlashCommandBuilder().setName(name).setDescription(description)
  .setDefaultMemberPermissions(P.ModerateMembers).setContexts(InteractionContextType.Guild);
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
  base('warn', 'Staff: advertencia; suma al mismo contador que TARS (3 en 7 días = reincidencia)').addUserOption(user('Usuario a advertir')).addStringOption(reason(true)),
  base('advertencias', 'Staff: muestra las advertencias de un usuario en los últimos 7 días').addUserOption(user('Usuario')),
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
const clip = (text, max) => text.length > max ? `${text.slice(0, max - 1)}…` : text;

function createStaffCommands({ autoMod, textMutes, sendLog = async () => {}, staffRoleIds = guildId => autoMod.staffRoles(guildId) }) {
  const isStaff = (member, guild) => member?.id === guild.ownerId || autoMod.isStaff(member, guild);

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

  function targetChannel(interaction) {
    const selected = interaction.options.getChannel('canal') || interaction.channel;
    if (!selected?.permissionOverwrites || selected.isThread?.()) throw fail('Elige un canal de texto, voz o foro del servidor (no un hilo).');
    return selected;
  }

  async function run(interaction, guild, actor, motivo, auditReason) {
    const name = interaction.commandName;
    const target = interaction.options.getUser('usuario');
    const by = `<@${actor.id}>`;
    const finish = async (summary, record, objetivo) => {
      void sendLog('moderacion_staff', { servidor_id: guild.id, ejecutor_id: actor.id, objetivo_id: objetivo, comando: name, resultado: 'ok' });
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
    if (name === 'warn') {
      const member = await fetchMember(guild, target.id);
      checkTarget(guild, actor, member);
      const count = await autoMod.addWarning(guild, interaction.channel, target.id, interaction.user, motivo);
      await interaction.channel?.send({ content: `⚠️ <@${target.id}> — Advertencia ${count}/3 del staff: ${clip(motivo, 300)}`, allowedMentions: { users: [target.id] } }).catch(() => {});
      return finish(`⚠️ Advertencia registrada a <@${target.id}> (${count}/3 en 7 días).${count >= 3 ? ' Se avisó al staff por reincidencia.' : ''}`,
        `⚠️ **/warn** · ${by} advirtió a <@${target.id}> (${count}/3) · motivo: ${motivo}`, target.id);
    }
    if (name === 'advertencias') {
      const list = autoMod.recentWarnings(guild.id, target.id);
      if (!list.length) return `<@${target.id}> no tiene advertencias en los últimos 7 días.`;
      return `**Advertencias de <@${target.id}> (últimos 7 días): ${list.length}/3**\n` + list.map(entry =>
        `• <t:${Math.floor(entry.time / 1000)}:R> — ${entry.by === 'TARS' ? 'TARS (automática)' : `<@${entry.by}>`}: ${clip(entry.reason || 'sin detalle', 200)}`).join('\n');
    }
    if (name === 'bloquear') {
      const selected = targetChannel(interaction);
      const locks = autoMod.locks();
      if (locks[selected.id]) throw fail('Ese canal ya está bloqueado. Usa /desbloquear.');
      const snapshot = id => {
        const overwrite = selected.permissionOverwrites.cache.get(id);
        return { id, existed: !!overwrite, bits: Object.fromEntries(LOCK_BITS.map(bit => [bit, overwrite?.allow.has(P[bit]) ? true : overwrite?.deny.has(P[bit]) ? false : null])) };
      };
      const roles = staffRoleIds(guild.id).filter(id => guild.roles.cache.has(id));
      // Guardar el estado anterior antes de tocar nada para poder restaurarlo exactamente.
      locks[selected.id] = { guildId: guild.id, targets: [snapshot(guild.id), ...roles.map(snapshot)] };
      await autoMod.saveState();
      try {
        for (const id of roles) await selected.permissionOverwrites.edit(id, Object.fromEntries(STAFF_BITS.map(bit => [bit, true])), { type: 0, reason: auditReason });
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
      const selected = targetChannel(interaction);
      const locks = autoMod.locks();
      if (!locks[selected.id]) throw fail('Ese canal no fue bloqueado con /bloquear.');
      await restoreLock(selected, locks[selected.id], auditReason);
      delete locks[selected.id];
      await autoMod.saveState();
      await selected.send?.({ content: '🔓 Canal desbloqueado. Ya se puede escribir con normalidad.', allowedMentions: { parse: [] } }).catch(() => {});
      return finish(`🔓 <#${selected.id}> desbloqueado.`, `🔓 **/desbloquear** · ${by} desbloqueó <#${selected.id}>`);
    }
    if (name === 'modo-lento') {
      const selected = targetChannel(interaction);
      if (typeof selected.setRateLimitPerUser !== 'function') throw fail('Ese canal no admite modo lento.');
      const seconds = interaction.options.getInteger('segundos');
      await selected.setRateLimitPerUser(seconds, auditReason);
      const text = seconds ? `${seconds} segundos entre mensajes` : 'desactivado';
      return finish(`🐢 Modo lento en <#${selected.id}>: ${text}.`, `🐢 **/modo-lento** · ${by} en <#${selected.id}>: ${text}`);
    }
    throw fail('Comando desconocido.');
  }

  async function restoreLock(selected, lock, auditReason) {
    for (const target of lock.targets) {
      const current = selected.permissionOverwrites.cache.get(target.id);
      if (!current) continue;
      await selected.permissionOverwrites.edit(target.id, target.bits, { type: 0, reason: auditReason });
      const remaining = selected.permissionOverwrites.cache.get(target.id);
      if (!target.existed && remaining && remaining.allow.bitfield === 0n && remaining.deny.bitfield === 0n) {
        await selected.permissionOverwrites.delete(target.id, auditReason);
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
        void sendLog('moderacion_staff', { servidor_id: guild.id, ejecutor_id: actor.id, comando: interaction.commandName, resultado: 'denegado' });
        return reply('Este comando es solo para el staff (Líder, Admin y rangos de moderación).');
      }
      const motivo = (interaction.options.getString('motivo') || 'Sin motivo indicado').trim();
      const auditReason = clip(`${motivo} — por ${interaction.user.username} (${interaction.user.id}) vía TARS`, 500);
      return reply(await run(interaction, guild, actor, motivo, auditReason));
    } catch (error) {
      if (error.userFacing) return reply(error.message);
      console.error('[staff]', interaction.commandName, error.message);
      void sendLog('moderacion_staff', { servidor_id: guild.id, ejecutor_id: interaction.user.id, comando: interaction.commandName, codigo: error.code || 'error', resultado: 'fallo' });
      if (error.code === 50013 || error.code === 50001) return reply('Discord rechazó la acción. Revisa los permisos y la jerarquía del rol de TARS.');
      return reply('No pude completar la acción. Inténtalo de nuevo.');
    }
  }

  return { definitions: DEFINITIONS, handles: name => NAMES.has(name), handle };
}

module.exports = { createStaffCommands, STAFF_COMMAND_NAMES: NAMES };
