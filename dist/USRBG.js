// @description Community USRBG banners with preview, open, and copy actions.
// @version 1.2.0
// @author mikhailfur, AutumnVN, katlyn, pylix, TheKodeToad
// @permissions http gateway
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
  function parseJson(text) {
    if (!text) return void 0;
    try {
      return JSON.parse(text);
    } catch {
      return void 0;
    }
  }
  async function withTimeout(promise, ms, fallback) {
    let done = false;
    const timer = phoenix.sleep(ms).then(() => {
      if (!done) return fallback;
      return void 0;
    });
    const result = await Promise.race([promise, timer]);
    done = true;
    return result === void 0 ? fallback : result;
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
  async function loadUser(userId) {
    return rowValue("users", pad(userId));
  }

  // src/plugins/USRBG/index.ts
  var API_ROOT = "https://usrbg.is-hardly.online/usrbg/v2";
  var GET_BANNER = "https://github.com/AutumnVN/usrbg#how-to-request-your-own-usrbg-banner";
  var CACHE_TTL = 6 * 60 * 6e4;
  var settings = phoenix.settings.define({
    showProfileTab: {
      type: "switch",
      title: "USRBG action on messages",
      description: "Add a USRBG banner action to message menus (a profile tab on mobile)",
      default: true,
      onChange: () => refreshRegistrations()
    },
    showMenuAction: {
      type: "switch",
      title: "USRBG user menu",
      description: "Add \u201CUSRBG banner\u201D to user context menus on desktop",
      default: true,
      onChange: () => refreshRegistrations()
    },
    clearCache: {
      type: "button",
      title: "Clear banner cache",
      onPress: () => {
        checked.clear();
        toast("USRBG banner cache cleared.");
      }
    }
  });
  var checked = /* @__PURE__ */ new Map();
  var pending = /* @__PURE__ */ new Map();
  var tab;
  var menu;
  var bannerUrl = (userId) => `${API_ROOT}/${userId}`;
  function avatarUrl(userId, avatar) {
    if (avatar) return `https://cdn.discordapp.com/avatars/${userId}/${avatar}.png?size=128`;
    let index = 0;
    try {
      index = Number(BigInt(userId) >> 22n) % 6;
    } catch {
    }
    return `https://cdn.discordapp.com/embed/avatars/${index}.png`;
  }
  async function check(userId) {
    const cached = checked.get(userId);
    if (cached && Date.now() - cached.at < CACHE_TTL) return cached.exists;
    const inFlight = pending.get(userId);
    if (inFlight) return inFlight;
    const load = (async () => {
      try {
        const response = await withTimeout(
          phoenix.fetch(bannerUrl(userId), { method: "HEAD" }),
          8e3,
          void 0
        );
        if (!response) return false;
        const exists = response.status >= 200 && response.status < 300;
        checked.set(userId, { exists, at: Date.now() });
        return exists;
      } catch (err) {
        warn("USRBG", `could not check ${userId}`, err);
        return false;
      } finally {
        pending.delete(userId);
      }
    })();
    pending.set(userId, load);
    return load;
  }
  async function getBanner(userId) {
    return await check(userId) ? bannerUrl(userId) : null;
  }
  function copyBanner(url) {
    phoenix.ui.copy(url);
    toast("USRBG banner link copied.");
  }
  function openBanner(url) {
    if (phoenix.ui.openUrl) {
      try {
        phoenix.ui.openUrl(url);
        return;
      } catch {
      }
    }
    copyBanner(url);
  }
  function previewBanner(url, name) {
    phoenix.ui.notify({
      title: "USRBG banner",
      body: name,
      image: url,
      imageShape: "square",
      durationMs: 1e4,
      onPress: () => openBanner(url)
    });
  }
  async function bannerFor(userId, action) {
    const url = await getBanner(userId);
    if (!url) {
      toast("This user has no USRBG banner.");
      return;
    }
    if (action === "copy") {
      copyBanner(url);
      return;
    }
    if (action === "preview") {
      const user = await loadUser(userId).catch(() => void 0);
      previewBanner(url, user?.global_name || user?.username || `user ${userId}`);
      return;
    }
    openBanner(url);
  }
  async function renderTab(ctx) {
    const userId = ctx.userId;
    if (!userId) {
      return [{ type: "text", text: "No user is attached to this profile." }];
    }
    const [user, banner] = await Promise.all([loadUser(userId), getBanner(userId)]);
    const name = user?.global_name || user?.username || `user ${userId}`;
    if (!banner) {
      return [
        {
          type: "text",
          title: "USRBG",
          text: `${name} does not have a banner in the USRBG database.`
        },
        {
          type: "buttons",
          buttons: [
            {
              label: "Get your own banner",
              onPress: () => openBanner(GET_BANNER)
            }
          ]
        }
      ];
    }
    return [
      {
        type: "entry",
        avatar: avatarUrl(userId, user?.avatar),
        title: name,
        subtitle: "USRBG banner",
        text: "This banner comes from the community USRBG database, not from Discord. Phoenix does not expose a hook for replacing the native profile banner, so open or preview it here.",
        images: [banner],
        actions: [
          { label: "Preview", onPress: () => previewBanner(banner, name) },
          { label: "Open", onPress: () => openBanner(banner) },
          { label: "Copy link", onPress: () => copyBanner(banner) }
        ]
      },
      {
        type: "buttons",
        buttons: [{ label: "Get your own banner", onPress: () => openBanner(GET_BANNER) }]
      }
    ];
  }
  function registerTab() {
    tab?.();
    tab = void 0;
    if (!settings.showProfileTab || !phoenix.ui.addProfileTab) return;
    tab = phoenix.ui.addProfileTab({
      title: "USRBG banner",
      priority: 20,
      render: renderTab
    });
  }
  function registerMenu() {
    menu?.();
    menu = void 0;
    if (!settings.showMenuAction || !phoenix.ui.addMenuAction) return;
    menu = phoenix.ui.addMenuAction({
      target: "user",
      label: "USRBG banner",
      icon: "res://ic_mana_browser_link",
      visible(ctx) {
        return !!ctx.userId;
      },
      children: [
        {
          label: "Preview banner",
          icon: "res://ic_mana_chat_eye",
          onPress(ctx) {
            if (ctx.userId) void bannerFor(ctx.userId, "preview");
          }
        },
        {
          label: "Open banner",
          icon: "res://ic_mana_browser_link",
          onPress(ctx) {
            if (ctx.userId) void bannerFor(ctx.userId, "open");
          }
        },
        {
          label: "Copy banner link",
          icon: "res://ic_mana_browser_link",
          onPress(ctx) {
            if (ctx.userId) void bannerFor(ctx.userId, "copy");
          }
        },
        {
          label: "Get your own banner",
          icon: "res://ic_mana_browser_link",
          onPress() {
            openBanner(GET_BANNER);
          }
        }
      ]
    });
  }
  function refreshRegistrations() {
    registerTab();
    registerMenu();
  }
  phoenix.onUnload(() => {
    tab?.();
    menu?.();
    tab = void 0;
    menu = void 0;
  });
  refreshRegistrations();
})();
