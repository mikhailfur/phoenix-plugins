import { readFile } from "node:fs/promises";
import vm from "node:vm";

const EVENTS = [
    "ready",
    "readySupplemental",
    "messageCreate",
    "messageUpdate",
    "messageDelete",
    "messageDeleteBulk",
    "guildCreate",
    "guildEmojisUpdate",
    "guildUpdate",
    "voiceStateUpdate",
    "voiceServerUpdate",
    "channelCreate",
    "channelUpdate",
    "channelDelete",
];

export async function loadBundle(name) {
    return readFile(new URL(`../dist/${name}`, import.meta.url), "utf8");
}

export function createPhoenix(options = {}) {
    const logs = [];
    const toasts = [];
    const copies = [];
    const pages = [];
    const notifications = [];
    const openedUrls = [];
    const urls = [];
    const handlers = [];
    const hooks = [];
    const sends = [];
    const unloads = [];
    const commands = [];
    const sent = [];
    const dispatched = [];
    const enqueued = [];
    const ui = {
        headerButtons: [],
        accountButtons: [],
        accessories: [],
        actions: [],
        menuActions: [],
        profileSections: [],
        profileTabs: [],
        panels: [],
        tooltips: [],
        shortcuts: [],
        addHeaderButton(opts) {
            ui.headerButtons.push(opts);
            return remover(() => ui.headerButtons.splice(ui.headerButtons.indexOf(opts), 1));
        },
        addComposerButton(opts) {
            return remover(() => void opts);
        },
        addAccountButton(opts) {
            ui.accountButtons.push(opts);
            return remover(() => ui.accountButtons.splice(ui.accountButtons.indexOf(opts), 1));
        },
        addMessageAccessory(opts) {
            const entry = { ...opts, updates: [] };
            ui.accessories.push(entry);
            return remover(() => ui.accessories.splice(ui.accessories.indexOf(entry), 1), (id) =>
                entry.updates.push(id),
            );
        },
        addMemberDecoration(opts) {
            return remover(() => void opts);
        },
        addChannelDecoration(opts) {
            return remover(() => void opts);
        },
        addMessageHeaderDecoration(opts) {
            return remover(() => void opts);
        },
        addServerTooltip(opts) {
            const entry = { ...opts, updates: [] };
            ui.tooltips.push(entry);
            return remover(() => ui.tooltips.splice(ui.tooltips.indexOf(entry), 1), (id) =>
                entry.updates.push(id),
            );
        },
        addServerListButton(opts) {
            return remover(() => void opts);
        },
        addMessageAction(opts) {
            const entry = { ...opts };
            ui.actions.push(entry);
            return remover(() => ui.actions.splice(ui.actions.indexOf(entry), 1));
        },
        addMenuAction(opts) {
            const entry = { ...opts };
            ui.menuActions.push(entry);
            return remover(() => ui.menuActions.splice(ui.menuActions.indexOf(entry), 1));
        },
        addProfileSection(opts) {
            const entry = { ...opts };
            ui.profileSections.push(entry);
            return remover(() => ui.profileSections.splice(ui.profileSections.indexOf(entry), 1));
        },
        addProfileTab(opts) {
            const entry = { ...opts };
            ui.profileTabs.push(entry);
            return remover(() => ui.profileTabs.splice(ui.profileTabs.indexOf(entry), 1));
        },
        addUserPanel(panel) {
            const entry = { panel, updates: [] };
            ui.panels.push(entry);
            const remove = remover(() => ui.panels.splice(ui.panels.indexOf(entry), 1));
            remove.update = (next) => entry.updates.push(next);
            return remove;
        },
        addShortcut(opts) {
            ui.shortcuts.push(opts);
            return remover(() => ui.shortcuts.splice(ui.shortcuts.indexOf(opts), 1));
        },
        async choose(opts) {
            options.chooseCalls?.push(opts);
            return options.chooseQueue?.length ? options.chooseQueue.shift() : 0;
        },
        async showSheet() {
            return 0;
        },
        openPage(opts) {
            pages.push(opts);
            return { close() {} };
        },
        toast(text) {
            toasts.push(text);
        },
        copy(text) {
            copies.push(text);
        },
        notify(opts) {
            notifications.push(opts);
            return () => {};
        },
        openUrl(url) {
            openedUrls.push(url);
        },
        async hide() {
            return () => {};
        },
        patchProps() {
            return () => {};
        },
        onNode() {
            return () => {};
        },
        find() {
            return [];
        },
        node() {
            return null;
        },
        root() {
            return null;
        },
        mount() {
            return () => {};
        },
        update() {},
        dispatch() {
            return true;
        },
        addShortcut: undefined,
    };
    // Restore addShortcut after the object literal keeps an explicit undefined
    // above only to make the method list visible.
    ui.addShortcut = (opts) => {
        ui.shortcuts.push(opts);
        return remover(() => ui.shortcuts.splice(ui.shortcuts.indexOf(opts), 1));
    };

    function remover(fn, update) {
        const out = () => fn();
        if (update) out.update = update;
        return out;
    }

    const settingsValues = {};
    const settings = {
        define(schema) {
            for (const [key, spec] of Object.entries(schema)) {
                if (!(key in settingsValues) && "default" in spec) settingsValues[key] = spec.default;
            }
            return new Proxy(
                {},
                {
                    get(_target, key) {
                        if (typeof key !== "string") return undefined;
                        return settingsValues[key];
                    },
                },
            );
        },
        values: settingsValues,
        onChange(key, value) {
            settingsValues[key] = value;
            // The real runtime calls the schema's onChange; tests that need it
            // can call it through this helper.
            const schema = options.schemas?.[key];
            schema?.onChange?.(value);
        },
    };

    const storageMap = new Map();
    const storage = {
        get(key) {
            return storageMap.get(key);
        },
        set(key, value) {
            storageMap.set(key, JSON.parse(JSON.stringify(value)));
        },
        delete(key) {
            storageMap.delete(key);
        },
        keys() {
            return [...storageMap.keys()];
        },
        map: storageMap,
    };

    const gateway = {};
    for (const name of EVENTS) gateway[name] = { __event: name };
    gateway.onSend = (op, handler) => {
        sends.push({ op, handler });
        return remover(() => sends.splice(sends.indexOf(handler), 1));
    };

    const me = options.me ?? {
        id: "1029691592845578270",
        username: "tester",
        global_name: "Tester",
        bot: false,
    };

    const discord = {
        me: async () => me,
        command: async (name, args) => {
            commands.push({ name, args });
            const handler = options.command?.(name, args);
            if (handler === undefined) throw new Error(`unknown command ${name}`);
            return handler;
        },
        onResponse: (filter, handler) => {
            urls.push({ filter, handler });
            return remover(() => urls.splice(urls.indexOf(handler), 1));
        },
        onRequest: () => () => {},
        patch: async (path, body) => {
            sent.push({ method: "PATCH", path, body });
            return options.patch?.(path, body) ?? { status: 200, ok: true, json: () => ({}) };
        },
        get: async (path) => {
            sent.push({ method: "GET", path });
            return options.get?.(path) ?? { status: 200, ok: true, json: () => ({}) };
        },
        post: async (path, body) => {
            sent.push({ method: "POST", path, body });
            return options.post?.(path, body) ?? { status: 200, ok: true, json: () => ({}) };
        },
        put: async (path, body) => {
            sent.push({ method: "PUT", path, body });
            return { status: 200, ok: true, json: () => ({}) };
        },
        delete: async (path) => {
            sent.push({ method: "DELETE", path });
            return { status: 200, ok: true, json: () => ({}) };
        },
        request: async () => ({ status: 200, ok: true, json: () => ({}) }),
        authorize: async () => "",
    };

    const phoenix = {
        platform: options.platform ?? "linux",
        settings,
        storage,
        ui,
        gateway,
        commands: {
            register(opts) {
                const entry = { ...opts };
                commands.push({ registered: entry });
                return remover(() => void entry);
            },
            list() {
                return [];
            },
        },
        discord,
        stores: {
            async sql(query, ...args) {
                return options.sql?.(query, args) ?? [];
            },
        },
        fetch: async (url, init) => {
            const result = options.fetch?.(url, init);
            if (result instanceof Error) throw result;
            return (
                result ?? {
                    status: 200,
                    ok: true,
                    text: () => "",
                    json: () => ({}),
                }
            );
        },
        sleep: async (ms) => {
            options.sleeps?.push(ms);
            if (options.sleep) return options.sleep(ms);
        },
        on(sig, listener) {
            handlers.push({ sig, listener });
        },
        hook(sig, value) {
            hooks.push({ sig, value });
        },
        dispatch(sig, payload) {
            dispatched.push({ sig, payload });
            return true;
        },
        enqueue(sig, payload) {
            enqueued.push({ sig, payload });
        },
        onUnload(fn) {
            unloads.push(fn);
        },
        log: {
            debug: (...args) => logs.push(["debug", ...args]),
            info: (...args) => logs.push(["info", ...args]),
            warn: (...args) => logs.push(["warn", ...args]),
            error: (...args) => logs.push(["error", ...args]),
        },
    };

    const byName = new Map();
    for (const name of EVENTS) byName.set(name, gateway[name]);
    for (const { sig, listener } of handlers) {
        const name = sig?.__event;
        if (name) {
            const list = byName.get(name) ?? [];
            list.push?.(listener);
            byName.set(name, list);
        }
    }

    function fire(name, payload) {
        for (const { sig, listener } of handlers) {
            if (sig?.__event === name) listener(payload);
        }
    }

    function fireHook(name, payload) {
        let result;
        for (const { sig, value } of hooks) {
            if (sig?.__event !== name) continue;
            const before = value.before?.(payload);
            if (before !== undefined) result = before;
            value.after?.(payload, true);
        }
        return result;
    }

    function fireSend(payload) {
        let result = payload;
        for (const { op, handler } of sends) {
            if (op !== 4) continue;
            const next = handler(result);
            if (next === false) return false;
            if (next !== undefined) result = next;
        }
        return result;
    }

    return {
        phoenix,
        logs,
        toasts,
        copies,
        pages,
        notifications,
        openedUrls,
        urls,
        handlers,
        hooks,
        sends,
        unloads,
        commands,
        sent,
        dispatched,
        enqueued,
        ui,
        fire,
        fireHook,
        fireSend,
        async run(code, filename = "plugin.js") {
            const context = vm.createContext({
                phoenix,
                console: {
                    log: (...args) => logs.push(["console.log", ...args]),
                    warn: (...args) => logs.push(["console.warn", ...args]),
                    error: (...args) => logs.push(["console.error", ...args]),
                },
                setTimeout,
                clearTimeout,
            });
            vm.runInContext(code, context, { filename });
            await flush();
        },
    };
}

export async function flush(times = 8) {
    for (let i = 0; i < times; i++) await new Promise((resolve) => setImmediate(resolve));
}
