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
const voiceChannels = new Map<string, string[]>();
const botIds = new Set<string>();
const seededAt = new Map<string, number>();

let me: string | undefined;
let myChannel: string | null = null;
let moving = false;
let alive = true;
let indexPending = false;
let menuActions: Phoenix.Remover[] = [];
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

/** Loads channel ids, names, and kinds once, for sync menu building. */
async function loadChannelIndex() {
    const types = new Map<string, number>();
    const names = new Map<string, string>();
    const guilds = new Map<string, string>();
    const byGuild = new Map<string, { id: string; position: number }[]>();
    let ok = false;

    try {
        const rows = await sql<{
            k: string;
            type: number | null;
            name: string | null;
            position: number | null;
        }>(
            "SELECT k, json_extract(CAST(v AS TEXT), '$.type') AS type, json_extract(CAST(v AS TEXT), '$.name') AS name, json_extract(CAST(v AS TEXT), '$.position') AS position FROM channels",
        );
        for (const row of rows) {
            const [left, right] = row.k.split(":");
            const guildId = unpad(left ?? "");
            const channelId = unpad(right ?? "");
            if (!channelId) continue;
            if (guildId) guilds.set(channelId, guildId);
            if (typeof row.type === "number") types.set(channelId, row.type);
            if (row.name) names.set(channelId, row.name);
            if (!guildId || !isVoice(row.type ?? undefined)) continue;
            let list = byGuild.get(guildId);
            if (!list) {
                list = [];
                byGuild.set(guildId, list);
            }
            list.push({ id: channelId, position: typeof row.position === "number" ? row.position : 1_000_000 });
        }
        ok = true;
    } catch (err) {
        warn("MoveAllVoice", "could not read channels from cache", err);
    }
    // A failed read at startup must not wipe menus built from the previous
    // successful read; the retry below will try again when the store is up.
    if (!ok) return;

    channelType.clear();
    channelNames.clear();
    channelGuild.clear();
    voiceChannels.clear();
    for (const [id, type] of types) channelType.set(id, type);
    for (const [id, name] of names) channelNames.set(id, name);
    for (const [id, guild] of guilds) channelGuild.set(id, guild);
    for (const [guildId, list] of byGuild) {
        list.sort((left, right) => left.position - right.position || left.id.localeCompare(right.id));
        voiceChannels.set(guildId, list.map((item) => item.id));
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
 * as well. The submenu moves fresh participants, not a minute-old snapshot.
 */
async function seedFromClient(guildId: string, channelId: string, force = false) {
    const last = seededAt.get(guildId) ?? 0;
    if (!force && Date.now() - last < 60_000) return;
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

async function resolveMe(): Promise<string | undefined> {
    if (me) return me;
    try {
        const user = await phoenix.discord.me();
        if (user?.id) me = user.id;
    } catch {
        // READY may still fill it in.
    }
    return me;
}

interface Prepared {
    source: { id: string; name: string };
    target?: { id: string; name: string; count: number };
    targets: { id: string; name: string; count: number }[];
    userIds: string[];
}

async function prepareMove(
    guildId: string,
    sourceId: string,
    targetId?: string,
): Promise<Prepared | undefined> {
    const userId = await resolveMe();
    if (!userId) {
        toast("Your account is not ready yet.");
        return;
    }
    const type = channelType.get(sourceId);
    if (type !== undefined && !isVoice(type)) {
        toast("This is not a voice channel.");
        return;
    }
    if (!(await canMove(guildId, userId, sourceId))) {
        toast("You need Move Members in that channel.");
        return;
    }

    await seedFromClient(guildId, sourceId, true);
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

    let target: Prepared["target"];
    if (targetId) {
        target = targets.find((item) => item.id === targetId);
        if (!target) {
            toast("That target is not a voice channel you can use.");
            return;
        }
    }

    return {
        source: { id: sourceId, name: channelLabel(sourceId) },
        target,
        targets,
        userIds,
    };
}

function targetLabel(item: { name: string; count: number }): string {
    return settings.showCounts && item.count ? `${item.name} (${item.count})` : item.name;
}

/**
 * `choose` is a native list dialog that does not scroll when a server has many
 * voice channels. Longer lists go to a page, whose buttons scroll natively.
 */
async function pickTarget(
    title: string,
    targets: { id: string; name: string; count: number }[],
): Promise<Prepared["target"]> {
    if (targets.length <= 6) {
        const picked = await phoenix.ui.choose({
            title,
            message: "Pick the voice channel to move everyone to.",
            options: targets.map((item) => ({
                label: targetLabel(item),
                icon: VOICE_ICON,
            })),
        });
        return picked >= 0 ? targets[picked] : undefined;
    }

    return new Promise((resolve) => {
        let page: Phoenix.PageHandle | undefined;
        const sections: Phoenix.PageSection[] = targets.map((item) => ({
            type: "buttons" as const,
            buttons: [
                {
                    label: targetLabel(item),
                    icon: VOICE_ICON,
                    onPress() {
                        page?.close();
                        resolve(item);
                    },
                },
            ],
        }));
        sections.push({
            type: "buttons",
            buttons: [
                {
                    label: "Cancel",
                    danger: true,
                    onPress() {
                        page?.close();
                        resolve(undefined);
                    },
                },
            ],
        });
        page = phoenix.ui.openPage({ title, sections });
    });
}

async function confirmMove(prepared: Prepared): Promise<boolean> {
    if (!settings.confirm || !prepared.target) return true;
    const confirmed = await phoenix.ui.choose({
        message: `Move ${prepared.userIds.length} ${plural(prepared.userIds.length, "member", "members")} from “${prepared.source.name}” to “${prepared.target.name}”?`,
        options: ["Move", "Cancel"],
    });
    return confirmed === 0;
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
    const prepared = await prepareMove(guildId, sourceId, directTarget);
    if (!prepared) return;
    if (!prepared.target) {
        prepared.target = await pickTarget(
            `Move everyone from “${prepared.source.name}”`,
            prepared.targets,
        );
        if (!prepared.target) return;
    }
    if (!(await confirmMove(prepared))) return;
    if (!prepared.target) return;
    await moveAll(guildId, prepared.source, prepared.target, prepared.userIds);
}

async function moveDirect(guildId: string, sourceId: string, targetId: string) {
    const prepared = await prepareMove(guildId, sourceId, targetId);
    if (!prepared?.target) return;
    if (!(await confirmMove(prepared))) return;
    await moveAll(guildId, prepared.source, prepared.target, prepared.userIds);
}

function run(task: () => Promise<void>) {
    task().catch((err) => {
        warn("MoveAllVoice", "operation failed", err);
        toast("The move failed. Open the console for details.");
    });
}

/**
 * One native submenu per server, with a row for every voice channel. A submenu
 * scrolls and looks like Discord's own "Move to" menu; the old choose dialog
 * turned into an unscrollable wall of buttons on large servers.
 */
function registerMenus() {
    if (!alive) return;
    for (const action of menuActions) action();
    menuActions = [];

    const add = phoenix.ui.addMenuAction;
    if (!add) return;

    for (const [guildId, ids] of voiceChannels) {
        if (ids.length < 2) continue;
        const children = ids.map((channelId) => ({
            label: channelLabel(channelId),
            icon: VOICE_ICON,
            onPress(ctx: Phoenix.MenuContext) {
                const source = ctx.channelId;
                if (!source) return;
                if (source === channelId) {
                    toast("Pick a different voice channel.");
                    return;
                }
                const guild = ctx.guildId ?? channelGuild.get(source) ?? guildId;
                if (guild !== guildId) return;
                run(() => moveDirect(guild, source, channelId));
            },
        }));

        let action: Phoenix.Remover | undefined;
        try {
            action = add({
                target: "channel",
                label: "Move everyone to…",
                icon: MOVE_ICON,
                visible(ctx) {
                    if (!ctx.channelId) return false;
                    const guild = ctx.guildId ?? channelGuild.get(ctx.channelId);
                    if (guild !== guildId) return false;
                    const type = channelType.get(ctx.channelId);
                    return type === undefined || isVoice(type);
                },
                children,
                relabel(ctx) {
                    const source = ctx.channelId;
                    return ids.map((channelId) => {
                        const name = channelLabel(channelId);
                        const count = settings.showCounts ? knownMemberCount(channelId) : 0;
                        return {
                            label:
                                channelId === source
                                    ? `${name} · current channel`
                                    : count
                                      ? `${name} (${count})`
                                      : name,
                            icon: VOICE_ICON,
                        };
                    });
                },
            });
        } catch (err) {
            warn("MoveAllVoice", `could not build the menu for ${guildId}`, err);
        }
        if (action) menuActions.push(action);
    }
}

let retries = 0;

function retryIndex(delay = 1_500) {
    if (!alive || voiceChannels.size) return;
    phoenix
        .sleep(delay)
        .then(async () => {
            if (!alive) return;
            await loadChannelIndex();
            if (!alive) return;
            registerMenus();
            if (!voiceChannels.size && retries++ < 5) {
                retryIndex(Math.min(20_000, delay * 2));
            }
        })
        .catch((err) => warn("MoveAllVoice", "could not refresh channels", err));
}

function refreshIndexSoon() {
    if (indexPending || !alive) return;
    indexPending = true;
    phoenix
        .sleep(750)
        .then(async () => {
            if (!alive) return;
            await loadChannelIndex();
            if (!alive) return;
            registerMenus();
            if (!voiceChannels.size) retryIndex();
        })
        .catch((err) => warn("MoveAllVoice", "could not refresh channels", err))
        .then(() => {
            indexPending = false;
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
    for (const channelId of voiceChannels.get(guildId) ?? []) {
        if (channelLabel(channelId).toLowerCase() === needle) return channelId;
    }
    for (const channelId of voiceChannels.get(guildId) ?? []) {
        if (channelLabel(channelId).toLowerCase().includes(needle)) return channelId;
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
    if (!alive) return;
    registerMenus();
    if (!voiceChannels.size) retryIndex();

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
    alive = false;
    for (const action of menuActions) action();
    command?.();
    menuActions = [];
    command = undefined;
    voice.clear();
    channelType.clear();
    channelNames.clear();
    channelGuild.clear();
    voiceChannels.clear();
    seededAt.clear();
    myChannel = null;
    moving = false;
});

const { gateway } = phoenix;
if (gateway.ready) {
    phoenix.on(gateway.ready, (ready) => {
        seedReady(ready);
        refreshIndexSoon();
    });
}
if (gateway.guildCreate) {
    phoenix.on(gateway.guildCreate, (guild) => {
        seedGuild(guild);
        refreshIndexSoon();
    });
}
for (const name of ["channelCreate", "channelUpdate", "channelDelete"] as const) {
    const sig = (gateway as Record<string, Phoenix.Sig<unknown> | undefined>)[name];
    if (sig) phoenix.on(sig, refreshIndexSoon);
}
if (gateway.voiceStateUpdate) {
    phoenix.on(gateway.voiceStateUpdate as Phoenix.Sig<VoiceState>, addState);
} else {
    warn("MoveAllVoice", "this Phoenix build has no voice state event");
}

const guildUpdate = (gateway as Record<string, Phoenix.Sig<{ id?: string }> | undefined>).guildUpdate;
if (guildUpdate) phoenix.on(guildUpdate, (guild) => invalidateGuild(guild?.id));

register().catch((err) => warn("MoveAllVoice", "startup failed", err));
