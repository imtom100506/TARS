// Punto de entrada y raíz de composición de TARS: crea el cliente de Discord, conecta los servicios
// (ai/, activity/, bot/, moderation/, storage/, infra/) y enruta eventos y comandos. La lógica de cada
// dominio vive en su carpeta; ver docs/ARCHITECTURE.md.
require("dotenv").config({ quiet: true });
const radarPresence = require('./infra/radarPresence.cjs').startRadarPresence();
const { Client, GatewayIntentBits, Partials, REST, Routes, SlashCommandBuilder, PermissionFlagsBits, ActivityType, Events } = require("discord.js");
const { askAI, clearHistory, setBudget } = require("./ai/ai");
const keepAlive = require("./infra/keepAlive");
const { summaryCount, countFromText, splitResponse } = require("./bot/commandUtils");
const { stateChannelId, dataPath, llmRequestsPerMinute, automodDailyTokens, logChannelResolver } = require('./config');
const { conversationScope } = require('./ai/conversationScope');
const { createOperationalLog } = require('./infra/operationalLog');
const { createFileStore } = require('./storage/fileStore');
const { createRecentContext } = require('./ai/recentContext');
const { createRequestLimits } = require('./bot/requestLimits');
const { activityVisibility, hasModeratorRole, canReadHistory } = require('./bot/accessPolicy');
const { echoedViolation } = require('./ai/replyGuard');
const { createAI } = require('./ai/aiClient');
const { aiMetrics } = require('./ai/aiMetrics');
const { createAutoMod } = require('./moderation/autoMod');
const { createStaffCommands } = require('./moderation/staffCommands');
const { disconnectMember } = require('./moderation/disconnectMember');
const { HELP, commandReply } = require("./bot/botCapabilities");
const { timeReply, timeContext } = require('./bot/timeReply');
const { parseModeration, moderate } = require("./moderation/moderation");
const { createTextMutes } = require("./moderation/textMute");
const { createDiscordMuteStore } = require("./storage/muteStore");
const { createUsageBudget } = require("./ai/usageBudget");
const { deleteMessages, confirmDelete } = require('./moderation/deleteMessages');
const { createServerActivity, MARKER: ACTIVITY_MARKER } = require('./activity/serverActivity');
const { activityReply } = require('./activity/activityReply');
const { isActivityQuestion } = require('./activity/activityQuery');
const { createServerAudit, auditRequested } = require('./activity/serverAudit');
const { KICK_COMMAND, isAuditQuery } = require('./bot/commandIntent');
const { createServerMembers, isMemberCountQuestion } = require('./activity/serverMembers');
const serverMembers = createServerMembers();
const { createChannelKnowledge, isContentQuestion } = require('./bot/channelKnowledge');
const channelKnowledge = createChannelKnowledge();

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent, GatewayIntentBits.DirectMessages,
    GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildPresences, GatewayIntentBits.GuildVoiceStates, GatewayIntentBits.GuildModeration],
  partials: [Partials.Channel],
  ws: { large_threshold: 50 },
  rest: { timeout: 60000 },
  allowedMentions: { parse: [], repliedUser: false },
  presence: {
    status: 'online',
    activities: [{ name: 'Ayudando a la comunidad', type: ActivityType.Watching }],
  },
});
const sendLog = createOperationalLog(client);
const health = { activity: 0, mutes: 0, budget: 0 };
// El registro de actividad pesa más de 1 MB y cada guardado lo sube entero a Discord.
// Guardar cada minuto superaba el tráfico de salida que tolera el plan gratuito de Render.
// Al apagarse se guarda igualmente; ante una caída abrupta se pierden como máximo estos minutos.
const ACTIVITY_SAVE_MS = 10 * 60 * 1000;
const allowRequest = createRequestLimits();
const muteStateChannel = stateChannelId(process.env);
const activity = createServerActivity({ store: muteStateChannel ? createDiscordMuteStore(client, muteStateChannel,
  global.fetch, ACTIVITY_MARKER, 'tars-activity.json', { compress: true }) : undefined });
const activityError = error => { health.activity = 0; console.error('[actividad]', error.message); };
const audit = createServerAudit({ activity });
async function getAuditReply(guild, question, options) {
  if (!auditRequested(question)) return null;
  try { return await audit.reply(guild, question, options); }
  catch (error) { activityError(error); return 'Ahora no puedo consultar ese registro. Prueba de nuevo en un rato.'; }
}
client.on('guildAuditLogEntryCreate', (entry, guild) => { void audit.record(entry, guild).catch(activityError); });
const textMutes = createTextMutes({ store: muteStateChannel ? createDiscordMuteStore(client, muteStateChannel) : undefined });
const channelContext = createRecentContext();
const budget = createUsageBudget({ minuteRequests: llmRequestsPerMinute(process.env), store: muteStateChannel ? createDiscordMuteStore(client, muteStateChannel,
  global.fetch, 'TARS · Presupuesto IA · No borrar', 'tars-usage.json') : createFileStore(dataPath('usage.json', process.env)) });
setBudget(budget);
// La moderación automática usa su propio proveedor y presupuesto para no agotar las respuestas de chat.
const stateStore = (marker, file) => muteStateChannel ? createDiscordMuteStore(client, muteStateChannel, global.fetch, marker, file)
  : createFileStore(dataPath(file, process.env));
const moderationAI = createAI({ systemPrompt: '', spacingMs: 3000, purpose: 'moderacion', metrics: aiMetrics });
const moderationBudget = createUsageBudget({ minuteRequests: 4, dailyRequests: 300,
  dailyTokens: automodDailyTokens(process.env),
  store: stateStore('TARS · Presupuesto moderación · No borrar', 'tars-automod-usage.json') });
moderationAI.setBudget(moderationBudget);
const logChannelIds = logChannelResolver(process.env);
const autoMod = createAutoMod({ client, complete: messages => moderationAI.complete(messages),
  isModerator: hasModeratorRole, ignoreChannelIds: logChannelIds, store: stateStore('TARS · Moderación automática · No borrar', 'tars-automod.json') });
const autoModError = error => console.error('[automod]', error.message);
const staffCommands = createStaffCommands({ autoMod, textMutes });
// Un mute de texto también impide usar TARS, cuyas respuestas son públicas. /ayuda y /reset responden en privado.
const PRIVATE_COMMANDS = new Set(['ayuda', 'reset']);
const MUTED_REPLY = 'Tienes un mute de texto activo: no puedes usar TARS hasta que termine.';
async function mutedFromTars(guild, userId, command) {
  if (!guild || PRIVATE_COMMANDS.has(command)) return false;
  try { return await textMutes.isMuted(guild.id, userId); }
  catch (error) { console.error('[mute] No se pudo comprobar el mute de texto:', error.message); return false; }
}
const RULE_NAMES = { amenaza: 'una amenaza', respeto: 'insultos', contenido: 'contenido prohibido' };
// Respuesta pública de la IA: no repite lo que la moderación automática habría marcado en un mensaje humano.
async function publicReply(ctx, request, response) {
  const rule = ctx.guild && echoedViolation(request, response);
  if (!rule) return ctx.reply(response);
  void autoMod.recordStaffAction(ctx.guild.id, `🤖 **TARS** no publicó una respuesta pedida por <@${ctx.user.id}> en <#${ctx.channel.id}> porque repetía ${RULE_NAMES[rule]}.`);
  return ctx.reply('No voy a publicar eso. Reformula la petición sin insultos, amenazas ni contenido prohibido.');
}
client.on('voiceStateUpdate', (oldState, newState) => {
  void audit.voice(oldState, newState).catch(activityError);
  void activity.voice(oldState, newState).catch(activityError);
});
async function shutdown() {
  // Save while the Discord client can still upload the state attachment; never wait indefinitely.
  const timeout = new Promise(resolve => setTimeout(resolve, 10000).unref());
  await Promise.race([activity.flush().catch(activityError), timeout]);
  radarPresence?.stop();
  client.destroy();
  process.exit(0);
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
client.on('guildMemberAdd', member => { void activity.member(member, true).catch(activityError); });
client.on('guildMemberRemove', member => { void activity.member(member, false).catch(activityError); });
client.on('guildCreate', guild => { void activity.sync(guild).catch(activityError); });
client.on('shardDisconnect', (_, shardId) => {
  const ids = [...client.guilds.cache.values()].filter(g => g.shardId === shardId).map(g => g.id);
  void activity.pause(ids).catch(activityError);
});
const syncActivityShard = shardId => {
  for (const guild of client.guilds.cache.values()) if (guild.shardId === shardId) void activity.sync(guild).catch(activityError);
};
client.on('shardResume', syncActivityShard);
client.on('shardReady', syncActivityShard);

const commands = [
  new SlashCommandBuilder().setName("tars").setDescription("Habla con TARS")
    .addStringOption(o => o.setName("mensaje").setDescription("Tu mensaje para TARS").setRequired(true)),
  new SlashCommandBuilder().setName("reset").setDescription("Borra tu historial de conversación con TARS"),
  new SlashCommandBuilder().setName("ping").setDescription("Verifica si TARS está activo"),
  new SlashCommandBuilder().setName('borrar').setDescription('Borra mensajes recientes sin IA; más de 50 requiere confirmación')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .addIntegerOption(o => o.setName('cantidad').setDescription('Cantidad de mensajes (1 a 100)').setMinValue(1).setMaxValue(100).setRequired(true))
    .addUserOption(o => o.setName('usuario').setDescription('Filtrar por usuario (opcional)')),
  new SlashCommandBuilder().setName("ayuda").setDescription("Muestra todos los comandos disponibles"),
  new SlashCommandBuilder().setName("resumir").setDescription("TARS resume los últimos mensajes del canal")
    .addIntegerOption(o => o.setName("cantidad").setDescription("Mensajes a resumir (1 a 50)").setMinValue(1).setMaxValue(50)),
  new SlashCommandBuilder().setName("usuarios").setDescription("Lista usuarios conectados o con un rol específico")
    .addStringOption(o => o.setName("rol").setDescription("Nombre del rol a filtrar (opcional)")),
  ...staffCommands.definitions,
].map(command => command.toJSON());

client.once(Events.ClientReady, async () => {
  await activity.start(client.guilds.cache.values()).then(() => { health.activity = Date.now(); }).catch(activityError);
  const saveActivity = async () => {
    await activity.flush().then(() => { health.activity = Date.now(); }).catch(activityError);
    setTimeout(saveActivity, ACTIVITY_SAVE_MS).unref();
  };
  setTimeout(saveActivity, ACTIVITY_SAVE_MS).unref();
  console.log(`Bot conectado como: ${client.user.tag}`);
  void sendLog("conexion", { bot: client.user.tag, servidores: client.guilds.cache.size });
  const restoreMutes = async () => {
    try { health.mutes = await textMutes.sweep(client, sendLog) ? Date.now() : 0; }
    catch (error) { health.mutes = 0; console.error("No se pudo recuperar el registro de mutes de texto:", error.message); }
  };
  const checkBudget = async () => {
    try { await budget.check(); health.budget = Date.now(); }
    catch { health.budget = 0; console.error('[cuota] Almacenamiento no disponible.'); }
    setTimeout(checkBudget, 60000).unref();
  };
  await checkBudget();
  await restoreMutes();
  await autoMod.start().catch(autoModError);
  for (const guild of client.guilds.cache.values()) {
    try { await textMutes.syncGuild(guild); }
    catch (error) { health.mutes = 0; void sendLog("mute_texto_error", { servidor_id: guild.id, error: error.message }); }
  }
  // Evitar acumular revisiones si Discord tarda en responder.
  const reviewMutes = async () => {
    await restoreMutes();
    setTimeout(reviewMutes, 5000).unref();
  };
  setTimeout(reviewMutes, 5000).unref();
  try {
    const rest = new REST({ version: "10" }).setToken(process.env.DISCORD_TOKEN);
    await rest.put(Routes.applicationCommands(client.user.id), { body: commands });
  } catch (error) {
    console.error("Error registrando comandos:", error.message);
  }
});

client.on("channelCreate", channel => {
  void textMutes.syncChannel(channel).catch(error => {
    void sendLog("mute_texto_error", { canal_id: channel.id, error: error.message });
  });
});

async function getActivityContext(guild, question, requesterId, responseChannelId) {
  if (!guild || !isActivityQuestion(question)) return '';
  try {
    const canViewChannel = await activityVisibility(guild, requesterId, responseChannelId);
    return await activity.context(guild, question, requesterId, { canViewChannel });
  }
  catch (error) { if (error.code === 'ACTIVITY_PERIOD') throw error; activityError(error); return 'Estadísticas de actividad no disponibles por un error del registro. No inventes cifras.'; }
}

async function summarize(ctx, count) {
  if (!await canReadHistory(ctx.guild, ctx.channel, ctx.user.id)) {
    return ctx.reply('Necesitas Ver canal y Leer el historial de mensajes en este canal para pedir un resumen.');
  }
  const messages = await ctx.channel.messages.fetch({ limit: count });
  const selected = [...messages.values()].reverse().filter(message => !message.author.bot && message.id !== ctx.messageId);
  const history = selected.map(message => `${message.author.username}: ${message.content}`).join("\n");
  if (!history) return ctx.reply("No hay mensajes para resumir.");
  void sendLog("resumir", { usuario: ctx.user.username, canal: ctx.channel.name, cantidad: selected.length });
  const response = await askAI(ctx.user.id, `Resume estos mensajes del chat de Discord de forma breve y clara:\n\n${history}`, { brief: true, conversationId: conversationScope({ guildId: ctx.guild?.id, channelId: ctx.channel.id, userId: ctx.user.id }) });
  await ctx.reply(`**Resumen de ${selected.length} mensajes:**\n${response}`);
}

async function execute(ctx, command, argument) {
  void sendLog("mensaje", { usuario: ctx.user.username, mensaje: ctx.input ?? `/${command}${argument == null ? '' : ` ${argument}`}` });
  if (command === "ping") return ctx.reply(`Pong! Latencia: **${client.ws.ping}ms**`);
  if (command === "ayuda") return ctx.reply(HELP);
  if (command === "reset") {
    clearHistory(ctx.user.id);
    channelContext.clearUser(ctx.user.id);
    void sendLog("reset", { usuario: ctx.user.username });
    return ctx.reply("Historial borrado. Empezamos de cero.");
  }
  const text = String(argument ?? "").trim();
  const contentRequested = command === 'tars' && isContentQuestion(text);
  if (command === 'tars' && isAuditQuery(text)) return (ctx.privateReply || ctx.reply)(await getAuditReply(ctx.guild, text, { requesterId: ctx.user.id, channelId: ctx.channel.id }));
  if (command === 'borrar') return deleteMessages(ctx, text, { sendLog, clearContext: id => channelContext.delete(id) });
  const moderation = command === "tars" ? parseModeration(text) : null;
  if (moderation) return moderate(ctx, moderation, sendLog, textMutes, { isStaff: autoMod.isStaff });
  const directReply = command === "tars" ? commandReply(text) : null;
  if (directReply) return ctx.reply(directReply);
  // «Qué hora es (en Tokio)», «qué fecha es»: calculado en código, sin IA. Fechas DD-MM-YYYY.
  const timeAnswer = command === "tars" ? timeReply(text) : null;
  if (timeAnswer) return ctx.reply(timeAnswer);
  const isKick = command === "tars" && KICK_COMMAND.test(text);
  const isSummary = command === "resumir" || (command === "tars" && !contentRequested && /\bresum(?:e|ir)\b/i.test(text));
  if (!ctx.guild && (command === "usuarios" || isKick || isSummary)) {
    return ctx.reply("Este comando solo está disponible dentro de un servidor.");
  }
  if (command === "usuarios") {
    // Each listing downloads every member; share the per-user/per-server limits of other costly queries.
    if (!allowRequest(ctx.user.id, ctx.guild.id)) return ctx.reply('Dame un momento antes de hacer otra consulta.');
    await ctx.guild.members.fetch();
    void sendLog("usuarios", { usuario: ctx.user.username, filtro: text || "conectados" });
    const role = text ? ctx.guild.roles.cache.find(role => role.name.toLowerCase() === text.toLowerCase()) : null;
    if (text && !role) return ctx.reply(`No encontré el rol "${text}".`);
    const members = role ? role.members.filter(member => !member.user.bot) : ctx.guild.members.cache.filter(
      member => !member.user.bot && member.presence?.status && member.presence.status !== "offline");
    return ctx.reply(`**${role ? `Usuarios con el rol "${role.name}"` : "Usuarios conectados ahora"}:**\n` +
      (members.map(member => `- ${member.user.username}`).join("\n") || "Ninguno"));
  }
  if (isKick) return disconnectMember(ctx, text, sendLog, { isStaff: autoMod.isStaff });
  if (isSummary) {
    if (!allowRequest(ctx.user.id, ctx.guild?.id)) return ctx.reply('Dame un momento antes de hacer otra consulta.');
    let count;
    try { count = command === "resumir" ? summaryCount(argument) : countFromText(text); }
    catch (error) { return ctx.reply(error.message); }
    return summarize(ctx, count);
  }
  if (!text) return ctx.reply("Escribe algo después de `!tars`");
  // Sin el propio mensaje !tars: la IA ya lo recibe como «Pregunta» y no debe pagarlo dos veces.
  const recent = channelContext.get(ctx.channel.id, { excludeMessageId: ctx.messageId }) || [];
  if (!allowRequest(ctx.user.id, ctx.guild?.id)) return ctx.reply('Dame un momento antes de hacer otra consulta.');
  if (contentRequested) {
    const knowledge = await channelKnowledge.read(ctx.guild, text, { requesterId: ctx.user.id, responseChannelId: ctx.channel.id });
    if (knowledge.reply) return ctx.reply(knowledge.reply);
    return publicReply(ctx, text, await askAI(ctx.user.id, text, {
      conversationId: conversationScope({ guildId: ctx.guild?.id, channelId: ctx.channel.id, userId: ctx.user.id }),
      context: knowledge.context, groundedContent: true,
    }));
  }
  if (isMemberCountQuestion(text)) return ctx.reply(await serverMembers.reply(ctx.guild));
  // Este orden importa: la descarga de miembros (caché de 60 s) también rellena la caché de nombres
  // que usa el contexto de actividad para rankings y búsquedas por nombre.
  const serverContext = await serverMembers.context(ctx.guild);
  const activityContext = await getActivityContext(ctx.guild, text, ctx.user.id, ctx.channel.id);
  // Sin Leer historial en el canal, la IA no recibe los mensajes recientes que el solicitante no podría ver.
  const visibleRecent = recent.length && await canReadHistory(ctx.guild, ctx.channel, ctx.user.id).catch(() => false) ? recent : [];
  const response = activityReply(activityContext, text, ctx.user.id) || await askAI(ctx.user.id, text, {
    conversationId: conversationScope({ guildId: ctx.guild?.id, channelId: ctx.channel.id, userId: ctx.user.id }),
    // La hora solo viaja a la IA cuando el mensaje habla de horas, fechas o días.
    context: `${[timeContext(text), serverContext].filter(Boolean).join('\n')}\n${activityContext}\nUsuario que pregunta: ${ctx.user.username} (${ctx.user.id}).\n\nContexto reciente del canal:\n${visibleRecent.join("\n")}`,
  });
  await publicReply(ctx, text, response);
}

async function handleError(ctx, error) {
  console.error("Error ejecutando comando:", error.message);
  void sendLog("error", { usuario: ctx.user.username, error: error.cause?.message || error.message || String(error) });
  if (error.code === 10062 || error.code === 10015) return;
  const response = ['AI_BUDGET', 'ACTIVITY_PERIOD', 'AI_RESET'].includes(error.code) ? error.message : error.code === "AI_UNAVAILABLE"
    ? "Los proveedores de IA están saturados o alcanzaron su cuota gratuita. Prueba de nuevo más tarde."
    : error.code === "AI_BUSY"
    ? "Tengo varias consultas pendientes. Prueba de nuevo en un momento."
    : error.code === "AI_CONFIG"
    ? "Falta configurar el acceso a la IA. Avísale a Tom."
    : "Hubo un error. Intenta de nuevo.";
  try { await ctx.reply(response); }
  catch (replyError) { console.error("No se pudo enviar el error:", replyError.message); }
}

client.on("interactionCreate", async interaction => {
  if (interaction.isButton?.()) return void autoMod.handleInteraction(interaction).catch(autoModError);
  if (interaction.isChatInputCommand?.() && staffCommands.handles(interaction.commandName)) {
    return void staffCommands.handle(interaction).catch(error => console.error('[staff]', error.message));
  }
  if (!interaction.isChatInputCommand() || !interaction.isRepliable()) return;
  if (!commands.some(command => command.name === interaction.commandName)) return;
  const muted = await mutedFromTars(interaction.guild, interaction.user.id, interaction.commandName);
  const ephemeral = muted || PRIVATE_COMMANDS.has(interaction.commandName) ||
    interaction.commandName === 'tars' && isAuditQuery(interaction.options.getString('mensaje') || '');
  const ctx = {
    user: interaction.user, guild: interaction.guild, channel: interaction.channel, messageId: interaction.id,
    reply: async text => {
      for (const chunk of splitResponse(text)) {
        const payload = { content: chunk, ...(ephemeral ? { flags: 64 } : {}), allowedMentions: { parse: [], repliedUser: false } };
        if (interaction.replied) await interaction.followUp(payload);
        else if (interaction.deferred) await interaction.editReply(payload);
        else await interaction.reply(payload);
        if (!ephemeral) void sendLog("respuesta", { usuario: interaction.user.username, respuesta: chunk });
      }
    },
  };
  return sendLog.withContext(ctx, async () => {
  try {
    await interaction.deferReply(ephemeral ? { flags: 64 } : {});
    if (muted) return ctx.reply(MUTED_REPLY);
    const argument = interaction.commandName === 'borrar' ? `${interaction.options.getUser('usuario') ? `<@${interaction.options.getUser('usuario').id}> ` : ''}${interaction.options.getInteger('cantidad')}` :
      interaction.commandName === "resumir" ? interaction.options.getInteger("cantidad") :
      interaction.commandName === "usuarios" ? interaction.options.getString("rol") :
      interaction.commandName === "tars" ? interaction.options.getString("mensaje") : null;
    await execute(ctx, interaction.commandName, argument);
  } catch (error) { await handleError(ctx, error); }
  });
});

client.on("messageCreate", async message => {
  if (message.author.bot) return;
  // Sin await: el contador va en cola tras el guardado periódico y no debe retrasar los comandos.
  if (message.guild) void activity.message(message).catch(activityError);
  if (message.guild) void autoMod.handleMessage(message).catch(autoModError);
  channelContext.add(message.channel.id, message.author.id, `${message.author.username}: ${message.content}`, message.id);
  const match = message.content.trim().match(/^!(tars|reset|ping|ayuda|resumir|usuarios|borrar)(?:\s+([\s\S]*))?$/i);
  const ctx = {
    user: message.author, guild: message.guild, channel: message.channel, messageId: message.id, input: message.content,
    reply: async text => {
      for (const chunk of splitResponse(text)) {
        await message.reply({ content: chunk, allowedMentions: { parse: [], repliedUser: false } });
        void sendLog("respuesta", { usuario: message.author.username, respuesta: chunk });
      }
    },
  };
  ctx.privateReply = async text => {
    if (!ctx.guild) return ctx.reply(text);
    try {
      for (const chunk of splitResponse(text)) await message.author.send({ content: chunk, allowedMentions: { parse: [] } });
    } catch { return ctx.reply('No pude enviarte la consulta en privado. Activa tus mensajes directos o usa /tars.'); }
  };
  return sendLog.withContext(ctx, async () => {
  try {
    if (await confirmDelete(ctx, message.content, { sendLog, clearContext: id => channelContext.delete(id) })) return;
    if (!match) return;
    if (await mutedFromTars(ctx.guild, ctx.user.id, match[1].toLowerCase())) return ctx.reply(MUTED_REPLY);
    if (["tars", "resumir", "usuarios"].includes(match[1].toLowerCase())) await message.channel.sendTyping();
    await execute(ctx, match[1].toLowerCase(), match[2]);
  } catch (error) { await handleError(ctx, error); }
  });
});

// Un mensaje editado se vuelve a revisar: nadie puede escribir algo normal y cambiarlo después.
client.on("messageUpdate", (before, after) => {
  if (!after.guild || after.author?.bot || before.content === after.content) return;
  void (after.partial ? after.fetch() : Promise.resolve(after))
    .then(message => autoMod.handleMessage(message, { edited: true })).catch(autoModError);
});

process.on("unhandledRejection", error => {
  console.error("Error no manejado:", error?.message || String(error));
  void sendLog("error_fatal", { error: error?.message || String(error) });
});
client.on("error", error => {
  console.error("Error del cliente Discord:", error.message);
  void sendLog("error_fatal", { error: error.message });
});

keepAlive(undefined, {
  ready: () => client.isReady() && Date.now() - health.activity < 2 * ACTIVITY_SAVE_MS && Date.now() - health.mutes < 30000 && Date.now() - health.budget < 120000,
  // Contadores en memoria más el presupuesto persistente de 24 h; consultarlos no llama a la IA.
  metrics: () => ({ ...aiMetrics.snapshot(), presupuesto_24h: { chat: budget.status(), moderacion: moderationBudget.status() } }),
});
keepAlive.selfPing();
client.login(process.env.DISCORD_TOKEN).catch(error => {
  console.error("Error al conectar con Discord:", error.message);
  process.exit(1);
});
