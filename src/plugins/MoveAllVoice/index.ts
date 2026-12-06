/*
 * Phoenix/Sunbird port. See NOTICE for upstream copyright and licenses.
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import {
    invalidateGuild,
    loadBotIds,
    loadChannel,
    loadGuildBundle,
    loadMember,
    sql,
} from "../../lib/cache";
import {
    CONNECT,
    MOVE_MEMBERS,
    VIEW_CHANNEL,
    compute,
    has,
} from "../../lib/permissions";
import { plural, toast, unpad, warn } from "../../lib/util";

interface VoiceState {
    user_id: string;
    channel_id: string | null;
    guild_id?: string;
    session_id?: string;
    self_mute?: boolean;
    self_deaf?: boolean;
}

const settings = phoenix.settings.define({
    confirm: {
        type: "switch",
        title: "Ask before moving",
        description: "Show a confirmation with the member count before moving anyone",
        default: false,
    },
    includeBots: {
        type: "switch",
        title: "Include bots",
        description: "Move bots along with people",
        default: true,
    },
    includeSelf: {
        type: "switch",
        title: "Include me",
        description: "Move you too when you are in the source channel",
        default: true,
    },
    showCounts: {
        type: "switch",
        title: "Show member counts",
        description: "Show how many members are in each target channel",
        default: true,
    },
});

const VOICE = 2;
const STAGE = 13;
const MOVE_ICON = "res://ic_mana_user_arrow_diagonal_bottom_right";
const VOICE_ICON = "res://ic_mana_chat_speak";

const voice = new Map<string, Map<string, VoiceState>>();
const channelType = new Map<string, number>();
const channelNames = new Map<string, string>();
const channelGuild = new Map<string, string>();
const botIds = new Set<string>();
const seededAt = new Map<string, number>();

let me: string | undefined;
let myChannel: string | null = null;
let moving = false;
let menuAction: Phoenix.Remover | undefined;
let command: Phoenix.Remover | undefined;

const isVoice = (type: number | undefined) => type === VOICE || type === STAGE;

function indexState(state: VoiceState, fallbackGuild?: string) {
    const guildId = state.guild_id ?? fallbackGuild;
    if (!guildId || !state.user_id) return;
    let states = voice.get(guildId);
    if (!states) {
        states = new Map();
        voice.set(guildId, states);
    }
    if (state.channel_id) states.set(state.user_id, state);
    else states.delete(state.user_id);

    if (state.user_id === me) myChannel = state.channel_id ?? null;
}

function indexStates(states: VoiceState[] | undefined, guildId?: string) {
    for (const state of states ?? []) indexState(state, guildId);
}

function seedReady(payload: unknown) {
    const ready = payload as {
        user?: { id?: string };
        session_id?: string;
        guilds?: { id?: string; voice_states?: VoiceState[] }[];
    };
    if (ready.user?.id) me = ready.user.id;
    for (const guild of ready.guilds ?? []) {
        if (!guild.id) continue;
        indexStates(guild.voice_states, guild.id);
    }
}

function seedGuild(payload: unknown) {
    const guild = payload as { id?: string; voice_states?: VoiceState[] };
    if (!guild.id) return;
    invalidateGuild(guild.id);
    indexStates(guild.voice_states, guild.id);
}

function addState(state: VoiceState) {
    indexState(state);
}

/** Loads channel ids, names, and voice channel kinds once, for sync menu filtering. */
async function loadChannelIndex() {
    try {
        const rows = await sql<{ k: string; type: number | null; name: string | null }>(
            "SELECT k, json_extract(CAST(v AS TEXT), '$.type') AS type, json_extract(CAST(v AS TEXT), '$.name') AS name FROM channels",
        );
        for (const row of rows) {
            const guildId = unpad(row.k.split(":")[0] ?? "");
            const channelId = unpad(row.k.split(":")[1] ?? "");
            if (!channelId) continue;
            if (guildId) channelGuild.set(channelId, guildId);
            if (typeof row.type === "number") channelType.set(channelId, row.type);
            if (row.name) channelNames.set(channelId, row.name);
        }
    } catch (err) {
        warn("MoveAllVoice", "could not read channels from cache", err);
    }
}

async function refreshIdentity() {
    try {
        const user = await phoenix.discord.me();
        if (user?.id) me = user.id;
    } catch {
        // READY will fill this in on desktop.
    }
    try {
        for (const id of await loadBotIds()) botIds.add(id);
    } catch {
        // Bots that are not cached are treated as people.
    }
}

function knownMemberCount(channelId: string): number {
    for (const states of voice.values()) {
        let count = 0;
        for (const state of states.values()) if (state.channel_id === channelId) count++;
        if (count) return count;
    }
    return 0;
}

function membersIn(channelId: string, guildId: string): string[] {
    const states = voice.get(guildId);
    if (!states) return [];
    const out: string[] = [];
    for (const state of states.values()) {
        if (state.channel_id !== channelId) continue;
        if (state.user_id === me && !settings.includeSelf) continue;
        if (!settings.includeBots && botIds.has(state.user_id)) continue;
        out.push(state.user_id);
    }
    return out;
}

/**
 * The client does not expose a voice-state store to plugins. READY and
 * GUILD_CREATE usually carry the initial states; this asks libdiscord for them
 * as well when the running build understands the command.
 */
async function seedFromClient(guildId: string, channelId: string) {
    const last = seededAt.get(guildId) ?? 0;
    if (Date.now() - last < 60_000) return;
    seededAt.set(guildId, Date.now());

    const tryCommand = async (
        name: string,
        args: Record<string, unknown>,
        fallbackUser?: string,
    ) => {
        try {
            const result = await phoenix.discord.command<unknown>(name, args);
            indexCommandResult(result, guildId, channelId, fallbackUser);
        } catch {
            // Not every Phoenix build has the command; the gateway cache still works.
        }
    };

    await tryCommand("voice_state", {}, me);
    // This one is the useful command: it lists the members of one voice
    // channel, including people who joined before the plugin loaded.
    await tryCommand("voice_participants", { channel_id: channelId });
}

function indexCommandResult(
    result: unknown,
    guildId: string,
    channelId: string,
    fallbackUser?: string,
) {
    if (Array.isArray(result)) {
        for (const item of result) indexUnknown(item, guildId, channelId, fallbackUser);
        return;
    }
    if (!result || typeof result !== "object") return;
    const object = result as Record<string, unknown>;
    for (const key of ["voice_states", "states", "participants", "users", "members"]) {
        if (Array.isArray(object[key])) {
            for (const item of object[key] as unknown[]) {
                indexUnknown(item, guildId, channelId, fallbackUser);
            }
        }
    }
    // Some command replies are a map keyed by user id.
    for (const [key, value] of Object.entries(object)) {
        if (!/^\d{5,}$/.test(key) || !value || typeof value !== "object") continue;
        indexUnknown({ ...(value as Record<string, unknown>), user_id: key }, guildId, channelId, fallbackUser);
    }
    indexUnknown(result, guildId, channelId, fallbackUser);
}

function indexUnknown(
    value: unknown,
    guildId: string,
    channelId: string,
    fallbackUser?: string,
) {
    if (typeof value === "string") {
        if (value) indexState({ user_id: value, channel_id: channelId, guild_id: guildId });
        return;
    }
    if (!value || typeof value !== "object") return;
    const item = value as Record<string, unknown>;
    const user = item.user as { id?: string } | undefined;
    const member = item.member as { user?: { id?: string }; user_id?: string } | undefined;
    const userId =
        item.user_id ??
        item.userId ??
        user?.id ??
        member?.user?.id ??
        member?.user_id ??
        item.id ??
        fallbackUser;
    if (typeof userId !== "string") return;
    const ownChannel = item.channel_id ?? item.channelId;
    if (ownChannel !== null && typeof ownChannel !== "string") return;
    const ownGuild = item.guild_id ?? item.guildId;
    indexState({
        user_id: userId,
        channel_id: (ownChannel as string | null | undefined) ?? channelId,
        guild_id: typeof ownGuild === "string" ? ownGuild : guildId,
    });
}

function channelLabel(channelId: string): string {
    return channelNames.get(channelId) || `channel ${channelId}`;
}

async function targetsFor(guildId: string, userId: string, sourceId: string) {
    const bundle = await loadGuildBundle(guildId);
    if (!bundle) return [];
    const member = await loadMember(guildId, userId);
    if (!member) return [];
    const out: { id: string; name: string; count: number }[] = [];
    for (const channel of bundle.channels) {
        if (!isVoice(channel.type) || channel.id === sourceId) continue;
        const permissions = compute({
            guildId,
            userId,
            guild: bundle.guild,
            member,
            overwrites: bundle.overwrites.get(channel.id) ?? [],
        });
        if (permissions.all) {
            out.push({
                id: channel.id,
                name: channel.name || channelLabel(channel.id),
                count: knownMemberCount(channel.id),
            });
            continue;
        }
        const granted = permissions.channel;
        if (!granted || !has(granted.value, VIEW_CHANNEL) || !has(granted.value, CONNECT)) continue;
        out.push({
            id: channel.id,
            name: channel.name || channelLabel(channel.id),
            count: knownMemberCount(channel.id),
        });
    }
    return out;
}

async function canMove(guildId: string, userId: string, channelId: string): Promise<boolean> {
    const bundle = await loadGuildBundle(guildId);
    if (!bundle) return false;
    const member = await loadMember(guildId, userId);
    if (!member) return false;
    const permissions = compute({
        guildId,
        userId,
        guild: bundle.guild,
        member,
        overwrites: bundle.overwrites.get(channelId) ?? [],
    });
    if (permissions.all) return true;
    return !!permissions.channel && has(permissions.channel.value, MOVE_MEMBERS);
}

async function moveAll(
    guildId: string,
    source: { id: string; name: string },
    target: { id: string; name: string },
    userIds: string[],
) {
    if (moving) {
        toast("A move is already running.");
        return;
    }
    moving = true;
    if (userIds.length > 5) {
        toast(`Moving ${userIds.length} members to “${target.name}”…`);
    }

    let moved = 0;
    const failed: string[] = [];
    for (const userId of userIds) {
        let attempts = 0;
        while (attempts++ < 3) {
            try {
                const response = await phoenix.discord.patch(
                    `/guilds/${guildId}/members/${userId}`,
                    { channel_id: target.id },
                );
                if (response.status === 429) {
                    let wait = 1;
                    try {
                        const body = response.json<{ retry_after?: number }>();
                        if (typeof body?.retry_after === "number") wait = body.retry_after;
                    } catch {
                        // Keep the default second.
                    }
                    if (attempts >= 3) {
                        failed.push(userId);
                        break;
                    }
                    await phoenix.sleep(Math.min(10_000, Math.max(250, Math.ceil(wait * 1000))));
                    continue;
                }
                if (response.ok) {
                    moved++;
                    indexState({ user_id: userId, guild_id: guildId, channel_id: target.id });
                    break;
                }
                failed.push(userId);
                warn("MoveAllVoice", `HTTP ${response.status} moving ${userId}`);
                break;
            } catch (err) {
                if (attempts >= 3) {
                    failed.push(userId);
                    warn("MoveAllVoice", `could not move ${userId}`, err);
                } else {
                    await phoenix.sleep(500 * attempts);
                }
            }
        }
    }

    moving = false;
    const place = plural(moved, "member", "members");
    toast(
        failed.length
            ? `Moved ${moved} of ${userIds.length}. ${failed.length} failed (usually missing permissions).`
            : `Moved ${moved} ${place} to “${target.name}”.`,
    );
}

async function openPicker(guildId: string, sourceId: string, directTarget?: string) {
    const userId = me;
    if (!userId) {
        toast("Your account is not ready yet.");
        return;
    }
    if (!(await canMove(guildId, userId, sourceId))) {
        toast("You need Move Members in that channel.");
        return;
    }

    await seedFromClient(guildId, sourceId);
    const userIds = membersIn(sourceId, guildId);
    if (!userIds.length) {
        toast("Nobody is in that channel, or Phoenix has not told the plugin about them yet.");
        return;
    }

    const targets = await targetsFor(guildId, userId, sourceId);
    if (!targets.length) {
        toast("No target voice channel you can connect to.");
        return;
    }

    let target = directTarget
        ? targets.find((item) => item.id === directTarget)
        : undefined;
    if (!target) {
        if (directTarget) {
            toast("That target is not a voice channel you can use.");
            return;
        }
        const picked = await phoenix.ui.choose({
            title: `Move everyone from “${channelLabel(sourceId)}”`,
            message: `${userIds.length} ${plural(userIds.length, "member is", "members are")} in the channel.`,
            options: targets.map((item) => ({
                label: settings.showCounts && item.count ? `${item.name} (${item.count})` : item.name,
                icon: VOICE_ICON,
            })),
        });
        if (picked < 0) return;
        target = targets[picked];
        if (!target) return;
    }

    if (settings.confirm) {
        const confirmed = await phoenix.ui.choose({
            message: `Move ${userIds.length} ${plural(userIds.length, "member", "members")} from “${channelLabel(sourceId)}” to “${target.name}”?`,
            options: ["Move", "Cancel"],
        });
        if (confirmed !== 0) return;
    }

    await moveAll(guildId, { id: sourceId, name: channelLabel(sourceId) }, target, userIds);
}

function run(task: () => Promise<void>) {
    task().catch((err) => {
        warn("MoveAllVoice", "operation failed", err);
        toast("The move failed. Open the console for details.");
    });
}

function myVoiceChannel(): { guildId: string; channelId: string } | undefined {
    if (!me || !myChannel) return undefined;
    for (const [guildId, states] of voice) {
        const state = states.get(me);
        if (state?.channel_id) return { guildId, channelId: state.channel_id };
    }
    return undefined;
}

function findTargetByName(guildId: string, text: string): string | undefined {
    const needle = text.trim().toLowerCase();
    if (!needle) return undefined;
    for (const [channelId, name] of channelNames) {
        if (name.toLowerCase() === needle && isVoice(channelType.get(channelId))) return channelId;
    }
    for (const [channelId, name] of channelNames) {
        if (name.toLowerCase().includes(needle) && isVoice(channelType.get(channelId))) return channelId;
    }
    return undefined;
}

async function commandMove(args: string) {
    const mine = myVoiceChannel();
    if (!mine) {
        toast("Join a voice channel first, or right-click a voice channel on desktop.");
        return;
    }
    let targetId: string | undefined;
    if (args.trim()) {
        const source = await loadChannel(mine.channelId);
        const guildId = source?.guildId ?? mine.guildId;
        targetId = /^\d{5,}$/.test(args.trim())
            ? args.trim()
            : findTargetByName(guildId, args);
        if (!targetId) {
            toast(`No voice channel named “${args.trim()}” in this server.`);
            return;
        }
    }
    await openPicker(mine.guildId, mine.channelId, targetId);
}

async function register() {
    await loadChannelIndex();
    await refreshIdentity();

    menuAction = phoenix.ui.addMenuAction?.({
        target: "channel",
        label: "Move everyone to…",
        icon: MOVE_ICON,
        visible(ctx) {
            if (!ctx.channelId) return false;
            const type = channelType.get(ctx.channelId);
            // Before the cache arrives, showing the row on a text channel is
            // harmless: the press reports that it is not a voice channel.
            return type === undefined || isVoice(type);
        },
        onPress(ctx) {
            const channelId = ctx.channelId;
            if (!channelId) return;
            const guildId = ctx.guildId ?? channelGuild.get(channelId) ?? "0";
            if (!guildId || guildId === "0") {
                toast("This is not a server channel.");
                return;
            }
            const type = channelType.get(channelId);
            if (type !== undefined && !isVoice(type)) {
                toast("This is not a voice channel.");
                return;
            }
            run(() => openPicker(guildId, channelId));
        },
    });

    command = phoenix.commands.register({
        name: "moveall",
        description: "Move everyone from your voice channel to another voice channel",
        icon: MOVE_ICON,
        execute(args) {
            run(() => commandMove(args));
        },
    });
}

phoenix.onUnload(() => {
    menuAction?.();
    command?.();
    menuAction = undefined;
    command = undefined;
    voice.clear();
    myChannel = null;
    moving = false;
});

const { gateway } = phoenix;
if (gateway.ready) phoenix.on(gateway.ready, seedReady);
if (gateway.guildCreate) phoenix.on(gateway.guildCreate, seedGuild);
if (gateway.voiceStateUpdate) {
    phoenix.on(gateway.voiceStateUpdate as Phoenix.Sig<VoiceState>, addState);
} else {
    warn("MoveAllVoice", "this Phoenix build has no voice state event");
}

const guildUpdate = (gateway as Record<string, Phoenix.Sig<{ id?: string }> | undefined>).guildUpdate;
if (guildUpdate) phoenix.on(guildUpdate, (guild) => invalidateGuild(guild?.id));

register().catch((err) => warn("MoveAllVoice", "startup failed", err));
