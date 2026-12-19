import test from 'node:test';
import assert from 'node:assert/strict';

import { planLayout, planRooms, roomSize, sharedWall, UNIT, fitLabel, LABEL_CHAR, placeLotName } from '../src/mapplan.js';

const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

const roomsOf = names => names.map((name, i) => ({ id: `r${i}`, name }));
const pairsAmong = (rooms, pairs) => {
    const ids = new Set(rooms.map(r => r.id));
    return pairs.filter(([a, b]) => ids.has(a) && ids.has(b));
};

test('roomSize is fixed by the name and the seed - never by chance', () => {
    const names = ['Living room', 'Kitchen', 'Main hallway', 'Pantry', 'The great hall', 'Bathroom', 'Bridge', 'Study'];
    for (const name of names) {
        assert.deepEqual(roomSize(name, 'mike'), roomSize(name, 'mike'), `${name} draws the same size on every call`);
    }
    // The classes come from the name alone.
    assert.equal(roomSize('Main hallway', 'mike').cls, 'hall');
    assert.deepEqual([roomSize('Main hallway', 'mike').w, roomSize('Main hallway', 'mike').h], [9, 2]);
    assert.equal(roomSize('Pantry', 'mike').cls, 'small');
    assert.equal(roomSize('The great hall', 'mike').cls, 'large');
    assert.equal(roomSize('Bridge', 'mike').cls, 'large');
    assert.equal(roomSize('Study', 'mike').cls, 'med');
    assert.equal(roomSize('Courtyard', 'mike').open, true, 'a courtyard is open ground');
    assert.equal(roomSize('Fire escape', 'mike').open, true);
    assert.equal(roomSize('Kitchen', 'mike').open, false);
    // The seed may turn the dice - two houses must not always agree.
    assert.ok(
        names.some(name => JSON.stringify(roomSize(name, 'anna')) !== JSON.stringify(roomSize(name, 'mike'))),
        'across a set of names, two seeds must differ somewhere');
    // ...but size never depends on anything else: same name + seed, same size.
    for (const name of names) {
        const a = roomSize(name, 'anna');
        const b = roomSize(name, 'anna');
        assert.equal(a.w * a.h, b.w * b.h);
    }
});

test('a room never moves once placed - the first k rooms are the prefix of the full plan', () => {
    const names = ['Living room', 'Kitchen', 'Hallway', 'Bedroom', 'Bathroom', 'Study', 'Pantry', 'Balcony', 'Cellar', 'Garage'];
    const rooms = roomsOf(names);
    const pairs = [
        ['r0', 'r1'], ['r1', 'r2'], ['r2', 'r3'], ['r2', 'r4'], ['r0', 'r5'],
        ['r5', 'r6'], ['r3', 'r7'], ['r7', 'r8'], ['r8', 'r9'], ['r1', 'r9'],
    ];
    const seed = 'mike';
    const full = planRooms(rooms, pairs, seed).rooms;
    for (let k = 1; k <= rooms.length; k++) {
        const prefix = planRooms(rooms.slice(0, k), pairsAmong(rooms.slice(0, k), pairs), seed).rooms;
        assert.equal(prefix.length, k);
        for (let i = 0; i < k; i++) {
            for (const key of ['x', 'y', 'w', 'h']) {
                assert.equal(
                    prefix[i][key], full[i][key],
                    `room ${i} (${names[i]}) ${key} must not move when room ${k} arrives`);
            }
        }
    }
});

test('no two rooms overlap - 24 rooms, a hub with six spokes, several seeds', () => {
    const names = [
        'Living room', 'Kitchen', 'Hallway', 'Bedroom', 'Bathroom', 'Study', 'Pantry', 'Balcony',
        'Cellar', 'Garage', 'Attic', 'Dining room', 'Library', 'Nursery', 'Laundry', 'Closet',
        'Guest room', 'Office', 'Vault', 'Med bay', 'Engine room', 'Cargo hold', 'Stairwell', 'Lobby',
    ];
    // r0 is the hub, spoken from six rooms - its sides saturate and later
    // rooms must land further out (and still overlap nothing).
    const pairs = [
        ['r0', 'r1'], ['r0', 'r2'], ['r0', 'r3'], ['r0', 'r4'], ['r0', 'r5'], ['r0', 'r6'],
        ['r7', 'r8'], ['r9', 'r10'], ['r11', 'r12'], ['r13', 'r14'], ['r15', 'r16'],
    ];
    for (const seed of ['anna', 'mike', 'kestrel']) {
        const { rooms } = planRooms(roomsOf(names), pairs, seed);
        assert.equal(rooms.length, names.length, `seed ${seed}: every room is placed`);
        for (const r of rooms) {
            assert.ok(
                [r.x, r.y, r.w, r.h].every(Number.isFinite),
                `seed ${seed}: ${r.name} has finite geometry`);
        }
        for (let i = 0; i < rooms.length; i++) {
            for (let j = i + 1; j < rooms.length; j++) {
                assert.ok(
                    !overlaps(rooms[i], rooms[j]),
                    `seed ${seed}: ${rooms[i].name} and ${rooms[j].name} must not overlap`);
            }
        }
    }
});

test('doors only on shared walls; a walk that touches nothing stays a trail', () => {
    const names = ['Pantry', 'Kitchen', 'Hallway', 'Bedroom', 'Bathroom', 'Study', 'Living room', 'Balcony'];
    const rooms = roomsOf(names);
    const pairs = [
        ['r0', 'r1'], ['r1', 'r2'], ['r2', 'r3'], ['r2', 'r4'], ['r0', 'r5'], ['r3', 'r6'], ['r6', 'r7'],
    ];
    // The saturated case too: a tiny hub with big rooms spoken from every
    // side - later rooms land beyond the edge and their walks stay trails.
    const crowded = roomsOf(['Pantry', 'Living room', 'Great hall', 'Ballroom', 'Hangar', 'Cargo hold', 'Ward', 'Lobby', 'Engine room']);
    const crowdedPairs = crowded.slice(1).map(r => ['r0', r.id]);
    const runs = ['anna', 'mike', 'kestrel'].flatMap(seed => [
        { seed, fixture: 'small house', pairs, ...planRooms(rooms, pairs, seed) },
        { seed, fixture: 'saturated hub', pairs: crowdedPairs, ...planRooms(crowded, crowdedPairs, seed) },
    ]);
    let sawTrail = false;
    for (const run of runs) {
        const byId = Object.fromEntries(run.rooms.map(r => [r.id, r]));
        assert.equal(
            run.doors.length + run.trails.length,
            new Set(run.pairs.map(([a, b]) => [a, b].sort().join('|'))).size,
            `seed ${run.seed}/${run.fixture}: every walked pair lands in exactly one door or trail`);
        for (const door of run.doors) {
            const wall = sharedWall(byId[door.a], byId[door.b]);
            assert.ok(wall, `seed ${run.seed}/${run.fixture}: a door needs a shared wall (${door.a}/${door.b})`);
            assert.ok(wall.to - wall.from >= 2, `seed ${run.seed}/${run.fixture}: the shared wall is at least 2 units`);
            assert.equal(door.at, wall.at);
            assert.equal(door.from, wall.from);
            assert.equal(door.to, wall.to);
            assert.equal(door.width, Math.min(2, wall.to - wall.from));
            assert.ok(
                door.start >= wall.from && door.start + door.width <= wall.to,
                `seed ${run.seed}/${run.fixture}: the door lies inside the shared span`);
            assert.ok(
                door.into === door.a || door.into === door.b,
                `seed ${run.seed}/${run.fixture}: the door swings into one of its two rooms`);
        }
        for (const [a, b] of run.trails) {
            sawTrail = true;
            assert.equal(sharedWall(a, b), null, `seed ${run.seed}/${run.fixture}: a trail is a pair that shares no wall`);
        }
    }
    assert.ok(sawTrail, 'at least one walked pair must land in trails (the saturated-hub case)');
});

test('a room is never dropped - even when every anchor side is blocked', () => {
    // A tiny hub with big rooms spoken from every side: the sides saturate
    // and later rooms end up beyond the edge - but they END UP.
    const names = ['Pantry', 'Living room', 'Great hall', 'Ballroom', 'Hangar', 'Cargo hold', 'Ward', 'Lobby', 'Engine room'];
    const rooms = roomsOf(names);
    const pairs = rooms.slice(1).map(r => ['r0', r.id]);
    for (const seed of ['anna', 'mike', 'kestrel']) {
        const out = planRooms(rooms, pairs, seed).rooms;
        assert.equal(out.length, names.length, `seed ${seed}: nobody is dropped`);
        for (const r of out) {
            assert.ok([r.x, r.y, r.w, r.h].every(Number.isFinite), `seed ${seed}: ${r.name} has finite geometry`);
        }
        for (let i = 0; i < out.length; i++) {
            for (let j = i + 1; j < out.length; j++) {
                assert.ok(!overlaps(out[i], out[j]), `seed ${seed}: fallback placement still respects the others`);
            }
        }
    }
});

test('two houses with the same rooms draw two different plans', () => {
    const names = ['Living room', 'Kitchen', 'Hallway', 'Bedroom', 'Bathroom'];
    const rooms = roomsOf(names);
    const pairs = [['r0', 'r1'], ['r1', 'r2'], ['r2', 'r3'], ['r2', 'r4']];
    const anna = planRooms(rooms, pairs, 'anna').rooms;
    const mike = planRooms(rooms, pairs, 'mike').rooms;
    assert.notDeepEqual(
        anna.map(r => [r.x, r.y]),
        mike.map(r => [r.x, r.y]),
        "Anna's and Mike's houses must not be identical plans");
    // ...and one house always redraws the same way.
    assert.deepEqual(
        planRooms(rooms, pairs, 'anna').rooms,
        anna,
        'the same seed draws the same plan again');
});

test('sharedWall: exactly touching, 2 units minimum, corners share nothing', () => {
    const A = { x: 0, y: 0, w: 4, h: 4 };
    assert.deepEqual(sharedWall(A, { x: 4, y: 1, w: 3, h: 2 }), { vertical: true, at: 4, from: 1, to: 3 });
    assert.deepEqual(sharedWall(A, { x: 1, y: 4, w: 2, h: 3 }), { vertical: false, at: 4, from: 1, to: 3 });
    assert.equal(sharedWall(A, { x: 5, y: 0, w: 2, h: 2 }), null, 'one unit apart shares nothing');
    assert.equal(sharedWall(A, { x: 4, y: 0, w: 2, h: 1 }), null, 'a 1-unit sliver is below the door minimum');
    assert.equal(sharedWall(A, { x: 3, y: 3, w: 2, h: 2 }), null, 'a corner touch shares nothing');
    assert.ok(UNIT > 0, 'the grid has a unit');
});

test('planLayout: the first room IS the container\u2019s origin, and pixels keep their grid twins', () => {
    const rooms = roomsOf(['Living room', 'Kitchen', 'Hallway']);
    const built = planLayout(rooms, [['r0', 'r1'], ['r1', 'r2']], 'mike');
    const first = built.rooms[0];
    assert.equal(first.x + first.w / 2, 0, "the first room's centre sits on the container's origin");
    assert.equal(first.y + first.h / 2, 0);
    for (const r of built.rooms) {
        assert.equal(r.w, r.gw * UNIT, `${r.name}: pixels are the grid times UNIT`);
        assert.equal(r.h, r.gh * UNIT);
        assert.ok(Number.isFinite(r.x) && Number.isFinite(r.y), `${r.name}: finite position`);
    }
    assert.ok(built.box.x1 > built.box.x0 && built.box.y1 > built.box.y0, 'the plan has a box');
    assert.ok(built.inner > 0 && Number.isFinite(built.inner), 'the enclosure reach is finite');
    for (const [a, b] of built.trails) assert.ok(a && b && a.id !== b.id, 'trails carry real rooms');
    for (const door of built.doors) {
        assert.ok(Number.isFinite(door.at) && Number.isFinite(door.start) && Number.isFinite(door.width),
            'door pixels are finite');
        assert.equal(door.width, door.g.width * UNIT, 'the grid twin matches');
    }
});

test('room tone comes from the name - cool service, stone passages, warm living (3.2)', () => {
    assert.equal(roomSize('Kitchen', 'm').tone, 'cool');
    assert.equal(roomSize('The kitchen hallway', 'm').tone, 'cool', 'COOL is tested first - a kitchen hallway is a kitchen');
    assert.equal(roomSize('Bath', 'm').tone, 'cool');
    assert.equal(roomSize('Main hallway', 'm').tone, 'stone');
    assert.equal(roomSize('East Corridor', 'm').tone, 'stone');
    assert.equal(roomSize('Lobby', 'm').tone, 'stone');
    assert.equal(roomSize('Living Room', 'm').tone, 'warm');
    assert.equal(roomSize("Jin's Bedroom", 'm').tone, 'warm');
    assert.equal(roomSize('Private Study', 'm').tone, 'warm');
    const built = planLayout([{ id: 'k', name: 'Kitchen' }, { id: 'h', name: 'Main hallway' }, { id: 'l', name: 'Living Room' }], [['k', 'h'], ['h', 'l']], 'm');
    assert.deepEqual(Object.fromEntries(built.rooms.map(r => [r.name, r.tone])),
        { Kitchen: 'cool', 'Main hallway': 'stone', 'Living Room': 'warm' },
        'the layout carries the tone through to the render');
});

test('fitLabel: every name fits its room - two lines at most, or an ellipsis (4.2)', () => {
    const names = ['Living Room', "Jin's Bedroom", 'Dining Area', 'Hallway', 'Kitchen', "Apprentices' Dormitory", 'Closet', 'The extraordinarily long gallery of mirrors', 'Bath'];
    const rooms = [[24, 24], [32, 24], [40, 40], [48, 40], [56, 56], [64, 56], [72, 16], [30, 22]];
    for (const name of names) {
        for (const [w, h] of rooms) {
            const fit = fitLabel(name, w, h);
            assert.ok(fit.lines.length <= 2, `${name} in ${w}x${h}: at most two lines`);
            const widest = Math.max(...fit.lines.map(line => line.length * fit.size * LABEL_CHAR));
            const clipped = fit.lines.some(line => line.endsWith('\u2026'));
            assert.ok(widest <= w - 4 || clipped, `${name} in ${w}x${h}: fits, or clips with an ellipsis`);
            if (!clipped) assert.ok(fit.size >= 6.4 - 1e-6, `${name} in ${w}x${h}: never below the minimum`);
        }
    }
    assert.equal(fitLabel('Hallway', 72, 16).lines.length, 1, 'a hallway keeps one line at base size');
    assert.deepEqual(fitLabel('Dining Area', 40, 40).lines, ['Dining', 'Area'], 'the two-line split reads as words');
    assert.ok(fitLabel('The extraordinarily long gallery of mirrors', 24, 24).lines[0].endsWith('\u2026'), 'a closet clips');
});

test('placeLotName: free anchor wins, collisions nudge, a lot name is never dropped (4.3)', () => {
    const block = { x0: 0, y0: 0, x1: 100, y1: 80 };
    const site = { name: 'Maison 78', size: 12.5, ls: 0.6, cx: 50, block, inner: false };
    const free = placeLotName(site, []);
    assert.equal(free.baseline, block.y0 - 14, 'the site name sits above its block first');
    assert.deepEqual(placeLotName(site, []), free, 'deterministic');

    const above = { x: -60, y: -17, w: 220, h: 15 };    // the first anchor's box only
    const second = placeLotName(site, [above]);
    assert.equal(second.baseline, block.y1 + 17, 'below the block next');

    const below = { x: -60, y: 82, w: 220, h: 40 };    // together: both anchors covered
    const nudged = placeLotName(site, [above, below]);
    assert.equal(nudged.baseline, block.y0 - 14 - site.size * 1.5, 'then the first anchor nudged outward in label-scaled steps');

    const inner = { name: 'CHOI APARTMENT', size: 8.2, ls: 1.3, cx: 50, block, inner: true };
    assert.equal(placeLotName(inner, []).baseline, block.y1 + 17, 'an inner plate names itself below its block first');
    const crowd = Array.from({ length: 14 }, (_, k) => ({ x: -60, y: -200 + k * 30, w: 220, h: 26 }));
    const kept = placeLotName(inner, crowd);
    assert.ok(Number.isFinite(kept.baseline), 'even a fully crowded plate keeps its name - never dropped');
});
