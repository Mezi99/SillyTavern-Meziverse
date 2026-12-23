import test from 'node:test';
import assert from 'node:assert/strict';

import {
    buildLastSeen,
    buildThreads,
    metaLine,
    ordinalLabel,
    personKey,
    stopCount,
    summaryLine,
    threadSegments,
} from '../src/mapthreads.js';

/** A tiny synthetic atlas; observations carry only what the map gives us. */
function atlasOf(rows, names = {}) {
    const nodes = {};
    for (const [id, name] of Object.entries(names)) nodes[id] = { id, name, key: id };
    return {
        nodes,
        observations: rows.map(([nodeId, present, date = '', time = ''], i) => ({
            nodeId,
            present,
            date,
            time,
            at: { msgIndex: i },
        })),
    };
}

test('mapthreads: names group by exact folded spelling, never by first name or alias', () => {
    const atlas = atlasOf(
        [
            ['n1', ['Mara Vane', 'Kai'], 'Monday, May 1'],
            ['n2', ['mara  vane'], 'Tuesday, May 2'],
            ['n3', ['Mara', 'Kai'], 'Wednesday, May 3'],
        ],
        { n1: 'Hall', n2: 'Yard', n3: 'Kitchen' },
    );
    const { people, byKey } = buildThreads(atlas);
    const maraVane = byKey[personKey('Mara Vane')];
    const mara = byKey[personKey('Mara')];
    assert.ok(maraVane, 'the folded spelling lands on one key');
    assert.ok(mara, 'a shorter name is a different person');
    assert.notEqual(maraVane.key, mara.key);
    // the two spellings tie in count; the latest one wins the display
    assert.equal(maraVane.name, 'mara  vane');
    assert.equal(maraVane.appearanceCount, 2);
    assert.equal(mara.appearanceCount, 1);
    assert.equal(people.length, 3);
});

test('mapthreads: stops collapse consecutive scenes at one place and keep returns', () => {
    const atlas = atlasOf(
        [
            ['a', ['Alice'], 'Day 1'],
            ['a', ['Alice'], 'Day 2'],
            ['b', ['Alice'], 'Day 3'],
            ['a', ['Alice'], 'Day 4'],
            ['b', ['Alice'], 'Day 5'],
        ],
        { a: 'Hall', b: 'Yard' },
    );
    const alice = buildThreads(atlas).byKey[personKey('Alice')];
    assert.deepEqual(alice.stops, ['a', 'b', 'a', 'b']);
    assert.equal(alice.placeCount, 2);
    assert.equal(alice.appearanceCount, 5);
    assert.equal(alice.visits.length, 2);
    assert.deepEqual(alice.visits.find(v => v.nodeId === 'a'), { nodeId: 'a', first: 0, last: 2, count: 2 });
    assert.deepEqual(alice.visits.find(v => v.nodeId === 'b'), { nodeId: 'b', first: 1, last: 3, count: 2 });
    assert.equal(alice.lastNodeId, 'b');
    assert.equal(alice.lastDate, 'Day 5');
    assert.equal(stopCount(alice, 'a'), 2);
    assert.equal(stopCount(alice, 'z'), 0);
    assert.deepEqual(threadSegments(alice).map(s => [s.from, s.to]), [['a', 'b'], ['b', 'a'], ['a', 'b']]);
});

test('mapthreads: ordinals show the first visit and ×count, as the design asks', () => {
    const atlas = atlasOf(
        [
            ['a', ['Alice']],
            ['b', ['Alice']],
            ['c', ['Alice']],
            ['b', ['Alice']],
        ],
        { a: 'A', b: 'B', c: 'C' },
    );
    const alice = buildThreads(atlas).byKey[personKey('Alice')];
    assert.equal(ordinalLabel(alice, 'a'), '1');
    assert.equal(ordinalLabel(alice, 'b'), '2\u00d72', 'second stop, seen twice');
    assert.equal(ordinalLabel(alice, 'c'), '3');
    assert.equal(ordinalLabel(alice, 'missing'), '');
});

test('mapthreads: summaries keep place/date wording and the raw dates', () => {
    const atlas = atlasOf(
        [
            ['a', ['Alice'], 'Day 1'],
            ['b', ['Alice'], 'Friday, March 13, 2026'],
        ],
        { a: 'Hall', b: 'Yard' },
    );
    const alice = buildThreads(atlas).byKey[personKey('Alice')];
    const place = id => atlas.nodes[id]?.name || '';
    assert.equal(summaryLine(alice, place), '2 places \u00b7 last seen Yard, Friday, March 13, 2026');
    assert.equal(metaLine(alice, place), '2 places \u00b7 last Yard');

    const one = buildThreads(atlasOf([['a', ['Bob'], 'Day 1']], { a: 'Dining Hall' })).byKey[personKey('Bob')];
    assert.equal(summaryLine(one, id => ({ a: 'Dining Hall' }[id])), '1 place \u00b7 seen only at Dining Hall');
    assert.equal(metaLine(one, id => ({ a: 'Dining Hall' }[id])), '1 place \u00b7 only Dining Hall');
    assert.equal(summaryLine(null, place), '');
});

test('mapthreads: picks the most frequent spelling and breaks ties by the latest', () => {
    const atlas = atlasOf(
        [
            ['a', ['Mara'], 'Day 1'],
            ['b', ['MARA'], 'Day 2'],
            ['c', ['Mara'], 'Day 3'],
        ],
        { a: 'A', b: 'B', c: 'C' },
    );
    assert.equal(buildThreads(atlas).byKey[personKey('Mara')].name, 'Mara');
    const tied = atlasOf(
        [
            ['a', ['Mara'], 'Day 1'],
            ['b', ['MARA'], 'Day 2'],
        ],
        { a: 'A', b: 'B' },
    );
    assert.equal(buildThreads(tied).byKey[personKey('Mara')].name, 'MARA');
});

test('mapthreads: ignores empty names, missing nodes and unplaced scenes; keeps story order', () => {
    const atlas = atlasOf(
        [
            ['a', ['Alice']],
            ['missing', ['Ghost']],
            ['b', ['', '  ', 'Alice']],
            [null, ['Nobody']],
        ],
        { a: 'A', b: 'B' },
    );
    const { people } = buildThreads(atlas);
    assert.deepEqual(people.map(p => p.name), ['Alice']);
    assert.deepEqual(people[0].stops, ['a', 'b']);
    assert.deepEqual(buildThreads(null).people, []);
    assert.deepEqual(buildThreads({}).people, []);
});

test('mapthreads: people are ordered most recently seen first', () => {
    const atlas = atlasOf(
        [
            ['a', ['Older', 'Newer']],
            ['b', ['Newer']],
        ],
        { a: 'A', b: 'B' },
    );
    const { people } = buildThreads(atlas);
    assert.deepEqual(people.map(p => p.name), ['Newer', 'Older']);
});

test('mapthreads: Last seen keeps only each person\'s latest place, grouped by place', () => {
    const atlas = atlasOf(
        [
            ['a', ['Alice', 'Bob'], 'Day 1'],
            ['b', ['Alice', 'Cara'], 'Day 2'],
            ['c', ['Bob'], 'Day 3'],
        ],
        { a: 'Hall', b: 'Yard', c: 'Kitchen' },
    );
    const threads = buildThreads(atlas);
    const last = buildLastSeen(atlas, threads);
    const byName = Object.fromEntries(last.groups.flatMap(g => g.people.map(p => [p.name, { nodeId: g.nodeId, p }])));
    assert.equal(byName.Alice.nodeId, 'b');
    assert.equal(byName.Alice.p.date, 'Day 2');
    assert.equal(byName.Bob.nodeId, 'c');
    assert.equal(byName.Cara.nodeId, 'b');
    // at Yard: Alice is newer than Cara, so she sits first in the group
    const yard = last.byNode.b;
    assert.deepEqual(yard.people.map(p => p.name), ['Alice', 'Cara']);
    assert.equal(last.groups.length, 2);
    // nothing but latest: Bob's Day 1 stop in the Hall is not repeated there
    assert.equal(last.byNode.a, undefined);
    assert.deepEqual(buildLastSeen(null).groups, []);
});
