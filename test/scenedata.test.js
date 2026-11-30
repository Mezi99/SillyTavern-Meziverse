import test from 'node:test';
import assert from 'node:assert/strict';

import {
    buildPlaceTree,
    buildReview,
    exactRows,
    matchesRow,
    planEdits,
    renameChanges,
} from '../src/scenedata.js';

/* Synthetic scene tags only - the same grammar the story writes. */
const scene = (location, { time = '09:00', weather = 'Clear, 12C', date = 'Day 1', present = 'Eli' } = {}) => {
    const attrs = [
        `date="${date}"`,
        time ? `time="${time}"` : '',
        weather ? `weather="${weather}"` : '',
        `location="${location}"`,
        present ? `present="${present}"` : '',
    ].filter(Boolean).join(' ');
    return `<scene ${attrs} />`;
};

const messagesOf = (...texts) => texts.map(mes => ({ mes }));

test('buildReview keeps the write ordinal separate from the usable-scene ordinal', () => {
    // The middle tag is complete but too thin for describeScenes to show. It
    // still counts for editSceneAttrs, so the third row must write at tag 2.
    const text = [
        scene('USA | House'),
        '<scene />',
        scene('USA | Diner'),
    ].join('\n');
    const { rows } = buildReview(messagesOf(text));

    assert.equal(rows.length, 2);
    assert.deepEqual(rows.map(row => row.at), [0, 2]);
    assert.deepEqual(rows.map(row => row.tagIndex), [0, 1]);
    assert.deepEqual(rows[1].levels, ['USA', 'Diner']);
});

test('buildReview reads only the selected swipe', () => {
    const hotel = scene('USA | Hotel | Lobby');
    const docks = scene('USA | Docks | Pier 9');
    const message = { mes: hotel, swipes: [hotel, docks], swipe_id: 1 };

    assert.deepEqual(buildReview([message]).rows[0].levels, ['USA', 'Docks', 'Pier 9']);
});

test('the guide flags spelling drift toward the spelling the story uses more', () => {
    const common = scene('USA | Springfield | Blackwood Manor');
    const texts = [common, common, scene('USA | Springfield | Blackwood Mannor')];
    const { rows } = buildReview(messagesOf(...texts));
    const typo = rows.find(row => row.placeKey.includes('Mannor'));

    assert.ok(typo);
    assert.ok(typo.hard);
    assert.deepEqual(typo.flags.find(flag => flag.key === 'typo')?.kind, 'typo');
    assert.deepEqual(typo.fix.levels, ['USA', 'Springfield', 'Blackwood Manor']);
});

test('a digit-only difference is not a flag, even when one spelling is rarer', () => {
    const pier9 = scene('USA | Docks | Pier 9');
    const texts = [pier9, pier9, scene('USA | Docks | Pier 10')];
    const { rows } = buildReview(messagesOf(...texts));
    const ten = rows.find(row => row.placeKey.endsWith('Pier 10'));

    assert.ok(ten);
    assert.equal(ten.hard, false);
    assert.equal(ten.flags.some(flag => flag.key === 'typo'), false);
    assert.equal(ten.flags.some(flag => flag.key.startsWith('map-')), false);
});

test('a shallow location with a deeper same-named leaf suggests its parents', () => {
    const { rows } = buildReview(messagesOf(scene('Office'), scene('Building | Office')));
    const short = rows.find(row => row.placeKey === 'Office');

    assert.ok(short?.hard);
    assert.equal(short.flags.find(flag => flag.key === 'parents')?.kind, 'parents');
    assert.deepEqual(short.fix.levels, ['Building', 'Office']);
});

test('two houses\' kitchens are distinct, not a missing-parents case', () => {
    const { rows } = buildReview(messagesOf(
        scene('USA | New York City | Brooklyn | Johanson House | Kitchen'),
        scene('USA | New York City | Manhattan | Choi Residence | Kitchen'),
    ));
    const choi = rows.find(row => row.placeKey.includes('Choi Residence'));

    assert.ok(choi);
    assert.equal(choi.flags.some(flag => flag.key === 'parents'), false);
    assert.equal(choi.fix, null);
    assert.equal(choi.hard, false);
});

test('a real parents flag offers the full path and a split, and either settles it for good', () => {
    const story = messagesOf(scene('Office'), scene('Building | Office'));
    const first = buildReview(story);
    const short = first.rows.find(row => row.placeKey === 'Office');
    const flag = short?.flags.find(item => item.key === 'parents');

    assert.ok(flag);
    // Merging with the deeper place is the fix's own rewrite ("Use …"), so no
    // `same` choice duplicates it. The split - "Different place" - is the only
    // verdict, because separate places have nothing to write.
    assert.equal(flag.choices.filter(choice => choice.kind === 'same').length, 0);
    assert.equal(flag.choices.filter(choice => choice.kind === 'unique').length, 1);
    assert.deepEqual(short.fix.levels, ['Building', 'Office']);
    assert.equal(short.fix.label, 'Use Building › Office');

    const settled = buildReview(story, { verdicts: { unique: [short.nodeKey] } });
    assert.ok(settled.rows.every(row => !row.flags.some(item => item.key === 'parents')));

    // The fix itself settles it with no verdict at all: the written tag now
    // carries the full chain, so the suspicion cannot come back.
    const writes = planEdits(first.rows, [{ id: short.id, levels: short.fix.levels }]);
    assert.equal(writes.length, 1);
    assert.ok(writes[0].after.includes('location="Building | Office"'));
    const merged = buildReview(messagesOf(writes[0].after, scene('Building | Office')));
    assert.ok(merged.rows.every(row => row.flags.length === 0 && !row.hard));
});

test('the by-place tree keeps vehicles off the places shelf', () => {
    const { rows } = buildReview(messagesOf(
        scene('USA | House'),
        scene('USA | En Route | Jin\'s Lotus Emira | Cockpit'),
    ));
    const tree = buildPlaceTree(rows);
    const flat = node => [node.name, ...node.children.flatMap(flat)];

    assert.ok(tree.placeRoots.some(node => node.name === 'USA'));
    assert.ok(!tree.placeRoots.flatMap(flat).includes('En Route'));
    assert.ok(tree.vehicleRoots.flatMap(flat).includes('En Route'));
    assert.equal(tree.roots.length, tree.placeRoots.length + tree.vehicleRoots.length);
});

test('En Route vehicle rooms never borrow land parents or another vehicle', () => {
    const { rows, summary } = buildReview(messagesOf(
        scene('Corporate Space | En Route | CV-7742 Shuttle | Cockpit'),
        scene('Corporate Space | Helios-9 | En Route | Mira Spaceship | Cockpit'),
        scene('Cockpit'),
    ));

    // The guide's typo/parent checks are land checks. A ship's cockpit is not
    // a shallow form of either land place, and `En Route` is not a parent.
    assert.ok(rows.every(row => !row.flags.some(flag => flag.key === 'parents' || flag.key === 'typo')));
    assert.ok(rows.every(row => !row.fix));
    assert.equal(summary.places, 1, 'only the land place counts as a place');
});

test('the same vehicle room under different route context stays one vehicle space', () => {
    const { rows } = buildReview(messagesOf(
        scene('USA | En Route | Mira Spaceship | Cockpit'),
        scene('Japan | En Route | Mira Spaceship | Cockpit'),
    ));

    assert.deepEqual(rows.map(row => row.levels), [
        ['USA', 'En Route', 'Mira Spaceship', 'Cockpit'],
        ['Japan', 'En Route', 'Mira Spaceship', 'Cockpit'],
    ]);
    assert.ok(rows.every(row => !row.flags.some(flag => flag.key === 'parents' || flag.key === 'typo')));
});

test('missing time and weather are soft chips, never a hard flag', () => {
    const { rows } = buildReview(messagesOf(scene('Home', { time: '', weather: '' })));
    const keys = rows[0].flags.map(flag => flag.key);

    assert.ok(keys.includes('soft-time'));
    assert.ok(keys.includes('soft-weather'));
    assert.equal(rows[0].hard, false);
});

test('the map\'s similar-place flag joins the story flags', () => {
    const hotel = scene('USA | Grand Hotel');
    const { rows } = buildReview(messagesOf(hotel, hotel, scene('USA | Grand Hotel Annex')));
    const annex = rows.find(row => row.placeKey.endsWith('Grand Hotel Annex'));

    assert.ok(annex?.hard);
    assert.equal(annex.flags.find(flag => flag.key === 'map-same')?.kind, 'similar');

    // A merge carries the twin's full chain: that is what the edit writes.
    const merge = annex.flags.find(flag => flag.key === 'map-same')
        ?.choices.find(choice => choice.kind === 'same');
    assert.ok(merge);
    assert.deepEqual(merge.levels, ['USA', 'Grand Hotel']);
});

test('a bare third kitchen offers both existing kitchens and a third place, and a verdict settles them', () => {
    const story = messagesOf(
        scene('USA | Jammie’s house | Kitchen'),
        scene('USA | Choi residence | Kitchen'),
        scene('Kitchen'),
    );
    const first = buildReview(story);
    const bare = first.rows[2];
    const flag = bare.flags.find(item => item.key.startsWith('map-ambiguous'));

    assert.ok(flag);
    assert.equal(flag.choices.filter(choice => choice.kind === 'same').length, 2);
    assert.equal(flag.choices.filter(choice => choice.kind === 'unique').length, 1);
    for (const choice of flag.choices.filter(item => item.kind === 'same')) {
        assert.deepEqual(choice.levels.slice(-1), ['Kitchen']);
        assert.equal(choice.levels.length, 3, 'a merge carries the twin\'s full chain');
    }

    // One of those choices is the place the bare tag already healed onto.
    // Settling it by name must clear the whole suspicion, not just its row.
    const hereChoice = flag.choices.find(choice => choice.kind === 'same'
        && choice.keys[0] === choice.keys[1]);
    assert.ok(hereChoice);
    const settledHere = buildReview(story, { verdicts: { same: [hereChoice.keys] } });
    assert.ok(settledHere.rows.every(row => row.flags.length === 0 && !row.hard));

    const keys = [...new Set(first.rows.map(row => row.nodeKey).filter(Boolean))].sort();
    assert.equal(keys.length, 2);
    const settled = buildReview(story, { verdicts: { unique: keys } });

    assert.ok(settled.rows.every(row => row.flags.length === 0 && !row.hard));
});

test('a Same as choice merges by rewriting the tag, never by suppressing the flag', () => {
    const story = messagesOf(
        scene('USA | Jammie’s house | Kitchen'),
        scene('USA | Choi residence | Kitchen'),
        scene('Kitchen'),
    );
    const first = buildReview(story);
    const bare = first.rows[2];
    const flag = bare.flags.find(item => item.key.startsWith('map-ambiguous'));
    const merge = flag.choices.find(choice => choice.kind === 'same' && choice.keys[0] === choice.keys[1]);

    assert.ok(merge);
    const writes = planEdits(first.rows, [{ id: bare.id, levels: merge.levels }]);
    assert.equal(writes.length, 1);
    assert.ok(writes[0].after.includes(`location="${merge.levels.join(' | ')}"`));

    // The rewritten story needs no verdict to stay quiet - the tag itself now
    // says which kitchen it is, and it survives any reload.
    const merged = buildReview([story[0], story[1], { mes: writes[0].after }]);
    assert.ok(merged.rows.every(row => row.flags.length === 0 && !row.hard));
});

test('a saved same-place verdict clears the similar-place flag in the review', () => {
    const story = messagesOf(scene('USA | Grand Hotel'), scene('USA | Grand Hotel Annex'));
    const first = buildReview(story);
    const annex = first.rows.find(row => row.placeKey.endsWith('Annex'));
    const keys = [first.rows[0].nodeKey, annex.nodeKey];

    assert.ok(annex.flags.some(flag => flag.key === 'map-same'));
    const settled = buildReview(story, { verdicts: { same: [keys] } });

    assert.ok(settled.rows.every(row => row.flags.length === 0 && !row.hard));
});

test('buildPlaceTree folds spelling drift into one node and roots are populated', () => {
    const texts = [
        scene("St. Vincent's | Hall"),
        scene("St. Vincent's | Hall"),
        scene('St Vincents | Cupboard'),
    ];
    const { rows } = buildReview(messagesOf(...texts));
    const { roots, byKey } = buildPlaceTree(rows);

    assert.equal(roots.length, 1);
    assert.equal(roots[0].all.length, 3);
    assert.equal(roots[0].children.length, 2);
    assert.equal(byKey.get(roots[0].key), roots[0]);

    const changes = renameChanges(rows, roots[0], 'St Vincent');
    assert.equal(changes.length, 3);
    assert.ok(changes.every(change => change.levels[0] === 'St Vincent'));
});

test('search covers places, cast, date, time and message number', () => {
    const { rows } = buildReview(messagesOf(scene('USA | House', { present: 'Mike', date: 'Day 9', time: '18:40' })));
    const row = rows[0];

    assert.equal(matchesRow(row, 'house'), true);
    assert.equal(matchesRow(row, 'mike'), true);
    assert.equal(matchesRow(row, 'day 9'), true);
    assert.equal(matchesRow(row, '18:40'), true);
    assert.equal(matchesRow(row, '#1'), true);
    assert.equal(matchesRow(row, 'nowhere'), false);
});

test('planEdits groups a message into one write and drops no-ops', () => {
    const text = [scene('A | One'), scene('A | Two'), scene('A | Three')].join('\n');
    const { rows } = buildReview(messagesOf(text));
    const writes = planEdits(rows, [
        { id: rows[0].id, levels: ['X', 'One'] },
        { id: rows[1].id, levels: rows[1].levels },
        { id: rows[2].id, levels: ['X', 'Three'] },
    ]);

    assert.equal(writes.length, 1);
    assert.equal(writes[0].msgIndex, 0);
    assert.equal(writes[0].edits, 2);
    assert.equal(writes[0].before, text);
    assert.equal(writes[0].after.includes('location="X | One"'), true);
    assert.equal(writes[0].after.includes('location="X | Three"'), true);
    assert.equal(writes[0].after.includes('location="A | Two"'), true);
});

test('planEdits refuses a row whose tag no longer matches what it shows', () => {
    const text = [scene('A | One'), scene('B | Two')].join('\n');
    const { rows } = buildReview(messagesOf(text));

    // A stale ordinal would otherwise rewrite the first tag with the second
    // row's location - the live malformed-tag bug.
    rows[1].at = 0;
    assert.deepEqual(planEdits(rows, [{ id: rows[1].id, levels: ['X', 'Two'] }]), []);
});

test('exactRows targets the same written location, not merely a folded twin', () => {
    const { rows } = buildReview(messagesOf(
        scene("St. Vincent's | Hall"),
        scene('St Vincents | Hall'),
        scene('St Vincents | Hall'),
        scene('St Vincents | Cupboard'),
    ));

    assert.equal(exactRows(rows, rows[0]).length, 1);
    assert.equal(exactRows(rows, rows[1]).length, 2);
    assert.equal(exactRows(rows, rows[1]).some(row => row === rows[3]), false);
});
