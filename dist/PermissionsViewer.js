// @description Shows your permissions in a channel and another member’s permissions from their profile or messages.
// @version 1.2.1
// @author yuax, Vendicated, mikhailfur
// @permissions gateway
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
  async function loadMessageAuthor(messageId) {
    const rows = await sql(
      "SELECT json_extract(CAST(v AS TEXT), '$.author') AS a FROM messages WHERE k LIKE ? LIMIT 1",
      `%:${pad(messageId)}`
    );
    return parseJson(rows[0]?.a ?? "");
  }
  function memberName(member, user) {
    return member?.nick || user?.global_name || user?.username || user?.id || "unknown user";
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
  var READ_MESSAGE_HISTORY = 16;
  var THREADS = [10, 11, 12];
  var has = (value, bit) => (value >> BigInt(bit) & 1n) === 1n;
  var flag = (bit) => 1n << BigInt(bit);
  var bitsOf = (value) => {
    const out = [];
    for (let bit = 0; bit < 64; bit++) if (has(value, bit)) out.push(bit);
    return out;
  };
  var known = (value) => bitsOf(value).filter((bit) => NAMES.has(bit));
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

  // src/plugins/PermissionsViewer/index.ts
  var grouped = (prefix, granted) => {
    const sections = [];
    for (const [group, permissions] of GROUPS) {
      const lines = permissions.filter(([bit]) => has(granted.value, bit)).map(([bit, name]) => {
        const source = granted.source.get(bit);
        return source && source !== EVERYONE ? `${name} (${source})` : name;
      });
      if (lines.length) {
        sections.push({
          type: "text",
          title: `${prefix} \xB7 ${group} (${lines.length})`,
          text: lines.join("\n")
        });
      }
    }
    return sections.length ? sections : [{ type: "text", title: prefix, text: "No permissions" }];
  };
  async function show(channelId, user, own = false) {
    const found = await loadPermissions(channelId, user.id);
    if (typeof found === "string") {
      phoenix.ui.openPage({
        title: "Permissions",
        sections: [
          { type: "text", text: found },
          { type: "buttons", buttons: [{ label: "Copy user ID", onPress: () => copy(user.id) }] }
        ]
      });
      return;
    }
    const name = memberName(found.member, {
      id: user.id,
      username: user.username ?? user.id,
      global_name: user.global_name
    });
    const channelName = `#${found.channel?.name ?? "channel"}`;
    const title = own ? `Your permissions \xB7 ${channelName}` : `Permissions \xB7 ${name}`;
    const here = `In ${channelName}`;
    const { permissions } = found;
    const { roles, all, server } = permissions;
    const sections = [
      {
        type: "text",
        title: `Roles (${roles.length + 1})`,
        text: [...roles.map((role) => role.name), EVERYONE].join(" \xB7 ")
      }
    ];
    if (all) {
      sections.push({ type: "text", title: "Permissions", text: `${all}, has every permission` });
    } else {
      sections.push(...grouped("Server", server));
      if (permissions.channel) {
        sections.push(...grouped(here, permissions.channel));
        const denied = [...permissions.channel.denied].filter(([bit]) => NAMES.has(bit));
        if (denied.length) {
          sections.push({
            type: "text",
            title: `Denied in ${channelName} (${denied.length})`,
            text: denied.map(([bit, why]) => `${NAMES.get(bit)} (${why})`).join("\n")
          });
        }
      }
      if (permissions.timedOut) {
        sections.push({
          type: "text",
          text: "Timed out, so only View Channels and Read Message History apply."
        });
      }
    }
    const copyText = sections.map((section) => section.type === "text" ? [section.title, section.text].filter(Boolean).join("\n") : "").filter(Boolean).join("\n\n");
    sections.unshift({
      type: "buttons",
      buttons: [
        {
          label: "Copy",
          icon: "message.actions.copy_text",
          onPress() {
            copy(`${title}

${copyText}`);
            toast("Copied permissions");
          }
        },
        {
          label: "Copy user ID",
          onPress: () => copy(user.id)
        }
      ]
    });
    phoenix.ui.openPage({ title, sections });
  }
  function copy(text) {
    phoenix.ui.copy(text);
  }
  async function fromMessage(ctx) {
    const author = ctx.message?.author ?? await loadMessageAuthor(ctx.messageId);
    if (!ctx.channelId || !author) {
      toast("This message is not cached");
      return;
    }
    await show(ctx.channelId, author);
  }
  async function fromMenu(ctx) {
    if (!ctx.userId) return;
    if (!ctx.channelId) {
      toast("Open a server channel first.");
      return;
    }
    await show(ctx.channelId, { id: ctx.userId });
  }
  async function fromChannel(ctx) {
    if (!ctx.channelId) return;
    let userId = ctx.currentUserId ?? void 0;
    if (!userId) {
      const user = await phoenix.discord.me().catch(() => null);
      userId = user?.id;
    }
    if (!userId) {
      toast("Your account is not ready yet.");
      return;
    }
    await show(ctx.channelId, { id: userId }, true);
  }
  var messageAction = phoenix.ui.addMessageAction({
    label: "View Permissions",
    icon: "res://ic_mana_paper_lock",
    onPress(ctx) {
      fromMessage(ctx).catch((err) => {
        warn("PermissionsViewer", "message action failed", err);
        toast("Couldn't read permissions from the cache");
      });
    }
  });
  var profileSection = phoenix.ui.addProfileSection({
    title: "Permissions",
    priority: 10,
    async render({ userId, channelId }) {
      if (!userId || !channelId) return null;
      const found = await loadPermissions(channelId, userId);
      if (typeof found === "string") return null;
      const { roles, all, server } = found.permissions;
      const names = roles.map((role) => role.name);
      const shown = names.slice(0, 3).join(" \xB7 ") || EVERYONE;
      const more = names.length > 3 ? ` \xB7 +${names.length - 3}` : "";
      return `${shown}${more} \xB7 ${all ?? `${known(server.value).length} permissions`}`;
    }
  });
  var menuAction = phoenix.ui.addMenuAction?.({
    target: "user",
    label: "View Permissions",
    icon: "res://ic_mana_paper_lock",
    visible(ctx) {
      return !!ctx.userId && !!ctx.channelId;
    },
    onPress(ctx) {
      fromMenu(ctx).catch((err) => {
        warn("PermissionsViewer", "user menu failed", err);
        toast("Couldn't read permissions from the cache");
      });
    }
  });
  var channelAction = phoenix.ui.addMenuAction?.({
    target: "channel",
    label: "View Permissions",
    icon: "res://ic_mana_paper_lock",
    visible(ctx) {
      return !!ctx.channelId;
    },
    onPress(ctx) {
      fromChannel(ctx).catch((err) => {
        warn("PermissionsViewer", "channel menu failed", err);
        toast("Couldn't read permissions from the cache");
      });
    }
  });
  phoenix.onUnload(() => {
    messageAction();
    profileSection();
    menuAction?.();
    channelAction?.();
  });
})();
