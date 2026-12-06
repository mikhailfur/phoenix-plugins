/*
 * Phoenix/Sunbird port. See NOTICE for upstream copyright and licenses.
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { pad, parseJson, unpad } from "./util";

export interface CachedRole {
    id: string;
    name: string;
    color: number;
    colors?: {
        primary_color?: number;
        secondary_color?: number | null;
        tertiary_color?: number | null;
    };
    position: number;
    permissions: string;
    managed?: boolean;
    mentionable?: boolean;
    hoist?: boolean;
    icon?: string | null;
    unicode_emoji?: string | null;
}

export interface CachedEmoji {
    id: string | null;
    name: string | null;
    animated?: boolean;
    available?: boolean;
    managed?: boolean;
}

export interface CachedSticker {
    id: string;
    name: string;
    description?: string | null;
    format_type?: number;
    available?: boolean;
}

export interface CachedGuildProperties {
    id?: string;
    name?: string;
    icon?: string | null;
    banner?: string | null;
    description?: string | null;
    owner_id?: string;
    preferred_locale?: string;
    verification_level?: number;
    premium_tier?: number;
    premium_subscription_count?: number;
    vanity_url_code?: string | null;
    features?: string[];
    afk_channel_id?: string | null;
    afk_timeout?: number;
    system_channel_id?: string | null;
    rules_channel_id?: string | null;
    [key: string]: unknown;
}

export interface CachedGuild {
    properties: CachedGuildProperties;
    roles?: CachedRole[] | Record<string, CachedRole>;
    emojis?: CachedEmoji[];
    stickers?: CachedSticker[];
    [key: string]: unknown;
}

export interface CachedChannel {
    id: string;
    type: number;
    guild_id?: string | null;
    name?: string | null;
    parent_id?: string | null;
    position?: number;
    topic?: string | null;
    nsfw?: boolean;
    user_limit?: number;
    bitrate?: number;
    owner_id?: string;
    [key: string]: unknown;
}

export interface CachedMember {
    user?: unknown;
    user_id?: string;
    nick?: string | null;
    roles?: string[];
    joined_at?: string;
    premium_since?: string | null;
    communication_disabled_until?: string | null;
    flags?: number;
    pending?: boolean;
    [key: string]: unknown;
}

export interface CachedOverwrite {
    id: string;
    type: number;
    allow: string;
    deny: string;
}

export interface CachedUser {
    id: string;
    username: string;
    discriminator?: string;
    global_name?: string | null;
    avatar?: string | null;
    bot?: boolean;
    [key: string]: unknown;
}

export interface CachedRelationship {
    id: string;
    user_id?: string;
    type: number;
    since?: string;
}

export interface GuildBundle {
    id: string;
    guild: CachedGuild;
    channels: CachedChannel[];
    overwrites: Map<string, CachedOverwrite[]>;
}

type Sql = <Row = Record<string, unknown>>(query: string, ...args: unknown[]) => Promise<Row[]>;

export const sql: Sql = (query, ...args) => phoenix.stores.sql(query, ...args);

export function storeAvailable(): boolean {
    return typeof phoenix.stores?.sql === "function";
}

const rowValue = async <T>(table: string, key: string): Promise<T | undefined> => {
    const rows = await sql<{ v: string }>(
        `SELECT CAST(v AS TEXT) AS v FROM ${table} WHERE k = ? LIMIT 1`,
        key,
    );
    return rows[0] ? parseJson<T>(rows[0].v) : undefined;
};

export async function loadGuild(guildId: string): Promise<CachedGuild | undefined> {
    return rowValue<CachedGuild>("guilds", pad(guildId));
}

export async function loadMember(
    guildId: string,
    userId: string,
): Promise<CachedMember | undefined> {
    return rowValue<CachedMember>("members", `${pad(guildId)}:${pad(userId)}`);
}

export async function loadUser(userId: string): Promise<CachedUser | undefined> {
    return rowValue<CachedUser>("users", pad(userId));
}

export async function loadChannel(
    channelId: string,
): Promise<{ guildId: string; channel: CachedChannel } | undefined> {
    const rows = await sql<{ k: string; v: string }>(
        "SELECT k, CAST(v AS TEXT) AS v FROM channels WHERE k LIKE ? LIMIT 1",
        `%:${pad(channelId)}`,
    );
    const row = rows[0];
    if (!row) return undefined;
    const channel = parseJson<CachedChannel>(row.v);
    if (!channel) return undefined;
    const guildId = unpad(row.k.split(":")[0] ?? "");
    return { guildId, channel };
}

export async function loadGuildChannels(guildId: string): Promise<CachedChannel[]> {
    const rows = await sql<{ v: string }>(
        "SELECT CAST(v AS TEXT) AS v FROM channels WHERE k LIKE ?",
        `${pad(guildId)}:%`,
    );
    const out: CachedChannel[] = [];
    for (const row of rows) {
        const channel = parseJson<CachedChannel>(row.v);
        if (channel?.id) out.push(channel);
    }
    out.sort((a, b) => (a.position ?? 0) - (b.position ?? 0) || a.id.localeCompare(b.id));
    return out;
}

export async function loadOverwrites(guildId: string): Promise<Map<string, CachedOverwrite[]>> {
    let rows: { k: string; v: string }[] = [];
    try {
        rows = await sql<{ k: string; v: string }>(
            "SELECT k, CAST(v AS TEXT) AS v FROM channel_overwrites WHERE k LIKE ?",
            `${pad(guildId)}:%`,
        );
    } catch {
        // Older Phoenix builds have no channel_overwrites table.
        return new Map();
    }
    const out = new Map<string, CachedOverwrite[]>();
    for (const row of rows) {
        const channelId = unpad(row.k.split(":")[1] ?? "");
        const list = parseJson<CachedOverwrite[]>(row.v);
        if (channelId && Array.isArray(list)) out.set(channelId, list);
    }
    return out;
}

const bundles = new Map<string, { at: number; value: GuildBundle }>();
const bundleLoads = new Map<string, Promise<GuildBundle | undefined>>();
const BUNDLE_TTL = 30_000;

export async function loadGuildBundle(guildId: string): Promise<GuildBundle | undefined> {
    const cached = bundles.get(guildId);
    if (cached && Date.now() - cached.at < BUNDLE_TTL) return cached.value;
    const pending = bundleLoads.get(guildId);
    if (pending) return pending;
    const load = (async () => {
        const [guild, channels, overwrites] = await Promise.all([
            loadGuild(guildId),
            loadGuildChannels(guildId),
            loadOverwrites(guildId),
        ]);
        if (!guild) return undefined;
        const value: GuildBundle = { id: guildId, guild, channels, overwrites };
        bundles.set(guildId, { at: Date.now(), value });
        return value;
    })();
    bundleLoads.set(guildId, load);
    try {
        return await load;
    } finally {
        bundleLoads.delete(guildId);
    }
}

export function invalidateGuild(guildId?: string) {
    if (guildId) {
        bundles.delete(guildId);
        bundleLoads.delete(guildId);
    } else {
        bundles.clear();
        bundleLoads.clear();
    }
}

export async function loadGuildFeatures(): Promise<Map<string, string[]>> {
    const rows = await sql<{ k: string; features: string | null }>(
        "SELECT k, json_extract(CAST(v AS TEXT), '$.properties.features') AS features FROM guilds",
    );
    const out = new Map<string, string[]>();
    for (const row of rows) {
        const id = unpad(row.k);
        const features = parseJson<string[]>(row.features ?? "");
        if (id && Array.isArray(features)) out.set(id, features);
    }
    return out;
}

export async function loadBotIds(): Promise<Set<string>> {
    const rows = await sql<{ k: string }>(
        "SELECT k FROM users WHERE json_extract(CAST(v AS TEXT), '$.bot') = 1",
    );
    return new Set(rows.map((row) => unpad(row.k)));
}

export async function loadRelationships(): Promise<CachedRelationship[]> {
    const rows = await sql<{ v: string }>(
        "SELECT CAST(v AS TEXT) AS v FROM relationships",
    );
    const out: CachedRelationship[] = [];
    for (const row of rows) {
        const value = parseJson<CachedRelationship>(row.v);
        if (value?.id && typeof value.type === "number") out.push(value);
    }
    return out;
}

export async function loadUserNames(userIds: string[]): Promise<Map<string, CachedUser>> {
    const unique = [...new Set(userIds.filter(Boolean))];
    if (!unique.length) return new Map();
    const out = new Map<string, CachedUser>();
    // SQLite builds here cap host parameters; keep each IN list modest.
    for (let at = 0; at < unique.length; at += 400) {
        const batch = unique.slice(at, at + 400);
        const marks = batch.map(() => "?").join(",");
        const rows = await sql<{ k: string; v: string }>(
            `SELECT k, CAST(v AS TEXT) AS v FROM users WHERE k IN (${marks})`,
            ...batch.map(pad),
        );
        for (const row of rows) {
            const user = parseJson<CachedUser>(row.v);
            if (user?.id) out.set(user.id, user);
        }
    }
    return out;
}

export async function loadMessageAuthor(messageId: string): Promise<CachedUser | undefined> {
    const rows = await sql<{ a: string }>(
        "SELECT json_extract(CAST(v AS TEXT), '$.author') AS a FROM messages WHERE k LIKE ? LIMIT 1",
        `%:${pad(messageId)}`,
    );
    return parseJson<CachedUser>(rows[0]?.a ?? "");
}

export function memberName(member: CachedMember | undefined, user: CachedUser | undefined): string {
    return member?.nick || user?.global_name || user?.username || user?.id || "unknown user";
}

export function guildName(guild: CachedGuild | undefined, fallback: string): string {
    return guild?.properties?.name || fallback;
}
