// @description Move everyone from a voice channel to another one from a native submenu or /moveall.
// @version 1.2.1
// @author mikhailfur
// @permissions gateway discord
// @license GPL-3.0-or-later
"use strict";
(() => {
  // src/lib/util.ts
  var isDesktop = typeof phoenix !== "undefined" && phoenix.platform !== "android" && phoenix.platform !== "ios";
  function warn(scope, ...args) {
    phoenix.log.warn(`[${scope}]`, ...args);
  }
  function toast(text) {
    phoenix.ui.toast(text);
  }
  var pad = (id) => String(id).padStart(20, "0");
  var unpad = (id) => id.replace(/^0+/, "") || "0";
  function parseJson(text) {
    if (!text) return void 0;
    try {
      return JSON.parse(text);
    } catch {
      return void 0;
    }
  }
  function plural(count, one, many) {
    return count === 1 ? one : many;
  }

  // src/lib/cache.ts
  var sql = (query, ...args) => phoenix.stores.sql(query, ...args);
  var rowValue = async (table, key) => {
    const rows = await sql(
      `SELECT CAST(v AS TEXT) AS v FROM ${table} WHERE k = ? LIMIT 1`,
      key
    );
    return rows[0] ? parseJson(rows[0].v) : void 0;
  };
  async function loadGuild(guildId) {
    return rowValue("guilds", pad(guildId));
  }
  async function loadMember(guildId, userId) {
    return rowValue("members", `${pad(guildId)}:${pad(userId)}`);
  }
  async function loadChannel(channelId) {
    const rows = await sql(
      "SELECT k, CAST(v AS TEXT) AS v FROM channels WHERE k LIKE ? LIMIT 1",
      `%:${pad(channelId)}`
    );
    const row = rows[0];
    if (!row) return void 0;
    const channel = parseJson(row.v);
    if (!channel) return void 0;
    const guildId = unpad(row.k.split(":")[0] ?? "");
    return { guildId, channel };
  }
  async function loadGuildChannels(guildId) {
    const rows = await sql(
      "SELECT CAST(v AS TEXT) AS v FROM channels WHERE k LIKE ?",
      `${pad(guildId)}:%`
    );
    const out = [];
    for (const row of rows) {
      const channel = parseJson(row.v);
      if (channel?.id) out.push(channel);
    }
    out.sort((a, b) => (a.position ?? 0) - (b.position ?? 0) || a.id.localeCompare(b.id));
    return out;
  }
  async function loadOverwrites(guildId) {
    let rows = [];
    try {
      rows = await sql(
        "SELECT k, CAST(v AS TEXT) AS v FROM channel_overwrites WHERE k LIKE ?",
        `${pad(guildId)}:%`
      );
    } catch {
      return /* @__PURE__ */ new Map();
    }
    const out = /* @__PURE__ */ new Map();
    for (const row of rows) {
      const channelId = unpad(row.k.split(":")[1] ?? "");
      const list = parseJson(row.v);
      if (channelId && Array.isArray(list)) out.set(channelId, list);
    }
    return out;
  }
  var bundles = /* @__PURE__ */ new Map();
  var bundleLoads = /* @__PURE__ */ new Map();
  var BUNDLE_TTL = 3e4;
  async function loadGuildBundle(guildId) {
    const cached = bundles.get(guildId);
    if (cached && Date.now() - cached.at < BUNDLE_TTL) return cached.value;
    const pending = bundleLoads.get(guildId);
    if (pending) return pending;
    const load = (async () => {
      const [guild, channels, overwrites] = await Promise.all([
        loadGuild(guildId),
        loadGuildChannels(guildId),
        loadOverwrites(guildId)
      ]);
      if (!guild) return void 0;
      const value = { id: guildId, guild, channels, overwrites };
      bundles.set(guildId, { at: Date.now(), value });
      return value;
    })();
    bundleLoads.set(guildId, load);
    try {
      return await load;
    } finally {
      bundleLoads.delete(guildId);
    }
  }
  function invalidateGuild(guildId) {
    if (guildId) {
      bundles.delete(guildId);
      bundleLoads.delete(guildId);
    } else {
      bundles.clear();
      bundleLoads.clear();
    }
  }
  async function loadBotIds() {
    const rows = await sql(
      "SELECT k FROM users WHERE json_extract(CAST(v AS TEXT), '$.bot') = 1"
    );
    return new Set(rows.map((row) => unpad(row.k)));
  }

  // src/lib/permissions.ts
  var EVERYONE = "@everyone";
  var GROUPS = [
    ["General", [
      [10, "View Channels"],
      [4, "Manage Channels"],
      [28, "Manage Roles"],
      [43, "Create Expressions"],
      [30, "Manage Expressions"],
      [7, "View Audit Log"],
      [19, "View Server Insights"],
      [41, "View Server Subscription Insights"],
      [29, "Manage Webhooks"],
      [5, "Manage Server"],
      [0, "Create Invite"],
      [26, "Change Nickname"],
      [27, "Manage Nicknames"],
      [1, "Kick Members"],
      [2, "Ban Members"],
      [40, "Timeout Members"],
      [44, "Create Events"],
      [33, "Manage Events"],
      [3, "Administrator"]
    ]],
    ["Text", [
      [11, "Send Messages"],
      [38, "Send Messages in Threads"],
      [35, "Create Public Threads"],
      [36, "Create Private Threads"],
      [14, "Embed Links"],
      [15, "Attach Files"],
      [6, "Add Reactions"],
      [18, "Use External Emoji"],
      [37, "Use External Stickers"],
      [17, "Mention @everyone, @here, and All Roles"],
      [13, "Manage Messages"],
      [51, "Pin Messages"],
      [52, "Bypass Slowmode"],
      [34, "Manage Threads"],
      [16, "Read Message History"],
      [12, "Send Text-to-Speech Messages"],
      [46, "Send Voice Messages"],
      [49, "Create Polls"],
      [31, "Use Application Commands"],
      [50, "Use External Apps"]
    ]],
    ["Voice", [
      [20, "Connect"],
      [21, "Speak"],
      [9, "Video"],
      [39, "Use Activities"],
      [42, "Use Soundboard"],
      [45, "Use External Sounds"],
      [25, "Use Voice Activity"],
      [8, "Priority Speaker"],
      [22, "Mute Members"],
      [23, "Deafen Members"],
      [24, "Move Members"],
      [48, "Set Voice Channel Status"],
      [32, "Request to Speak"]
    ]]
  ];
  var NAMES = new Map(GROUPS.flatMap(([, perms]) => perms));
  var ADMINISTRATOR = 3;
  var VIEW_CHANNEL = 10;
  var CONNECT = 20;
  var MOVE_MEMBERS = 24;
  var READ_MESSAGE_HISTORY = 16;
  var has = (value, bit) => (value >> BigInt(bit) & 1n) === 1n;
  var flag = (bit) => 1n << BigInt(bit);
  var bitsOf = (value) => {
    const out = [];
    for (let bit = 0; bit < 64; bit++) if (has(value, bit)) out.push(bit);
    return out;
  };
  var big = (value) => {
    try {
      return BigInt(value ?? 0);
    } catch {
      return 0n;
    }
  };
  function compute({ guildId, userId, guild, member, overwrites, now = Date.now() }) {
    const list = Array.isArray(guild.roles) ? guild.roles : Object.values(guild.roles ?? {});
    const byId = new Map(list.map((role) => [role.id, role]));
    const roles = [...new Set(member.roles ?? [])].filter((id) => id !== guildId).map((id) => byId.get(id)).filter((role) => !!role).sort((a, b) => b.position - a.position);
    const everyone = byId.get(guildId);
    const server = { value: 0n, source: /* @__PURE__ */ new Map(), denied: /* @__PURE__ */ new Map() };
    for (const [value, name] of [
      ...everyone ? [[big(everyone.permissions), EVERYONE]] : [],
      ...roles.map((role) => [big(role.permissions), role.name])
    ]) {
      for (const bit of bitsOf(value & ~server.value)) server.source.set(bit, name);
      server.value |= value;
    }
    let all;
    if ((guild.properties?.owner_id ?? "") === userId) all = "Server owner";
    else if (has(server.value, ADMINISTRATOR)) all = `Administrator (via ${server.source.get(ADMINISTRATOR)})`;
    if (all) return { roles, all, server, timedOut: false };
    const channel = overwrites && applyOverwrites(server, overwrites, guildId, userId, roles);
    const timedOut = !!member.communication_disabled_until && Date.parse(member.communication_disabled_until) > now;
    if (timedOut) {
      for (const granted of [server, channel]) if (granted) timeout(granted);
    }
    return { roles, server, channel, timedOut };
  }
  function applyOverwrites(server, overwrites, guildId, userId, roles) {
    const out = { value: server.value, source: new Map(server.source), denied: /* @__PURE__ */ new Map() };
    const step = (allow2, deny2, label) => {
      const before = out.value;
      const after = before & ~deny2 | allow2;
      for (const bit of bitsOf(before & ~after)) {
        out.denied.set(bit, label(bit));
        out.source.delete(bit);
      }
      for (const bit of bitsOf(after & ~before)) {
        out.source.set(bit, label(bit));
        out.denied.delete(bit);
      }
      out.value = after;
    };
    const everyone = overwrites.find((overwrite) => overwrite.id === guildId);
    if (everyone) step(big(everyone.allow), big(everyone.deny), () => `overwrite for ${EVERYONE}`);
    let allow = 0n;
    let deny = 0n;
    const allowedBy = /* @__PURE__ */ new Map();
    const deniedBy = /* @__PURE__ */ new Map();
    for (const role of roles) {
      const overwrite = overwrites.find((item) => item.type === 0 && item.id === role.id);
      if (!overwrite) continue;
      for (const bit of bitsOf(big(overwrite.allow))) if (!allowedBy.has(bit)) allowedBy.set(bit, role.name);
      for (const bit of bitsOf(big(overwrite.deny))) if (!deniedBy.has(bit)) deniedBy.set(bit, role.name);
      allow |= big(overwrite.allow);
      deny |= big(overwrite.deny);
    }
    step(allow, deny, (bit) => `overwrite for ${allowedBy.get(bit) ?? deniedBy.get(bit)}`);
    const member = overwrites.find((item) => item.type === 1 && item.id === userId);
    if (member) step(big(member.allow), big(member.deny), () => "overwrite for this member");
    if (!has(out.value, VIEW_CHANNEL)) {
      return {
        value: 0n,
        source: /* @__PURE__ */ new Map(),
        denied: /* @__PURE__ */ new Map([[VIEW_CHANNEL, out.denied.get(VIEW_CHANNEL) ?? "not granted"]])
      };
    }
    return out;
  }
  function timeout(granted) {
    granted.value &= flag(VIEW_CHANNEL) | flag(READ_MESSAGE_HISTORY);
    for (const bit of [...granted.source.keys()]) if (!has(granted.value, bit)) granted.source.delete(bit);
  }

  // src/plugins/MoveAllVoice/index.ts
  var settings = phoenix.settings.define({
    confirm: {
      type: "switch",
      title: "Ask before moving",
      description: "Show a confirmation with the member count before moving anyone",
      default: false
    },
    includeBots: {
      type: "switch",
      title: "Include bots",
      description: "Move bots along with people",
      default: true
    },
    includeSelf: {
      type: "switch",
      title: "Include me",
      description: "Move you too when you are in the source channel",
      default: true
    },
    showCounts: {
      type: "switch",
      title: "Show member counts",
      description: "Show how many members are in each target channel",
      default: true
    }
  });
  var VOICE = 2;
  var STAGE = 13;
  var MOVE_ICON = "res://ic_mana_user_arrow_diagonal_bottom_right";
  var VOICE_ICON = "res://ic_mana_chat_speak";
  var voice = /* @__PURE__ */ new Map();
  var channelType = /* @__PURE__ */ new Map();
  var channelNames = /* @__PURE__ */ new Map();
  var channelGuild = /* @__PURE__ */ new Map();
  var voiceChannels = /* @__PURE__ */ new Map();
  var botIds = /* @__PURE__ */ new Set();
  var seededAt = /* @__PURE__ */ new Map();
  var me;
  var myChannel = null;
  var moving = false;
  var alive = true;
  var indexPending = false;
  var menuActions = [];
  var command;
  var isVoice = (type) => type === VOICE || type === STAGE;
  function indexState(state, fallbackGuild) {
    const guildId = state.guild_id ?? fallbackGuild;
    if (!guildId || !state.user_id) return;
    let states = voice.get(guildId);
    if (!states) {
      states = /* @__PURE__ */ new Map();
      voice.set(guildId, states);
    }
    if (state.channel_id) states.set(state.user_id, state);
    else states.delete(state.user_id);
    if (state.user_id === me) myChannel = state.channel_id ?? null;
  }
  function indexStates(states, guildId) {
    for (const state of states ?? []) indexState(state, guildId);
  }
  function seedReady(payload) {
    const ready = payload;
    if (ready.user?.id) me = ready.user.id;
    for (const guild of ready.guilds ?? []) {
      if (!guild.id) continue;
      indexStates(guild.voice_states, guild.id);
    }
  }
  function seedGuild(payload) {
    const guild = payload;
    if (!guild.id) return;
    invalidateGuild(guild.id);
    indexStates(guild.voice_states, guild.id);
  }
  function addState(state) {
    indexState(state);
  }
  async function loadChannelIndex() {
    const types = /* @__PURE__ */ new Map();
    const names = /* @__PURE__ */ new Map();
    const guilds = /* @__PURE__ */ new Map();
    const byGuild = /* @__PURE__ */ new Map();
    let ok = false;
    try {
      const rows = await sql(
        "SELECT k, json_extract(CAST(v AS TEXT), '$.type') AS type, json_extract(CAST(v AS TEXT), '$.name') AS name, json_extract(CAST(v AS TEXT), '$.position') AS position FROM channels"
      );
      for (const row of rows) {
        const [left, right] = row.k.split(":");
        const guildId = unpad(left ?? "");
        const channelId = unpad(right ?? "");
        if (!channelId) continue;
        if (guildId) guilds.set(channelId, guildId);
        if (typeof row.type === "number") types.set(channelId, row.type);
        if (row.name) names.set(channelId, row.name);
        if (!guildId || !isVoice(row.type ?? void 0)) continue;
        let list = byGuild.get(guildId);
        if (!list) {
          list = [];
          byGuild.set(guildId, list);
        }
        list.push({ id: channelId, position: typeof row.position === "number" ? row.position : 1e6 });
      }
      ok = true;
    } catch (err) {
      warn("MoveAllVoice", "could not read channels from cache", err);
    }
    if (!ok) return;
    channelType.clear();
    channelNames.clear();
    channelGuild.clear();
    voiceChannels.clear();
    for (const [id, type] of types) channelType.set(id, type);
    for (const [id, name] of names) channelNames.set(id, name);
    for (const [id, guild] of guilds) channelGuild.set(id, guild);
    for (const [guildId, list] of byGuild) {
      list.sort((left, right) => left.position - right.position || left.id.localeCompare(right.id));
      voiceChannels.set(guildId, list.map((item) => item.id));
    }
  }
  async function refreshIdentity() {
    try {
      const user = await phoenix.discord.me();
      if (user?.id) me = user.id;
    } catch {
    }
    try {
      for (const id of await loadBotIds()) botIds.add(id);
    } catch {
    }
  }
  function knownMemberCount(channelId) {
    for (const states of voice.values()) {
      let count = 0;
      for (const state of states.values()) if (state.channel_id === channelId) count++;
      if (count) return count;
    }
    return 0;
  }
  function membersIn(channelId, guildId) {
    const states = voice.get(guildId);
    if (!states) return [];
    const out = [];
    for (const state of states.values()) {
      if (state.channel_id !== channelId) continue;
      if (state.user_id === me && !settings.includeSelf) continue;
      if (!settings.includeBots && botIds.has(state.user_id)) continue;
      out.push(state.user_id);
    }
    return out;
  }
  async function seedFromClient(guildId, channelId, force = false) {
    const last = seededAt.get(guildId) ?? 0;
    if (!force && Date.now() - last < 6e4) return;
    seededAt.set(guildId, Date.now());
    const tryCommand = async (name, args, fallbackUser) => {
      try {
        const result = await phoenix.discord.command(name, args);
        indexCommandResult(result, guildId, channelId, fallbackUser);
      } catch {
      }
    };
    await tryCommand("voice_state", {}, me);
    await tryCommand("voice_participants", { channel_id: channelId });
  }
  function indexCommandResult(result, guildId, channelId, fallbackUser) {
    if (Array.isArray(result)) {
      for (const item of result) indexUnknown(item, guildId, channelId, fallbackUser);
      return;
    }
    if (!result || typeof result !== "object") return;
    const object = result;
    for (const key of ["voice_states", "states", "participants", "users", "members"]) {
      if (Array.isArray(object[key])) {
        for (const item of object[key]) {
          indexUnknown(item, guildId, channelId, fallbackUser);
        }
      }
    }
    for (const [key, value] of Object.entries(object)) {
      if (!/^\d{5,}$/.test(key) || !value || typeof value !== "object") continue;
      indexUnknown({ ...value, user_id: key }, guildId, channelId, fallbackUser);
    }
    indexUnknown(result, guildId, channelId, fallbackUser);
  }
  function indexUnknown(value, guildId, channelId, fallbackUser) {
    if (typeof value === "string") {
      if (value) indexState({ user_id: value, channel_id: channelId, guild_id: guildId });
      return;
    }
    if (!value || typeof value !== "object") return;
    const item = value;
    const user = item.user;
    const member = item.member;
    const userId = item.user_id ?? item.userId ?? user?.id ?? member?.user?.id ?? member?.user_id ?? item.id ?? fallbackUser;
    if (typeof userId !== "string") return;
    const ownChannel = item.channel_id ?? item.channelId;
    if (ownChannel !== null && typeof ownChannel !== "string") return;
    const ownGuild = item.guild_id ?? item.guildId;
    indexState({
      user_id: userId,
      channel_id: ownChannel ?? channelId,
      guild_id: typeof ownGuild === "string" ? ownGuild : guildId
    });
  }
  function channelLabel(channelId) {
    return channelNames.get(channelId) || `channel ${channelId}`;
  }
  async function targetsFor(guildId, userId, sourceId) {
    const bundle = await loadGuildBundle(guildId);
    if (!bundle) return [];
    const member = await loadMember(guildId, userId);
    if (!member) return [];
    const out = [];
    for (const channel of bundle.channels) {
      if (!isVoice(channel.type) || channel.id === sourceId) continue;
      const permissions = compute({
        guildId,
        userId,
        guild: bundle.guild,
        member,
        overwrites: bundle.overwrites.get(channel.id) ?? []
      });
      if (permissions.all) {
        out.push({
          id: channel.id,
          name: channel.name || channelLabel(channel.id),
          count: knownMemberCount(channel.id)
        });
        continue;
      }
      const granted = permissions.channel;
      if (!granted || !has(granted.value, VIEW_CHANNEL) || !has(granted.value, CONNECT)) continue;
      out.push({
        id: channel.id,
        name: channel.name || channelLabel(channel.id),
        count: knownMemberCount(channel.id)
      });
    }
    return out;
  }
  async function canMove(guildId, userId, channelId) {
    const bundle = await loadGuildBundle(guildId);
    if (!bundle) return false;
    const member = await loadMember(guildId, userId);
    if (!member) return false;
    const permissions = compute({
      guildId,
      userId,
      guild: bundle.guild,
      member,
      overwrites: bundle.overwrites.get(channelId) ?? []
    });
    if (permissions.all) return true;
    return !!permissions.channel && has(permissions.channel.value, MOVE_MEMBERS);
  }
  async function resolveMe() {
    if (me) return me;
    try {
      const user = await phoenix.discord.me();
      if (user?.id) me = user.id;
    } catch {
    }
    return me;
  }
  async function prepareMove(guildId, sourceId, targetId) {
    const userId = await resolveMe();
    if (!userId) {
      toast("Your account is not ready yet.");
      return;
    }
    const type = channelType.get(sourceId);
    if (type !== void 0 && !isVoice(type)) {
      toast("This is not a voice channel.");
      return;
    }
    if (!await canMove(guildId, userId, sourceId)) {
      toast("You need Move Members in that channel.");
      return;
    }
    await seedFromClient(guildId, sourceId, true);
    const userIds = membersIn(sourceId, guildId);
    if (!userIds.length) {
      toast("Nobody is in that channel, or Phoenix has not told the plugin about them yet.");
      return;
    }
    const targets = await targetsFor(guildId, userId, sourceId);
    if (!targets.length) {
      toast("No target voice channel you can connect to.");
      return;
    }
    let target;
    if (targetId) {
      target = targets.find((item) => item.id === targetId);
      if (!target) {
        toast("That target is not a voice channel you can use.");
        return;
      }
    }
    return {
      source: { id: sourceId, name: channelLabel(sourceId) },
      target,
      targets,
      userIds
    };
  }
  function targetLabel(item) {
    return settings.showCounts && item.count ? `${item.name} (${item.count})` : item.name;
  }
  async function pickTarget(title, targets) {
    if (targets.length <= 6) {
      const picked = await phoenix.ui.choose({
        title,
        message: "Pick the voice channel to move everyone to.",
        options: targets.map((item) => ({
          label: targetLabel(item),
          icon: VOICE_ICON
        }))
      });
      return picked >= 0 ? targets[picked] : void 0;
    }
    return new Promise((resolve) => {
      let page;
      const sections = targets.map((item) => ({
        type: "buttons",
        buttons: [
          {
            label: targetLabel(item),
            icon: VOICE_ICON,
            onPress() {
              page?.close();
              resolve(item);
            }
          }
        ]
      }));
      sections.push({
        type: "buttons",
        buttons: [
          {
            label: "Cancel",
            danger: true,
            onPress() {
              page?.close();
              resolve(void 0);
            }
          }
        ]
      });
      page = phoenix.ui.openPage({ title, sections });
    });
  }
  async function confirmMove(prepared) {
    if (!settings.confirm || !prepared.target) return true;
    const confirmed = await phoenix.ui.choose({
      message: `Move ${prepared.userIds.length} ${plural(prepared.userIds.length, "member", "members")} from \u201C${prepared.source.name}\u201D to \u201C${prepared.target.name}\u201D?`,
      options: ["Move", "Cancel"]
    });
    return confirmed === 0;
  }
  async function moveAll(guildId, source, target, userIds) {
    if (moving) {
      toast("A move is already running.");
      return;
    }
    moving = true;
    if (userIds.length > 5) {
      toast(`Moving ${userIds.length} members to \u201C${target.name}\u201D\u2026`);
    }
    let moved = 0;
    const failed = [];
    for (const userId of userIds) {
      let attempts = 0;
      while (attempts++ < 3) {
        try {
          const response = await phoenix.discord.patch(
            `/guilds/${guildId}/members/${userId}`,
            { channel_id: target.id }
          );
          if (response.status === 429) {
            let wait = 1;
            try {
              const body = response.json();
              if (typeof body?.retry_after === "number") wait = body.retry_after;
            } catch {
            }
            if (attempts >= 3) {
              failed.push(userId);
              break;
            }
            await phoenix.sleep(Math.min(1e4, Math.max(250, Math.ceil(wait * 1e3))));
            continue;
          }
          if (response.ok) {
            moved++;
            indexState({ user_id: userId, guild_id: guildId, channel_id: target.id });
            break;
          }
          failed.push(userId);
          warn("MoveAllVoice", `HTTP ${response.status} moving ${userId}`);
          break;
        } catch (err) {
          if (attempts >= 3) {
            failed.push(userId);
            warn("MoveAllVoice", `could not move ${userId}`, err);
          } else {
            await phoenix.sleep(500 * attempts);
          }
        }
      }
    }
    moving = false;
    const place = plural(moved, "member", "members");
    toast(
      failed.length ? `Moved ${moved} of ${userIds.length}. ${failed.length} failed (usually missing permissions).` : `Moved ${moved} ${place} to \u201C${target.name}\u201D.`
    );
  }
  async function openPicker(guildId, sourceId, directTarget) {
    const prepared = await prepareMove(guildId, sourceId, directTarget);
    if (!prepared) return;
    if (!prepared.target) {
      prepared.target = await pickTarget(
        `Move everyone from \u201C${prepared.source.name}\u201D`,
        prepared.targets
      );
      if (!prepared.target) return;
    }
    if (!await confirmMove(prepared)) return;
    if (!prepared.target) return;
    await moveAll(guildId, prepared.source, prepared.target, prepared.userIds);
  }
  async function moveDirect(guildId, sourceId, targetId) {
    const prepared = await prepareMove(guildId, sourceId, targetId);
    if (!prepared?.target) return;
    if (!await confirmMove(prepared)) return;
    await moveAll(guildId, prepared.source, prepared.target, prepared.userIds);
  }
  function run(task) {
    task().catch((err) => {
      warn("MoveAllVoice", "operation failed", err);
      toast("The move failed. Open the console for details.");
    });
  }
  function registerMenus() {
    if (!alive) return;
    for (const action of menuActions) action();
    menuActions = [];
    const add = phoenix.ui.addMenuAction;
    if (!add) return;
    for (const [guildId, ids] of voiceChannels) {
      if (ids.length < 2) continue;
      const children = ids.map((channelId) => ({
        label: channelLabel(channelId),
        icon: VOICE_ICON,
        onPress(ctx) {
          const source = ctx.channelId;
          if (!source) return;
          if (source === channelId) {
            toast("Pick a different voice channel.");
            return;
          }
          const guild = ctx.guildId ?? channelGuild.get(source) ?? guildId;
          if (guild !== guildId) return;
          run(() => moveDirect(guild, source, channelId));
        }
      }));
      let action;
      try {
        action = add({
          target: "channel",
          label: "Move everyone to\u2026",
          icon: MOVE_ICON,
          visible(ctx) {
            if (!ctx.channelId) return false;
            const guild = ctx.guildId ?? channelGuild.get(ctx.channelId);
            if (guild !== guildId) return false;
            const type = channelType.get(ctx.channelId);
            return type === void 0 || isVoice(type);
          },
          children,
          relabel(ctx) {
            const source = ctx.channelId;
            return ids.map((channelId) => {
              const name = channelLabel(channelId);
              const count = settings.showCounts ? knownMemberCount(channelId) : 0;
              return {
                label: channelId === source ? `${name} \xB7 current channel` : count ? `${name} (${count})` : name,
                icon: VOICE_ICON
              };
            });
          }
        });
      } catch (err) {
        warn("MoveAllVoice", `could not build the menu for ${guildId}`, err);
      }
      if (action) menuActions.push(action);
    }
  }
  var retries = 0;
  function retryIndex(delay = 1500) {
    if (!alive || voiceChannels.size) return;
    phoenix.sleep(delay).then(async () => {
      if (!alive) return;
      await loadChannelIndex();
      if (!alive) return;
      registerMenus();
      if (!voiceChannels.size && retries++ < 5) {
        retryIndex(Math.min(2e4, delay * 2));
      }
    }).catch((err) => warn("MoveAllVoice", "could not refresh channels", err));
  }
  function refreshIndexSoon() {
    if (indexPending || !alive) return;
    indexPending = true;
    phoenix.sleep(750).then(async () => {
      if (!alive) return;
      await loadChannelIndex();
      if (!alive) return;
      registerMenus();
      if (!voiceChannels.size) retryIndex();
    }).catch((err) => warn("MoveAllVoice", "could not refresh channels", err)).then(() => {
      indexPending = false;
    });
  }
  function myVoiceChannel() {
    if (!me || !myChannel) return void 0;
    for (const [guildId, states] of voice) {
      const state = states.get(me);
      if (state?.channel_id) return { guildId, channelId: state.channel_id };
    }
    return void 0;
  }
  function findTargetByName(guildId, text) {
    const needle = text.trim().toLowerCase();
    if (!needle) return void 0;
    for (const channelId of voiceChannels.get(guildId) ?? []) {
      if (channelLabel(channelId).toLowerCase() === needle) return channelId;
    }
    for (const channelId of voiceChannels.get(guildId) ?? []) {
      if (channelLabel(channelId).toLowerCase().includes(needle)) return channelId;
    }
    return void 0;
  }
  async function commandMove(args) {
    const mine = myVoiceChannel();
    if (!mine) {
      toast("Join a voice channel first, or right-click a voice channel on desktop.");
      return;
    }
    let targetId;
    if (args.trim()) {
      const source = await loadChannel(mine.channelId);
      const guildId = source?.guildId ?? mine.guildId;
      targetId = /^\d{5,}$/.test(args.trim()) ? args.trim() : findTargetByName(guildId, args);
      if (!targetId) {
        toast(`No voice channel named \u201C${args.trim()}\u201D in this server.`);
        return;
      }
    }
    await openPicker(mine.guildId, mine.channelId, targetId);
  }
  async function register() {
    await loadChannelIndex();
    await refreshIdentity();
    if (!alive) return;
    registerMenus();
    if (!voiceChannels.size) retryIndex();
    command = phoenix.commands.register({
      name: "moveall",
      description: "Move everyone from your voice channel to another voice channel",
      icon: MOVE_ICON,
      execute(args) {
        run(() => commandMove(args));
      }
    });
  }
  phoenix.onUnload(() => {
    alive = false;
    for (const action of menuActions) action();
    command?.();
    menuActions = [];
    command = void 0;
    voice.clear();
    channelType.clear();
    channelNames.clear();
    channelGuild.clear();
    voiceChannels.clear();
    seededAt.clear();
    myChannel = null;
    moving = false;
  });
  var { gateway } = phoenix;
  if (gateway.ready) {
    phoenix.on(gateway.ready, (ready) => {
      seedReady(ready);
      refreshIndexSoon();
    });
  }
  if (gateway.guildCreate) {
    phoenix.on(gateway.guildCreate, (guild) => {
      seedGuild(guild);
      refreshIndexSoon();
    });
  }
  for (const name of ["channelCreate", "channelUpdate", "channelDelete"]) {
    const sig = gateway[name];
    if (sig) phoenix.on(sig, refreshIndexSoon);
  }
  if (gateway.voiceStateUpdate) {
    phoenix.on(gateway.voiceStateUpdate, addState);
  } else {
    warn("MoveAllVoice", "this Phoenix build has no voice state event");
  }
  var guildUpdate = gateway.guildUpdate;
  if (guildUpdate) phoenix.on(guildUpdate, (guild) => invalidateGuild(guild?.id));
  register().catch((err) => warn("MoveAllVoice", "startup failed", err));
})();
