/*
 * Phoenix/Sunbird port. See NOTICE for upstream copyright and licenses.
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { loadUser } from "../../lib/cache";
import { toast, warn, withTimeout } from "../../lib/util";

const API_ROOT = "https://usrbg.is-hardly.online/usrbg/v2";
const GET_BANNER = "https://github.com/AutumnVN/usrbg#how-to-request-your-own-usrbg-banner";
const CACHE_TTL = 6 * 60 * 60_000;

const settings = phoenix.settings.define({
    showProfileTab: {
        type: "switch",
        title: "USRBG action on messages",
        description: "Add a USRBG banner action to message menus (a profile tab on mobile)",
        default: true,
        onChange: () => refreshRegistrations(),
    },
    showMenuAction: {
        type: "switch",
        title: "USRBG user menu",
        description: "Add “USRBG banner” to user context menus on desktop",
        default: true,
        onChange: () => refreshRegistrations(),
    },
    clearCache: {
        type: "button",
        title: "Clear banner cache",
        onPress: () => {
            checked.clear();
            toast("USRBG banner cache cleared.");
        },
    },
});

interface Checked {
    exists: boolean;
    at: number;
}

const checked = new Map<string, Checked>();
const pending = new Map<string, Promise<boolean>>();

let tab: Phoenix.Remover | undefined;
let menu: Phoenix.Remover | undefined;

const bannerUrl = (userId: string) => `${API_ROOT}/${userId}`;

function avatarUrl(userId: string, avatar: string | null | undefined): string {
    if (avatar) return `https://cdn.discordapp.com/avatars/${userId}/${avatar}.png?size=128`;
    let index = 0;
    try {
        index = Number(BigInt(userId) >> 22n) % 6;
    } catch {
        // Keep the default avatar.
    }
    return `https://cdn.discordapp.com/embed/avatars/${index}.png`;
}

async function check(userId: string): Promise<boolean> {
    const cached = checked.get(userId);
    if (cached && Date.now() - cached.at < CACHE_TTL) return cached.exists;
    const inFlight = pending.get(userId);
    if (inFlight) return inFlight;

    const load = (async () => {
        try {
            const response = await withTimeout(
                phoenix.fetch(bannerUrl(userId), { method: "HEAD" }),
                8_000,
                undefined,
            );
            if (!response) return false;
            // A HEAD reply has no body; only the status says whether the
            // object exists. Cache misses too, because the database is stable.
            const exists = response.status >= 200 && response.status < 300;
            checked.set(userId, { exists, at: Date.now() });
            return exists;
        } catch (err) {
            warn("USRBG", `could not check ${userId}`, err);
            return false;
        } finally {
            pending.delete(userId);
        }
    })();
    pending.set(userId, load);
    return load;
}

async function getBanner(userId: string): Promise<string | null> {
    return (await check(userId)) ? bannerUrl(userId) : null;
}

function copyBanner(url: string) {
    phoenix.ui.copy(url);
    toast("USRBG banner link copied.");
}

function openBanner(url: string) {
    if (phoenix.ui.openUrl) {
        try {
            phoenix.ui.openUrl(url);
            return;
        } catch {
            // Fall through to the clipboard on builds without a browser hook.
        }
    }
    copyBanner(url);
}

function previewBanner(url: string, name: string) {
    phoenix.ui.notify({
        title: "USRBG banner",
        body: name,
        image: url,
        imageShape: "square",
        durationMs: 10_000,
        onPress: () => openBanner(url),
    });
}

async function bannerFor(userId: string, action: "open" | "copy" | "preview") {
    const url = await getBanner(userId);
    if (!url) {
        toast("This user has no USRBG banner.");
        return;
    }
    if (action === "copy") {
        copyBanner(url);
        return;
    }
    if (action === "preview") {
        const user = await loadUser(userId).catch(() => undefined);
        previewBanner(url, user?.global_name || user?.username || `user ${userId}`);
        return;
    }
    openBanner(url);
}

async function renderTab(ctx: Phoenix.ProfileContext): Promise<Phoenix.ProfileBlock[]> {
    const userId = ctx.userId;
    if (!userId) {
        return [{ type: "text", text: "No user is attached to this profile." }];
    }
    const [user, banner] = await Promise.all([loadUser(userId), getBanner(userId)]);
    const name = user?.global_name || user?.username || `user ${userId}`;
    if (!banner) {
        return [
            {
                type: "text",
                title: "USRBG",
                text: `${name} does not have a banner in the USRBG database.`,
            },
            {
                type: "buttons",
                buttons: [
                    {
                        label: "Get your own banner",
                        onPress: () => openBanner(GET_BANNER),
                    },
                ],
            },
        ];
    }
    return [
        {
            type: "entry",
            avatar: avatarUrl(userId, user?.avatar),
            title: name,
            subtitle: "USRBG banner",
            text: "This banner comes from the community USRBG database, not from Discord. Phoenix does not expose a hook for replacing the native profile banner, so open or preview it here.",
            images: [banner],
            actions: [
                { label: "Preview", onPress: () => previewBanner(banner, name) },
                { label: "Open", onPress: () => openBanner(banner) },
                { label: "Copy link", onPress: () => copyBanner(banner) },
            ],
        },
        {
            type: "buttons",
            buttons: [{ label: "Get your own banner", onPress: () => openBanner(GET_BANNER) }],
        },
    ];
}

function registerTab() {
    tab?.();
    tab = undefined;
    if (!settings.showProfileTab || !phoenix.ui.addProfileTab) return;
    tab = phoenix.ui.addProfileTab({
        title: "USRBG banner",
        priority: 20,
        render: renderTab,
    });
}

function registerMenu() {
    menu?.();
    menu = undefined;
    if (!settings.showMenuAction || !phoenix.ui.addMenuAction) return;
    menu = phoenix.ui.addMenuAction({
        target: "user",
        label: "USRBG banner",
        icon: "res://ic_mana_browser_link",
        visible(ctx) {
            return !!ctx.userId;
        },
        children: [
            {
                label: "Preview banner",
                icon: "res://ic_mana_chat_eye",
                onPress(ctx) {
                    if (ctx.userId) void bannerFor(ctx.userId, "preview");
                },
            },
            {
                label: "Open banner",
                icon: "res://ic_mana_browser_link",
                onPress(ctx) {
                    if (ctx.userId) void bannerFor(ctx.userId, "open");
                },
            },
            {
                label: "Copy banner link",
                icon: "res://ic_mana_browser_link",
                onPress(ctx) {
                    if (ctx.userId) void bannerFor(ctx.userId, "copy");
                },
            },
            {
                label: "Get your own banner",
                icon: "res://ic_mana_browser_link",
                onPress() {
                    openBanner(GET_BANNER);
                },
            },
        ],
    });
}

function refreshRegistrations() {
    registerTab();
    registerMenu();
}

phoenix.onUnload(() => {
    tab?.();
    menu?.();
    tab = undefined;
    menu = undefined;
});

refreshRegistrations();
