import test from 'node:test';
import assert from 'node:assert/strict';

import {
    DEFAULT_CONTEXT,
    DEFAULT_PLACE,
    DEFAULT_WORLD,
    cleanContext,
    cleanPlace,
    cleanWorld,
    mergeWorldSpec,
    nextContextId,
    parseMapAnswer,
    resolveWorldSpec,
} from '../src/worldspec.js';

test('parseMapAnswer reads bare JSON, fenced JSON and JSON inside chatter', () => {
    assert.deepEqual(parseMapAnswer('{"world":{"name":"A"}}'), { world: { name: 'A' } });
    assert.deepEqual(parseMapAnswer('```json\n{"places":{"n1":{"floors":3}}}\n```'), { places: { n1: { floors: 3 } } });
    assert.deepEqual(parseMapAnswer('Here you go:\n{"world":{"genre":"fantasy"}}\nHope that helps.'), { world: { genre: 'fantasy' } });
    assert.equal(parseMapAnswer('not json at all'), null);
    assert.equal(parseMapAnswer(''), null);
    assert.equal(parseMapAnswer('["an array"]'), null);
});

test('cleanPlace clamps numbers, enums and colours to what the renderer can draw', () => {
    const dirty = cleanPlace({
        kind: 'spaceship', floors: 999, footprint: -4, roof: 'thatched',
        wall: 'red', roofColor: '#AABBCC', accent: 'rgb(1,2,3)',
        landmark: 'yes', windows: false, trees: 400, note: 'x'.repeat(300),
    });
    assert.equal(dirty.kind, DEFAULT_PLACE.kind);
    assert.equal(dirty.floors, 60);
    assert.equal(dirty.footprint, 0.5);
    assert.equal(dirty.roof, DEFAULT_PLACE.roof);
    assert.equal(dirty.wall, DEFAULT_PLACE.wall);
    assert.equal(dirty.roofColor, '#aabbcc');
    assert.equal(dirty.accent, DEFAULT_PLACE.accent);
    assert.equal(dirty.landmark, false);
    assert.equal(dirty.windows, false);
    assert.equal(dirty.trees, 24);
    assert.equal(dirty.note.length, 120);
});

test('cleanContext defaults direction, distance and fallback palette', () => {
    const c = cleanContext({ name: '  The   Diner  ', dir: 'sideways', dist: 900, floors: 0, description: 'a'.repeat(500) }, DEFAULT_CONTEXT);
    assert.equal(c.name, 'The Diner');
    assert.equal(c.dir, DEFAULT_CONTEXT.dir);
    assert.equal(c.dist, 12);
    assert.equal(c.floors, 1);
    assert.equal(c.description.length, 260);
    assert.equal(c.travelable, true);
});

test('cleanWorld fills missing fields from the base and bounds the landmarks', () => {
    const w = cleanWorld({
        name: 'Red Hook',
        genre: 'modern',
        palette: { ground: '#123456' },
        architecture: { minHeight: 5, maxHeight: 2 },
        terrain: { relief: 5, water: -1, pattern: 'lava' },
        atmosphere: { time: 'midnight', weather: 'hail' },
        landmarks: Array.from({ length: 30 }, (_, i) => ({ name: `L${i}`, dir: 'n', dist: 99, height: 99 })),
    }, DEFAULT_WORLD);
    assert.equal(w.name, 'Red Hook');
    assert.equal(w.palette.ground, '#123456');
    assert.equal(w.palette.sky, DEFAULT_WORLD.palette.sky);
    assert.equal(w.materials.road, DEFAULT_WORLD.materials.road);
    assert.equal(w.architecture.minHeight, 5);
    assert.equal(w.architecture.maxHeight, 5);
    assert.equal(w.terrain.relief, 1);
    assert.equal(w.terrain.water, 0);
    assert.equal(w.terrain.pattern, DEFAULT_WORLD.terrain.pattern);
    assert.equal(w.atmosphere.time, DEFAULT_WORLD.atmosphere.time);
    assert.equal(w.atmosphere.weather, DEFAULT_WORLD.atmosphere.weather);
    assert.equal(w.landmarks.length, 16);
    assert.equal(w.landmarks[0].dist, 40);
    assert.equal(w.landmarks[0].height, 18);
});

test('resolveWorldSpec tolerates null, junk ids and bad arrays', () => {
    const empty = resolveWorldSpec(null);
    assert.equal(empty.world.name, DEFAULT_WORLD.name);
    assert.deepEqual(empty.places, {});
    assert.deepEqual(empty.context, {});

    const spec = resolveWorldSpec({
        world: 'nope',
        places: { 'n1': { floors: 3 }, 'bad id!': {}, ['x'.repeat(40)]: {} },
        context: { 'c1': { name: 'Cafe' }, 'no spaces': {}, 'c2': null },
    });
    assert.deepEqual(Object.keys(spec.places), ['n1']);
    assert.equal(spec.places.n1.floors, 3);
    assert.deepEqual(Object.keys(spec.context).sort(), ['c1', 'c2']);
    assert.equal(spec.context.c1.name, 'Cafe');
    assert.equal(spec.context.c2.id, 'c2');
});

test('nextContextId continues past the highest cN', () => {
    assert.equal(nextContextId({}), 'c1');
    assert.equal(nextContextId({ c1: {}, c3: {}, other: {} }), 'c4');
});

test('mergeWorldSpec rebuild replaces world/places/context and drops unknown place ids', () => {
    const base = {
        world: { name: 'Old', genre: 'other' },
        places: { n1: { floors: 2, wall: '#111111' }, n9: { floors: 8 } },
        context: { c1: { name: 'Old Neighbour' } },
        updatedAt: 10,
    };
    const merged = mergeWorldSpec(base, {
        world: { name: 'New', genre: 'fantasy', palette: { accent: '#ff8800' } },
        places: {
            n1: { floors: 5 },
            n2: { kind: 'temple', floors: 3 },
            nope: { floors: 9 },
        },
        context: {
            c5: { name: 'Fountain Square', kind: 'plaza', at: 'now', dir: 'n', dist: 2 },
            c6: { name: 'Market', kind: 'shop', description: 'Stalls under awnings.' },
        },
    }, { mode: 'rebuild', knownIds: ['n1', 'n2'], now: 500 });

    assert.equal(merged.world.name, 'New');
    assert.equal(merged.world.genre, 'fantasy');
    assert.equal(merged.world.palette.accent, '#ff8800');
    assert.equal(merged.world.palette.sky, DEFAULT_WORLD.palette.sky);
    assert.deepEqual(Object.keys(merged.places).sort(), ['n1', 'n2']);
    assert.equal(merged.places.n1.floors, 5);
    assert.equal(merged.places.n1.wall, '#111111');   // unchanged field survives (cleanPlace base = existing)
    assert.equal(merged.places.n2.kind, 'temple');
    assert.deepEqual(Object.keys(merged.context).sort(), ['c5', 'c6']);
    assert.equal(merged.context.c5.name, 'Fountain Square');
    assert.equal(merged.updatedAt, 500);
});

test('mergeWorldSpec turn merges partial places/context and honours removals', () => {
    const base = {
        world: { name: 'World', genre: 'modern', materials: { wall: '#556677' } },
        places: { n1: { floors: 2, wall: '#556677' }, n2: { floors: 4 } },
        context: { c1: { name: 'A', description: 'a' }, c2: { name: 'B' } },
    };
    const merged = mergeWorldSpec(base, {
        world: { atmosphere: { weather: 'rain', time: 'night' } },
        places: { n2: { roof: 'dome' }, n3: { floors: 1 } },
        context: { c3: { name: 'C', description: 'new place' } },
        removeContext: ['c1'],
        removePlaces: ['n3'],
    }, { mode: 'turn', knownIds: ['n1', 'n2'], now: 7 });

    assert.equal(merged.world.name, 'World');
    assert.equal(merged.world.atmosphere.weather, 'rain');
    assert.equal(merged.world.atmosphere.time, 'night');
    assert.equal(merged.world.materials.wall, '#556677');
    assert.deepEqual(Object.keys(merged.places).sort(), ['n1', 'n2']);
    assert.equal(merged.places.n2.roof, 'dome');
    assert.equal(merged.places.n2.floors, 4);
    assert.deepEqual(Object.keys(merged.context).sort(), ['c2', 'c3']);
    assert.equal(merged.context.c3.name, 'C');
});

test('mergeWorldSpec promote turns a context place into a story place and removes it from context', () => {
    const base = {
        world: { name: 'W' },
        places: { n1: { floors: 2, kind: 'house' } },
        context: {
            c1: { name: 'Diner', kind: 'shop', floors: 1, wall: '#aa3322', roof: 'gable', roofColor: '#333333', accent: '#ffcc00', description: 'A chrome diner.', dist: 1.6 },
            c2: { name: 'Park', kind: 'park' },
        },
    };
    const merged = mergeWorldSpec(base, {
        promote: [
            { atlasId: 'n1', contextId: 'c1' },
            { atlasId: 'missing', contextId: 'c2' },
            { atlasId: 'n1', contextId: 'nope' },
        ],
    }, { mode: 'turn', knownIds: ['n1'], now: 3 });
    assert.deepEqual(Object.keys(merged.context), ['c2']);
    assert.equal(merged.places.n1.kind, 'house');        // the existing story place keeps its own fields
    assert.equal(merged.places.n1.floors, 2);
    assert.equal(merged.places.n1.note, 'A chrome diner.'); // the description becomes the place note
});

test('mergeWorldSpec assigns ids to context arrays and caps the context ring', () => {
    const merged = mergeWorldSpec({}, {
        context: [
            { name: 'First' },
            { name: 'Second', id: 'c9' },
            { name: 'Third', id: 'bad id' },
        ],
    }, { mode: 'turn', now: 1 });
    const ids = Object.keys(merged.context);
    assert.deepEqual(ids.sort(), ['c1', 'c3', 'c9']);
    assert.equal(merged.context.c9.name, 'Second');
    assert.equal(merged.context.c1.name, 'First');
});

test('mergeWorldSpec resolves inner-location aliases to the enclosing map place', () => {
    const alias = { n6: 'n4', n7: 'n4', n4: 'n4', n12: 'n12' };
    const merged = mergeWorldSpec({}, {
        places: {
            n7: { kind: 'school', floors: 5, wall: '#884433' },   // a room id - lands on its lot
            n12: { kind: 'shop', floors: 2 },
        },
        context: {
            c1: { name: 'Diner', at: 'n7', dir: 'e', dist: 2 },       // inner room anchor -> lot
            c2: { name: 'Bookshop', at: 'now', dir: 'w', dist: 2 },
        },
        promote: [{ atlasId: 'n7', contextId: 'c2' }],
    }, { mode: 'rebuild', knownIds: ['n4', 'n12'], placeAlias: alias, now: 77 });

    assert.deepEqual(Object.keys(merged.places).sort(), ['n12', 'n4']);
    assert.equal(merged.places.n12.floors, 2);
    assert.equal(merged.places.n4.floors, 5);
    assert.equal(merged.places.n4.wall, '#884433');
    assert.equal(merged.context.c1.at, 'n4');
    assert.equal(merged.context.c2, undefined);
    assert.equal(merged.places.n4.kind, 'school');   // existing place kept its own kind over the context's

    // a room id given only in removePlaces maps to its lot too
    const removed = mergeWorldSpec(merged, { removePlaces: ['n6'] }, { mode: 'turn', placeAlias: alias, knownIds: ['n4', 'n12'] });
    assert.deepEqual(Object.keys(removed.places), ['n12']);
});

test('mergeWorldSpec accepts new context only around newly appeared map places and pins now anchors', () => {
    const base = {
        world: { name: 'W' },
        places: { n4: { kind: 'school' } },
        context: {
            c1: { id: 'c1', name: 'Old Neighbour', at: 'now', dir: 'e', dist: 2 },
        },
    };
    const delta = {
        context: {
            c2: { name: 'New Lot Deli', at: 'n14', dir: 'n', dist: 2 },
            c3: { name: 'Old Lot Deli', at: 'n4', dir: 's', dist: 2 },
            c4: { name: 'New Lot Park', at: 'now', dir: 'w', dist: 3 },
        },
    };
    // a new lot n14 appeared: context around it (including "now" -> n14) is kept; around existing n4 is refused
    const withNewLot = mergeWorldSpec(base, delta, {
        mode: 'turn', knownIds: ['n4', 'n14'], newPlaceIds: ['n14'], nowPlaceId: 'n14', now: 10,
    });
    assert.deepEqual(Object.keys(withNewLot.context).sort(), ['c1', 'c2', 'c4']);
    assert.equal(withNewLot.context.c2.at, 'n14');
    assert.equal(withNewLot.context.c4.at, 'n14');
    assert.equal(withNewLot.context.c1.at, 'n14', 'existing "now" context is pinned to the current map place');

    // no new lot: no new context accepted at all
    const noNewLot = mergeWorldSpec(base, delta, {
        mode: 'turn', knownIds: ['n4'], newPlaceIds: [], nowPlaceId: 'n4', now: 11,
    });
    assert.deepEqual(Object.keys(noNewLot.context), ['c1']);
    assert.equal(noNewLot.context.c1.at, 'n4');
});

test('mergeWorldSpec is defensive: junk answers change nothing harmful', () => {
    const base = { world: { name: 'Keep' }, places: { n1: { floors: 3 } }, context: { c1: { name: 'C' } } };
    const same = mergeWorldSpec(base, null, { mode: 'turn', now: 9 });
    assert.equal(same.world.name, 'Keep');
    assert.deepEqual(Object.keys(same.places), ['n1']);
    assert.deepEqual(Object.keys(same.context), ['c1']);
    const junk = mergeWorldSpec(base, { places: 'x', context: 5, promote: 'y', removeContext: 'c1' }, { mode: 'turn', now: 9 });
    assert.deepEqual(Object.keys(junk.places), ['n1']);
    assert.deepEqual(Object.keys(junk.context), ['c1']);
});

test('standalone suggestion address survives saving and editing independently of proximity', () => {
    const sites = ['Park', 'Museum'].map((name, i) => ({
        id: 'n' + i, name, chain: ['City', 'North', name], chainText: 'City | North | ' + name,
    }));
    const shop = { at: 'n0', name: 'Books', lot: 'Books', locationTag: 'Indoor', location: 'City|North|Books' };
    const merged = mergeWorldSpec(null, { context: {
        c1: shop,
        c2: { ...shop, name: 'books', lot: 'books', location: 'City | North | books' },
        c3: { ...shop, location: 'City | North | Park | Books' },
        c4: { ...shop, lot: 'Park' },
        c5: { ...shop, name: 'Museum', lot: 'Museum', location: 'City | North | Museum' },
        c6: { ...shop, location: 'City | Unknown | Books' },
        c7: { ...shop, locationTag: 'Inside' },
        c8: { ...shop, name: 'Beach', location: 'City | North | Beach', lot: '', locationTag: 'Outdoor' },
        c9: { name: 'Legacy', at: 'n0' },
    } }, { sites });
    assert.deepEqual(Object.keys(merged.context), ['c1', 'c8', 'c9']);
    const saved = resolveWorldSpec(JSON.parse(JSON.stringify(merged)));
    const edited = mergeWorldSpec(saved, { context: { c1: { description: 'Old shop' } } }, { sites });
    const target = edited.context.c1;
    assert.equal(target.at, 'n0');
    assert.equal(target.location, 'City | North | Books');
    assert.equal(target.lot, 'Books');
    assert.equal(target.locationTag, 'Indoor');
    assert.equal(target.description, 'Old shop');
    assert.equal(edited.context.c8.lot, '');
    assert.equal(edited.context.c9.location, undefined);
});
