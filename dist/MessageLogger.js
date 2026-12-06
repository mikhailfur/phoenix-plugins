// @description Keeps deleted messages, edit history, and removed attachments locally.
// @version 1.3.0
// @author Vendicated, Sunbird contributors, mikhailfur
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

  // src/plugins/MessageLogger/index.ts
  var settings = phoenix.settings.define({
    keepDeleted: {
      type: "switch",
      title: "Keep deleted messages",
      description: "Keep deleted messages visible, marked in red",
      default: true
    },
    keepEdits: {
      type: "switch",
      title: "Keep edit history",
      description: "Show earlier versions under edited messages",
      default: true
    },
    keepAttachments: {
      type: "switch",
      title: "Keep removed attachments",
      description: "Leave attachments an edit took off the message in place",
      default: true
    },
    ignoreBots: {
      type: "switch",
      title: "Ignore bots",
      description: "Skip messages sent by bots",
      default: true
    },
    ignoreSelf: {
      type: "switch",
      title: "Ignore my messages",
      description: "Skip edits and deletes of messages you sent",
      default: false
    },
    ignoreUsers: {
      type: "text",
      title: "Ignored users",
      description: "User IDs separated by commas or spaces",
      default: ""
    },
    ignoreChannels: {
      type: "text",
      title: "Ignored channels",
      description: "Channel IDs separated by commas or spaces",
      default: ""
    },
    ignoreGuilds: {
      type: "text",
      title: "Ignored servers",
      description: "Server IDs separated by commas or spaces",
      default: ""
    },
    keepAcrossRestarts: {
      type: "switch",
      title: "Keep history across restarts",
      description: "Save deleted messages and edit history on this device. Turning it off erases what was saved",
      default: true,
      onChange: (on) => on ? save() : erase()
    },
    daysToKeep: {
      type: "number",
      title: "Days to keep saved history",
      description: "0 keeps it until newer history pushes it out",
      default: 30,
      onChange: () => save()
    },
    clearSaved: {
      type: "button",
      title: "Clear saved history",
      onPress: () => clearSaved()
    }
  });
  var EPHEMERAL = 64;
  var RED = 4294065987;
  var LIMIT = 8192;
  var SAVED = "history:";
  var SAVED_LIMIT = 512;
  var SAVED_CHARS = 1e6;
  var DAY = 864e5;
  var seen = /* @__PURE__ */ new Map();
  var account;
  var me;
  var pendingSave = false;
  var splitIds = (list) => list.split(/[\s,]+/).filter(Boolean);
  var ignoredPlace = (author, channel, guild) => author !== void 0 && splitIds(settings.ignoreUsers).includes(author) || channel !== void 0 && splitIds(settings.ignoreChannels).includes(channel) || guild !== void 0 && splitIds(settings.ignoreGuilds).includes(guild);
  var ignored = (message) => (message.flags & EPHEMERAL) !== 0 || settings.ignoreBots && message.author?.bot === true || settings.ignoreSelf && !!me && message.author?.id === me || ignoredPlace(message.author?.id, message.channel_id, message.guild_id);
  var remember = (message) => {
    let entry = seen.get(message.id);
    if (!entry) {
      entry = { content: message.content, attachments: [], changes: [] };
      seen.set(message.id, entry);
      if (seen.size > LIMIT) {
        const first = seen.keys().next().value;
        if (first) seen.delete(first);
      }
    }
    entry.content = message.content;
    entry.attachments = message.attachments ?? entry.attachments;
    entry.channel = message.channel_id ?? entry.channel;
    entry.guild = message.guild_id ?? entry.guild;
    entry.author = message.author?.id ?? entry.author;
    entry.message = message;
    return entry;
  };
  var lastAt = (entry) => Math.max(entry.deletedAt ?? 0, ...entry.changes.map((change) => change.at));
  var hasHistory = (entry) => entry.deletedAt !== void 0 || entry.changes.length > 0;
  var save = () => {
    if (!settings.keepAcrossRestarts) return;
    if (!account) {
      pendingSave = true;
      readAccount();
      return;
    }
    const days = Number.isFinite(settings.daysToKeep) ? Math.max(0, Math.floor(settings.daysToKeep)) : 30;
    const cutoff = days > 0 ? Date.now() - days * DAY : 0;
    let rows = [...seen].filter(([, entry]) => hasHistory(entry) && lastAt(entry) >= cutoff).sort(([, left], [, right]) => lastAt(left) - lastAt(right)).slice(-SAVED_LIMIT).map(([id, { repainted: _, ...entry }]) => ({
      ...entry,
      id,
      message: entry.deletedAt === void 0 ? void 0 : entry.message
    }));
    while (rows.length && JSON.stringify(rows).length > SAVED_CHARS) {
      rows = rows.slice(Math.ceil(rows.length / 8));
    }
    try {
      if (rows.length) phoenix.storage.set(SAVED + account, rows);
      else phoenix.storage.delete(SAVED + account);
    } catch (err) {
      warn("MessageLogger", "saving history", err);
    }
  };
  var erase = () => {
    for (const key of phoenix.storage.keys()) if (key.startsWith(SAVED)) phoenix.storage.delete(key);
  };
  var isChange = (change) => !!change && typeof change.text === "string" && typeof change.removed === "boolean" && Number.isFinite(change.at);
  var bind = (id) => {
    if (!id || id === account) return;
    if (account !== void 0) seen.clear();
    account = id;
    if (!settings.keepAcrossRestarts) return;
    const rows = phoenix.storage.get(SAVED + id);
    if (!Array.isArray(rows)) {
      if (pendingSave) {
        pendingSave = false;
        save();
      }
      return;
    }
    for (const row of rows) {
      if (!row || typeof row.id !== "string" || seen.has(row.id) || typeof row.content !== "string") continue;
      if (!Array.isArray(row.changes) || !row.changes.every(isChange)) continue;
      if (ignoredPlace(row.author, row.channel, row.guild)) continue;
      seen.set(row.id, {
        content: row.content,
        attachments: Array.isArray(row.attachments) ? row.attachments : [],
        changes: row.changes,
        deletedAt: Number.isFinite(row.deletedAt) ? row.deletedAt : void 0,
        channel: row.channel,
        guild: row.guild,
        author: row.author,
        message: row.message?.id === row.id ? row.message : void 0
      });
    }
    if (pendingSave) {
      pendingSave = false;
      save();
    }
  };
  var readAccount = () => phoenix.discord.me().then((user) => {
    if (user?.id) me = user.id;
    bind(user?.id);
  }).catch(() => {
  });
  var pad = (value) => String(value).padStart(2, "0");
  var clock = (at) => {
    const date = new Date(at);
    return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  };
  var history = phoenix.ui.addMessageAccessory({
    priority: 1,
    render({ messageId, currentUserId }) {
      bind(currentUserId);
      const entry = seen.get(messageId);
      if (!settings.keepEdits || !entry?.changes.length) return null;
      const text = entry.changes.map(
        (change) => change.removed ? `Removed ${change.text} \xB7 ${clock(change.at)}` : `${change.text || "(empty)"} \xB7 edited ${clock(change.at)}`
      ).join("\n");
      return entry.deletedAt === void 0 ? text : { text, color: RED };
    }
  });
  var deleted = phoenix.ui.addMessageAccessory({
    render({ messageId }) {
      const at = seen.get(messageId)?.deletedAt;
      return at === void 0 ? null : { text: `Deleted \xB7 ${clock(at)}`, color: RED, tint: RED };
    }
  });
  var clearSaved = () => {
    for (const [id, entry] of [...seen]) {
      if (!hasHistory(entry)) continue;
      seen.delete(id);
      history.update?.(id);
      deleted.update?.(id);
    }
    if (account) phoenix.storage.delete(SAVED + account);
    toast("Cleared the saved history");
  };
  var query = (path) => new Map(
    (path.split("?")[1] ?? "").split("&").filter(Boolean).map((pair) => pair.split("="))
  );
  var newestFirst = (a, b) => {
    const [x, y] = [BigInt(a.id), BigInt(b.id)];
    return x === y ? 0 : x > y ? -1 : 1;
  };
  var deletedIn = (channelId, page, params) => {
    if (!settings.keepDeleted) return [];
    const span = page.map((message) => BigInt(message.id));
    const full = page.length >= Number(params.get("limit") || 50);
    const oldest = span.length ? span.reduce((a, b) => a < b ? a : b) : void 0;
    const newest = span.length ? span.reduce((a, b) => a > b ? a : b) : void 0;
    const before = params.get("before");
    const after = params.get("after");
    let low = full ? oldest : void 0;
    let high;
    if (after) [low, high] = [BigInt(after), full ? newest : void 0];
    else if (before) high = BigInt(before);
    else if (params.get("around")) [low, high] = [oldest, newest];
    const shown = new Set(page.map((message) => message.id));
    return [...seen].filter(([id, entry]) => {
      if (entry.deletedAt === void 0 || entry.message?.channel_id !== channelId || shown.has(id)) return false;
      const at = BigInt(id);
      return (low === void 0 || at > low) && (high === void 0 || at < high);
    }).map(([, entry]) => entry.message).filter(Boolean);
  };
  if (!settings.keepAcrossRestarts) erase();
  readAccount();
  var { gateway } = phoenix;
  if (gateway.ready) phoenix.on(gateway.ready, (ready) => bind(ready.user?.id));
  if (gateway.readySupplemental) phoenix.on(gateway.readySupplemental, readAccount);
  phoenix.discord.onResponse({ method: "GET", pathPrefix: "/channels/", pathSuffix: "/messages" }, (res) => {
    if (res.status < 200 || res.status >= 300) return;
    const list = res.json();
    if (!Array.isArray(list)) return;
    const page = [];
    for (const item of list) {
      const message = item;
      if (!message?.id || typeof message.content !== "string") continue;
      page.push(message);
      if (!ignored(message) && !seen.has(message.id)) remember(message);
    }
    if (page.length !== list.length) return;
    const path = res.path.split("?")[0] ?? "";
    const channelId = path.split("/")[2];
    if (!channelId) return;
    try {
      const kept = deletedIn(channelId, page, query(res.path));
      if (kept.length) return { body: [...page, ...kept].sort(newestFirst) };
    } catch (err) {
      warn("MessageLogger", "restoring deleted messages", err);
    }
  });
  phoenix.hook(gateway.messageCreate, {
    before(message) {
      if (!message.id || typeof message.content !== "string" || ignored(message)) return;
      const nonce = message.nonce === void 0 ? void 0 : String(message.nonce);
      if (nonce && nonce !== message.id && seen.has(nonce)) delete message.nonce;
      remember(message);
    }
  });
  phoenix.hook(gateway.messageUpdate, {
    before(message) {
      if (!message.id || !message.channel_id || typeof message.content !== "string") return;
      if (ignored(message)) return;
      const old = seen.get(message.id);
      const at = message.edited_timestamp ? Date.parse(message.edited_timestamp) : Date.now();
      const removed = old?.attachments.filter(
        (attachment) => !message.attachments?.some((kept) => kept.id === attachment.id)
      ) ?? [];
      const changes = old?.changes ?? [];
      const known = changes.length;
      if (old && old.content !== message.content) changes.push({ text: old.content, removed: false, at });
      if (removed.length && settings.keepAttachments) {
        message.attachments = [...message.attachments ?? [], ...removed];
        changes.push({ text: removed.map((attachment) => attachment.filename).join(", "), removed: true, at });
      }
      remember(message).changes = changes;
      if (old) history.update?.(message.id);
      if (changes.length !== known) save();
    }
  });
  var markDeleted = (id, channelId, guildId) => {
    let entry = seen.get(id);
    if (!entry) {
      if (!isDesktop) return false;
      if (channelId && splitIds(settings.ignoreChannels).includes(channelId) || guildId && splitIds(settings.ignoreGuilds).includes(guildId)) {
        return false;
      }
      entry = { content: "", attachments: [], changes: [] };
      seen.set(id, entry);
      if (seen.size > LIMIT) {
        const first = seen.keys().next().value;
        if (first) seen.delete(first);
      }
    }
    if (entry.deletedAt === void 0) {
      entry.deletedAt = Date.now();
      deleted.update?.(id);
      if (entry.changes.length) history.update?.(id);
    }
    if (isDesktop && channelId && !entry.repainted) {
      try {
        phoenix.dispatch(gateway.messageUpdate, {
          id,
          channel_id: channelId,
          ...guildId ? { guild_id: guildId } : {}
        });
        entry.repainted = true;
      } catch {
      }
    }
    return true;
  };
  phoenix.hook(gateway.messageDelete, {
    before(message) {
      if (settings.keepDeleted && markDeleted(message.id, message.channel_id, message.guild_id)) {
        save();
        return false;
      }
    }
  });
  if (isDesktop) {
    phoenix.discord.onResponse(
      { method: "DELETE", pathPrefix: "/channels/", pathIncludes: "/messages/" },
      (res) => {
        const path = res.path.split("?")[0] ?? "";
        const [, channelId, , id, rest] = path.split("/");
        if (res.status < 200 || res.status >= 300 || rest !== void 0 || !settings.keepDeleted) return;
        if (!channelId || !id) return;
        const message = seen.get(id)?.message;
        if (!message || message.channel_id !== channelId || !markDeleted(id)) return;
        save();
        const { nonce: _, ...restored } = message;
        phoenix.enqueue(gateway.messageCreate, restored);
      }
    );
  }
  phoenix.hook(gateway.messageDeleteBulk, {
    before(bulk) {
      if (!settings.keepDeleted) return;
      const count = bulk.ids.length;
      bulk.ids = bulk.ids.filter((id) => !markDeleted(id, bulk.channel_id, bulk.guild_id));
      if (bulk.ids.length !== count) save();
      if (!bulk.ids.length) return false;
    }
  });
  phoenix.onUnload(() => save());
})();
