/*
 * Phoenix/Sunbird port. See NOTICE for upstream copyright and licenses.
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { loadChannel, loadGuildFeatures, loadMember, loadMessageAuthor } from "../../lib/cache";
import { isDesktop, relativeFromNow, warn } from "../../lib/util";

const RED = 0xfff23f43;
const CACHE_TTL = 30_000;

const settings = phoenix.settings.define({
    showTimeouts: {
        type: "switch",
        title: "Show timeouts in chat",
        description: "Put the remaining timeout under messages from timed-out members",
        default: true,
    },
    showInvitesPaused: {
        type: "switch",
        title: "Show paused invites",
        description: "Add an “Invites paused” line to server tooltips on desktop",
        default: true,
    },
});

interface Timeout {
    until: number;
    at: number;
}

const timeouts = new Map<string, Timeout>();
const features = new Map<string, string[]>();
const guildByChannel = new Map<string, string | null>();
let tooltip: (Phoenix.Remover & { update?(guildId?: string): void }) | undefined;

function timeoutFor(guildId: string, userId: string): Promise<number | undefined> {
    const key = `${guildId}:${userId}`;
    const cached = timeouts.get(key);
    if (cached && Date.now() - cached.at < CACHE_TTL) {
        return Promise.resolve(cached.until > Date.now() ? cached.until : undefined);
    }
    return loadMember(guildId, userId)
        .then((member) => {
            const until = member?.communication_disabled_until
                ? Date.parse(member.communication_disabled_until)
                : 0;
            timeouts.set(key, { until: Number.isFinite(until) ? until : 0, at: Date.now() });
            return until > Date.now() ? until : undefined;
        })
        .catch(() => undefined);
}

async function guildForChannel(channelId: string): Promise<string | undefined> {
    if (guildByChannel.has(channelId)) return guildByChannel.get(channelId) ?? undefined;
    try {
        const found = await loadChannel(channelId);
        const guildId = found?.guildId && found.guildId !== "0" ? found.guildId : null;
        guildByChannel.set(channelId, guildId);
        return guildId ?? undefined;
    } catch {
        return undefined;
    }
}

async function renderTimeout(ctx: Phoenix.MessageContext) {
    if (!settings.showTimeouts || !ctx.channelId) return null;
    const author = ctx.message?.author ?? (await loadMessageAuthor(ctx.messageId));
    if (!author?.id) return null;
    const guildId = await guildForChannel(ctx.channelId);
    if (!guildId) return null;

    const until = await timeoutFor(guildId, author.id);
    if (!until || until <= Date.now()) return null;
    return { text: `Timed out · ${relativeFromNow(until)}`, color: RED };
}

const accessory = phoenix.ui.addMessageAccessory({
    priority: 5,
    render: renderTimeout,
});

async function loadFeatures() {
    try {
        for (const [guildId, list] of await loadGuildFeatures()) features.set(guildId, list);
    } catch (err) {
        warn("ShowHiddenThings", "could not read guild features", err);
    }
}

function updateFeatures(payload: unknown) {
    const guild = payload as { id?: string; features?: string[] };
    if (!guild.id) return;
    if (Array.isArray(guild.features)) features.set(guild.id, guild.features);
    tooltip?.update?.(guild.id);
}

function registerTooltip() {
    tooltip?.();
    tooltip = undefined;
    if (!isDesktop || !phoenix.ui.addServerTooltip) return;
    tooltip = phoenix.ui.addServerTooltip({
        priority: 10,
        render({ guildId }) {
            if (!settings.showInvitesPaused) return null;
            const list = features.get(guildId);
            if (!list?.includes("INVITES_DISABLED")) return null;
            return { text: "Invites paused", color: RED };
        },
    });
}

const { gateway } = phoenix;
if (gateway.guildCreate) phoenix.on(gateway.guildCreate, updateFeatures);
const guildUpdate = (gateway as Record<string, Phoenix.Sig<unknown> | undefined>).guildUpdate;
if (guildUpdate) phoenix.on(guildUpdate, updateFeatures);

void loadFeatures();

// The server list can be drawn before the cache read finishes; update once it
// does, and let the tooltip re-read the map on its next draw.
phoenix.sleep(2_000).then(() => {
    if (features.size) tooltip?.update?.();
});

registerTooltip();

phoenix.onUnload(() => {
    accessory();
    tooltip?.();
    tooltip = undefined;
    timeouts.clear();
    features.clear();
    guildByChannel.clear();
});
