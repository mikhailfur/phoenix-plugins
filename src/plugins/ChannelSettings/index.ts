/*
 * Phoenix/Sunbird port. See NOTICE for upstream copyright and licenses.
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import {
    loadChannel,
    loadGuildBundle,
    type CachedChannel,
} from "../../lib/cache";
import { MANAGE_CHANNELS, has, loadPermissions } from "../../lib/permissions";
import { toast, truncate, warn } from "../../lib/util";

const TEXT = 0;
const VOICE = 2;
const CATEGORY = 4;
const ANNOUNCEMENT = 5;
const STAGE = 13;
const FORUM = 15;
const MEDIA = 16;

const KIND: Record<number, string> = {
    [TEXT]: "Text",
    [VOICE]: "Voice",
    [CATEGORY]: "Category",
    [ANNOUNCEMENT]: "Announcement",
    [STAGE]: "Stage",
    [FORUM]: "Forum",
    [MEDIA]: "Media",
};

const SLOWMODES = [0, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 21600];
const BITRATES = [64, 96, 128, 192, 256, 320, 384];
const LIMITS = [0, 1, 2, 3, 4, 5, 10, 15, 20, 25, 50, 99];

const settings = phoenix.settings.define({
    confirmDelete: {
        type: "switch",
        title: "Ask before deleting a channel",
        description: "Show a confirmation before the Delete button removes a channel",
        default: true,
    },
});

interface ChannelFields extends CachedChannel {
    topic?: string | null;
    nsfw?: boolean;
    rate_limit_per_user?: number;
    bitrate?: number;
    user_limit?: number;
    video_quality_mode?: number;
}

let page: Phoenix.PageHandle | undefined;
let current: string | undefined;

const isVoice = (type: number) => type === VOICE || type === STAGE;
const canHaveSlowmode = (type: number) =>
    type === TEXT || type === ANNOUNCEMENT || type === FORUM || type === MEDIA;
const canHaveNsfw = (type: number) => canHaveSlowmode(type) || isVoice(type);

function slowmodeLabel(seconds: number | undefined): string {
    const value = Math.max(0, Math.round(seconds ?? 0));
    if (!value) return "Off";
    if (value < 60) return `${value}s`;
    if (value < 3600) return `${Math.round(value / 60)}m`;
    return `${Math.round(value / 3600)}h`;
}

function bitrateLabel(bitrate: number | undefined): string {
    return `${Math.round((bitrate ?? 64_000) / 1000)} kbps`;
}

function limitLabel(limit: number | undefined): string {
    return limit ? String(limit) : "No limit";
}

function qualityLabel(mode: number | undefined): string {
    return mode === 2 ? "720p" : "Automatic";
}

async function canEdit(channelId: string): Promise<boolean> {
    const user = await phoenix.discord.me().catch(() => null);
    if (!user?.id) {
        toast("Your account is not ready yet.");
        return false;
    }
    const found = await loadPermissions(channelId, user.id);
    if (typeof found === "string") {
        // The member cache can be cold while the API still accepts the edit.
        return true;
    }
    if (found.permissions.all) return true;
    return !!found.permissions.channel && has(found.permissions.channel.value, MANAGE_CHANNELS);
}

async function apply(channelId: string, fields: Record<string, unknown>) {
    try {
        const response = await phoenix.discord.patch(`/channels/${channelId}`, fields);
        if (!response.ok) {
            let message = `HTTP ${response.status}`;
            try {
                const body = response.json<{ message?: string }>();
                if (body?.message) message = body.message;
            } catch {
                // Keep the status.
            }
            toast(`Discord refused the change: ${message}`);
            return false;
        }
        toast("Channel settings updated.");
        if (current === channelId) await show(channelId);
        return true;
    } catch (err) {
        warn("ChannelSettings", "could not update the channel", err);
        toast("Couldn't update this channel.");
        return false;
    }
}

async function pick<T>(
    title: string,
    options: { label: string; value: T }[],
): Promise<T | undefined> {
    if (options.length <= 6) {
        const picked = await phoenix.ui.choose({
            title,
            options: options.map((option) => option.label),
        });
        return picked >= 0 ? options[picked]?.value : undefined;
    }

    // Phoenix's choose dialog does not scroll with long lists. A page does.
    return new Promise((resolve) => {
        let picker: Phoenix.PageHandle | undefined;
        const sections: Phoenix.PageSection[] = options.map((option) => ({
            type: "buttons" as const,
            buttons: [
                {
                    label: option.label,
                    onPress() {
                        picker?.close();
                        resolve(option.value);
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
                        picker?.close();
                        resolve(undefined);
                    },
                },
            ],
        });
        picker = phoenix.ui.openPage({ title, sections });
    });
}

async function remove(channelId: string, name: string) {
    if (settings.confirmDelete) {
        const confirmed = await phoenix.ui.choose({
            message: `Delete “${name}”? This cannot be undone.`,
            options: ["Delete", "Cancel"],
        });
        if (confirmed !== 0) return;
    }
    try {
        const response = await phoenix.discord.delete(`/channels/${channelId}`);
        if (!response.ok) {
            toast(`Discord refused to delete the channel (HTTP ${response.status}).`);
            return;
        }
        page?.close();
        page = undefined;
        current = undefined;
        toast("Channel deleted.");
    } catch (err) {
        warn("ChannelSettings", "could not delete the channel", err);
        toast("Couldn't delete this channel.");
    }
}

async function show(channelId: string) {
    if (!(await canEdit(channelId))) {
        toast("You need Manage Channels to edit this channel.");
        return;
    }
    const found = await loadChannel(channelId);
    if (!found) {
        toast("This channel is not in Phoenix's cache yet.");
        return;
    }
    const channel = found.channel as ChannelFields;
    const bundle = await loadGuildBundle(found.guildId);
    const category = channel.parent_id
        ? bundle?.channels.find((item) => item.id === channel.parent_id)
        : undefined;
    const name = channel.name || channel.id;
    const type = channel.type;
    const kind = KIND[type] ?? `Other (${type})`;
    const nsfw = channel.nsfw === true;

    const overview = [
        `Name: #${name}`,
        `Type: ${kind}`,
        `ID: ${channel.id}`,
        `Category: ${category?.name || "None"}`,
        `Position: ${channel.position ?? 0}`,
        ...(canHaveSlowmode(type) ? [`Topic: ${truncate(channel.topic || "None", 300)}`] : []),
        ...(isVoice(type) ? [`Connected: ${limitLabel(channel.user_limit)}`] : []),
    ].join("\n");

    const controls: Phoenix.PageButton[] = [];
    if (canHaveSlowmode(type)) {
        controls.push({
            label: `Slowmode: ${slowmodeLabel(channel.rate_limit_per_user)}`,
            onPress() {
                void (async () => {
                    const value = await pick(
                        `Slowmode · #${name}`,
                        SLOWMODES.map((seconds) => ({ label: slowmodeLabel(seconds), value: seconds })),
                    );
                    if (value !== undefined) await apply(channel.id, { rate_limit_per_user: value });
                })();
            },
        });
    }
    if (canHaveNsfw(type)) {
        controls.push({
            label: `Age-restricted: ${nsfw ? "On" : "Off"}`,
            onPress() {
                void apply(channel.id, { nsfw: !nsfw });
            },
        });
    }
    if (isVoice(type)) {
        controls.push({
            label: `Bitrate: ${bitrateLabel(channel.bitrate)}`,
            onPress() {
                void (async () => {
                    const value = await pick(
                        `Bitrate · #${name}`,
                        BITRATES.map((kbps) => ({ label: `${kbps} kbps`, value: kbps * 1000 })),
                    );
                    if (value !== undefined) await apply(channel.id, { bitrate: value });
                })();
            },
        });
        controls.push({
            label: `User limit: ${limitLabel(channel.user_limit)}`,
            onPress() {
                void (async () => {
                    const value = await pick(
                        `User limit · #${name}`,
                        LIMITS.map((limit) => ({ label: limitLabel(limit), value: limit })),
                    );
                    if (value !== undefined) await apply(channel.id, { user_limit: value });
                })();
            },
        });
        controls.push({
            label: `Video quality: ${qualityLabel(channel.video_quality_mode)}`,
            onPress() {
                void (async () => {
                    const value = await pick(
                        `Video quality · #${name}`,
                        [
                            { label: "Automatic", value: 1 },
                            { label: "720p", value: 2 },
                        ],
                    );
                    if (value !== undefined) await apply(channel.id, { video_quality_mode: value });
                })();
            },
        });
    }

    const commands = [
        `/channelsettings name ${name}`,
        "/channelsettings topic Rules and updates",
        "/channelsettings nsfw on",
        "/channelsettings slowmode 30",
        "/channelsettings limit 10",
        "/channelsettings bitrate 128",
    ].join("\n");

    const sections: Phoenix.PageSection[] = [
        {
            type: "buttons",
            buttons: [
                {
                    label: "Refresh",
                    onPress() {
                        void show(channel.id);
                    },
                },
                {
                    label: "Copy settings",
                    icon: "message.actions.copy_text",
                    onPress() {
                        phoenix.ui.copy(`${overview}\n\n${controls.map((button) => button.label).join("\n")}`);
                        toast("Copied channel settings");
                    },
                },
            ],
        },
        { type: "text", title: "Overview", text: overview },
    ];
    if (controls.length) {
        sections.push({ type: "text", title: "Settings", text: "Tap a setting to change it." });
        for (const button of controls) {
            sections.push({ type: "buttons", buttons: [button] });
        }
    }
    sections.push({
        type: "code",
        title: "Rename or edit the topic",
        text: commands,
        monospace: true,
    });
    sections.push({
        type: "buttons",
        buttons: [
            {
                label: "Delete channel",
                danger: true,
                onPress() {
                    void remove(channel.id, name);
                },
            },
        ],
    });

    current = channel.id;
    page?.close();
    page = phoenix.ui.openPage({ title: `Channel settings · #${name}`, sections });
}

async function command(args: string, ctx: Phoenix.UiContext) {
    const channelId = ctx.channelId;
    if (!channelId) {
        toast("Open a channel first.");
        return;
    }
    const text = args.trim();
    if (!text || text.toLowerCase() === "help") {
        await show(channelId);
        return;
    }
    const [key, ...rest] = text.split(/\s+/);
    const value = rest.join(" ").trim();
    switch ((key ?? "").toLowerCase()) {
        case "name":
            if (!value) {
                toast("Usage: /channelsettings name <new name>");
                return;
            }
            await apply(channelId, { name: value });
            return;
        case "topic":
            if (!value) {
                toast("Usage: /channelsettings topic <text> (use - to clear)");
                return;
            }
            await apply(channelId, { topic: value === "-" ? null : value });
            return;
        case "nsfw":
            if (!/^(on|off)$/i.test(value)) {
                toast("Usage: /channelsettings nsfw on|off");
                return;
            }
            await apply(channelId, { nsfw: value.toLowerCase() === "on" });
            return;
        case "slowmode": {
            const seconds = Number(value);
            if (!Number.isFinite(seconds) || seconds < 0) {
                toast("Usage: /channelsettings slowmode <seconds>");
                return;
            }
            await apply(channelId, { rate_limit_per_user: Math.min(21_600, Math.floor(seconds)) });
            return;
        }
        case "limit": {
            const limit = Number(value);
            if (!Number.isFinite(limit) || limit < 0) {
                toast("Usage: /channelsettings limit <0-99>");
                return;
            }
            await apply(channelId, { user_limit: Math.min(99, Math.floor(limit)) });
            return;
        }
        case "bitrate": {
            const kbps = Number(value);
            if (!Number.isFinite(kbps) || kbps < 8) {
                toast("Usage: /channelsettings bitrate <kbps>");
                return;
            }
            await apply(channelId, { bitrate: Math.min(384, Math.floor(kbps)) * 1000 });
            return;
        }
        case "delete": {
            const found = await loadChannel(channelId);
            if (found) await remove(channelId, found.channel.name || channelId);
            return;
        }
        default:
            toast("Usage: /channelsettings name|topic|nsfw|slowmode|limit|bitrate|delete");
    }
}

const menu = phoenix.ui.addMenuAction?.({
    target: "channel",
    label: "Channel settings",
    icon: "res://ic_mana_settings_circle",
    visible(ctx) {
        return !!ctx.channelId;
    },
    onPress(ctx) {
        if (!ctx.channelId) return;
        show(ctx.channelId).catch((err) => {
            warn("ChannelSettings", "could not open settings", err);
            toast("Couldn't open this channel's settings.");
        });
    },
});

let registered: Phoenix.Remover | undefined;
try {
    registered = phoenix.commands.register({
        name: "channelsettings",
        description: "Edit the current channel's name, topic, slowmode, NSFW, bitrate, or user limit",
        icon: "res://ic_mana_settings_circle",
        execute(args, ctx) {
            void command(args, ctx).catch((err) => {
                warn("ChannelSettings", "command failed", err);
                toast("Couldn't update this channel.");
            });
        },
    });
} catch (err) {
    warn("ChannelSettings", "commands are not available on this build", err);
}

phoenix.onUnload(() => {
    page?.close();
    page = undefined;
    current = undefined;
    menu?.();
    registered?.();
});
