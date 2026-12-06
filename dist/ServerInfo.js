// @description A compact server overview with channels, roles, expressions, and relationships.
// @version 1.2.0
// @author Vendicated, Nuckyz, mikhailfur
// @permissions gateway discord-read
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
  function snowflakeTime(id) {
    try {
      return Number((BigInt(id) >> 22n) + 1420070400000n);
    } catch {
      return 0;
    }
  }
  function formatDate(value) {
    if (value === null || value === void 0 || value === "") return "-";
    const date = typeof value === "number" ? new Date(value) : new Date(value);
    const time = date.getTime();
    if (!Number.isFinite(time)) return "-";
    return date.toLocaleString(void 0, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    });
  }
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
  function plain(value) {
    return value === null || value === void 0 ? "-" : value;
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
  async function loadUser(userId) {
    return rowValue("users", pad(userId));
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
  async function loadRelationships() {
    const rows = await sql(
      "SELECT CAST(v AS TEXT) AS v FROM relationships"
    );
    const out = [];
    for (const row of rows) {
      const value = parseJson(row.v);
      if (value?.id && typeof value.type === "number") out.push(value);
    }
    return out;
  }
  async function loadUserNames(userIds) {
    const unique = [...new Set(userIds.filter(Boolean))];
    if (!unique.length) return /* @__PURE__ */ new Map();
    const out = /* @__PURE__ */ new Map();
    for (let at = 0; at < unique.length; at += 400) {
      const batch = unique.slice(at, at + 400);
      const marks = batch.map(() => "?").join(",");
      const rows = await sql(
        `SELECT k, CAST(v AS TEXT) AS v FROM users WHERE k IN (${marks})`,
        ...batch.map(pad)
      );
      for (const row of rows) {
        const user = parseJson(row.v);
        if (user?.id) out.set(user.id, user);
      }
    }
    return out;
  }
  function memberName(member, user) {
    return member?.nick || user?.global_name || user?.username || user?.id || "unknown user";
  }

  // src/lib/permissions.ts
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
  var has = (value, bit) => (value >> BigInt(bit) & 1n) === 1n;
  var bitsOf = (value) => {
    const out = [];
    for (let bit = 0; bit < 64; bit++) if (has(value, bit)) out.push(bit);
    return out;
  };
  var known = (value) => bitsOf(value).filter((bit) => NAMES.has(bit));

  // src/plugins/ServerInfo/index.ts
  var VERIFICATION = ["None", "Low", "Medium", "High", "Highest"];
  var CHANNEL_KINDS = {
    0: "Text",
    2: "Voice",
    4: "Categories",
    5: "Announcements",
    10: "Announcement threads",
    11: "Public threads",
    12: "Private threads",
    13: "Stage",
    15: "Forum",
    16: "Media"
  };
  function roleList(roles) {
    return (Array.isArray(roles) ? roles : Object.values(roles ?? {})).filter((role) => !!role?.id).sort((left, right) => right.position - left.position);
  }
  function channelSummary(channels) {
    const counts = /* @__PURE__ */ new Map();
    for (const channel of channels) {
      const kind = CHANNEL_KINDS[channel.type] ?? `Other (${channel.type})`;
      counts.set(kind, (counts.get(kind) ?? 0) + 1);
    }
    const categories = channels.filter((channel) => channel.type === 4);
    const voice = channels.filter((channel) => channel.type === 2 || channel.type === 13);
    return {
      counts: [...counts].map(([kind, count]) => `${kind}: ${count}`).join(" \xB7 ") || "No cached channels.",
      categories: categories.length ? categories.slice(0, 30).map((channel) => channel.name || channel.id).join(" \xB7 ") : "None cached.",
      voice: voice.length ? voice.slice(0, 30).map(
        (channel) => channel.user_limit ? `${channel.name || channel.id} (${channel.user_limit})` : channel.name || channel.id
      ).join(" \xB7 ") : "None cached."
    };
  }
  async function friendIds(guildId) {
    const [relationships, memberRows] = await Promise.all([
      loadRelationships(),
      sql("SELECT k FROM members WHERE k LIKE ?", `${pad(guildId)}:%`)
    ]);
    const members = new Set(memberRows.map((row) => row.k.split(":")[1]?.replace(/^0+/, "") ?? ""));
    const friends = [];
    const blocked = [];
    for (const relationship of relationships) {
      const id = relationship.user_id ?? relationship.id;
      if (!members.has(id)) continue;
      if (relationship.type === 1) friends.push(id);
      else if (relationship.type === 2) blocked.push(id);
    }
    return { friends, blocked };
  }
  async function show(guildId) {
    const bundle = await loadGuildBundle(guildId);
    if (!bundle) {
      toast("This server is not in Phoenix's cache yet.");
      return;
    }
    const properties = bundle.guild.properties ?? {};
    const [owner, myMember, relationships] = await Promise.all([
      properties.owner_id ? loadUser(properties.owner_id) : void 0,
      phoenix.discord.me().then((user) => user?.id ? loadMember(guildId, user.id) : void 0).catch(() => void 0),
      friendIds(guildId).catch(() => ({ friends: [], blocked: [] }))
    ]);
    const names = await loadUserNames([...relationships.friends, ...relationships.blocked]).catch(
      () => /* @__PURE__ */ new Map()
    );
    const person = (id) => {
      const user = names.get(id);
      return user ? memberName(void 0, user) : id;
    };
    const people = (ids) => ids.length ? `${ids.slice(0, 50).map(person).join(", ")}${ids.length > 50 ? `, +${ids.length - 50} more` : ""}` : "None cached.";
    const roles = roleList(bundle.guild.roles);
    const everyone = roles.find((role) => role.id === guildId);
    const realRoles = roles.filter((role) => role.id !== guildId);
    const memberCount = await sql(
      "SELECT count(*) AS n FROM members WHERE k LIKE ?",
      `${pad(guildId)}:%`
    ).then((rows) => Number(rows[0]?.n ?? 0)).catch(() => 0);
    const channels = channelSummary(bundle.channels);
    const title = `Server Info \xB7 ${plain(properties.name)}`;
    const overview = [
      `Name: ${plain(properties.name)}`,
      `ID: ${guildId}`,
      `Owner: ${owner ? `${memberName(void 0, owner)} (${owner.id})` : plain(properties.owner_id)}`,
      `Created: ${formatDate(snowflakeTime(guildId))}`,
      `Joined: ${formatDate(myMember?.joined_at)}`,
      `Locale: ${plain(properties.preferred_locale)} \xB7 Verification: ${VERIFICATION[properties.verification_level ?? 0] ?? "?"}`,
      `Boosts: ${properties.premium_subscription_count ?? 0} (level ${properties.premium_tier ?? 0}) \xB7 Vanity: ${properties.vanity_url_code ? `discord.gg/${properties.vanity_url_code}` : "-"}`,
      `Description: ${truncate(plain(properties.description), 300)}`
    ].join("\n");
    const members = [
      `Cached members: ${memberCount}`,
      `Roles: ${realRoles.length} + @everyone`,
      `Emojis: ${bundle.guild.emojis?.length ?? 0} \xB7 Stickers: ${bundle.guild.stickers?.length ?? 0}`,
      everyone ? `@everyone: ${known(BigInt(everyone.permissions || "0")).length} permissions` : "Everyone role: not cached."
    ].join("\n");
    const roleText = roles.slice(0, 15).map((role) => {
      const label = role.id === guildId ? `${role.name} (everyone)` : role.name;
      const bits = known(BigInt(role.permissions || "0")).length;
      return `${label} \xB7 ${bits} permissions`;
    }).join("\n") || "No cached roles.";
    const moreRoles = roles.length > 15 ? `
+${roles.length - 15} more roles` : "";
    const emojis = bundle.guild.emojis ?? [];
    const stickers = bundle.guild.stickers ?? [];
    const emojiText = emojis.length ? `${emojis.slice(0, 24).map((emoji) => `${emoji.animated ? "animated " : ""}:${emoji.name}:`).join(" \xB7 ")}${emojis.length > 24 ? ` \xB7 +${emojis.length - 24} more` : ""}` : "No cached emojis.";
    const stickerText = stickers.length ? `${stickers.slice(0, 20).map((sticker) => sticker.name).join(" \xB7 ")}${stickers.length > 20 ? ` \xB7 +${stickers.length - 20} more` : ""}` : "No cached stickers.";
    const features = (properties.features ?? []).slice(0, 12);
    const featureText = features.length ? `${features.join("\n")}${(properties.features?.length ?? 0) > 12 ? `
+${(properties.features?.length ?? 0) - 12} more` : ""}` : "None cached.";
    const copyText = [
      title,
      "",
      overview,
      "",
      members,
      "",
      `Channels: ${channels.counts}`,
      `Categories: ${channels.categories}`,
      `Voice: ${channels.voice}`
    ].join("\n");
    const sections = [
      {
        type: "buttons",
        buttons: [
          {
            label: "Copy server info",
            icon: "message.actions.copy_text",
            onPress() {
              phoenix.ui.copy(copyText);
              toast("Copied server info");
            }
          },
          {
            label: "Copy server ID",
            onPress() {
              phoenix.ui.copy(guildId);
              toast("Copied server ID");
            }
          }
        ]
      },
      { type: "text", title: "Overview", text: overview },
      { type: "text", title: "Members", text: members },
      {
        type: "text",
        title: "Channels",
        text: `${channels.counts}

Categories: ${channels.categories}
Voice: ${channels.voice}`
      },
      { type: "text", title: `Roles (${roles.length})`, text: `${roleText}${moreRoles}` },
      { type: "text", title: "Expressions", text: `Emojis: ${emojiText}

Stickers: ${stickerText}` },
      {
        type: "text",
        title: `Friends in this server (${relationships.friends.length})`,
        text: people(relationships.friends)
      },
      {
        type: "text",
        title: `Blocked users in this server (${relationships.blocked.length})`,
        text: people(relationships.blocked)
      },
      { type: "text", title: "Features", text: featureText }
    ];
    phoenix.ui.openPage({ title, sections });
  }
  var menu = phoenix.ui.addMenuAction?.({
    target: "guild",
    label: "Server Info",
    icon: "res://ic_mana_announcements_chat",
    onPress(ctx) {
      if (!ctx.guildId) return;
      show(ctx.guildId).catch((err) => {
        warn("ServerInfo", "could not open server info", err);
        toast("Couldn't read this server from the cache");
      });
    }
  });
  var command;
  try {
    command = phoenix.commands.register({
      name: "serverinfo",
      description: "Show information about the current server",
      icon: "res://ic_mana_announcements_chat",
      execute(_args, ctx) {
        const open = ctx.channelId;
        if (!open) {
          toast("Open a server channel first.");
          return;
        }
        void (async () => {
          try {
            const rows = await sql(
              "SELECT k FROM channels WHERE k LIKE ? LIMIT 1",
              `%:${pad(open)}`
            );
            const guildId = rows[0]?.k.split(":")[0]?.replace(/^0+/, "");
            if (!guildId) {
              toast("This is not a server channel.");
              return;
            }
            await show(guildId);
          } catch (err) {
            warn("ServerInfo", "command failed", err);
            toast("Couldn't read this server from the cache");
          }
        })();
      }
    });
  } catch (err) {
    warn("ServerInfo", "commands are not available on this build", err);
  }
  phoenix.onUnload(() => {
    menu?.();
    command?.();
  });
})();
