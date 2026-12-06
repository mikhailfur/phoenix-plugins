// @description Adds Channel settings to every channel's context menu, including voice channels.
// @version 1.0.0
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
  function truncate(text, limit = 80) {
    return text.length <= limit ? text : `${text.slice(0, Math.max(0, limit - 1))}\u2026`;
  }
  function parseJson(text) {
    if (!text) return void 0;
    try {
      return JSON.parse(text);
    } catch {
      return void 0;
    }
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
  var MANAGE_CHANNELS = 4;
  var VIEW_CHANNEL = 10;
  var READ_MESSAGE_HISTORY = 16;
  var THREADS = [10, 11, 12];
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
  async function loadPermissions(channelId, userId, now) {
    let guildId;
    let channel;
    if (channelId) {
      const found = await loadChannel(channelId);
      if (!found) return "This channel is not in Phoenix's cache.";
      guildId = found.guildId;
      channel = found.channel;
      if (!guildId || guildId === "0") return "Permissions only exist in servers.";
    }
    if (!guildId) return "Open a server channel first.";
    const bundle = await loadGuildBundle(guildId);
    if (!bundle) return "This server is not in Phoenix's cache.";
    const member = await loadMember(guildId, userId);
    if (!member) {
      return "This member is not in Phoenix's cache yet. Open the member list or their profile first.";
    }
    const source = channel && THREADS.includes(channel.type ?? -1) && channel.parent_id ? channel.parent_id : channel?.id;
    let overwrites;
    if (source) overwrites = bundle.overwrites.get(source) ?? [];
    const permissions = compute({ guildId, userId, guild: bundle.guild, member, overwrites, now });
    return { guildId, channel, member, permissions };
  }

  // src/plugins/ChannelSettings/index.ts
  var TEXT = 0;
  var VOICE = 2;
  var CATEGORY = 4;
  var ANNOUNCEMENT = 5;
  var STAGE = 13;
  var FORUM = 15;
  var MEDIA = 16;
  var KIND = {
    [TEXT]: "Text",
    [VOICE]: "Voice",
    [CATEGORY]: "Category",
    [ANNOUNCEMENT]: "Announcement",
    [STAGE]: "Stage",
    [FORUM]: "Forum",
    [MEDIA]: "Media"
  };
  var SLOWMODES = [0, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 21600];
  var BITRATES = [64, 96, 128, 192, 256, 320, 384];
  var LIMITS = [0, 1, 2, 3, 4, 5, 10, 15, 20, 25, 50, 99];
  var settings = phoenix.settings.define({
    confirmDelete: {
      type: "switch",
      title: "Ask before deleting a channel",
      description: "Show a confirmation before the Delete button removes a channel",
      default: true
    }
  });
  var page;
  var current;
  var isVoice = (type) => type === VOICE || type === STAGE;
  var canHaveSlowmode = (type) => type === TEXT || type === ANNOUNCEMENT || type === FORUM || type === MEDIA;
  var canHaveNsfw = (type) => canHaveSlowmode(type) || isVoice(type);
  function slowmodeLabel(seconds) {
    const value = Math.max(0, Math.round(seconds ?? 0));
    if (!value) return "Off";
    if (value < 60) return `${value}s`;
    if (value < 3600) return `${Math.round(value / 60)}m`;
    return `${Math.round(value / 3600)}h`;
  }
  function bitrateLabel(bitrate) {
    return `${Math.round((bitrate ?? 64e3) / 1e3)} kbps`;
  }
  function limitLabel(limit) {
    return limit ? String(limit) : "No limit";
  }
  function qualityLabel(mode) {
    return mode === 2 ? "720p" : "Automatic";
  }
  async function canEdit(channelId) {
    const user = await phoenix.discord.me().catch(() => null);
    if (!user?.id) {
      toast("Your account is not ready yet.");
      return false;
    }
    const found = await loadPermissions(channelId, user.id);
    if (typeof found === "string") {
      return true;
    }
    if (found.permissions.all) return true;
    return !!found.permissions.channel && has(found.permissions.channel.value, MANAGE_CHANNELS);
  }
  async function apply(channelId, fields) {
    try {
      const response = await phoenix.discord.patch(`/channels/${channelId}`, fields);
      if (!response.ok) {
        let message = `HTTP ${response.status}`;
        try {
          const body = response.json();
          if (body?.message) message = body.message;
        } catch {
        }
        toast(`Discord refused the change: ${message}`);
        return false;
      }
      toast("Channel settings updated.");
      if (current === channelId) await show(channelId);
      return true;
    } catch (err) {
      warn("ChannelSettings", "could not update the channel", err);
      toast("Couldn't update this channel.");
      return false;
    }
  }
  async function pick(title, options) {
    if (options.length <= 6) {
      const picked = await phoenix.ui.choose({
        title,
        options: options.map((option) => option.label)
      });
      return picked >= 0 ? options[picked]?.value : void 0;
    }
    return new Promise((resolve) => {
      let picker;
      const sections = options.map((option) => ({
        type: "buttons",
        buttons: [
          {
            label: option.label,
            onPress() {
              picker?.close();
              resolve(option.value);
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
              picker?.close();
              resolve(void 0);
            }
          }
        ]
      });
      picker = phoenix.ui.openPage({ title, sections });
    });
  }
  async function remove(channelId, name) {
    if (settings.confirmDelete) {
      const confirmed = await phoenix.ui.choose({
        message: `Delete \u201C${name}\u201D? This cannot be undone.`,
        options: ["Delete", "Cancel"]
      });
      if (confirmed !== 0) return;
    }
    try {
      const response = await phoenix.discord.delete(`/channels/${channelId}`);
      if (!response.ok) {
        toast(`Discord refused to delete the channel (HTTP ${response.status}).`);
        return;
      }
      page?.close();
      page = void 0;
      current = void 0;
      toast("Channel deleted.");
    } catch (err) {
      warn("ChannelSettings", "could not delete the channel", err);
      toast("Couldn't delete this channel.");
    }
  }
  async function show(channelId) {
    if (!await canEdit(channelId)) {
      toast("You need Manage Channels to edit this channel.");
      return;
    }
    const found = await loadChannel(channelId);
    if (!found) {
      toast("This channel is not in Phoenix's cache yet.");
      return;
    }
    const channel = found.channel;
    const bundle = await loadGuildBundle(found.guildId);
    const category = channel.parent_id ? bundle?.channels.find((item) => item.id === channel.parent_id) : void 0;
    const name = channel.name || channel.id;
    const type = channel.type;
    const kind = KIND[type] ?? `Other (${type})`;
    const nsfw = channel.nsfw === true;
    const overview = [
      `Name: #${name}`,
      `Type: ${kind}`,
      `ID: ${channel.id}`,
      `Category: ${category?.name || "None"}`,
      `Position: ${channel.position ?? 0}`,
      ...canHaveSlowmode(type) ? [`Topic: ${truncate(channel.topic || "None", 300)}`] : [],
      ...isVoice(type) ? [`Connected: ${limitLabel(channel.user_limit)}`] : []
    ].join("\n");
    const controls = [];
    if (canHaveSlowmode(type)) {
      controls.push({
        label: `Slowmode: ${slowmodeLabel(channel.rate_limit_per_user)}`,
        onPress() {
          void (async () => {
            const value = await pick(
              `Slowmode \xB7 #${name}`,
              SLOWMODES.map((seconds) => ({ label: slowmodeLabel(seconds), value: seconds }))
            );
            if (value !== void 0) await apply(channel.id, { rate_limit_per_user: value });
          })();
        }
      });
    }
    if (canHaveNsfw(type)) {
      controls.push({
        label: `Age-restricted: ${nsfw ? "On" : "Off"}`,
        onPress() {
          void apply(channel.id, { nsfw: !nsfw });
        }
      });
    }
    if (isVoice(type)) {
      controls.push({
        label: `Bitrate: ${bitrateLabel(channel.bitrate)}`,
        onPress() {
          void (async () => {
            const value = await pick(
              `Bitrate \xB7 #${name}`,
              BITRATES.map((kbps) => ({ label: `${kbps} kbps`, value: kbps * 1e3 }))
            );
            if (value !== void 0) await apply(channel.id, { bitrate: value });
          })();
        }
      });
      controls.push({
        label: `User limit: ${limitLabel(channel.user_limit)}`,
        onPress() {
          void (async () => {
            const value = await pick(
              `User limit \xB7 #${name}`,
              LIMITS.map((limit) => ({ label: limitLabel(limit), value: limit }))
            );
            if (value !== void 0) await apply(channel.id, { user_limit: value });
          })();
        }
      });
      controls.push({
        label: `Video quality: ${qualityLabel(channel.video_quality_mode)}`,
        onPress() {
          void (async () => {
            const value = await pick(
              `Video quality \xB7 #${name}`,
              [
                { label: "Automatic", value: 1 },
                { label: "720p", value: 2 }
              ]
            );
            if (value !== void 0) await apply(channel.id, { video_quality_mode: value });
          })();
        }
      });
    }
    const commands = [
      `/channelsettings name ${name}`,
      "/channelsettings topic Rules and updates",
      "/channelsettings nsfw on",
      "/channelsettings slowmode 30",
      "/channelsettings limit 10",
      "/channelsettings bitrate 128"
    ].join("\n");
    const sections = [
      {
        type: "buttons",
        buttons: [
          {
            label: "Refresh",
            onPress() {
              void show(channel.id);
            }
          },
          {
            label: "Copy settings",
            icon: "message.actions.copy_text",
            onPress() {
              phoenix.ui.copy(`${overview}

${controls.map((button) => button.label).join("\n")}`);
              toast("Copied channel settings");
            }
          }
        ]
      },
      { type: "text", title: "Overview", text: overview }
    ];
    if (controls.length) {
      sections.push({ type: "text", title: "Settings", text: "Tap a setting to change it." });
      for (const button of controls) {
        sections.push({ type: "buttons", buttons: [button] });
      }
    }
    sections.push({
      type: "code",
      title: "Rename or edit the topic",
      text: commands,
      monospace: true
    });
    sections.push({
      type: "buttons",
      buttons: [
        {
          label: "Delete channel",
          danger: true,
          onPress() {
            void remove(channel.id, name);
          }
        }
      ]
    });
    current = channel.id;
    page?.close();
    page = phoenix.ui.openPage({ title: `Channel settings \xB7 #${name}`, sections });
  }
  async function command(args, ctx) {
    const channelId = ctx.channelId;
    if (!channelId) {
      toast("Open a channel first.");
      return;
    }
    const text = args.trim();
    if (!text || text.toLowerCase() === "help") {
      await show(channelId);
      return;
    }
    const [key, ...rest] = text.split(/\s+/);
    const value = rest.join(" ").trim();
    switch ((key ?? "").toLowerCase()) {
      case "name":
        if (!value) {
          toast("Usage: /channelsettings name <new name>");
          return;
        }
        await apply(channelId, { name: value });
        return;
      case "topic":
        if (!value) {
          toast("Usage: /channelsettings topic <text> (use - to clear)");
          return;
        }
        await apply(channelId, { topic: value === "-" ? null : value });
        return;
      case "nsfw":
        if (!/^(on|off)$/i.test(value)) {
          toast("Usage: /channelsettings nsfw on|off");
          return;
        }
        await apply(channelId, { nsfw: value.toLowerCase() === "on" });
        return;
      case "slowmode": {
        const seconds = Number(value);
        if (!Number.isFinite(seconds) || seconds < 0) {
          toast("Usage: /channelsettings slowmode <seconds>");
          return;
        }
        await apply(channelId, { rate_limit_per_user: Math.min(21600, Math.floor(seconds)) });
        return;
      }
      case "limit": {
        const limit = Number(value);
        if (!Number.isFinite(limit) || limit < 0) {
          toast("Usage: /channelsettings limit <0-99>");
          return;
        }
        await apply(channelId, { user_limit: Math.min(99, Math.floor(limit)) });
        return;
      }
      case "bitrate": {
        const kbps = Number(value);
        if (!Number.isFinite(kbps) || kbps < 8) {
          toast("Usage: /channelsettings bitrate <kbps>");
          return;
        }
        await apply(channelId, { bitrate: Math.min(384, Math.floor(kbps)) * 1e3 });
        return;
      }
      case "delete": {
        const found = await loadChannel(channelId);
        if (found) await remove(channelId, found.channel.name || channelId);
        return;
      }
      default:
        toast("Usage: /channelsettings name|topic|nsfw|slowmode|limit|bitrate|delete");
    }
  }
  var menu = phoenix.ui.addMenuAction?.({
    target: "channel",
    label: "Channel settings",
    icon: "res://ic_mana_settings_circle",
    visible(ctx) {
      return !!ctx.channelId;
    },
    onPress(ctx) {
      if (!ctx.channelId) return;
      show(ctx.channelId).catch((err) => {
        warn("ChannelSettings", "could not open settings", err);
        toast("Couldn't open this channel's settings.");
      });
    }
  });
  var registered;
  try {
    registered = phoenix.commands.register({
      name: "channelsettings",
      description: "Edit the current channel's name, topic, slowmode, NSFW, bitrate, or user limit",
      icon: "res://ic_mana_settings_circle",
      execute(args, ctx) {
        void command(args, ctx).catch((err) => {
          warn("ChannelSettings", "command failed", err);
          toast("Couldn't update this channel.");
        });
      }
    });
  } catch (err) {
    warn("ChannelSettings", "commands are not available on this build", err);
  }
  phoenix.onUnload(() => {
    page?.close();
    page = void 0;
    current = void 0;
    menu?.();
    registered?.();
  });
})();
