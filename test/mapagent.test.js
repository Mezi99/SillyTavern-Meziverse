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

const { mapAgentSnapshot, initMap } = await import('../src/map.js');
const { mergeAgentAnswer } = await import('../src/worldspec.js');
const events = {};
ctx.eventTypes = new Proxy({}, { get: (_, key) => key });
ctx.eventSource = { on: (name, handler) => { events[name] = handler; } };
globalThis.window = new EventTarget();
globalThis.document = new EventTarget();
initMap({ isOpen: () => true });
delete globalThis.document;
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

test('arrival survives a rejected agent call, swiping, editing and deleting with updates disabled', async () => {
    reset();
    push(scene('Park'));
    const park = mapAgentSnapshot().places[0];
    ctx.chatMetadata.meziverse = { world: { expandedKeys: [park.key], context: {
        c1: { at: park.id, location: 'USA | City | Books', lot: 'Books', locationTag: 'Indoor',
            description: 'A bookshop.', name: 'Books', floors: 5 },
    } } };
    mapAgentSnapshot();
    const arrived = scene('Books', 'Aisle');
    const interrupted = scene('Park');
    ctx.chat.push({ mes: interrupted, swipes: [arrived, interrupted], swipe_id: 0 });
    ctx.generateRaw = async req => { calls.push(req); return 'not JSON'; };
    await agent.mapAgentArrived();
    assert.equal(calls.length, 1);
    assert.ok(calls[0].prompt.includes('Write only context entries'));
    assert.match(calls[0].prompt.split('<latestTurn>')[1], /Books \| Aisle/);
    const record = agent.worldRecordView();
    const bookId = mapAgentSnapshot().now.placeId;
    assert.equal(record.identity.promoted[bookId], 'c1');
    assert.equal(record.context.c1, undefined);
    assert.equal(record.places[bookId].floors, 5);
    assert.deepEqual(record.expandedKeys, [park.key]);

    prefs.mapAgentAuto = false;
    ctx.chat[1].swipe_id = 1;
    await agent.mapAgentArrived();
    assert.equal(agent.worldRecordView().context.c1.name, 'Books');
    ctx.chat[1].swipe_id = 0;
    mapAgentSnapshot();
    assert.equal(agent.worldRecordView().context.c1, undefined);
    ctx.chat[1].swipes[0] = scene('Library');
    mapAgentSnapshot();
    assert.equal(agent.worldRecordView().context.c1.name, 'Books');
    ctx.chat[1].swipes[0] = arrived;
    mapAgentSnapshot();
    ctx.chat.pop();
    mapAgentSnapshot();
    assert.equal(agent.worldRecordView().context.c1.name, 'Books');
    assert.equal(calls.length, 1);
});

test('passing a suggested location promotes it without an API call until the first actual stop', async () => {
    reset();
    push(scene('Park'));
    const park = mapAgentSnapshot().places[0];
    ctx.chatMetadata.meziverse = { world: { context: {
        c1: { at: park.id, location: 'USA | City | Books', lot: 'Books', locationTag: 'Indoor',
            description: 'A bookshop.', name: 'Books', floors: 5 },
    } } };
    push(scene('Books') + scene('Park'));
    await agent.mapAgentArrived();
    assert.equal(calls.length, 0);
    assert.equal(agent.worldRecordView().context.c1, undefined);
    push(scene('Books', 'Aisle'));
    const books = mapAgentSnapshot().places.find(p => p.name === 'Books');
    ctx.generateRaw = async req => {
        calls.push(req);
        return JSON.stringify({ context: { c2: { at: books.id, name: 'Cafe', lot: 'Cafe', locationTag: 'Indoor',
            location: 'USA | City | Cafe', description: 'A small cafe.' } } });
    };
    await agent.mapAgentArrived();
    await agent.mapAgentArrived();
    assert.equal(calls.length, 1);
    assert.equal(agent.worldRecordView().context.c2.at, books.id);
    ctx.chat.pop();
    mapAgentSnapshot();
    assert.deepEqual(agent.worldRecordView().context, {});
    push(scene('Books'));
    await agent.mapAgentArrived();
    assert.equal(calls.length, 1);
    assert.equal(agent.worldRecordView().context.c2.at, books.id);
});

test('a scooter ending excludes the intermediate home even on rebuild, then the next stop gets neighbours', async () => {
    reset();
    const ride = scene('En Route', 'Scooter', 'Outdoor').replace(' />', ' transportMedium="Other" />');
    push(scene('House', 'Main Room') + ride);
    const house = mapAgentSnapshot().places.find(p => p.name === 'House');
    const dest = { name: 'Library', location: 'USA | City | Library', lot: 'Library',
        locationTag: 'Indoor', description: 'A library with tall windows.' };
    let at = house.id;
    ctx.generateRaw = async req => {
        calls.push(req);
        return JSON.stringify({ places: { [house.id]: { floors: 2 } }, context: { c1: { ...dest, at } } });
    };
    await agent.mapAgentArrived();
    assert.equal(calls.length, 0);
    const rebuilt = await agent.rebuildWorld();
    assert.deepEqual(rebuilt.context, {});
    assert.match(agent.mapAgentStatus().status, /0 new suggestions · 1 place style changed/);
    await agent.rebuildWorld();
    assert.match(agent.mapAgentStatus().status, /0 new suggestions · 0 place styles changed/);
    push(scene('Street Pocha', '', 'Outdoor'));
    at = mapAgentSnapshot().now.placeId;
    const saved = await agent.mapAgentArrived();
    assert.equal(calls.length, 3);
    assert.equal(saved.context.c1.at, at);
    assert.notEqual(at, house.id);
});

const { travelOffer } = await import('../src/maptravel.js');
const { buildTagAtlas, buildKnownLocations } = await import('../src/mapprompt.js');
const knownText = () => buildKnownLocations(buildTagAtlas(ctx.chat)).text;
const gallery = 'The Foundry Gallery';
const shops = 'Nassau Avenue Shops';
const park = 'McCarren Park';
const userTurn = mes => ctx.chat.push({ is_user: true, mes: mes.replaceAll('{{user}}', 'Jin') });
const findPlace = name => mapAgentSnapshot().places.find(p => p.name === name);

function tripStart() {
    reset();
    push(scene(gallery, 'Installation Room'));
    push(scene(park, '', 'Outdoor'));
    push(scene('Cafe'));
    const at = findPlace(park).id;
    ctx.chatMetadata.meziverse = { world: { context: {
        c70: { at, name: shops, location: 'USA | City | ' + shops, lot: shops,
            locationTag: 'Outdoor', description: 'A row of small shops facing the park.' },
        c16: { at, name: 'School Library', location: 'USA | City | School Library',
            lot: 'School Library', locationTag: 'Indoor', description: 'Eli usually studies here.' },
    } } };
}

function answerWithNeighbour() {
    ctx.generateRaw = async req => {
        calls.push(req);
        const { places, now } = mapAgentSnapshot();
        const site = places.find(p => p.id === now.placeId);
        const name = 'Lantern Square';
        return JSON.stringify({ context: { c999: {
            at: site.id, name, locationTag: 'Outdoor', lot: name,
            location: [...site.chain.slice(0, -1), name].join(' | '),
            description: 'A cobbled square with iron lanterns.',
        } } });
    };
}

function trip(id, known = false) {
    const offer = travelOffer(mapAgentSnapshot(), agent.worldRecordView(), { id, known });
    assert.equal(offer.reason, '');
    assert.doesNotMatch(offer.text, /<scene/);
    const before = knownText();
    userTurn(offer.text);
    assert.equal(knownText(), before);
    return offer;
}

for (const room of ['', 'Installation Room', 'Basement']) {
    test('return to gallery ending at ' + (room || 'lot entrance'), async () => {
        tripStart();
        const site = findPlace(gallery);
        const offer = trip(site.id, true);
        assert.equal(offer.location, site.chainText);
        assert.doesNotMatch(offer.text, /Installation Room|Basement/);
        push(scene(gallery, room));
        await agent.mapAgentArrived();
        assert.equal(calls.length, 0);
        assert.equal(mapAgentSnapshot().now.placeId, site.id);
        if (room) {
            assert.equal(findPlace(gallery).inner.filter(i => i.name === room).length, 1);
            assert.ok(!mapAgentSnapshot().destinations.some(d => d.name === room));
        }
    });
}

for (const room of ['', 'Tailor']) {
    test('suggested shops first reached at ' + (room || 'lot') + ' then revisited', async () => {
        tripStart();
        answerWithNeighbour();
        const offer = trip('c70');
        assert.equal(offer.near, park);
        assert.equal(offer.lot, shops);
        assert.doesNotMatch(knownText(), /Nassau Avenue Shops/);
        push(scene(shops, room, room ? 'Indoor' : 'Outdoor'));
        await agent.mapAgentArrived();
        const site = findPlace(shops);
        assert.equal(site.chainText, offer.location);
        assert.equal(agent.worldRecordView().context.c999.at, site.id);
        assert.doesNotMatch(knownText(), /Lantern Square/);
        assert.equal(agent.worldRecordView().identity.promoted[site.id], 'c70');
        assert.equal(agent.worldRecordView().context.c70, undefined);
        assert.match(knownText(), /Nassau Avenue Shops/);
        assert.doesNotMatch(knownText(), /School Library/);
        userTurn('Jin walks inside.');
        push(scene(shops, 'Stockroom'));
        await agent.mapAgentArrived();
        assert.equal(calls.length, 1);
        assert.equal(mapAgentSnapshot().now.placeId, site.id);
    });
}

test('interrupted trip expands only the actual final stop', async () => {
    tripStart();
    answerWithNeighbour();
    trip('c70');
    push(scene('Underpass') + ' A truck cuts off the route. ' + scene('Warehouse'));
    await agent.mapAgentArrived();
    assert.equal(calls.length, 1);
    assert.equal(mapAgentSnapshot().now.placeId, findPlace('Warehouse').id);
    assert.equal(agent.worldRecordView().context.c999.at, findPlace('Warehouse').id);
    assert.match(knownText(), /Underpass/);
    assert.doesNotMatch(knownText(), /Nassau Avenue Shops/);
    assert.equal(agent.worldRecordView().context.c70.name, shops);
    assert.equal(calls[0].prompt.match(/\[NEW\]/g).length, 1);
});

test('ignored suggestions stay private across 40 replies and the selected trip keeps its description', async () => {
    tripStart();
    const original = agent.worldRecordView().context.c70.description;
    for (let i = 0; i < 40; i++) {
        userTurn('Jin listens.');
        push(scene(gallery, 'Installation Room') + (i === 10 ? ' Eli has died.' : ' They talk.'));
        await agent.mapAgentArrived();
        assert.doesNotMatch(knownText(), /School Library|Nassau Avenue Shops/);
    }
    assert.equal(calls.length, 0);
    const library = travelOffer(mapAgentSnapshot(), agent.worldRecordView(), { id: 'c16', known: false });
    assert.match(library.text, /Eli/); // Stored descriptions are currently static.
    const lateTrip = trip('c70');
    assert.ok(lateTrip.text.includes(original));
    assert.doesNotMatch(lateTrip.text, /School Library|Eli/);
    push(scene(shops, '', 'Outdoor'));
    await agent.mapAgentArrived();
    assert.equal(calls.length, 1);
    assert.match(knownText(), /Nassau Avenue Shops/);
    assert.doesNotMatch(knownText(), /School Library/);
});
