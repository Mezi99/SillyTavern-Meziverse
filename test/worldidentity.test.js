import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAtlas, extractObservations } from '../src/mapdata.js';
import { buildMapPlaces, firstStopForReply } from '../src/mapplaces.js';
import { buildMapAgentPrompt } from '../src/prompts.js';
import { mergeAgentAnswer } from '../src/worldspec.js';
import { reconcileWorld, promotedAnchors } from '../src/worldidentity.js';

function tag(name, room = '', city = 'North') {
    return '<scene date="Monday" time="21:19" location="USA | ' + city + ' | ' + name
        + (room ? ' | ' + room : '') + '" lot="' + name + '" locationTag="Indoor" present="Jin" />';
}
function snapshot(...turns) {
    const messages = turns.map(t => typeof t === 'string' ? { mes: t } : t);
    return buildMapPlaces(buildAtlas(extractObservations(messages)), null, { messages });
}
function neighbour(name, at) {
    return { name, at, location: 'USA | North | ' + name, lot: name, locationTag: 'Indoor',
        description: 'A corner shop.', kind: 'shop', dir: 'n', dist: 2, floors: 5, footprint: 1.3 };
}
const origin = tag('Park');
const first = snapshot(origin);
const park = first.places[0];
const source = reconcileWorld({
    places: { [park.id]: { kind: 'park', floors: 1 } },
    context: { c1: neighbour('Gallery', park.id), c2: neighbour('Books', park.id) },
    expandedKeys: [park.key],
}, first);

test('a narrated room promotes its lot, preserves its look and allows one first expansion', () => {
    const map = snapshot(origin, tag('Gallery', 'Exhibition'));
    const record = reconcileWorld(source, map);
    const gallery = firstStopForReply(map, 1, new Set(record.expandedKeys));
    assert.equal(gallery.name, 'Gallery');
    assert.equal(record.identity.promoted[gallery.id], 'c1');
    assert.deepEqual(Object.keys(record.context), ['c2']);
    assert.equal(record.places[gallery.id].floors, 5);
    assert.equal(reconcileWorld(record, map), record);
    const delta = { places: { [gallery.id]: { floors: 20 } }, context: {
        c1: neighbour('Invalid', gallery.id), c3: neighbour('Cafe', gallery.id),
    } };
    const merged = reconcileWorld(mergeAgentAnswer(record, delta, map, gallery), map);
    assert.deepEqual(Object.keys(merged.context), ['c2', 'c3']);
    assert.equal(merged.places[gallery.id].floors, 5);
    assert.equal(firstStopForReply(map, 1, new Set(merged.expandedKeys)), null);
    assert.equal(source.context.c1.name, 'Gallery');
    assert.equal(source.context.c3, undefined);
});

test('pass-throughs promote without consuming later stops, including multiple arrivals in one reply', () => {
    const map = snapshot(origin, tag('Gallery') + tag('Books') + tag('Park'));
    const record = reconcileWorld(source, map);
    assert.deepEqual(Object.keys(record.context), []);
    assert.deepEqual(Object.values(record.identity.promoted), ['c1', 'c2']);
    assert.equal(firstStopForReply(map, 1), null);
    const later = snapshot(origin, tag('Gallery') + tag('Books') + tag('Park'), tag('Gallery', 'Hall'));
    assert.equal(firstStopForReply(later, 2, new Set(record.expandedKeys)).name, 'Gallery');
    assert.match(buildMapAgentPrompt({ mode: 'turn', snapshot: later, world: record, anchor: later.places[1] }), /starting at c3/);
});

test('travel intent, a diverted arrival, a homonym, a user tag and background stamps do not promote', () => {
    for (const turn of [
        { is_user: true, mes: 'Jin heads to Gallery. Location: USA | North | Gallery' },
        { is_user: true, mes: tag('Gallery') },
        tag('Elsewhere'), tag('Gallery', '', 'South'), tag('School', 'Gallery'),
    ]) {
        const world = reconcileWorld(source, snapshot(origin, turn));
        assert.ok(world.context.c1);
        assert.deepEqual(world.identity.promoted, {});
    }
    const stamped = snapshot(origin, tag('Gallery'));
    stamped.narratedKeys.clear();
    assert.deepEqual(reconcileWorld(source, stamped).identity.promoted, {});
});

test('swiping or branching restores the old marker, hides descendants and remaps reused IDs', () => {
    const arrived = snapshot(origin, tag('Gallery'));
    const gallery = arrived.places.find(p => p.name === 'Gallery');
    const before = reconcileWorld(source, arrived);
    const expanded = reconcileWorld(mergeAgentAnswer(before, { context: { c3: neighbour('Cafe', gallery.id) } }, arrived, gallery), arrived);
    const other = snapshot(origin, tag('Hospital'));
    const branch = reconcileWorld(JSON.parse(JSON.stringify(expanded)), other);
    assert.equal(other.places[1].id, gallery.id);
    assert.equal(branch.places[gallery.id], undefined);
    assert.ok(branch.context.c1);
    assert.equal(branch.context.c3, undefined);
    assert.equal(expanded.context.c1, undefined);
    const shifted = snapshot(tag('Station'), origin, tag('Gallery', 'Room'));
    const restored = reconcileWorld(branch, shifted);
    const newPark = shifted.places.find(p => p.name === 'Park');
    const newGallery = shifted.places.find(p => p.name === 'Gallery');
    assert.equal(restored.context.c3.at, newGallery.id);
    assert.equal(restored.context.c2.at, newPark.id);
    assert.equal(restored.places[newPark.id].kind, 'park');
    assert.equal(restored.places[newGallery.id].floors, 5);
    assert.equal(restored.context.c1, undefined);
    assert.equal(firstStopForReply(shifted, 2, new Set(restored.expandedKeys)), null);
    const empty = reconcileWorld(restored, snapshot());
    assert.deepEqual(empty.context, {});
    assert.deepEqual(empty.places, {});
    assert.equal(reconcileWorld(empty, first).context.c1.at, park.id);
});

test('nested promotions use the original relative positions without changing the canonical layout', () => {
    const positions = new Map([['a',{ x: 2 }], ['b',{ x: 20 }], ['c',{ x: 50 }]]);
    const identity = { promoted: { c: 'c2', b: 'c1' }, dormant: {
        c1: { at: 'a', dist: 8 }, c2: { at: 'b', dist: 3 },
    } };
    const offset = (anchor, item) => ({ x: anchor.x + item.dist });
    const moved = promotedAnchors(positions, identity, offset);
    assert.equal(moved.get('c').x, 13);
    assert.equal(positions.get('c').x, 50);
    identity.dormant.c1.at = 'c';
    assert.deepEqual(promotedAnchors(positions, identity, offset), positions);
});

test('district growth, ID changes and branch restoration keep World3D sites fixed', () => {
    const start = snapshot(origin);
    start.places[0].anchor = { x: 25, y: 120 };
    const initial = reconcileWorld({}, start);
    const changed = snapshot(tag('Cafe'), origin);
    const cafe = changed.places.find(p => p.name === 'Cafe');
    const moved = changed.places.find(p => p.name === 'Park');
    moved.anchor = { x: 500, y: -300 };
    cafe.anchor = { x: 700, y: -300 };
    const next = reconcileWorld(initial, changed);
    const sites = next.identity.positions;
    assert.deepEqual(sites[park.key], { x: 25, y: 120 });
    assert.deepEqual(sites[cafe.key], { x: 225, y: 120 });
    assert.deepEqual(moved.anchor, { x: 500, y: -300 });
    assert.equal(reconcileWorld(next, changed), next);
    const restored = reconcileWorld(reconcileWorld(next, start), changed);
    assert.deepEqual(restored.identity.positions, sites);
    assert.equal(initial.identity.positions[cafe.key], undefined);
});

test('World3D road layer uses unique local land journeys between lots', async () => {
    const { localRoads } = await import('../src/mapworld3d.js');
    const sites = ['a', 'b', 'c', 'd'].map((id, i) => ({
        id, x: i === 2 ? 1500 : i * 100, y: 0, key: (i === 3 ? 'other/' : 'city/') + id,
    }));
    const routes = legs => localRoads(sites, { room: 'a' }, legs);
    assert.deepEqual(routes([{ a: 'room', b: 'b' }, { a: 'b', b: 'a' }]), [[sites[0], sites[1]]]);
    assert.deepEqual(routes([{ a: 'room', b: 'a' }, { a: 'a', b: 'c' }, { a: 'a', b: 'd' },
        ...['ship', 'spaceship', 'train', 'plane'].map(medium => ({ a: 'a', b: 'b', mode: { medium } }))]), []);
    const legs = [{ a: 'room', b: 'hub', at: [3] }, { a: 'hub', b: 'b', at: [4, 5] }];
    assert.deepEqual(routes(legs), [[sites[0], sites[1]]]);
    legs[0].mode = { medium: 'plane' };
    assert.deepEqual(routes(legs), []);
});

test('World3D keeps distant districts connected within each root and the ocean between roots', async () => {
    const { landDistance } = await import('../src/mapworld3d.js');
    const places = [
        { id: 'a', key: 'usa/nyc/brooklyn', x: 0, y: 0 },
        { id: 'b', key: 'usa/nyc/manhattan', x: 0, y: 3000 },
        { id: 'c', key: 'korea/seoul/mapo', x: 5000, y: 0 },
    ];
    const distance = landDistance(places, [], []);
    assert.equal(distance(0, 1500), 0);
    assert.equal(distance(2500, 0), 2500);
    assert.equal(distance(5000, 0), 0);
    const expanded = landDistance(places, [{ at: 'b', x: 400, y: 2800 }], [{ placeId: 'a', x: 350, y: 100 }]);
    assert.equal(expanded(300, 1500), 0);
    assert.ok(expanded(2500, 500) > 2000);
});

test('long city journeys draw roads across districts without creating air or intercity routes', async () => {
    const { localRoads } = await import('../src/mapworld3d.js');
    const places = [
        { id: 'a', key: 'usa/nyc/brooklyn/home', x: 0, y: 0 },
        { id: 'b', key: 'usa/nyc/manhattan/shop', x: 0, y: 3200 },
        { id: 'c', key: 'usa/boston/shop', x: 1100, y: 0 },
    ];
    const route = { a: 'a', b: 'b', mode: { medium: 'car' } };
    assert.deepEqual(localRoads(places, {}, [route]), [[places[0], places[1]]]);
    assert.deepEqual(localRoads(places, {}, [{ ...route, b: 'c' }, { ...route, mode: { medium: 'plane' } }]), []);
});

test('both modular city window frames have valid indexed triangles', async () => {
    const { trim, square } = await import('../src/citywindows.js');
    for (const mesh of [trim, square]) {
        assert.equal(mesh.positions.length % 3, 0);
        assert.equal(mesh.indices.length % 3, 0);
        assert.ok(mesh.indices.every(n => Number.isInteger(n) && n >= 0 && n < mesh.positions.length / 3));
    }
});
