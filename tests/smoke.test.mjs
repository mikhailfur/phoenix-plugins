import assert from "node:assert/strict";
import test from "node:test";
import { createPhoenix, flush, loadBundle } from "./harness.mjs";

const bundles = [
    "CallTimer.js",
    "ChannelSettings.js",
    "FakeDeafen.js",
    "MessageLogger.js",
    "MoveAllVoice.js",
    "PermissionsViewer.js",
    "ServerInfo.js",
    "ShowHiddenThings.js",
    "USRBG.js",
];

for (const name of bundles) {
    test(`${name} loads and registers something`, async () => {
        const code = await loadBundle(name);
        assert.match(code, /^\/\/ @description /m);
        assert.match(code, /^\/\/ @version /m);
        assert.match(code, /^\/\/ @author /m);

        const env = createPhoenix();
        await env.run(code, name);
        await flush();

        assert.equal(env.unloads.length, 1, "each plugin should register one unload handler");
        const count =
            env.ui.accessories.length +
            env.ui.actions.length +
            env.ui.menuActions.length +
            env.ui.profileSections.length +
            env.ui.profileTabs.length +
            env.ui.headerButtons.length +
            env.ui.panels.length +
            env.commands.filter((item) => item.registered).length;
        assert.ok(count > 0, "plugin registered no UI or commands");
        assert.equal(
            env.logs.filter(([level]) => level === "error").length,
            0,
            `errors during load: ${JSON.stringify(env.logs.filter(([level]) => level === "error"))}`,
        );

        for (const unload of env.unloads) unload();
        await flush(2);
    });
}
