import test from 'node:test';
import assert from 'node:assert/strict';

import { initMapPrompt, mapPromptTokenEstimate } from '../src/mapinject.js';

const scene = (location, attrs = '', extra = {}) => ({
    is_user: false,
    mes: `<scene location="${location}" ${attrs} />\nProse.`,
    ...extra,
});

const LAND = 'USA | New York City | Queens | John\'s House | Kitchen';

function harness({ meziverse = {}, chat = [], open = true, chatId = 'chat-1' } = {}) {
    const handlers = new Map();
    const prompts = {};
    const store = {
        extensionSettings: { meziverse: { ...meziverse } },
        chatMetadata: {},
        name1: 'User',
        chat,
    };
    const state = { open, chat, chatId, store };

    const context = {
        get eventTypes() {
            return new Proxy({}, { get: (_target, name) => String(name) });
        },
        eventSource: {
            on(type, fn) {
                if (!handlers.has(type)) handlers.set(type, []);
                handlers.get(type).push(fn);
            },
        },
        setExtensionPrompt(key, value, position, depth, scan, role) {
            prompts[key] = { key, value: String(value), position, depth, scan, role };
        },
        getCurrentChatId: () => state.chatId,
        saveSettingsDebounced() {},
        get extensionSettings() { return store.extensionSettings; },
        get chatMetadata() { return store.chatMetadata; },
        get chat() { return state.chat; },
        get name1() { return store.name1; },
    };
    globalThis.SillyTavern = { getContext: () => context };

    initMapPrompt({
        isOpen: () => state.open,
        cachedTagAtlas: () => null,
    });

    const emit = (name, ...args) => {
        for (const fn of handlers.get(name) || []) fn(...args);
    };
    const nonEmpty = () => Object.values(prompts).filter(item => item.value);
    return { state, prompts, emit, nonEmpty };
}

function cleanup() {
    delete globalThis.SillyTavern;
}

test('instructions are injected for a story generation while the scene is open, and cleared when it ends', () => {
    const h = harness({ chat: [scene(LAND, 'locationTag="Indoor" lot="John\'s House"')] });
    try {
        h.emit('GENERATION_STARTED', 'normal', {}, false);
        const live = h.nonEmpty();
        assert.equal(live.length, 1);
        const prompt = live[0];
        assert.equal(prompt.key, '90_meziverse_locations');
        assert.equal(prompt.position, 1, 'IN_CHAT');
        assert.equal(prompt.depth, 0);
        assert.equal(prompt.role, 0, 'SYSTEM');
        assert.equal(prompt.scan, false);
        assert.match(prompt.value, /^<MandatoryTagRules>/);
        assert.match(prompt.value, /<KnownLocations>/);
        assert.match(prompt.value, /USA \| New York City \| Queens \| John's House \| Kitchen/);
        assert.match(prompt.value, /Current location: USA \| New York City \| Queens \| John's House \| Kitchen$/);

        h.emit('GENERATION_ENDED');
        assert.equal(h.nonEmpty().length, 0, 'the key is cleared when generation ends');
    } finally {
        cleanup();
    }
});

test('Map off or Send map data off both send instructions only', () => {
    const chat = [scene(LAND, 'locationTag="Indoor" lot="John\'s House"')];
    for (const meziverse of [{ map: false }, { map: true, mapPrompt: false }]) {
        const h = harness({ chat, meziverse });
        try {
            h.emit('GENERATION_STARTED', 'normal', {}, false);
            const live = h.nonEmpty();
            assert.equal(live.length, 1);
            assert.match(live[0].value, /^<MandatoryTagRules>/);
            assert.doesNotMatch(live[0].value, /<KnownLocations>\n/);
            assert.doesNotMatch(live[0].value, /Current location:/);
        } finally {
            cleanup();
        }
    }
});

test('a closed scene, dry runs, quiet calls and impersonation set no prompt', () => {
    const chat = [scene(LAND, 'locationTag="Indoor" lot="John\'s House"')];
    const cases = [
        { open: false, type: 'normal', dryRun: false },
        { open: true, type: 'normal', dryRun: true },
        { open: true, type: 'quiet', dryRun: false },
        { open: true, type: 'impersonate', dryRun: false },
    ];
    for (const entry of cases) {
        const h = harness({ chat, open: entry.open });
        try {
            h.emit('GENERATION_STARTED', entry.type, {}, entry.dryRun);
            assert.equal(h.nonEmpty().length, 0, `${entry.type} open=${entry.open} dryRun=${entry.dryRun}`);
        } finally {
            cleanup();
        }
    }
});

test('swipe and regenerate leave the replaced reply out of the atlas; normal includes history', () => {
    const old = scene('USA | New York City | Manhattan | Old Place');
    const chat = [scene(LAND, 'locationTag="Indoor" lot="John\'s House"'), old];

    const normal = harness({ chat });
    try {
        normal.emit('GENERATION_STARTED', 'normal', {}, false);
        assert.match(normal.nonEmpty()[0].value, /Old Place/);
    } finally {
        cleanup();
    }

    for (const type of ['swipe', 'regenerate']) {
        const h = harness({ chat });
        try {
            h.emit('GENERATION_STARTED', type, {}, false);
            const text = h.nonEmpty()[0].value;
            assert.doesNotMatch(text, /Old Place/, `${type} excludes the reply being replaced`);
            assert.match(text, /John's House \| Kitchen/);
            assert.match(text, /Current location: USA \| New York City \| Queens \| John's House \| Kitchen$/);
        } finally {
            cleanup();
        }
    }
});

test('debug depth and order move the extension prompt, and chat change clears it', () => {
    const h = harness({
        chat: [scene(LAND, 'locationTag="Indoor" lot="John\'s House"')],
        meziverse: { mapPromptDepth: 4, mapPromptOrder: 10 },
    });
    try {
        h.emit('GENERATION_STARTED', 'normal', {}, false);
        const live = h.nonEmpty();
        assert.equal(live.length, 1);
        assert.equal(live[0].key, '10_meziverse_locations');
        assert.equal(live[0].depth, 4);

        h.emit('CHAT_CHANGED');
        assert.equal(h.nonEmpty().length, 0, 'chat change clears the prompt');
    } finally {
        cleanup();
    }
});

test('token estimate counts the map block only when Map and Send map data are on', () => {
    const chat = [scene(LAND, 'locationTag="Indoor" lot="John\'s House"')];
    const h = harness({ chat });
    try {
        const tokens = mapPromptTokenEstimate();
        assert.ok(tokens > 0);
        h.state.store.extensionSettings.meziverse.mapPrompt = false;
        assert.equal(mapPromptTokenEstimate(), 0);
        h.state.store.extensionSettings.meziverse.mapPrompt = true;
        h.state.store.extensionSettings.meziverse.map = false;
        assert.equal(mapPromptTokenEstimate(), 0);
    } finally {
        cleanup();
    }
});
