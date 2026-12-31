import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.location = { search: '' };
const prefs = { mapMode: 'world3d', mapAgentHistory: 0 };
const calls = [];
const ctx = { chat: [], extensionSettings: { meziverse: prefs }, chatMetadata: {},
    getCurrentChatId: () => 'demo', saveMetadataDebounced() {},
    generateRaw: async req => { calls.push(req); return '{}'; } };
globalThis.SillyTavern = { getContext: () => ctx };
const agent = await import('../src/mapagent.js');
const scene = (name, room = '', tag = 'Indoor') => '<scene date="Monday" time="21:19" weather="Rain" weatherTag="Rain" location="USA | City | ' + name + (room ? ' | ' + room : '') + '" lot="' + name + '" locationTag="' + tag + '" present="Jin" />';

const { mapAgentSnapshot } = await import('../src/map.js');
const { mergeAgentAnswer } = await import('../src/worldspec.js');
const events = {};
ctx.eventTypes = new Proxy({}, { get: (_, key) => key });
ctx.eventSource = { on: (name, handler) => { events[name] = handler; } };
globalThis.window = new EventTarget();
agent.initMapAgent();
const push = mes => ctx.chat.push({ mes });
const generate = ctx.generateRaw;
function reset() {
    events.CHAT_CHANGED();
    ctx.chat = [];
    ctx.chatMetadata = {};
    ctx.generateRaw = generate;
    calls.length = 0;
    Object.assign(prefs, { mapMode: 'world3d', mapAgentHistory: 0, mapAgentAuto: true });
}

test('real watcher makes zero raw calls on known lots, new rooms, grounds, transit and missing scenes', async () => {
    reset();
    push(scene('School', 'Hall'));
    for (const mes of [scene('School'), scene('School', 'Classroom'), scene('School', 'Roof', 'Outdoor'),
        scene('Shops') + scene('School'), 'Only prose.',
        scene('Garden') + scene('En Route', 'Lane', 'Outdoor').replace(' />', ' transportMedium="Walk" />')]) {
        push(mes);
        await agent.mapAgentArrived();
    }
    assert.equal(calls.length, 0);
    push('Arrival ' + scene('Shops'));
    await Promise.all([agent.mapAgentArrived(), agent.mapAgentArrived()]);
    await agent.mapAgentArrived();
    assert.equal(calls.length, 1);
    assert.ok(calls[0].prompt.includes('Arrival'));
    assert.ok(!calls[0].prompt.includes('Only prose.'));
    assert.ok(calls[0].systemPrompt.includes('locationTag'));
    assert.ok(calls[0].systemPrompt.includes('durable description'));
    assert.equal(calls[0].prompt.match(/\[NEW\]/g).length, 1);
});

test('one final anchor controls style and structured neighbours even with an overbroad answer', async () => {
    reset();
    push(scene('Museum') + scene('Park'));
    const snapshot = mapAgentSnapshot();
    const [museum, park] = ['Museum','Park'].map(name => snapshot.places.find(p => p.name === name));
    const shop = { at: park.id, name: 'Books', lot: 'Books', locationTag: 'Indoor', location: 'USA | City | Books', description: 'A used bookshop.' };
    const previous = { context: { c1: { name: 'Legacy', at: museum.id } }, places: { [museum.id]: { floors: 3 } } };
    ctx.chatMetadata.meziverse = { world: previous };
    ctx.generateRaw = async req => {
        calls.push(req);
        return JSON.stringify({
            places: { [park.id]: { floors: 4 }, [museum.id]: { floors: 9 } },
            context: { c1: shop, c2: { ...shop, at: museum.id }, c3: { ...shop, at: 'now' },
                c4: { name: 'Missing address', at: park.id }, c5: shop, c6: shop },
            removeContext: ['c1'], promote: [{ contextId: 'c1', atlasId: park.id }],
        });
    };
    const saved = await agent.mapAgentArrived();
    assert.equal(calls.length, 1);
    assert.equal(saved.places[museum.id].floors, 3);
    assert.equal(saved.places[park.id].floors, 4);
    assert.deepEqual(Object.keys(saved.context), ['c1','c5']);
    assert.equal(saved.context.c1.name, 'Legacy');
    assert.deepEqual(saved.expandedKeys, [park.key]);
    events.CHAT_CHANGED();
    await agent.mapAgentArrived();
    assert.equal(calls.length, 1);
    const rebuilt = mergeAgentAnswer(saved, { context: { c8: { ...shop, name: 'Hall', lot: 'Hall', location: 'USA | City | Hall', at: museum.id } } }, snapshot);
    assert.equal(rebuilt.context.c8, undefined);
});

test('delayed answer cannot write across a chat switch, swipe or disabled watcher', async () => {
    for (const change of [() => events.CHAT_CHANGED(), () => { ctx.chat[0].mes = scene('Edited'); },
        () => { prefs.mapAgentAuto = false; }]) {
        reset();
        push(scene('School'));
        const pending = Promise.withResolvers();
        const started = Promise.withResolvers();
        ctx.generateRaw = () => { started.resolve(); return pending.promise; };
        const result = agent.mapAgentArrived();
        await started.promise;
        change();
        pending.resolve('{"world":{"name":"Stale"}}');
        assert.equal(await result, null);
        assert.equal(agent.worldRecordView(), null);
        assert.equal(agent.mapAgentStatus().busy, false);
    }
});

test('only completed narrator generations trigger automation, never other map modes or stale callbacks', async () => {
    reset();
    push(scene('First'));
    events.GENERATION_ENDED(1);
    events.GENERATION_STARTED('normal');
    push(scene('Stopped'));
    events.GENERATION_STOPPED();
    events.GENERATION_ENDED(2);
    events.GENERATION_STARTED('normal');
    events.CHAT_CHANGED();
    events.GENERATION_ENDED(2);
    for (const mode of ['node', 'floorplan', 'diorama']) {
        prefs.mapMode = mode;
        await agent.mapAgentArrived();
    }
    assert.equal(calls.length, 0);
    prefs.mapMode = 'world3d';
    prefs.mapAgentHistory = 1;
    events.GENERATION_STARTED('normal');
    push('Latest ' + scene('Cafe'));
    events.GENERATION_ENDED(3);
    events.GENERATION_ENDED(3);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls.length, 1);
    assert.match(calls[0].prompt, /<story>\nNarrator: .*Stopped/);
    await agent.rebuildWorld();
    assert.equal(calls.length, 2);
    assert.ok(calls[1].prompt.includes('REBUILD'));
    assert.ok(calls[1].prompt.includes('Latest'));
});

test('hidden earlier narrator turns still establish a stop without exposing their prose', async () => {
    reset();
    prefs.mapAgentHistory = 3;
    ctx.chat.push({ is_system: true, mes: 'Private history ' + scene('School'), swipes: [scene('School')] });
    push(scene('School', 'New Room'));
    await agent.mapAgentArrived();
    assert.equal(calls.length, 0);
    push(scene('Park'));
    await agent.mapAgentArrived();
    assert.equal(calls.length, 1);
    assert.ok(!calls[0].prompt.includes('Private history'));
    push(scene('Square'));
    await agent.mapAgentArrived();
    assert.equal(calls.length, 2);
    assert.ok(!calls[1].systemPrompt.includes('"world":'));
});

test('a late callback for an older reply cannot overwrite a newer first stop', async () => {
    reset();
    push(scene('House'));
    const delayed = Promise.withResolvers();
    const started = Promise.withResolvers();
    ctx.generateRaw = () => { started.resolve(); return delayed.promise; };
    const older = agent.mapAgentArrived();
    await started.promise;
    push(scene('Gallery'));
    ctx.generateRaw = async () => '{"world":{"name":"Latest"}}';
    await agent.mapAgentArrived();
    delayed.resolve('{"world":{"name":"Old"}}');
    await older;
    assert.equal(agent.worldRecordView().world.name, 'Latest');
    assert.equal(agent.mapAgentStatus().busy, false);
});

test('draft and direct travel use the native composer and recheck the selected destination', async t => {
    reset();
    push(scene('School'));
    push(scene('Gallery'));
    const snapshot = mapAgentSnapshot();
    const { travelOffer } = await import('../src/maptravel.js');
    const target = snapshot.destinations.find(d => d.name === 'School');
    const offer = { ...travelOffer(snapshot, null, { id: target.id, known: true }), chatId: 'demo' };
    const sent = [];
    globalThis.HTMLTextAreaElement = class extends EventTarget {};
    const box = new HTMLTextAreaElement();
    box.value = 'Already typed';
    const button = { click: () => sent.push(box.value) };
    globalThis.document = {
        getElementById: id => ({ send_textarea: box, send_but: button })[id],
        querySelector: () => null,
    };
    t.after(() => {
        delete globalThis.document;
        delete globalThis.HTMLTextAreaElement;
    });
    let changes = 0;
    box.addEventListener('input', () => changes++);
    function act(edit = false) {
        let error = '';
        window.dispatchEvent(new CustomEvent('meziverse-map-agent', {
            detail: { action: 'travel', offer, edit, report: message => { error = message; } },
        }));
        return error;
    }
    assert.match(act(), /draft/);
    assert.equal(box.value, 'Already typed');
    assert.equal(act(true), '');
    assert.equal(box.value, 'Already typed\n\n' + offer.text);
    assert.equal(changes, 1);
    assert.deepEqual(sent, []);
    box.value = '';
    button.disabled = true;
    assert.ok(act());
    assert.equal(box.value, '');
    button.disabled = false;
    assert.equal(act(), '');
    assert.deepEqual(sent, [offer.text]);
    assert.equal(changes, 2);
    box.value = '';
    push(scene('Town Hall'));
    assert.match(act(), /changed/);
    assert.equal(sent.length, 1);
    assert.equal(agent.worldRecordView(), null);
});
