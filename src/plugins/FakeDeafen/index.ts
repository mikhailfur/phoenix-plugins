/*
 * Phoenix/Sunbird port. See NOTICE for upstream copyright and licenses.
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { HEADPHONES_SLASH_SVG, HEADPHONES_SVG } from "../../lib/icons";
import { toast, warn } from "../../lib/util";

interface VoiceState {
    user_id: string;
    channel_id: string | null;
    guild_id?: string;
    session_id?: string;
    self_mute?: boolean;
    self_deaf?: boolean;
}

interface VoicePayload {
    guild_id: string | null;
    channel_id: string | null;
    self_mute: boolean;
    self_deaf: boolean;
    [key: string]: unknown;
}

const RED = 0xffed4245;

const settings = phoenix.settings.define({
    fakeDeafen: {
        type: "switch",
        title: "Fake deafen",
        description: "Tell Discord you are deafened while still hearing the call",
        default: true,
        onChange: () => void applyIfOn(),
    },
    fakeMute: {
        type: "switch",
        title: "Fake mute",
        description: "Also tell Discord you are muted (your microphone keeps working locally)",
        default: false,
        onChange: () => void applyIfOn(),
    },
    showHeaderButton: {
        type: "switch",
        title: "Header button",
        description: "Show the headset button in the chat header",
        default: true,
        onChange: () => refreshButtons(),
    },
    showAccountButton: {
        type: "switch",
        title: "Account-row button",
        description: "Show the headset button next to Mute and Deafen on desktop",
        default: true,
        onChange: () => refreshButtons(),
    },
    shortcut: {
        type: "switch",
        title: "Ctrl+Shift+Q shortcut",
        description: "Toggle fake deafen from the keyboard on desktop",
        default: true,
        onChange: () => refreshShortcut(),
    },
});

let enabled = false;
let me: string | undefined;
let myChannel: string | null = null;
let lastMute = false;
let lastDeaf = false;
let knownState = false;
let busy = false;

let header: Phoenix.ButtonRemover | undefined;
let account: Phoenix.ButtonRemover | undefined;
let shortcut: Phoenix.Remover | undefined;
let removeSend: Phoenix.Remover | undefined;

function label(): string {
    return enabled ? "Fake deafen is on" : "Fake deafen is off";
}

function refreshButtons() {
    header?.();
    account?.();
    header = undefined;
    account = undefined;

    if (settings.showHeaderButton) {
        header = phoenix.ui.addHeaderButton({
            icon: "res://ic_mana_headphones_slash",
            label: `${label()} · click to toggle`,
            tint: enabled ? RED : undefined,
            priority: 20,
            onPress: () => void toggle(),
        });
    }
    if (settings.showAccountButton && phoenix.ui.addAccountButton) {
        account = phoenix.ui.addAccountButton({
            icon: enabled ? HEADPHONES_SLASH_SVG : HEADPHONES_SVG,
            label: label(),
            tint: enabled ? RED : undefined,
            priority: 20,
            onPress: () => void toggle(),
        });
    }
}

function refreshShortcut() {
    shortcut?.();
    shortcut = undefined;
    if (!settings.shortcut || !phoenix.ui.addShortcut) return;
    shortcut = phoenix.ui.addShortcut({
        key: "q",
        ctrl: true,
        shift: true,
        run: () => void toggle(),
    });
}

async function sendState(selfMute: boolean, selfDeaf: boolean) {
    try {
        await phoenix.discord.command("set_self_mute_deaf", {
            mute: selfMute,
            deaf: selfDeaf,
        });
        return true;
    } catch (err) {
        warn("FakeDeafen", "set_self_mute_deaf failed", err);
        return false;
    }
}

/**
 * Generates two voice-state updates with the sacrificial mute bit. The
 * outgoing hook rewrites both to the fake state, while the local voice state
 * ends exactly where it started, so incoming audio stays audible.
 */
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
        // `enabled` is already false, so these frames go out unchanged.
        busy = false;
        await publish();
    }
}

function seedReady(payload: unknown) {
    const ready = payload as { user?: { id?: string }; session_id?: string };
    if (ready.user?.id) me = ready.user.id;
}

function voiceState(state: VoiceState) {
    if (state.user_id !== me) return;
    const wasInCall = !!myChannel;
    myChannel = state.channel_id;
    if (typeof state.self_mute === "boolean") lastMute = state.self_mute;
    if (typeof state.self_deaf === "boolean") lastDeaf = state.self_deaf;
    if (typeof state.self_mute === "boolean" || typeof state.self_deaf === "boolean") knownState = true;
    // The join frame must not be rewritten: Discord stops sending audio to a
    // client that joins deafened. Publish the fake state once the call exists.
    if (enabled && !wasInCall && myChannel) void phoenix.sleep(500).then(publish);
}

async function readInitialState() {
    try {
        const user = await phoenix.discord.me();
        if (user?.id) me = user.id;
    } catch {
        // READY fills this in.
    }
    try {
        const result = await phoenix.discord.command<unknown>("voice_state", {});
        const value = (result ?? {}) as Record<string, unknown>;
        const state = (value.voice_state ?? value.state ?? value) as Record<string, unknown>;
        if (typeof state.self_mute === "boolean") lastMute = state.self_mute;
        if (typeof state.self_deaf === "boolean") lastDeaf = state.self_deaf;
        if (typeof state.channel_id === "string" || state.channel_id === null) {
            myChannel = state.channel_id as string | null;
        }
        knownState = true;
    } catch {
        // The first voice-state update or a join will teach us.
    }
}

refreshButtons();
refreshShortcut();

const { gateway } = phoenix;
if (gateway.ready) phoenix.on(gateway.ready, seedReady);
if (gateway.voiceStateUpdate) {
    phoenix.on(gateway.voiceStateUpdate as Phoenix.Sig<VoiceState>, voiceState);
} else {
    warn("FakeDeafen", "this Phoenix build has no voice state event");
}

// Hooks is what lets a plugin see outgoing gateway frames. The handler only
// changes frames that carry the voice state.
removeSend = gateway.onSend(4, (payload: VoicePayload) => {
    if (typeof payload.self_mute === "boolean") lastMute = payload.self_mute;
    if (typeof payload.self_deaf === "boolean") lastDeaf = payload.self_deaf;
    knownState = true;
    // Joining and leaving are left alone; only an existing call is rewritten.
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
