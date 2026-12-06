/*
 * Phoenix/Sunbird port. See NOTICE for upstream copyright and licenses.
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import {
    loadGuildBundle,
    loadMember,
    loadRelationships,
    loadUser,
    loadUserNames,
    memberName,
    sql,
    type CachedChannel,
    type CachedRole,
} from "../../lib/cache";
import { known } from "../../lib/permissions";
import {
    formatDate,
    pad,
    plain,
    snowflakeTime,
    toast,
    truncate,
    warn,
} from "../../lib/util";

const VERIFICATION = ["None", "Low", "Medium", "High", "Highest"];

const CHANNEL_KINDS: Record<number, string> = {
    0: "Text",
    2: "Voice",
    4: "Categories",
    5: "Announcements",
    10: "Announcement threads",
    11: "Public threads",
    12: "Private threads",
    13: "Stage",
    15: "Forum",
    16: "Media",
};

function roleList(roles: CachedRole[] | Record<string, CachedRole> | undefined): CachedRole[] {
    return (Array.isArray(roles) ? roles : Object.values(roles ?? {}))
        .filter((role) => !!role?.id)
        .sort((left, right) => right.position - left.position);
}

function channelSummary(channels: CachedChannel[]) {
    const counts = new Map<string, number>();
    for (const channel of channels) {
        const kind = CHANNEL_KINDS[channel.type] ?? `Other (${channel.type})`;
        counts.set(kind, (counts.get(kind) ?? 0) + 1);
    }
    const categories = channels.filter((channel) => channel.type === 4);
    const voice = channels.filter((channel) => channel.type === 2 || channel.type === 13);
    return {
        counts: [...counts].map(([kind, count]) => `${kind}: ${count}`).join(" · ") || "No cached channels.",
        categories: categories.length
            ? categories
                  .slice(0, 30)
                  .map((channel) => channel.name || channel.id)
                  .join(" · ")
            : "None cached.",
        voice: voice.length
            ? voice
                  .slice(0, 30)
                  .map((channel) =>
                      channel.user_limit
                          ? `${channel.name || channel.id} (${channel.user_limit})`
                          : channel.name || channel.id,
                  )
                  .join(" · ")
            : "None cached.",
    };
}

async function friendIds(guildId: string): Promise<{ friends: string[]; blocked: string[] }> {
    const [relationships, memberRows] = await Promise.all([
        loadRelationships(),
        sql<{ k: string }>("SELECT k FROM members WHERE k LIKE ?", `${pad(guildId)}:%`),
    ]);
    const members = new Set(memberRows.map((row) => row.k.split(":")[1]?.replace(/^0+/, "") ?? ""));
    const friends: string[] = [];
    const blocked: string[] = [];
    for (const relationship of relationships) {
        const id = relationship.user_id ?? relationship.id;
        if (!members.has(id)) continue;
        if (relationship.type === 1) friends.push(id);
        else if (relationship.type === 2) blocked.push(id);
    }
    return { friends, blocked };
}

async function show(guildId: string) {
    const bundle = await loadGuildBundle(guildId);
    if (!bundle) {
        toast("This server is not in Phoenix's cache yet.");
        return;
    }
    const properties = bundle.guild.properties ?? {};
    const [owner, myMember, relationships] = await Promise.all([
        properties.owner_id ? loadUser(properties.owner_id) : undefined,
        phoenix.discord
            .me()
            .then((user) => (user?.id ? loadMember(guildId, user.id) : undefined))
            .catch(() => undefined),
        friendIds(guildId).catch(() => ({ friends: [], blocked: [] })),
    ]);

    const names = await loadUserNames([...relationships.friends, ...relationships.blocked]).catch(
        () => new Map(),
    );
    const person = (id: string) => {
        const user = names.get(id);
        return user ? memberName(undefined, user) : id;
    };
    const people = (ids: string[]) =>
        ids.length
            ? `${ids.slice(0, 50).map(person).join(", ")}${ids.length > 50 ? `, +${ids.length - 50} more` : ""}`
            : "None cached.";

    const roles = roleList(bundle.guild.roles);
    const everyone = roles.find((role) => role.id === guildId);
    const realRoles = roles.filter((role) => role.id !== guildId);
    const memberCount = await sql<{ n: number }>(
        "SELECT count(*) AS n FROM members WHERE k LIKE ?",
        `${pad(guildId)}:%`,
    )
        .then((rows) => Number(rows[0]?.n ?? 0))
        .catch(() => 0);

    const channels = channelSummary(bundle.channels);
    const title = `Server Info · ${plain(properties.name)}`;
    const overview = [
        `Name: ${plain(properties.name)}`,
        `ID: ${guildId}`,
        `Owner: ${owner ? `${memberName(undefined, owner)} (${owner.id})` : plain(properties.owner_id)}`,
        `Created: ${formatDate(snowflakeTime(guildId))}`,
        `Joined: ${formatDate(myMember?.joined_at)}`,
        `Locale: ${plain(properties.preferred_locale)} · Verification: ${VERIFICATION[properties.verification_level ?? 0] ?? "?"}`,
        `Boosts: ${properties.premium_subscription_count ?? 0} (level ${properties.premium_tier ?? 0}) · Vanity: ${properties.vanity_url_code ? `discord.gg/${properties.vanity_url_code}` : "-"}`,
        `Description: ${truncate(plain(properties.description), 300)}`,
    ].join("\n");

    const members = [
        `Cached members: ${memberCount}`,
        `Roles: ${realRoles.length} + @everyone`,
        `Emojis: ${bundle.guild.emojis?.length ?? 0} · Stickers: ${bundle.guild.stickers?.length ?? 0}`,
        everyone ? `@everyone: ${known(BigInt(everyone.permissions || "0")).length} permissions` : "Everyone role: not cached.",
    ].join("\n");

    const roleText =
        roles
            .slice(0, 15)
            .map((role) => {
                const label = role.id === guildId ? `${role.name} (everyone)` : role.name;
                const bits = known(BigInt(role.permissions || "0")).length;
                return `${label} · ${bits} permissions`;
            })
            .join("\n") || "No cached roles.";
    const moreRoles = roles.length > 15 ? `\n+${roles.length - 15} more roles` : "";

    const emojis = bundle.guild.emojis ?? [];
    const stickers = bundle.guild.stickers ?? [];
    const emojiText = emojis.length
        ? `${emojis
              .slice(0, 24)
              .map((emoji) => `${emoji.animated ? "animated " : ""}:${emoji.name}:`)
              .join(" · ")}${emojis.length > 24 ? ` · +${emojis.length - 24} more` : ""}`
        : "No cached emojis.";
    const stickerText = stickers.length
        ? `${stickers
              .slice(0, 20)
              .map((sticker) => sticker.name)
              .join(" · ")}${stickers.length > 20 ? ` · +${stickers.length - 20} more` : ""}`
        : "No cached stickers.";

    const features = (properties.features ?? []).slice(0, 12);
    const featureText = features.length
        ? `${features.join("\n")}${(properties.features?.length ?? 0) > 12 ? `\n+${(properties.features?.length ?? 0) - 12} more` : ""}`
        : "None cached.";

    const copyText = [
        title,
        "",
        overview,
        "",
        members,
        "",
        `Channels: ${channels.counts}`,
        `Categories: ${channels.categories}`,
        `Voice: ${channels.voice}`,
    ].join("\n");

    const sections: Phoenix.PageSection[] = [
        {
            type: "buttons",
            buttons: [
                {
                    label: "Copy server info",
                    icon: "message.actions.copy_text",
                    onPress() {
                        phoenix.ui.copy(copyText);
                        toast("Copied server info");
                    },
                },
                {
                    label: "Copy server ID",
                    onPress() {
                        phoenix.ui.copy(guildId);
                        toast("Copied server ID");
                    },
                },
            ],
        },
        { type: "text", title: "Overview", text: overview },
        { type: "text", title: "Members", text: members },
        {
            type: "text",
            title: "Channels",
            text: `${channels.counts}\n\nCategories: ${channels.categories}\nVoice: ${channels.voice}`,
        },
        { type: "text", title: `Roles (${roles.length})`, text: `${roleText}${moreRoles}` },
        { type: "text", title: "Expressions", text: `Emojis: ${emojiText}\n\nStickers: ${stickerText}` },
        {
            type: "text",
            title: `Friends in this server (${relationships.friends.length})`,
            text: people(relationships.friends),
        },
        {
            type: "text",
            title: `Blocked users in this server (${relationships.blocked.length})`,
            text: people(relationships.blocked),
        },
        { type: "text", title: "Features", text: featureText },
    ];
    phoenix.ui.openPage({ title, sections });
}

const menu = phoenix.ui.addMenuAction?.({
    target: "guild",
    label: "Server Info",
    icon: "res://ic_mana_announcements_chat",
    onPress(ctx) {
        if (!ctx.guildId) return;
        show(ctx.guildId).catch((err) => {
            warn("ServerInfo", "could not open server info", err);
            toast("Couldn't read this server from the cache");
        });
    },
});

let command: Phoenix.Remover | undefined;
try {
    command = phoenix.commands.register({
        name: "serverinfo",
        description: "Show information about the current server",
        icon: "res://ic_mana_announcements_chat",
        execute(_args, ctx) {
            const open = ctx.channelId;
            if (!open) {
                toast("Open a server channel first.");
                return;
            }
            void (async () => {
                try {
                    const rows = await sql<{ k: string }>(
                        "SELECT k FROM channels WHERE k LIKE ? LIMIT 1",
                        `%:${pad(open)}`,
                    );
                    const guildId = rows[0]?.k.split(":")[0]?.replace(/^0+/, "");
                    if (!guildId) {
                        toast("This is not a server channel.");
                        return;
                    }
                    await show(guildId);
                } catch (err) {
                    warn("ServerInfo", "command failed", err);
                    toast("Couldn't read this server from the cache");
                }
            })();
        },
    });
} catch (err) {
    warn("ServerInfo", "commands are not available on this build", err);
}

phoenix.onUnload(() => {
    menu?.();
    command?.();
});
