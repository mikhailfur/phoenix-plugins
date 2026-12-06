// @description Shows how long you have been in a voice call in the user panel.
// @version 1.1.0
// @author Vendicated, mikhailfur
// @platform desktop
// @permissions gateway discord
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
  async function loadChannel(channelId) {
    const rows = await sql(
      "SELECT k, CAST(v AS TEXT) AS v FROM channels WHERE k LIKE ? LIMIT 1",
      `%:${pad(channelId)}`
    );
    const row = rows[0];
    if (!row) return void 0;
    const channel2 = parseJson(row.v);
    if (!channel2) return void 0;
    const guildId2 = unpad(row.k.split(":")[0] ?? "");
    return { guildId: guildId2, channel: channel2 };
  }

  // src/plugins/CallTimer/index.ts
  var settings = phoenix.settings.define({
    format: {
      type: "select",
      title: "Timer format",
      description: "How the elapsed time is written",
      options: [
        { value: "stopwatch", label: "1:23:45" },
        { value: "human", label: "1h 23m 45s" }
      ],
      default: "stopwatch",
      onChange: () => redraw()
    },
    showChannel: {
      type: "switch",
      title: "Show channel name",
      description: "Put the voice channel name after the timer",
      default: true,
      onChange: () => redraw()
    }
  });
  var panel = phoenix.ui.addUserPanel({ title: "" });
  panel.update(null);
  var channelNames = /* @__PURE__ */ new Map();
  var me;
  var session;
  var channel = null;
  var guildId;
  var started = 0;
  function redraw() {
    if (!started || !channel) {
      panel.update(null);
      return;
    }
    const elapsed = formatDuration(Date.now() - started, settings.format === "human");
    const name = channelNames.get(channel);
    panel.update({
      title: "In call",
      subtitle: settings.showChannel && name ? `${elapsed} \xB7 #${name}` : elapsed
    });
  }
  async function tick(since) {
    while (since === started) {
      redraw();
      await phoenix.sleep(1e3 - (Date.now() - since) % 1e3);
    }
  }
  async function rememberChannel(id) {
    if (channelNames.has(id)) return;
    try {
      const found = await loadChannel(id);
      if (found?.channel.name) channelNames.set(id, found.channel.name);
      if (found?.guildId) guildId = found.guildId;
      redraw();
    } catch {
    }
  }
  function follow(state) {
    if (state.user_id !== me) return;
    const next = state.session_id && session && state.session_id !== session ? null : state.channel_id;
    if (next === channel) return;
    channel = next;
    started = channel ? Date.now() : 0;
    if (channel) {
      void rememberChannel(channel);
      void tick(started);
    } else {
      panel.update(null);
    }
  }
  function seedReady(payload) {
    const ready = payload;
    if (ready.user?.id) me = ready.user.id;
    session = ready.session_id;
    if (!me) return;
    for (const guild of ready.guilds ?? []) {
      for (const state of guild.voice_states ?? []) {
        if (state.user_id !== me || !state.channel_id) continue;
        channel = state.channel_id;
        guildId = guild.id;
        started = Date.now();
        void rememberChannel(channel);
        void tick(started);
        return;
      }
    }
  }
  async function seedFromClient() {
    try {
      const user = await phoenix.discord.me();
      if (user?.id) me = user.id;
    } catch {
    }
    try {
      const result = await phoenix.discord.command("voice_state", {});
      const value = result ?? {};
      const state = value.voice_state ?? value.state ?? value;
      if (state.user_id && me && String(state.user_id) !== me) return;
      if (typeof state.channel_id === "string") {
        channel = state.channel_id;
        if (typeof state.guild_id === "string") guildId = state.guild_id;
        started = Date.now();
        void rememberChannel(channel);
        void tick(started);
      }
    } catch {
    }
  }
  var { gateway } = phoenix;
  if (gateway.ready) phoenix.on(gateway.ready, seedReady);
  if (gateway.voiceStateUpdate) {
    phoenix.on(gateway.voiceStateUpdate, follow);
  } else {
    warn("CallTimer", "this Phoenix build has no voice state event");
  }
  void seedFromClient();
  phoenix.onUnload(() => {
    started = 0;
    panel.update(null);
    panel();
  });
})();
