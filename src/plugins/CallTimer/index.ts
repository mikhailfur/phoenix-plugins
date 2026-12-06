/*
 * Phoenix/Sunbird port. See NOTICE for upstream copyright and licenses.
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { loadChannel } from "../../lib/cache";
import { formatDuration, warn } from "../../lib/util";

interface VoiceState {
    user_id: string;
    channel_id: string | null;
    guild_id?: string;
    session_id?: string;
    self_mute?: boolean;
    self_deaf?: boolean;
}

const settings = phoenix.settings.define({
    format: {
        type: "select",
        title: "Timer format",
        description: "How the elapsed time is written",
        options: [
            { value: "stopwatch", label: "1:23:45" },
            { value: "human", label: "1h 23m 45s" },
        ],
        default: "stopwatch",
        onChange: () => redraw(),
    },
    showChannel: {
        type: "switch",
        title: "Show channel name",
        description: "Put the voice channel name after the timer",
        default: true,
        onChange: () => redraw(),
    },
});

const panel = phoenix.ui.addUserPanel({ title: "" });
panel.update(null);

const channelNames = new Map<string, string>();
let me: string | undefined;
let session: string | undefined;
let channel: string | null = null;
let guildId: string | undefined;
let started = 0;

function redraw() {
    if (!started || !channel) {
        panel.update(null);
        return;
    }
    const elapsed = formatDuration(Date.now() - started, settings.format === "human");
    const name = channelNames.get(channel);
    panel.update({
        title: "In call",
        subtitle: settings.showChannel && name ? `${elapsed} · #${name}` : elapsed,
    });
}

async function tick(since: number) {
    while (since === started) {
        redraw();
        await phoenix.sleep(1000 - ((Date.now() - since) % 1000));
    }
}

async function rememberChannel(id: string) {
    if (channelNames.has(id)) return;
    try {
        const found = await loadChannel(id);
        if (found?.channel.name) channelNames.set(id, found.channel.name);
        if (found?.guildId) guildId = found.guildId;
        redraw();
    } catch {
        // A missing cache entry only hides the channel name.
    }
}

function follow(state: VoiceState) {
    if (state.user_id !== me) return;
    // You have one voice state, so a call taken over by another device ends
    // this one.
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

function seedReady(payload: unknown) {
    const ready = payload as {
        user?: { id?: string };
        session_id?: string;
        guilds?: { id?: string; voice_states?: VoiceState[] }[];
    };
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
        // READY will fill this in.
    }
    try {
        const result = await phoenix.discord.command<unknown>("voice_state", {});
        const value = (result ?? {}) as Record<string, unknown>;
        const state = (value.voice_state ?? value.state ?? value) as Record<string, unknown>;
        if (state.user_id && me && String(state.user_id) !== me) return;
        if (typeof state.channel_id === "string") {
            channel = state.channel_id;
            if (typeof state.guild_id === "string") guildId = state.guild_id;
            started = Date.now();
            void rememberChannel(channel);
            void tick(started);
        }
    } catch {
        // The next voice-state update or a rejoin starts the timer.
    }
}

const { gateway } = phoenix;
if (gateway.ready) phoenix.on(gateway.ready, seedReady);
if (gateway.voiceStateUpdate) {
    phoenix.on(gateway.voiceStateUpdate as Phoenix.Sig<VoiceState>, follow);
} else {
    warn("CallTimer", "this Phoenix build has no voice state event");
}

void seedFromClient();

// Keep the timer alive across a plugin reload in the same session: the panel
// is hidden when the plugin turns off, but a restart starts a fresh timer.
phoenix.onUnload(() => {
    started = 0;
    panel.update(null);
    panel();
});
