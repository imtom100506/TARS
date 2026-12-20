const { PermissionFlagsBits: P, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { BoundedMap } = require('../storage/boundedMap');
const { inviteCodes, scanText, scanAttachments, createSpamTracker } = require('./autoModFilter');
const { buildReview, parseVerdict } = require('./autoModReview');

const RULE_LABEL = { respeto: '1️⃣ Respeto', orden: '2️⃣ Orden', contenido: '3️⃣ Contenido', publicidad: '5️⃣ Publicidad', amenaza: '6️⃣ Amenazas' };
const WARNING_WINDOW = 7 * 86400000, REPEAT_LIMIT = 3, BUFFER = 40, REVIEW_SIZE = 25;
const clip = (text, max) => { const value = String(text || '').replace(/`/g, "'"); return value.length > max ? `${value.slice(0, max - 1)}…` : value; };

function createAutoMod({ client, complete, config = require('../../config/automod.json'), isModerator = () => false, store,
  ignoreChannelIds = () => [], now = Date.now, setTimer = (fn, ms) => setTimeout(fn, ms).unref?.(),
  batchSize = 30, batchIdleMs = 20 * 60000, respectDelayMs = 20000, minReviewGapMs = 60000 } = {}) {
  const spam = createSpamTracker({ now });
  const channels = new Map();
  const handled = new BoundedMap(5000);
  const cooldowns = new BoundedMap(2000);
  let state = { version: 1, warnings: {}, threats: [] }, loaded = !store, saving = Promise.resolve();

  const settings = guildId => config[guildId];
  // Registro legible en el canal de moderación (nunca en el de logs de conversación) para acciones
  // de TARS que no generan ya su propia alerta. El resto queda solo en la consola del proceso.
  const RECORDS = {
    borrar_invitacion: data => data.resultado === 'ok'
      ? `🤖 **TARS** borró una invitación a otro servidor de <@${data.usuario_id}> en <#${data.canal_id}> (5️⃣ Publicidad).`
      : `🤖 **TARS** no pudo borrar una invitación de <@${data.usuario_id}> en <#${data.canal_id}>: revisa sus permisos.`,
    advertencia_orden: data => `🤖 **TARS** advirtió a <@${data.usuario_id}> por 2️⃣ Orden en <#${data.canal_id}>` +
      ` (${data.resultado ? data.resultado.replace(/_/g, ' ') : 'canal equivocado o spam'}).`,
  };
  const log = (accion, data) => {
    const text = RECORDS[accion]?.(data);
    if (text) void recordStaffAction(data.servidor_id, text);
    else console.info('[automod]', accion, JSON.stringify(data));
  };
  const save = () => {
    if (!store) return Promise.resolve();
    saving = saving.then(() => store.write(JSON.stringify(state))).catch(error => console.error('[automod] No se pudo guardar el estado:', error.message));
    return saving;
  };

  async function start() {
    if (store) {
      try {
        const raw = await store.read();
        const data = raw ? JSON.parse(raw) : null;
        if (data?.version === 1 && Array.isArray(data.threats) && data.warnings && typeof data.warnings === 'object') state = data;
      } catch (error) { console.error('[automod] Estado no disponible; se usa memoria:', error.message); }
      loaded = true;
    }
    for (const threat of state.threats.filter(item => item.status === 'pendiente' && item.confirmed)) scheduleThreat(threat);
    setInterval(tick, 60000).unref?.();
  }

  function isExempt(member, guild) {
    if (!member) return false;
    if (member.id === guild.ownerId || member.permissions?.has?.(P.Administrator) || isModerator(member, guild.id)) return true;
    const roles = settings(guild.id)?.staffRoleIds || [];
    return !!member.roles?.cache?.some(role => roles.includes(role.id));
  }

  function remember(message) {
    const entry = channels.get(message.channelId) || { messages: [], fresh: 0, lastReview: now(), focus: new Set(), running: false, again: false, timer: null };
    channels.set(message.channelId, entry);
    const record = { id: message.id, authorId: message.author.id, authorName: message.member?.displayName || message.author.username,
      content: message.content || '', attachments: [...(message.attachments?.values?.() || [])].map(file => file.name || 'archivo'),
      url: message.url, time: now() };
    const index = entry.messages.findIndex(item => item.id === message.id);
    if (index >= 0) entry.messages[index] = record;
    else { entry.messages.push(record); entry.fresh++; }
    if (entry.messages.length > BUFFER) entry.messages.splice(0, entry.messages.length - BUFFER);
    return entry;
  }

  const mark = (messageId, rule) => handled.set(`${messageId}:${rule}`, true);
  const isNew = (messageIds, rule) => messageIds.some(id => !handled.has(`${id}:${rule}`));
  function cooling(key, ms) {
    const last = cooldowns.get(key);
    if (last && now() - last < ms) return true;
    cooldowns.set(key, now());
    return false;
  }

  async function deleteMessage(channel, messageId) {
    try { await (await channel.messages.fetch(messageId)).delete(); return true; }
    catch (error) { if (error.code !== 10008) console.warn('[automod] No se pudo borrar un mensaje:', error.message); return false; }
  }

  async function handleMessage(message, { edited = false } = {}) {
    if (!message.guild || message.author?.bot || message.system || !settings(message.guild.id) || !loaded) return;
    const guildConfig = settings(message.guild.id);
    if (message.channelId === guildConfig.alertChannelId || ignoreChannelIds(message.guild.id).includes(message.channelId)) return;
    const member = message.member || await message.guild.members.fetch(message.author.id).catch(() => null);
    if (isExempt(member, message.guild)) return;
    const entry = remember(message);
    const ids = { servidor_id: message.guild.id, canal_id: message.channelId, usuario_id: message.author.id };

    // 5️⃣ Publicidad: solo invitaciones de Discord a otros servidores; se borran sin más.
    const codes = inviteCodes(message.content);
    if (codes.length && !handled.has(`${message.id}:publicidad`)) {
      let foreign = false;
      for (const code of codes) {
        const invite = await client.fetchInvite(code).catch(() => null);
        if (invite?.guild?.id !== message.guild.id) { foreign = true; break; }
      }
      if (foreign) {
        mark(message.id, 'publicidad');
        log('borrar_invitacion', { ...ids, resultado: await deleteMessage(message.channel, message.id) ? 'ok' : 'fallo' });
      }
    }

    // 2️⃣ Orden: el spam se detecta localmente y solo recibe una advertencia.
    const spamReason = !edited && spam({ guildId: message.guild.id, userId: message.author.id, channelId: message.channelId,
      content: message.content, mentions: message.mentions?.users?.size || 0 });
    if (spamReason && !cooling(`orden:${message.guild.id}:${message.author.id}`, 120000)) {
      mark(message.id, 'orden');
      await notifyChannel(message.channel, [{ userId: message.author.id, rules: ['orden'] }], {});
      log('advertencia_orden', { ...ids, resultado: spamReason.replace(/\s/g, '_') });
    }

    const { signals, certainContent } = scanText(message.content);
    const fileSignal = scanAttachments([...(message.attachments?.values?.() || [])]);
    if (fileSignal) signals.add(fileSignal);
    if ((certainContent || fileSignal) && !handled.has(`${message.id}:contenido`)) {
      // Señal inequívoca (dominio +18, phishing, ejecutable): se actúa sin esperar a la IA.
      await apply(message.guild, message.channel, [{ userId: message.author.id, rules: ['contenido'], messageIds: [message.id],
        severity: 'alta', reasons: ['Enlace o archivo peligroso/+18 detectado automáticamente.'] }], { confirmed: true, entry });
    }
    if (signals.has('amenaza') || (signals.has('contenido') && !certainContent && !fileSignal)) return schedule(message.channel, entry, message.id, 3000, true);
    if (signals.has('respeto')) return schedule(message.channel, entry, message.id, respectDelayMs);
    if (entry.fresh >= batchSize) return schedule(message.channel, entry, null, 0);
  }

  function schedule(channel, entry, focusId, delay, urgent = false) {
    if (focusId) entry.focus.add(focusId);
    if (entry.timer) return;
    // Amenazas y contenido dudoso se revisan casi al instante; el resto respeta una pausa mínima por canal.
    const wait = urgent ? delay : Math.max(delay, entry.lastReview + minReviewGapMs - now());
    entry.timer = setTimer(() => { entry.timer = null; void review(channel, entry); }, wait);
  }

  function tick() {
    for (const [channelId, entry] of channels) {
      if (!entry.timer && !entry.running && entry.fresh >= 5 && now() - entry.lastReview >= batchIdleMs) {
        const channel = client.channels.cache.get(channelId);
        if (channel) void review(channel, entry);
      }
    }
  }

  async function review(channel, entry) {
    if (entry.running) { entry.again = true; return; }
    entry.running = true;
    const focus = [...entry.focus];
    entry.focus.clear();
    entry.fresh = 0;
    entry.lastReview = now();
    const messages = entry.messages.slice(-REVIEW_SIZE);
    try {
      const raw = await complete(buildReview({ channelName: channel.name, channelTopic: channel.topic, messages, focusIds: focus }));
      const verdict = parseVerdict(raw, messages);
      // La IA solo decide respeto, orden, contenido y amenaza; la publicidad es exclusivamente local.
      const fresh = verdict.map(item => ({ ...item, rules: item.rules.filter(rule => rule !== 'publicidad' && isNew(item.messageIds, rule)) }))
        .filter(item => item.rules.length);
      if (fresh.length) await apply(channel.guild, channel, fresh, { confirmed: true, entry });
    } catch (error) {
      console.warn('[automod] Revisión por IA no disponible:', error.code || error.message);
      log('revision_ia_fallida', { servidor_id: channel.guild.id, canal_id: channel.id, codigo: error.code || 'error' });
      await fallback(channel, entry, focus);
    } finally {
      entry.running = false;
      if (entry.again || entry.focus.size) { entry.again = false; schedule(channel, entry, null, 0); }
    }
  }

  // Sin IA no se advierte ni se silencia a nadie: el staff recibe la sospecha para revisarla a mano.
  async function fallback(channel, entry, focus) {
    const suspects = new Map();
    for (const id of focus) {
      const record = entry.messages.find(item => item.id === id);
      if (!record) continue;
      const rules = [...scanText(record.content).signals].filter(rule => ['respeto', 'amenaza', 'contenido'].includes(rule) && isNew([id], rule));
      if (!rules.length) continue;
      const item = suspects.get(record.authorId) || { userId: record.authorId, rules: new Set(), messageIds: [], severity: 'media', reasons: ['Detectado por filtro local; la IA no estaba disponible para confirmar. Revisar manualmente.'] };
      rules.forEach(rule => item.rules.add(rule));
      item.messageIds.push(id);
      suspects.set(record.authorId, item);
    }
    const list = [...suspects.values()].map(item => ({ ...item, rules: [...item.rules] }));
    if (list.length) await apply(channel.guild, channel, list, { confirmed: false, entry });
  }

  async function apply(guild, channel, infractions, { confirmed, entry }) {
    const guildConfig = settings(guild.id);
    const notices = [], alertItems = [];
    let urgent = false, repeat = false;
    for (const item of infractions) {
      const ids = { servidor_id: guild.id, canal_id: channel.id, usuario_id: item.userId };
      item.rules.forEach(rule => item.messageIds.forEach(id => mark(id, rule)));
      if (item.rules.includes('contenido') && confirmed) {
        for (const id of item.messageIds) await deleteMessage(channel, id);
        log('borrar_contenido', ids);
      }
      if (item.rules.includes('respeto') && confirmed) {
        const { count, added } = pushWarning(guild.id, item.userId, { by: 'TARS', reason: clip(item.reasons.join(' '), 160) || 'Regla 1 (Respeto)' });
        item.warnings = count;
        item.atLimit = !added;
        if (count >= REPEAT_LIMIT) repeat = true;
        log('advertencia_respeto', { ...ids, cantidad: count, ...(added ? {} : { resultado: 'limite_alcanzado' }) });
      }
      if (item.rules.includes('amenaza')) urgent = true;
      if (item.rules.includes('orden') && confirmed && item.rules.length === 1) {
        if (!cooling(`orden:${guild.id}:${item.userId}`, 120000)) { notices.push({ ...item, rules: ['orden'] }); log('advertencia_orden', ids); }
        continue;
      }
      if (confirmed) notices.push(item);
      if (item.rules.some(rule => ['respeto', 'contenido', 'amenaza'].includes(rule))) alertItems.push(item);
    }
    if (notices.length) await notifyChannel(channel, notices, { confirmed });
    if (alertItems.length) await alertStaff(guild, channel, alertItems, { urgent, repeat, confirmed, entry, guildConfig });
    await save();
  }

  // Advertencias de TARS y del staff comparten contador. Formato antiguo: solo la marca de tiempo.
  const warningTime = entry => typeof entry === 'number' ? entry : entry?.time;
  function recentWarnings(guildId, userId) {
    return (state.warnings[`${guildId}:${userId}`] || []).filter(entry => now() - warningTime(entry) < WARNING_WINDOW)
      .map(entry => typeof entry === 'number' ? { time: entry, by: 'TARS', reason: '' } : entry);
  }
  // El contador se detiene en el límite: con 3 advertencias vigentes no se suma otra.
  function pushWarning(guildId, userId, { by, reason }) {
    const recent = recentWarnings(guildId, userId);
    if (recent.length >= REPEAT_LIMIT) return { count: REPEAT_LIMIT, added: false };
    const list = [...recent, { time: now(), by, reason }];
    state.warnings[`${guildId}:${userId}`] = list;
    for (const key of Object.keys(state.warnings)) {
      if (!state.warnings[key].some(entry => now() - warningTime(entry) < WARNING_WINDOW)) delete state.warnings[key];
    }
    return { count: list.length, added: true };
  }

  // Borra todo el historial del usuario y devuelve cuántas advertencias vigentes tenía.
  async function clearWarnings(guildId, userId) {
    const key = `${guildId}:${userId}`;
    const count = recentWarnings(guildId, userId).length;
    if (!state.warnings[key]) return 0;
    delete state.warnings[key];
    await save();
    log('advertencias_borradas', { servidor_id: guildId, usuario_id: userId, cantidad: count });
    return count;
  }

  // Advertencia manual del staff (/warn): mismo contador y misma alerta de reincidencia que TARS.
  // Devuelve 0 si el usuario ya estaba en el límite y no se registró nada.
  async function addWarning(guild, channel, userId, actor, reason) {
    const { count, added } = pushWarning(guild.id, userId, { by: actor.id, reason: clip(reason, 160) });
    if (!added) return 0;
    await save();
    log('advertencia_staff', { servidor_id: guild.id, usuario_id: userId, ejecutor_id: actor.id, cantidad: count });
    const guildConfig = settings(guild.id);
    if (count >= REPEAT_LIMIT && guildConfig) {
      await alertStaff(guild, channel, [{ userId, rules: ['respeto'], messageIds: [], severity: 'media', warnings: count,
        reasons: [`Advertencia manual de <@${actor.id}>: ${clip(reason, 200)}`] }], { urgent: false, repeat: true, confirmed: true, guildConfig });
    }
    return count;
  }

  async function recordStaffAction(guildId, content) {
    const alertChannelId = settings(guildId)?.alertChannelId;
    if (!alertChannelId) return;
    try {
      const channel = await client.channels.fetch(alertChannelId);
      await channel.send({ content: clip(content, 1990), allowedMentions: { parse: [] } });
    } catch (error) { console.warn('[automod] No se pudo registrar la acción del staff:', error.message); }
  }

  // Si el staff sanciona a alguien con una alerta de amenaza pendiente, esa alerta queda atendida.
  async function acknowledgeUser(guildId, userId, actor, command) {
    const pending = state.threats.filter(item => item.guildId === guildId && item.status === 'pendiente' && item.userIds.includes(userId));
    for (const threat of pending) await resolveThreat(threat.id, actor, 'atendido', `✅ Atendido: <@${actor.id}> aplicó ${command} a <@${userId}>. TARS no aplicará medidas.`);
    return pending.length;
  }

  async function notifyChannel(channel, items) {
    const lines = items.map(item => {
      const rules = item.rules.filter(rule => rule !== 'publicidad');
      if (rules.includes('amenaza')) return `🚨 <@${item.userId}> — ${rules.map(rule => RULE_LABEL[rule]).join(', ')}: las amenazas están prohibidas. El staff fue alertado.`;
      if (rules.includes('contenido')) return `⚠️ <@${item.userId}> — ${rules.map(rule => RULE_LABEL[rule]).join(', ')}: contenido no permitido eliminado. El staff fue notificado.`;
      if (rules.includes('respeto')) return item.atLimit
        ? `⚠️ <@${item.userId}> — Ya tiene ${REPEAT_LIMIT}/${REPEAT_LIMIT} advertencias y volvió a faltar a ${rules.map(rule => RULE_LABEL[rule]).join(', ')}. El staff fue avisado.`
        : `⚠️ <@${item.userId}> — Advertencia ${item.warnings || 1}/${REPEAT_LIMIT} por ${rules.map(rule => RULE_LABEL[rule]).join(', ')}: mantén el respeto con los demás.`;
      return `⚠️ <@${item.userId}> — ${RULE_LABEL.orden}: usa cada canal para lo que fue creado y no hagas spam.`;
    });
    if (!lines.length) return;
    try { await channel.send({ content: lines.join('\n'), allowedMentions: { users: items.map(item => item.userId) } }); }
    catch (error) { console.warn('[automod] No se pudo advertir en el canal:', error.message); }
  }

  async function alertStaff(guild, channel, items, { urgent, repeat, confirmed, entry, guildConfig }) {
    const alertChannel = await client.channels.fetch(guildConfig.alertChannelId).catch(() => null);
    if (!alertChannel?.isTextBased?.()) return log('alerta_sin_canal', { servidor_id: guild.id, resultado: 'fallo' });
    const roles = guildConfig.staffRoleIds || [];
    const title = urgent ? '🚨 **ALERTA URGENTE — Amenaza detectada**' : repeat ? '⚠️ **Reincidencia — 3 advertencias en 7 días**' : '⚠️ **Aviso de moderación**';
    const body = items.map(item => {
      const evidence = item.messageIds.map(id => entry?.messages.find(record => record.id === id)).filter(Boolean);
      const quotes = evidence.map(record => `> ${clip(record.content || `(adjuntos: ${record.attachments.join(', ')})`, 300).replace(/\n/g, ' ')}`).join('\n');
      const link = evidence[0]?.url ? ` · [ir al mensaje](${evidence[0].url})` : '';
      const warnings = item.warnings ? ` · advertencias: ${item.warnings}/${REPEAT_LIMIT}${item.atLimit ? ' (límite alcanzado: no se sumó otra)' : ''}` : '';
      return `**<@${item.userId}>** — ${item.rules.map(rule => RULE_LABEL[rule]).join(', ')} · gravedad ${item.severity}${warnings}${link}\n` +
        `${clip(item.reasons.join(' '), 300)}\n${quotes}`;
    }).join('\n\n');
    const threatUsers = items.filter(item => item.rules.includes('amenaza')).map(item => item.userId);
    const waitMinutes = guildConfig.threatWaitMinutes ?? 5;
    const footer = !confirmed ? '\n\n_La IA no pudo confirmar: revisión manual. TARS no aplicó medidas automáticas._'
      : threatUsers.length ? `\n\n**Si nadie pulsa "Atendido" en ${waitMinutes} minutos, TARS silenciará a ${threatUsers.map(id => `<@${id}>`).join(', ')} por ${guildConfig.threatTimeoutDays ?? 28} días.**` : '';
    const ping = urgent || repeat ? roles.map(id => `<@&${id}>`).join(' ') + '\n' : '';
    const content = clip(`${ping}${title} en <#${channel.id}>\n\n${body}${footer}`, 1990);
    const threat = threatUsers.length ? { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`, guildId: guild.id,
      channelId: channel.id, alertChannelId: alertChannel.id, userIds: threatUsers, confirmed, status: 'pendiente',
      due: now() + waitMinutes * 60000 } : null;
    const components = threat ? [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`automod:ack:${threat.id}`).setLabel('Atendido').setEmoji('✅').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`automod:mute:${threat.id}`).setLabel('Silenciar ahora').setEmoji('🔇').setStyle(ButtonStyle.Danger))] : [];
    try {
      const sent = await alertChannel.send({ content, components, allowedMentions: { roles: ping ? roles : [] } });
      log(urgent ? 'alerta_urgente' : 'alerta_staff', { servidor_id: guild.id, canal_id: channel.id });
      if (threat) {
        threat.alertMessageId = sent.id;
        state.threats = [...state.threats.filter(item => item.status === 'pendiente' || now() - item.due < 86400000), threat];
        if (confirmed) scheduleThreat(threat);
      }
    } catch (error) { console.error('[automod] No se pudo alertar al staff:', error.message); }
  }

  function scheduleThreat(threat) {
    setTimer(() => void resolveThreat(threat.id, null, 'sin_respuesta'), Math.max(0, threat.due - now()));
  }

  async function resolveThreat(threatId, actor, reason, note) {
    const threat = state.threats.find(item => item.id === threatId);
    if (!threat || threat.status !== 'pendiente') return null;
    threat.status = reason === 'atendido' ? 'atendido' : 'silenciado';
    await save();
    const guild = client.guilds.cache.get(threat.guildId);
    const results = [];
    if (threat.status === 'silenciado' && guild) {
      const days = settings(guild.id)?.threatTimeoutDays ?? 28;
      for (const userId of threat.userIds) {
        try {
          const member = await guild.members.fetch(userId);
          if (!member.moderatable) throw new Error('jerarquía o permisos insuficientes');
          await member.timeout(Math.min(days, 28) * 86400000, `TARS: amenaza (regla 6)${actor ? `, ordenado por ${actor.username}` : ', sin respuesta del staff'}`);
          results.push(`<@${userId}> silenciado ${days} días`);
          log('timeout_amenaza', { servidor_id: guild.id, usuario_id: userId, resultado: actor ? 'staff' : 'automatico' });
        } catch (error) {
          results.push(`<@${userId}>: no se pudo silenciar (${clip(error.message, 80)})`);
          log('timeout_amenaza', { servidor_id: guild.id, usuario_id: userId, resultado: 'fallo' });
        }
      }
    }
    const summary = threat.status === 'atendido' ? note || `✅ Atendido por <@${actor.id}>. TARS no aplicará medidas.`
      : `🔇 ${actor ? `Silenciado por orden de <@${actor.id}>` : 'Nadie respondió a tiempo; TARS actuó'}: ${results.join(', ')}.`;
    try {
      const channel = await client.channels.fetch(threat.alertChannelId);
      const message = await channel.messages.fetch(threat.alertMessageId);
      await message.edit({ content: clip(`${message.content}\n\n${summary}`, 2000), components: [], allowedMentions: { parse: [] } });
      if (!actor) await channel.send({ content: `${(settings(threat.guildId)?.staffRoleIds || []).map(id => `<@&${id}>`).join(' ')} ${summary}`,
        allowedMentions: { roles: settings(threat.guildId)?.staffRoleIds || [] } });
    } catch (error) { console.warn('[automod] No se pudo actualizar la alerta:', error.message); }
    return summary;
  }

  async function handleInteraction(interaction) {
    if (!interaction.isButton?.() || !interaction.customId.startsWith('automod:')) return false;
    const [, action, threatId] = interaction.customId.split(':');
    const member = interaction.member?.roles?.cache ? interaction.member : await interaction.guild?.members.fetch(interaction.user.id).catch(() => null);
    if (!interaction.guild || !isExempt(member, interaction.guild)) {
      await interaction.reply({ content: 'Solo el staff puede usar estos botones.', flags: 64 }).catch(() => {});
      return true;
    }
    // Como en /mute: silenciar exige el permiso de Discord de quien pulsa; TARS no presta el suyo.
    if (action === 'mute' && !member.permissions?.has?.(P.ModerateMembers)) {
      await recordStaffAction(interaction.guild.id, `⛔ <@${interaction.user.id}> intentó usar **Silenciar ahora** sin el permiso Moderar miembros.`);
      await interaction.reply({ content: 'Necesitas el permiso «Moderar miembros» de Discord para silenciar. Puedes marcarla como Atendido.', flags: 64 }).catch(() => {});
      return true;
    }
    await interaction.deferReply({ flags: 64 }).catch(() => {});
    const summary = await resolveThreat(threatId, interaction.user, action === 'ack' ? 'atendido' : 'silenciar');
    await interaction.editReply({ content: summary || 'Esta alerta ya fue resuelta.' }).catch(() => {});
    return true;
  }

  return { start, handleMessage, handleInteraction, review, apply, resolveThreat, addWarning, recentWarnings, clearWarnings, warningLimit: REPEAT_LIMIT,
    recordStaffAction, acknowledgeUser, isStaff: isExempt, staffRoles: guildId => settings(guildId)?.staffRoleIds || [], leaderRoles: guildId => settings(guildId)?.leaderRoleIds || [], locks: () => (state.locks ||= {}), saveState: save, state: () => state };
}

module.exports = { createAutoMod };
