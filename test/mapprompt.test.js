import test from 'node:test';
import assert from 'node:assert/strict';

import {
    buildTagAtlas,
    buildKnownLocations,
    composeInjection,
    generationMessages,
    isStoryGeneration,
    promptKeyForOrder,
    tokenEstimate,
} from '../src/mapprompt.js';
import { DEFAULT_TAG_RULES } from '../src/prompts.js';

const scene = (location, attrs = '', extra = {}) => ({
    is_user: false,
    mes: `<scene location="${location}" ${attrs} />\nProse.`,
    ...extra,
});

const HOUSE = "USA | New York City | Queens | John's House";
const CAFE = 'USA | New York City | Brooklyn | Café Lumen';

const STORY = [
    scene(`${HOUSE} | Ground floor | Kitchen`, 'locationTag="Indoor" lot="John\'s House"'),
    scene(`${CAFE} | Main hall`, 'locationTag="Indoor" lot="Café Lumen"'),
    scene('USA | New York City | Manhattan | West Street | Newsstand', 'locationTag="Outdoor"'),
    scene('USA | New York City | Manhattan | En Route | John\'s Lotus', 'locationTag="Outdoor" transportMedium="Car"'),
    scene(`${HOUSE} | Ground floor | Bathroom`, 'locationTag="Indoor" lot="John\'s House"'),
    scene('Corporate Space | Kessel Drift | En Route | CV-7742 Shuttle | Bunk Room', 'locationTag="Indoor" transportMedium="Spaceship"'),
    scene(`${CAFE} | Alley (behind)`, 'locationTag="Outdoor" lot="Café Lumen"'),
    scene(`${HOUSE} | Garden`, 'locationTag="Outdoor" lot="John\'s House"'),
    scene('Corporate Space | Kessel Drift | En Route | CV-7742 Shuttle | Cockpit', 'locationTag="Indoor" transportMedium="Spaceship"'),
    scene('USA | New York City | Queens | Old Mill | Loft', 'locationTag="Indoor" lot="Old Mill"'),
    scene(`${HOUSE} | Attic`, 'locationTag="Indoor" lot="John\'s House"'),
    scene('Europe | Spain | Madrid | Barrio de Salamanca | En Route | Claudio Coello Street', 'locationTag="Outdoor" transportMedium="Walk"'),
    scene(`${CAFE} | Storeroom`, 'locationTag="Indoor" lot="Café Lumen"'),
];

const atlasOf = messages => buildTagAtlas(messages);

test('the map block is the exact copy-ready format: lots, other land places, transport, Current', () => {
    const atlas = atlasOf(STORY);
    const built = buildKnownLocations(atlas);

    const expected = [
        '<KnownLocations>',
        'These are locations already visited/known in the story. If the scene is at a place listed here, write it verbatim in the scene tag. Else, if the scene is at a new place, create a new location chain in the scene tag.',
        '',
        "Lot: John's House",
        "USA | New York City | Queens | John's House | Ground floor | Kitchen",
        "USA | New York City | Queens | John's House | Ground floor | Bathroom",
        "USA | New York City | Queens | John's House | Garden",
        "USA | New York City | Queens | John's House | Attic",
        '',
        'Lot: Café Lumen',
        'USA | New York City | Brooklyn | Café Lumen | Main hall',
        'USA | New York City | Brooklyn | Café Lumen | Alley (behind)',
        'USA | New York City | Brooklyn | Café Lumen | Storeroom',
        '',
        'Lot: Old Mill',
        'USA | New York City | Queens | Old Mill | Loft',
        '',
        'Other land places (no lot)',
        'USA | New York City | Manhattan | West Street | Newsstand',
        '',
        'Known and used transport in story, with inner rooms if any:',
        "John's Lotus",
        'CV-7742 Shuttle (Bunk Room, Cockpit)',
        '</KnownLocations>',
        '',
        'The last scene was here. If the scene has not moved, copy this exactly.',
        'Current location: USA | New York City | Brooklyn | Café Lumen | Storeroom',
    ].join('\n');

    assert.equal(built.text, expected);
    assert.equal(built.currentText.split('\n')[1], 'Current location: USA | New York City | Brooklyn | Café Lumen | Storeroom');
    assert.equal(built.tokens, tokenEstimate(built.text));
    assert.equal(built.lots.length, 3);
    assert.deepEqual(built.other, ['USA | New York City | Manhattan | West Street | Newsstand']);
    assert.deepEqual(built.transports, [
        { name: "John's Lotus", inner: [] },
        { name: 'CV-7742 Shuttle', inner: ['Bunk Room', 'Cockpit'] },
    ]);
});

test('walking routes are never sent: no land place and no transport', () => {
    const built = buildKnownLocations(atlasOf(STORY));
    assert.doesNotMatch(built.text, /Claudio Coello Street/);
    assert.doesNotMatch(built.text, /Barrio de Salamanca/);
    assert.doesNotMatch(built.text, /En Route/);
});

test('parked transport rooms are transport inner rooms, not land places; Current rebuilds the berth', () => {
    const messages = [
        scene('USA | New York City | Manhattan | West Street', 'locationTag="Outdoor"'),
        scene('USA | New York City | Manhattan | En Route | CV-7742 Shuttle | Bunk Room', 'locationTag="Indoor" transportMedium="Spaceship"'),
        scene('USA | New York City | Manhattan | West Street | CV-7742 Shuttle | Bunk Room', 'locationTag="Indoor"'),
    ];
    const atlas = atlasOf(messages);
    const built = buildKnownLocations(atlas);

    assert.match(built.knownText, /Other land places \(no lot\)\nUSA \| New York City \| Manhattan \| West Street\n/);
    assert.doesNotMatch(built.knownText, /Bunk Room.*\nUSA|USA.*Bunk Room/);
    assert.match(built.knownText, /CV-7742 Shuttle \(Bunk Room\)/);
    assert.equal(built.currentText.split('\n')[1], 'Current location: USA | New York City | Manhattan | West Street | CV-7742 Shuttle | Bunk Room');
});

test('a parked transport tag ending at the transport keeps its berth in the Current line', () => {
    const messages = [
        scene('USA | New York City | Manhattan | West Street', 'locationTag="Outdoor"'),
        scene('USA | New York City | Manhattan | En Route | John\'s Lotus', 'locationTag="Outdoor" transportMedium="Car"'),
        scene('USA | New York City | Manhattan | West Street | John\'s Lotus', 'locationTag="Outdoor" transportMedium="Car"'),
    ];
    const built = buildKnownLocations(atlasOf(messages));
    assert.equal(built.currentText.split('\n')[1], 'Current location: USA | New York City | Manhattan | West Street | John\'s Lotus');
    assert.deepEqual(built.transports, [{ name: "John's Lotus", inner: [] }]);
});

test('a moving last scene keeps the raw En Route chain, without a transportMedium suffix', () => {
    const messages = [
        scene('USA | New York City | Manhattan | West Street | Newsstand', 'locationTag="Outdoor"'),
        scene('USA | New York City | Manhattan | En Route | John\'s Lotus', 'locationTag="Outdoor" transportMedium="Car"'),
    ];
    const built = buildKnownLocations(atlasOf(messages));
    assert.equal(built.currentText, 'The last scene was here. If the scene has not moved, copy this exactly.\nCurrent location: USA | New York City | Manhattan | En Route | John\'s Lotus');
    assert.doesNotMatch(built.currentText, /Car/);
});

test('hidden and summarized messages still feed the atlas', () => {
    const messages = [
        scene('USA | New York City | Queens | Hidden Chapel | Nave', 'locationTag="Indoor" lot="Hidden Chapel"', { is_system: true }),
        scene('USA | New York City | Queens | Hidden Chapel | Bell tower', 'locationTag="Indoor" lot="Hidden Chapel"'),
    ];
    const built = buildKnownLocations(atlasOf(messages));
    assert.match(built.knownText, /Lot: Hidden Chapel\nUSA \| New York City \| Queens \| Hidden Chapel \| Nave\nUSA \| New York City \| Queens \| Hidden Chapel \| Bell tower/);
});

test('a place renamed in the story replaces its old spelling in the block', () => {
    const renamed = STORY.map(message => ({
        ...message,
        mes: message.mes.replaceAll("John's House", "John's Residence"),
    }));
    const built = buildKnownLocations(atlasOf(renamed));
    assert.match(built.knownText, /Lot: John's Residence/);
    assert.match(built.knownText, /USA \| New York City \| Queens \| John's Residence \| Ground floor \| Kitchen/);
    assert.doesNotMatch(built.text, /John's House/);
});

test('the block is stable across rebuilds and grows at the end without reordering existing rows', () => {
    const first = buildKnownLocations(atlasOf(STORY)).knownText;
    const second = buildKnownLocations(atlasOf(STORY)).knownText;
    assert.equal(first, second, 'the same story sends the same bytes');

    const grown = buildKnownLocations(atlasOf([
        ...STORY,
        scene(`${HOUSE} | Roof`, 'locationTag="Outdoor" lot="John\'s House"'),
    ])).knownText;
    const lines = grown.split('\n');
    const kitchen = lines.indexOf("USA | New York City | Queens | John's House | Ground floor | Kitchen");
    const roof = lines.indexOf("USA | New York City | Queens | John's House | Roof");
    const cafeLot = lines.indexOf('Lot: Café Lumen');
    const oldMill = lines.indexOf('Lot: Old Mill');
    assert.ok(kitchen > 0 && roof > kitchen, 'the new room appends after the existing rows');
    assert.ok(roof < cafeLot, 'the new room joins its own lot group before the next lot');
    assert.ok(cafeLot < oldMill, 'existing lot groups keep their order');
});

test('no scene tags (even with stamp-like extras) means no atlas, so no block', () => {
    const messages = [
        { is_user: false, mes: 'Just prose, no tags.', extra: { meziverse: { bg: { id: 'bg1', place: 'Somewhere' } } } },
    ];
    assert.equal(buildTagAtlas(messages), null);
    assert.deepEqual(buildKnownLocations(null), {
        text: '', tokens: 0, knownText: '', currentText: '', lots: [], other: [], transports: [],
    });
});

test('a story with only transit still carries the Current line and no empty KnownLocations wrapper', () => {
    const messages = [
        scene('USA | New York City | Manhattan | En Route | John\'s Lotus', 'locationTag="Outdoor" transportMedium="Car"'),
    ];
    const built = buildKnownLocations(atlasOf(messages));
    assert.equal(built.knownText, `<KnownLocations>\n${built.knownText.split('\n')[1]}\n\nKnown and used transport in story, with inner rooms if any:\nJohn's Lotus\n</KnownLocations>`);
    assert.equal(built.currentText.split('\n')[1], 'Current location: USA | New York City | Manhattan | En Route | John\'s Lotus');
});

test('the block has no budget, no trimming and no old design leftovers', () => {
    const many = [];
    for (let i = 0; i < 60; i += 1) {
        many.push(scene(`Region ${Math.floor(i / 10)} | City ${i} | Site ${i} | Room ${i}`, `locationTag="Indoor" lot="Site ${i}"`));
    }
    const built = buildKnownLocations(atlasOf(many));
    assert.equal(built.lots.length, 60, 'every site is still listed');
    assert.equal(built.text.includes('Site:'), false);
    assert.equal(built.text.includes('Other:'), false);
    assert.equal(built.text.includes('</KnownLocations>'), true);
});

test('instructions compose ahead of the map; empty parts drop out', () => {
    assert.equal(composeInjection({ rulesText: ' RULES ', mapText: ' MAP ' }), 'RULES\n\nMAP');
    assert.equal(composeInjection({ rulesText: DEFAULT_TAG_RULES, mapText: '' }), DEFAULT_TAG_RULES.trim());
    assert.equal(composeInjection({}), '');
});

test('the shipped tag rules drop the designer lot sentence but keep the KnownLocations rule', () => {
    assert.match(DEFAULT_TAG_RULES, /Copy a listed place from <KnownLocations> exactly; write a new chain only for a place that is not listed\./);
    assert.doesNotMatch(DEFAULT_TAG_RULES, /For a place listed in <KnownLocations>, lot is the last level/);
    assert.match(DEFAULT_TAG_RULES, /so the site name is repeated exactly as lot\./);
});

test('generation helpers: story types only, swipe/regenerate drop the replaced last message, order key pads', () => {
    for (const type of ['normal', 'continue', 'swipe', 'regenerate']) assert.equal(isStoryGeneration(type), true);
    for (const type of ['quiet', 'impersonate', 'dryRun', '', undefined]) assert.equal(isStoryGeneration(type), false);

    const messages = [{ id: 1 }, { id: 2 }, { id: 3 }];
    assert.deepEqual(generationMessages(messages, 'normal').map(m => m.id), [1, 2, 3]);
    assert.deepEqual(generationMessages(messages, 'continue').map(m => m.id), [1, 2, 3]);
    assert.deepEqual(generationMessages(messages, 'swipe').map(m => m.id), [1, 2]);
    assert.deepEqual(generationMessages(messages, 'regenerate').map(m => m.id), [1, 2]);
    assert.deepEqual(messages.map(m => m.id), [1, 2, 3], 'never mutates the chat array');

    assert.equal(promptKeyForOrder(90), '90_meziverse_locations');
    assert.equal(promptKeyForOrder(5), '05_meziverse_locations');
    assert.equal(promptKeyForOrder(999), '99_meziverse_locations');
    assert.ok(promptKeyForOrder(90) > '2_floating_prompt', 'default order lands after ST Author Note key');
    assert.ok(promptKeyForOrder(10) < '2_floating_prompt', 'a low order can land before it');
});
