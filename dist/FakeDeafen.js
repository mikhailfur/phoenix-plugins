// @description Show Discord that you are deafened or muted while still hearing and speaking in the call.
// @version 1.1.0
// @author mikhailfur (Phoenix implementation), hyyven (original idea)
// @platform desktop
// @permissions hooks
// @license GPL-3.0-or-later
"use strict";
(() => {
  // src/lib/icons.ts
  var HEADPHONES_SLASH_SVG = `<svg width="24" height="24" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" fill="currentColor"><path d="M12 3a9 9 0 0 0-9 9v1h2v-1a7 7 0 0 1 14 0v1h2v-1a9 9 0 0 0-9-9Z"/><rect x="2" y="12" width="4" height="8" rx="2"/><rect x="18" y="12" width="4" height="8" rx="2"/><path d="M3.3 2.3 1.9 3.7l18.8 18.8 1.4-1.4Z"/></svg>`;
  var HEADPHONES_SVG = `<svg width="24" height="24" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" fill="currentColor"><path d="M12 3a9 9 0 0 0-9 9v1h2v-1a7 7 0 0 1 14 0v1h2v-1a9 9 0 0 0-9-9Z"/><rect x="2" y="12" width="4" height="8" rx="2"/><rect x="18" y="12" width="4" height="8" rx="2"/></svg>`;

  // src/lib/util.ts
  var isDesktop = typeof phoenix !== "undefined" && phoenix.platform !== "android" && phoenix.platform !== "ios";
  function warn(scope, ...args) {
    phoenix.log.warn(`[${scope}]`, ...args);
  }
  function toast(text) {
    phoenix.ui.toast(text);
  }

  // src/plugins/FakeDeafen/index.ts
  var RED = 4293739077;
  var settings = phoenix.settings.define({
    fakeDeafen: {
      type: "switch",
      title: "Fake deafen",
      description: "Tell Discord you are deafened while still hearing the call",
      default: true,
      onChange: () => void applyIfOn()
    },
    fakeMute: {
      type: "switch",
      title: "Fake mute",
      description: "Also tell Discord you are muted (your microphone keeps working locally)",
      default: false,
      onChange: () => void applyIfOn()
    },
    showHeaderButton: {
      type: "switch",
      title: "Header button",
      description: "Show the headset button in the chat header",
      default: true,
      onChange: () => refreshButtons()
    },
    showAccountButton: {
      type: "switch",
      title: "Account-row button",
      description: "Show the headset button next to Mute and Deafen on desktop",
      default: true,
      onChange: () => refreshButtons()
    },
    shortcut: {
      type: "switch",
      title: "Ctrl+Shift+Q shortcut",
      description: "Toggle fake deafen from the keyboard on desktop",
      default: true,
      onChange: () => refreshShortcut()
    }
  });
  var enabled = false;
  var me;
  var myChannel = null;
  var lastMute = false;
  var lastDeaf = false;
  var knownState = false;
  var busy = false;
  var header;
  var account;
  var shortcut;
  var removeSend;
  function label() {
    return enabled ? "Fake deafen is on" : "Fake deafen is off";
  }
  function refreshButtons() {
    header?.();
    account?.();
    header = void 0;
    account = void 0;
    if (settings.showHeaderButton) {
      header = phoenix.ui.addHeaderButton({
        icon: "res://ic_mana_headphones_slash",
        label: `${label()} \xB7 click to toggle`,
        tint: enabled ? RED : void 0,
        priority: 20,
        onPress: () => void toggle()
      });
    }
    if (settings.showAccountButton && phoenix.ui.addAccountButton) {
      account = phoenix.ui.addAccountButton({
        icon: enabled ? HEADPHONES_SLASH_SVG : HEADPHONES_SVG,
        label: label(),
        tint: enabled ? RED : void 0,
        priority: 20,
        onPress: () => void toggle()
      });
    }
  }
  function refreshShortcut() {
    shortcut?.();
    shortcut = void 0;
    if (!settings.shortcut || !phoenix.ui.addShortcut) return;
    shortcut = phoenix.ui.addShortcut({
      key: "q",
      ctrl: true,
      shift: true,
      run: () => void toggle()
    });
  }
  async function sendState(selfMute, selfDeaf) {
    try {
      await phoenix.discord.command("set_self_mute_deaf", {
        mute: selfMute,
        deaf: selfDeaf
      });
      return true;
    } catch (err) {
      warn("FakeDeafen", "set_self_mute_deaf failed", err);
      return false;
    }
  }
  async function publish() {
    if (busy) return;
    if (!myChannel) {
      toast("Join a voice channel first.");
      return;
    }
    busy = true;
    try {
      const mute = knownState ? lastMute : false;
      const deaf = knownState ? lastDeaf : false;
      const first = await sendState(!mute, deaf);
      if (!first) {
        toast("This Phoenix build did not accept the voice-state command. Mute or join once to publish it.");
        return;
      }
      await phoenix.sleep(80);
      await sendState(mute, deaf);
    } finally {
      busy = false;
    }
  }
  async function applyIfOn() {
    if (enabled) await publish();
  }
  async function toggle() {
    enabled = !enabled;
    refreshButtons();
    toast(enabled ? "Fake deafen on. Discord sees you deafened." : "Fake deafen off.");
    if (enabled) await publish();
    else if (myChannel) {
      busy = false;
      await publish();
    }
  }
  function seedReady(payload) {
    const ready = payload;
    if (ready.user?.id) me = ready.user.id;
  }
  function voiceState(state) {
    if (state.user_id !== me) return;
    const wasInCall = !!myChannel;
    myChannel = state.channel_id;
    if (typeof state.self_mute === "boolean") lastMute = state.self_mute;
    if (typeof state.self_deaf === "boolean") lastDeaf = state.self_deaf;
    if (typeof state.self_mute === "boolean" || typeof state.self_deaf === "boolean") knownState = true;
    if (enabled && !wasInCall && myChannel) void phoenix.sleep(500).then(publish);
  }
  async function readInitialState() {
    try {
      const user = await phoenix.discord.me();
      if (user?.id) me = user.id;
    } catch {
    }
    try {
      const result = await phoenix.discord.command("voice_state", {});
      const value = result ?? {};
      const state = value.voice_state ?? value.state ?? value;
      if (typeof state.self_mute === "boolean") lastMute = state.self_mute;
      if (typeof state.self_deaf === "boolean") lastDeaf = state.self_deaf;
      if (typeof state.channel_id === "string" || state.channel_id === null) {
        myChannel = state.channel_id;
      }
      knownState = true;
    } catch {
    }
  }
  refreshButtons();
  refreshShortcut();
  var { gateway } = phoenix;
  if (gateway.ready) phoenix.on(gateway.ready, seedReady);
  if (gateway.voiceStateUpdate) {
    phoenix.on(gateway.voiceStateUpdate, voiceState);
  } else {
    warn("FakeDeafen", "this Phoenix build has no voice state event");
  }
  removeSend = gateway.onSend(4, (payload) => {
    if (typeof payload.self_mute === "boolean") lastMute = payload.self_mute;
    if (typeof payload.self_deaf === "boolean") lastDeaf = payload.self_deaf;
    knownState = true;
    if (!enabled || !myChannel || !payload.channel_id) return payload;
    if (settings.fakeMute) payload.self_mute = true;
    if (settings.fakeDeafen) payload.self_deaf = true;
    return payload;
  });
  void readInitialState();
  void applyIfOn();
  phoenix.onUnload(() => {
    const wasEnabled = enabled;
    enabled = false;
    removeSend?.();
    header?.();
    account?.();
    shortcut?.();
    if (wasEnabled && myChannel) void publish();
  });
})();
