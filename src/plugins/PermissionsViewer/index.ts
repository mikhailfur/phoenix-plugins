/*
 * Phoenix/Sunbird port. See NOTICE for upstream copyright and licenses.
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { loadMessageAuthor, memberName } from "../../lib/cache";
import {
    EVERYONE,
    GROUPS,
    NAMES,
    has,
    known,
    loadPermissions,
    type Granted,
} from "../../lib/permissions";
import { toast, warn } from "../../lib/util";

const grouped = (prefix: string, granted: Granted): Phoenix.PageSection[] => {
    const sections: Phoenix.PageSection[] = [];
    for (const [group, permissions] of GROUPS) {
        const lines = permissions
            .filter(([bit]) => has(granted.value, bit))
            .map(([bit, name]) => {
                const source = granted.source.get(bit);
                return source && source !== EVERYONE ? `${name} (${source})` : name;
            });
        if (lines.length) {
            sections.push({
                type: "text",
                title: `${prefix} · ${group} (${lines.length})`,
                text: lines.join("\n"),
            });
        }
    }
    return sections.length ? sections : [{ type: "text", title: prefix, text: "No permissions" }];
};

async function show(
    channelId: string,
    user: { id: string; username?: string; global_name?: string | null },
    own = false,
) {
    const found = await loadPermissions(channelId, user.id);
    if (typeof found === "string") {
        phoenix.ui.openPage({
            title: "Permissions",
            sections: [
                { type: "text", text: found },
                { type: "buttons", buttons: [{ label: "Copy user ID", onPress: () => copy(user.id) }] },
            ],
        });
        return;
    }

    const name = memberName(found.member, {
        id: user.id,
        username: user.username ?? user.id,
        global_name: user.global_name,
    });
    const channelName = `#${found.channel?.name ?? "channel"}`;
    const title = own ? `Your permissions · ${channelName}` : `Permissions · ${name}`;
    const here = `In ${channelName}`;
    const { permissions } = found;
    const { roles, all, server } = permissions;

    const sections: Phoenix.PageSection[] = [
        {
            type: "text",
            title: `Roles (${roles.length + 1})`,
            text: [...roles.map((role) => role.name), EVERYONE].join(" · "),
        },
    ];
    if (all) {
        sections.push({ type: "text", title: "Permissions", text: `${all}, has every permission` });
    } else {
        sections.push(...grouped("Server", server));
        if (permissions.channel) {
            sections.push(...grouped(here, permissions.channel));
            const denied = [...permissions.channel.denied].filter(([bit]) => NAMES.has(bit));
            if (denied.length) {
                sections.push({
                    type: "text",
                    title: `Denied in ${channelName} (${denied.length})`,
                    text: denied.map(([bit, why]) => `${NAMES.get(bit)} (${why})`).join("\n"),
                });
            }
        }
        if (permissions.timedOut) {
            sections.push({
                type: "text",
                text: "Timed out, so only View Channels and Read Message History apply.",
            });
        }
    }

    const copyText = sections
        .map((section) => (section.type === "text" ? [section.title, section.text].filter(Boolean).join("\n") : ""))
        .filter(Boolean)
        .join("\n\n");
    sections.unshift({
        type: "buttons",
        buttons: [
            {
                label: "Copy",
                icon: "message.actions.copy_text",
                onPress() {
                    copy(`${title}\n\n${copyText}`);
                    toast("Copied permissions");
                },
            },
            {
                label: "Copy user ID",
                onPress: () => copy(user.id),
            },
        ],
    });
    phoenix.ui.openPage({ title, sections });
}

function copy(text: string) {
    phoenix.ui.copy(text);
}

async function fromMessage(ctx: Phoenix.MessageContext) {
    const author =
        ctx.message?.author ??
        (await loadMessageAuthor(ctx.messageId));
    if (!ctx.channelId || !author) {
        toast("This message is not cached");
        return;
    }
    await show(ctx.channelId, author);
}

async function fromMenu(ctx: Phoenix.MenuContext) {
    if (!ctx.userId) return;
    if (!ctx.channelId) {
        toast("Open a server channel first.");
        return;
    }
    await show(ctx.channelId, { id: ctx.userId });
}

async function fromChannel(ctx: Phoenix.MenuContext) {
    if (!ctx.channelId) return;
    let userId = ctx.currentUserId ?? undefined;
    if (!userId) {
        const user = await phoenix.discord.me().catch(() => null);
        userId = user?.id;
    }
    if (!userId) {
        toast("Your account is not ready yet.");
        return;
    }
    await show(ctx.channelId, { id: userId }, true);
}

const messageAction = phoenix.ui.addMessageAction({
    label: "View Permissions",
    icon: "res://ic_mana_paper_lock",
    onPress(ctx) {
        fromMessage(ctx).catch((err) => {
            warn("PermissionsViewer", "message action failed", err);
            toast("Couldn't read permissions from the cache");
        });
    },
});

const profileSection = phoenix.ui.addProfileSection({
    title: "Permissions",
    priority: 10,
    async render({ userId, channelId }) {
        if (!userId || !channelId) return null;
        const found = await loadPermissions(channelId, userId);
        if (typeof found === "string") return null;
        const { roles, all, server } = found.permissions;
        const names = roles.map((role) => role.name);
        const shown = names.slice(0, 3).join(" · ") || EVERYONE;
        const more = names.length > 3 ? ` · +${names.length - 3}` : "";
        return `${shown}${more} · ${all ?? `${known(server.value).length} permissions`}`;
    },
});

const menuAction = phoenix.ui.addMenuAction?.({
    target: "user",
    label: "View Permissions",
    icon: "res://ic_mana_paper_lock",
    visible(ctx) {
        return !!ctx.userId && !!ctx.channelId;
    },
    onPress(ctx) {
        fromMenu(ctx).catch((err) => {
            warn("PermissionsViewer", "user menu failed", err);
            toast("Couldn't read permissions from the cache");
        });
    },
});

const channelAction = phoenix.ui.addMenuAction?.({
    target: "channel",
    label: "View Permissions",
    icon: "res://ic_mana_paper_lock",
    visible(ctx) {
        return !!ctx.channelId;
    },
    onPress(ctx) {
        fromChannel(ctx).catch((err) => {
            warn("PermissionsViewer", "channel menu failed", err);
            toast("Couldn't read permissions from the cache");
        });
    },
});

phoenix.onUnload(() => {
    messageAction();
    profileSection();
    menuAction?.();
    channelAction?.();
});
