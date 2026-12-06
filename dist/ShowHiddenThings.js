// @description Shows member timeouts in chat and an “Invites paused” line in server tooltips.
// @version 1.1.0
// @author Dolfies, Vendicated, mikhailfur
// @permissions gateway
// @license GPL-3.0-or-later
"use strict";
(() => {
  // src/lib/util.ts
  var isDesktop = typeof phoenix !== "undefined" && phoenix.platform !== "android" && phoenix.platform !== "ios";
  function warn(scope, ...args) {
    phoenix.log.warn(`[${scope}]`, ...args);
  }
  var pad = (id) => String(id).padStart(20, "0");
  var unpad = (id) => id.replace(/^0+/, "") || "0";
  function formatDuration(ms, human = false) {
    if (!Number.isFinite(ms) || ms < 0) ms = 0;
    const totalSeconds = Math.floor(ms / 1e3);
    const seconds = totalSeconds % 60;
    const minutes = Math.floor(totalSeconds / 60) % 60;
    const hours = Math.floor(totalSeconds / 3600) % 24;
    const days = Math.floor(totalSeconds / 86400);
    if (human) {
      const parts = [];
      if (days) parts.push(`${days}d`);
      if (hours) parts.push(`${hours}h`);
      if (minutes) parts.push(`${minutes}m`);
      if (seconds || parts.length === 0) parts.push(`${seconds}s`);
      return parts.join(" ");
    }
    const two = (value) => String(value).padStart(2, "0");
    if (days) return `${days}d ${two(hours)}:${two(minutes)}:${two(seconds)}`;
    if (hours) return `${hours}:${two(minutes)}:${two(seconds)}`;
    return `${minutes}:${two(seconds)}`;
  }
  function relativeFromNow(value) {
    const delta = value - Date.now();
    if (!Number.isFinite(delta)) return "-";
    const abs = Math.abs(delta);
    const suffix = delta >= 0 ? "left" : "ago";
    if (abs < 6e4) return delta >= 0 ? "in a moment" : "just now";
    return `${formatDuration(abs, true)} ${suffix}`;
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
  async function loadGuildFeatures() {
    const rows = await sql(
      "SELECT k, json_extract(CAST(v AS TEXT), '$.properties.features') AS features FROM guilds"
    );
    const out = /* @__PURE__ */ new Map();
    for (const row of rows) {
      const id = unpad(row.k);
      const features2 = parseJson(row.features ?? "");
      if (id && Array.isArray(features2)) out.set(id, features2);
    }
    return out;
  }
  async function loadMessageAuthor(messageId) {
    const rows = await sql(
      "SELECT json_extract(CAST(v AS TEXT), '$.author') AS a FROM messages WHERE k LIKE ? LIMIT 1",
      `%:${pad(messageId)}`
    );
    return parseJson(rows[0]?.a ?? "");
  }

  // src/plugins/ShowHiddenThings/index.ts
  var RED = 4294065987;
  var CACHE_TTL = 3e4;
  var settings = phoenix.settings.define({
    showTimeouts: {
      type: "switch",
      title: "Show timeouts in chat",
      description: "Put the remaining timeout under messages from timed-out members",
      default: true
    },
    showInvitesPaused: {
      type: "switch",
      title: "Show paused invites",
      description: "Add an \u201CInvites paused\u201D line to server tooltips on desktop",
      default: true
    }
  });
  var timeouts = /* @__PURE__ */ new Map();
  var features = /* @__PURE__ */ new Map();
  var guildByChannel = /* @__PURE__ */ new Map();
  var tooltip;
  function timeoutFor(guildId, userId) {
    const key = `${guildId}:${userId}`;
    const cached = timeouts.get(key);
    if (cached && Date.now() - cached.at < CACHE_TTL) {
      return Promise.resolve(cached.until > Date.now() ? cached.until : void 0);
    }
    return loadMember(guildId, userId).then((member) => {
      const until = member?.communication_disabled_until ? Date.parse(member.communication_disabled_until) : 0;
      timeouts.set(key, { until: Number.isFinite(until) ? until : 0, at: Date.now() });
      return until > Date.now() ? until : void 0;
    }).catch(() => void 0);
  }
  async function guildForChannel(channelId) {
    if (guildByChannel.has(channelId)) return guildByChannel.get(channelId) ?? void 0;
    try {
      const found = await loadChannel(channelId);
      const guildId = found?.guildId && found.guildId !== "0" ? found.guildId : null;
      guildByChannel.set(channelId, guildId);
      return guildId ?? void 0;
    } catch {
      return void 0;
    }
  }
  async function renderTimeout(ctx) {
    if (!settings.showTimeouts || !ctx.channelId) return null;
    const author = ctx.message?.author ?? await loadMessageAuthor(ctx.messageId);
    if (!author?.id) return null;
    const guildId = await guildForChannel(ctx.channelId);
    if (!guildId) return null;
    const until = await timeoutFor(guildId, author.id);
    if (!until || until <= Date.now()) return null;
    return { text: `Timed out \xB7 ${relativeFromNow(until)}`, color: RED };
  }
  var accessory = phoenix.ui.addMessageAccessory({
    priority: 5,
    render: renderTimeout
  });
  async function loadFeatures() {
    try {
      for (const [guildId, list] of await loadGuildFeatures()) features.set(guildId, list);
    } catch (err) {
      warn("ShowHiddenThings", "could not read guild features", err);
    }
  }
  function updateFeatures(payload) {
    const guild = payload;
    if (!guild.id) return;
    if (Array.isArray(guild.features)) features.set(guild.id, guild.features);
    tooltip?.update?.(guild.id);
  }
  function registerTooltip() {
    tooltip?.();
    tooltip = void 0;
    if (!isDesktop || !phoenix.ui.addServerTooltip) return;
    tooltip = phoenix.ui.addServerTooltip({
      priority: 10,
      render({ guildId }) {
        if (!settings.showInvitesPaused) return null;
        const list = features.get(guildId);
        if (!list?.includes("INVITES_DISABLED")) return null;
        return { text: "Invites paused", color: RED };
      }
    });
  }
  var { gateway } = phoenix;
  if (gateway.guildCreate) phoenix.on(gateway.guildCreate, updateFeatures);
  var guildUpdate = gateway.guildUpdate;
  if (guildUpdate) phoenix.on(guildUpdate, updateFeatures);
  void loadFeatures();
  phoenix.sleep(2e3).then(() => {
    if (features.size) tooltip?.update?.();
  });
  registerTooltip();
  phoenix.onUnload(() => {
    accessory();
    tooltip?.();
    tooltip = void 0;
    timeouts.clear();
    features.clear();
    guildByChannel.clear();
  });
})();
