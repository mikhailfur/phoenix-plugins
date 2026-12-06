import assert from "node:assert/strict";
import test from "node:test";
import { createPhoenix, flush, loadBundle } from "./harness.mjs";

const ME = "1029691592845578270";
const GUILD = "193803718657966080";
const CHANNEL = "1094562045313167401";
const TARGET = "1094562045313167402";
const TEXT = "1094562045313167403";
const FRIEND = "187195131244445705";
const BLOCKED = "193773361573265408";
const OWNER = "396886444070797312";
const ROLE = "683181150700961796";
const pad = (id) => String(id).padStart(20, "0");

const baseRole = {
    id: ROLE,
    name: "Member",
    color: 0,
    position: 1,
    permissions: String((1n << 10n) | (1n << 20n) | (1n << 24n)),
};

const guild = {
    properties: {
        id: GUILD,
        name: "Test Server",
        owner_id: OWNER,
        description: "A server used by the test suite",
        preferred_locale: "en-US",
        verification_level: 2,
        premium_tier: 1,
        premium_subscription_count: 7,
        vanity_url_code: "test-server",
        features: ["COMMUNITY", "INVITES_DISABLED"],
    },
    roles: [
        { id: GUILD, name: "@everyone", color: 0, position: 0, permissions: "0" },
        baseRole,
    ],
    emojis: [{ id: "1", name: "party", animated: false }],
    stickers: [{ id: "2", name: "wave" }],
};

const channelValues = [
    { k: `${pad(GUILD)}:${pad(CHANNEL)}`, v: JSON.stringify({ id: CHANNEL, type: 2, name: "Lobby", position: 0 }) },
    { k: `${pad(GUILD)}:${pad(TARGET)}`, v: JSON.stringify({ id: TARGET, type: 2, name: "AFK", position: 1 }) },
    { k: `${pad(GUILD)}:${pad(TEXT)}`, v: JSON.stringify({ id: TEXT, type: 0, name: "general", position: 2 }) },
];
const channels = channelValues.map((row) => {
    const value = JSON.parse(row.v);
    return { ...row, type: value.type, name: value.name };
});

const member = JSON.stringify({
    user: null,
    user_id: ME,
    nick: "Tester",
    roles: [ROLE],
    joined_at: "2022-10-14T02:16:23.804000+00:00",
    communication_disabled_until: null,
});

function sqlHandler(query, args) {
    const q = String(query).replace(/\s+/g, " ");
    if (q.includes("FROM channels") && q.includes("LIMIT 1")) {
        const id = String(args[0] ?? "").replace("%:", "").replace(/^0+/, "");
        const row = channels.find((item) => item.k.endsWith(`:${pad(id)}`));
        return row ? [row] : [];
    }
    if (q.includes("FROM channels")) return channels;
    if (q.includes("FROM guilds") && q.includes("$.properties.features")) {
        return [{ k: pad(GUILD), features: JSON.stringify(["INVITES_DISABLED"]) }];
    }
    if (q.includes("FROM guilds")) return [{ v: JSON.stringify(guild) }];
    if (q.includes("FROM members") && q.includes("count(*)")) return [{ n: 2 }];
    if (q.includes("FROM members") && q.includes("SELECT k")) {
        return [
            { k: `${pad(GUILD)}:${pad(ME)}` },
            { k: `${pad(GUILD)}:${pad(FRIEND)}` },
            { k: `${pad(GUILD)}:${pad(BLOCKED)}` },
        ];
    }
    if (q.includes("FROM members")) {
        const key = String(args[0] ?? "");
        const userId = key.split(":")[1]?.replace(/^0+/, "") || ME;
        const nick = userId === FRIEND ? "Friend" : userId === BLOCKED ? "Blocked" : "Tester";
        return [{ v: JSON.stringify({ ...JSON.parse(member), user_id: userId, nick }) }];
    }
    if (q.includes("FROM channel_overwrites")) return [];
    if (q.includes("FROM users") && q.includes(" k IN ")) {
        const ids = [OWNER, FRIEND, BLOCKED, ME];
        return ids.map((id) => ({
            k: pad(id),
            v: JSON.stringify({
                id,
                username: `user${id.slice(-3)}`,
                global_name: id === FRIEND ? "Friend" : id === BLOCKED ? "Blocked" : `User ${id.slice(-3)}`,
            }),
        }));
    }
    if (q.includes("FROM users") && q.includes("$.bot") && q.includes("= 1")) return [];
    if (q.includes("FROM users")) {
        const id = String(args[0] ?? "").replace(/^0+/, "");
        return [
            {
                v: JSON.stringify({
                    id,
                    username: `user${id.slice(-3)}`,
                    global_name: `User ${id.slice(-3)}`,
                }),
            },
        ];
    }
    if (q.includes("FROM relationships")) {
        return [
            { v: JSON.stringify({ id: FRIEND, user_id: FRIEND, type: 1 }) },
            { v: JSON.stringify({ id: BLOCKED, user_id: BLOCKED, type: 2 }) },
        ];
    }
    if (q.includes("FROM messages")) return [];
    return [];
}

test("USRBG renders a profile tab for a banner and copies the link", async () => {
    const code = await loadBundle("USRBG.js");
    const env = createPhoenix({
        // The timeout race would otherwise win immediately in the mock.
        sleep: () => new Promise(() => {}),
        fetch: () => ({ status: 200, ok: true, text: () => "", json: () => ({}) }),
    });
    await env.run(code);

    assert.equal(env.ui.profileTabs.length, 1);
    const blocks = await env.ui.profileTabs[0].render({ userId: "1424253741661552733", channelId: CHANNEL });
    const entry = blocks.find((block) => block.type === "entry");
    assert.ok(entry, "expected an entry block");
    assert.equal(entry.images.length, 1);
    assert.equal(entry.images[0], "https://usrbg.is-hardly.online/usrbg/v2/1424253741661552733");
    entry.actions.find((action) => action.label === "Copy link").onPress();
    assert.equal(env.copies.at(-1), "https://usrbg.is-hardly.online/usrbg/v2/1424253741661552733");
    entry.actions.find((action) => action.label === "Preview").onPress();
    assert.equal(env.notifications.at(-1).image, entry.images[0]);

    const menu = env.ui.menuActions.find((item) => item.label === "USRBG banner");
    assert.ok(menu);
    assert.equal(menu.visible({ userId: "1424253741661552733" }), true);
    const copy = menu.children.find((item) => item.label === "Copy banner link");
    copy.onPress({ userId: "1424253741661552733" });
    await flush();
    assert.equal(env.copies.at(-1), "https://usrbg.is-hardly.online/usrbg/v2/1424253741661552733");
});

test("MessageLogger keeps edits and deleted messages", async () => {
    const code = await loadBundle("MessageLogger.js");
    const env = createPhoenix();
    await env.run(code);

    const message = {
        id: "1579005777572532315",
        channel_id: CHANNEL,
        guild_id: GUILD,
        author: { id: "708616355024207884", username: "Akemi", global_name: null, bot: false },
        content: "original",
        flags: 0,
        attachments: [{ id: "a1", filename: "cat.png" }],
        embeds: [],
        mentions: [],
        mention_roles: [],
        timestamp: new Date().toISOString(),
        edited_timestamp: null,
        tts: false,
        mention_everyone: false,
        pinned: false,
        type: 0,
        components: [],
    };
    env.fireHook("messageCreate", message);
    env.fireHook("messageUpdate", {
        ...message,
        content: "edited",
        edited_timestamp: new Date().toISOString(),
        attachments: [],
    });

    const history = env.ui.accessories[0];
    const historyText = await history.render({ messageId: message.id, currentUserId: ME });
    assert.match(String(historyText), /original/);
    assert.match(String(historyText), /cat\.png/);

    const dropped = env.fireHook("messageDelete", { id: message.id, channel_id: CHANNEL, guild_id: GUILD });
    assert.equal(dropped, false, "delete should be hidden");
    const deleted = await env.ui.accessories[1].render({ messageId: message.id });
    assert.match(String(deleted.text), /^Deleted/);
    assert.equal(deleted.color, 0xfff23f43);
    const saved = env.storage.map.get(`history:${ME}`);
    assert.ok(Array.isArray(saved), "deleted history should be saved by default");
    assert.equal(saved[0].deletedAt > 0, true);
    assert.equal(saved[0].message.id, message.id);
});

test("PermissionsViewer opens a permission page from a message", async () => {
    const code = await loadBundle("PermissionsViewer.js");
    const env = createPhoenix({ sql: sqlHandler, me: { id: ME, username: "tester" } });
    await env.run(code);

    env.ui.actions[0].onPress({
        channelId: CHANNEL,
        messageId: "1",
        message: { author: { id: FRIEND, username: "friend", global_name: "Friend" } },
    });
    await flush(20);

    assert.equal(env.pages.length, 1);
    assert.match(env.pages[0].title, /Permissions · Friend/);
    const text = env.pages[0].sections.map((section) => section.text ?? "").join("\n");
    assert.match(text, /View Channels/);
    assert.match(text, /Member/);
});

test("PermissionsViewer opens your permissions from a channel menu", async () => {
    const code = await loadBundle("PermissionsViewer.js");
    const env = createPhoenix({ sql: sqlHandler, me: { id: ME, username: "tester" } });
    await env.run(code);

    const menu = env.ui.menuActions.find(
        (item) => item.target === "channel" && item.label === "View Permissions",
    );
    assert.ok(menu, "channel menu should have View Permissions");
    assert.equal(menu.visible({ target: "channel", id: CHANNEL, channelId: CHANNEL }), true);
    menu.onPress({ target: "channel", id: CHANNEL, channelId: CHANNEL, currentUserId: ME });
    await flush(30);

    assert.equal(env.pages.length, 1);
    assert.match(env.pages[0].title, /permissions/i);
    const text = env.pages[0].sections
        .map((section) => `${section.title ?? ""}\n${section.text ?? ""}`)
        .join("\n");
    assert.match(text, /View Channels/);
    assert.match(text, /In #Lobby/);
});

test("ChannelSettings edits voice settings from the channel menu", async () => {
    const code = await loadBundle("ChannelSettings.js");
    const env = createPhoenix({
        sql: sqlHandler,
        me: { id: OWNER, username: "owner" },
        chooseQueue: [0],
        patch: () => ({ status: 200, ok: true, json: () => ({}) }),
    });
    await env.run(code);

    const menu = env.ui.menuActions.find((item) => item.label === "Channel settings");
    assert.ok(menu);
    assert.equal(menu.visible({ channelId: CHANNEL }), true);
    menu.onPress({ channelId: CHANNEL, guildId: GUILD, currentUserId: OWNER });
    await flush(30);

    assert.equal(env.pages.length, 1);
    assert.match(env.pages[0].title, /Channel settings · #Lobby/);
    const buttons = env.pages[0].sections.flatMap((section) => section.buttons ?? []);
    const labels = buttons.map((button) => button.label);
    assert.ok(labels.includes("Bitrate: 64 kbps"), labels.join(" | "));
    assert.ok(labels.includes("User limit: No limit"), labels.join(" | "));
    const quality = buttons.find((button) => button.label.startsWith("Video quality:"));
    quality.onPress();
    await flush(30);

    const patches = env.sent.filter((item) => item.method === "PATCH");
    assert.equal(patches.length, 1);
    assert.equal(patches[0].path, `/channels/${CHANNEL}`);
    assert.equal(patches[0].body.video_quality_mode, 1);
});

test("MoveAllVoice moves everyone through Discord's member endpoint", async () => {
    const code = await loadBundle("MoveAllVoice.js");
    const env = createPhoenix({
        sql: sqlHandler,
        me: { id: ME, username: "tester", bot: false },
        chooseQueue: [0],
        patch: () => ({ status: 200, ok: true, json: () => ({}) }),
    });
    await env.run(code);
    await flush(10);

    env.fire("ready", {
        user: { id: ME },
        session_id: "session",
        guilds: [
            {
                id: GUILD,
                voice_states: [
                    { user_id: ME, channel_id: CHANNEL, guild_id: GUILD, self_mute: false, self_deaf: false },
                    { user_id: FRIEND, channel_id: CHANNEL, guild_id: GUILD, self_mute: false, self_deaf: false },
                ],
            },
        ],
    });

    const menu = env.ui.menuActions.find((item) => item.label.startsWith("Move everyone"));
    assert.ok(menu);
    assert.equal(menu.visible({ channelId: CHANNEL, guildId: GUILD }), true);
    assert.equal(menu.visible({ channelId: TEXT, guildId: GUILD }), false);
    assert.ok(Array.isArray(menu.children));
    const labels = menu.relabel({ channelId: CHANNEL, guildId: GUILD }).map((item) => item.label);
    assert.ok(labels.includes("Lobby · current channel"), labels.join(" | "));
    assert.ok(labels.includes("AFK"), labels.join(" | "));
    const target = menu.children.find((item) => item.label === "AFK");
    assert.ok(target);
    target.onPress({ channelId: CHANNEL, guildId: GUILD, currentUserId: ME });
    await flush(30);

    const patches = env.sent.filter((item) => item.method === "PATCH");
    assert.equal(patches.length, 2);
    assert.deepEqual(
        patches.map((item) => item.body.channel_id),
        [TARGET, TARGET],
    );
    assert.ok(env.toasts.some((text) => /Moved 2 members/.test(text)), env.toasts.join(" | "));
});

test("FakeDeafen rewrites outgoing voice state and toggles back", async () => {
    const code = await loadBundle("FakeDeafen.js");
    const env = createPhoenix({
        me: { id: ME, username: "tester" },
        command(name) {
            if (name === "voice_state") {
                return { channel_id: CHANNEL, guild_id: GUILD, self_mute: false, self_deaf: false };
            }
            if (name === "set_self_mute_deaf") return {};
            return undefined;
        },
    });
    await env.run(code);
    await flush(10);

    assert.equal(env.ui.headerButtons.length, 1);
    env.ui.headerButtons[0].onPress();
    await flush(10);

    const updates = env.commands.filter((item) => item.name === "set_self_mute_deaf");
    assert.equal(updates.length, 2);
    assert.equal(updates[0].args.mute, true);
    assert.equal(updates[1].args.mute, false);
    assert.equal(updates[0].args.deaf, false);

    const rewritten = env.fireSend({
        guild_id: GUILD,
        channel_id: CHANNEL,
        self_mute: false,
        self_deaf: false,
    });
    assert.equal(rewritten.self_deaf, true);

    env.ui.headerButtons[0].onPress();
    await flush(10);
    const restored = env.fireSend({
        guild_id: GUILD,
        channel_id: CHANNEL,
        self_mute: false,
        self_deaf: false,
    });
    assert.equal(restored.self_deaf, false);
});

test("ServerInfo opens a page with roles, channels, and friends", async () => {
    const code = await loadBundle("ServerInfo.js");
    const env = createPhoenix({ sql: sqlHandler, me: { id: ME, username: "tester" } });
    await env.run(code);

    const menu = env.ui.menuActions.find((item) => item.label === "Server Info");
    assert.ok(menu);
    menu.onPress({ guildId: GUILD });
    await flush(30);

    assert.equal(env.pages.length, 1);
    assert.match(env.pages[0].title, /Test Server/);
    const text = env.pages[0].sections
        .map((section) => `${section.title ?? ""}\n${section.text ?? ""}`)
        .join("\n");
    assert.match(text, /Channels/);
    assert.match(text, /Voice: 2/);
    assert.match(text, /Roles/);
    assert.match(text, /Friend/);
});

test("ShowHiddenThings marks timeouts and paused invites", async () => {
    const code = await loadBundle("ShowHiddenThings.js");
    const env = createPhoenix({
        sql(query, args) {
            const q = String(query);
            if (q.includes("FROM members")) {
                return [
                    {
                        v: JSON.stringify({
                            ...JSON.parse(member),
                            communication_disabled_until: new Date(Date.now() + 3_600_000).toISOString(),
                        }),
                    },
                ];
            }
            return sqlHandler(query, args);
        },
    });
    await env.run(code);
    await flush(20);

    const timeout = await env.ui.accessories[0].render({
        messageId: "1",
        channelId: CHANNEL,
        message: { author: { id: FRIEND, username: "friend" } },
    });
    assert.match(timeout.text, /^Timed out/);

    const tooltip = env.ui.tooltips[0].render({ guildId: GUILD });
    assert.equal(tooltip.text, "Invites paused");
});
