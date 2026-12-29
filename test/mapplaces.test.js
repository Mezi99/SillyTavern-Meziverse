import test from 'node:test';
import assert from 'node:assert/strict';

import { buildAtlas, extractObservations, layoutAtlas } from '../src/mapdata.js';
import { classifyPlaces, resolveLots } from '../src/maplots.js';
import { buildMapAgentPrompt, buildMapPlaces } from '../src/mapplaces.js';

const scene = (location, { indoor = true, lot = '' } = {}) => '<scene date="Monday, November 11, 2024" time="07:14" '
    + `weather="Cold, 4°C" weatherTag="Clear" location="${location}" locationTag="${indoor ? 'Indoor' : 'Outdoor'}"`
    + `${lot ? ` lot="${lot}"` : ''} present="" />`;

function fixture() {
    const messages = [
        { mes: `Morning at school.\n${scene('USA | New York City | Brooklyn | Red Hook High School | Main Building | Second Floor | Room 214 - English', { lot: 'Red Hook High School' })}` },
        { mes: `The hall empties.\n${scene('USA | New York City | Brooklyn | Red Hook High School | Main Building | Second Floor | Hallway', { lot: 'Red Hook High School' })}` },
        { mes: `After class by the cars.\n${scene('USA | New York City | Brooklyn | Red Hook High School | Parking Lot', { indoor: false, lot: 'Red Hook High School' })}` },
        { mes: `He heads inside.\n${scene("USA | New York City | Brooklyn | Red Hook High School | Art Wing | Ground floor | Boys' Bathroom", { lot: 'Red Hook High School' })}` },
        { mes: `Later on the street.\n${scene('USA | New York City | Brooklyn | Red Hook | Van Brunt Street', { indoor: false })}` },
    ];
    const obs = extractObservations(messages, { persona: '' });
    const atlas = buildAtlas(obs);
    const classes = classifyPlaces(atlas);
    const lots = resolveLots(atlas, classes);
    const layout = layoutAtlas(atlas, { depth: 99, lots: lots.ids, classes });
    const nowId = Object.values(atlas.nodes).find(node => node.name === "Boys' Bathroom").id;
    return { atlas, classes, lots, layout, nowId };
}

test('buildMapPlaces groups inner floors/rooms/attachments under the lot, not as map places', () => {
    const { atlas, classes, lots, layout, nowId } = fixture();
    const structure = buildMapPlaces(atlas, layout, { classes, lots, nowId });
    const names = structure.places.map(p => p.name);
    const school = structure.places.find(p => p.name === 'Red Hook High School');
    assert.ok(school, 'the lot is a map place');
    assert.equal(school.kind, 'lot');
    for (const inner of ['Main Building', 'Second Floor', 'Room 214 - English', 'Hallway', "Boys' Bathroom", 'Parking Lot']) {
        assert.ok(!names.includes(inner), `${inner} must not be a map place`);
    }
    assert.ok(structure.places.some(p => p.name === 'Van Brunt Street' && p.kind === 'place'));
    assert.ok(structure.knownIds.includes(school.id));
    assert.ok(structure.knownIds.includes(structure.places.find(p => p.name === 'Van Brunt Street').id));
    assert.ok(!structure.knownIds.some(id => atlas.nodes[id]?.name === 'Room 214 - English'));

    // the inner chain only: no floor/wing role labels, just chain + indoor/outdoor
    assert.ok(school.inner.some(i => i.chainText === 'Main Building > Second Floor > Room 214 - English' && i.indoor === 'indoor'));
    assert.ok(school.inner.some(i => i.chainText === 'Parking Lot' && i.indoor === 'outdoor'));
    assert.ok(school.interior.length >= 5, 'the full inner tree is kept for the later inside view');
});

test('buildMapPlaces resolves the current room to its enclosing lot', () => {
    const { atlas, classes, lots, layout, nowId } = fixture();
    const structure = buildMapPlaces(atlas, layout, { classes, lots, nowId });
    const nowNode = atlas.nodes[nowId];
    const school = structure.places.find(p => p.name === 'Red Hook High School');
    assert.equal(nowNode.name, "Boys' Bathroom");
    assert.equal(structure.placeOf[nowId], school.id);
    assert.equal(structure.now.placeId, school.id);
    assert.equal(structure.now.placeKind, 'lot');
    assert.equal(structure.now.placeName, 'Red Hook High School');
    assert.equal(structure.now.inside, true);
    assert.equal(structure.now.roomChainText, "Art Wing > Ground floor > Boys' Bathroom");
    assert.ok(structure.now.chainText.endsWith("Red Hook High School | Art Wing | Ground floor | Boys' Bathroom"));
    assert.equal(school.isNow, true);
    assert.deepEqual(school.nowInside, ['Art Wing', 'Ground floor', "Boys' Bathroom"]);
    assert.ok(school.inner.find(i => i.isNow)?.name === "Boys' Bathroom");
    // region/city containers are never map places
    assert.ok(!structure.places.some(p => p.name === 'Brooklyn' || p.name === 'New York City' || p.name === 'USA'));
});

test('buildMapAgentPrompt follows the KnownLocations grouping and never prints inner ids or scene counts', () => {
    const { atlas, classes, lots, layout, nowId } = fixture();
    const structure = buildMapPlaces(atlas, layout, { classes, lots, nowId });
    const school = structure.places.find(p => p.name === 'Red Hook High School');
    const van = structure.places.find(p => p.name === 'Van Brunt Street');
    const prompt = buildMapAgentPrompt({
        mode: 'rebuild',
        story: 'User: Morning at school.',
        snapshot: { ...structure, date: 'Monday, November 11, 2024', time: '07:14', weather: 'Clear' },
        world: null,
    });

    assert.match(prompt, new RegExp(`- ${school.id} \\| Lot: Red Hook High School`));
    assert.match(prompt, /indoor: Main Building > Second Floor > Room 214 - English/);
    assert.match(prompt, /outdoor: Parking Lot/);
    assert.match(prompt, /Boys' Bathroom \[NOW\]/);
    assert.match(prompt, new RegExp(`- ${van.id} \\| Place: Van Brunt Street`));
    assert.match(prompt, new RegExp(`Current location: .*Red Hook High School \\| Art Wing \\| Ground floor \\| Boys' Bathroom`));
    assert.match(prompt, new RegExp(`Current map place: ${school.id} \\| Lot: Red Hook High School \\(inside: Art Wing > Ground floor > Boys' Bathroom\\)`));
    assert.match(prompt, /<mapPlaces>/);
    // inner nodes never get their own bullet
    for (const inner of school.interior) {
        assert.ok(!prompt.includes(`- ${inner.id} |`), `${inner.name} must not be listed as a map place`);
    }
    assert.ok(!/scenes/.test(prompt), 'no scene counts anywhere');
    assert.ok(!/\bsite\b|\bspot\b/.test(prompt), 'no internal atlas kinds');
    assert.ok(!/wewing|wing:|room:/.test(prompt), 'no invented wing/room role labels');
});

test('buildMapAgentPrompt puts date/time/weather and the traveledTo instruction in place', () => {
    const { atlas, classes, lots, layout, nowId } = fixture();
    const structure = buildMapPlaces(atlas, layout, { classes, lots, nowId });
    const prompt = buildMapAgentPrompt({
        mode: 'turn',
        story: 'User: Later on the street.',
        last: 'Narrator: Later on the street.',
        snapshot: { ...structure, date: 'Monday, November 11, 2024', time: '07:14', weather: 'Clear' },
        world: { world: { name: 'Red Hook' }, places: { n1: { kind: 'school' } } },
        traveledTo: { id: 'c2', name: 'Red Hook Diner', description: 'A chrome diner.' },
    });
    assert.match(prompt, /date: Monday, November 11, 2024 \| time: 07:14 \| weather: Clear/);
    assert.match(prompt, /<traveledTo id="c2">Red Hook Diner: A chrome diner\.<\/traveledTo>/);
    assert.match(prompt, /<worldNow>/);
    assert.match(prompt, /TURN update/);
    assert.match(prompt, /Never write places entries for floors, wings, rooms or other inner locations/);
});

test('buildMapAgentPrompt lists transports as context only, outside the places bullets', () => {
    const messages = [
        { mes: `Morning at school.\n${scene('USA | New York City | Brooklyn | Red Hook High School | Main Building | Second Floor | Room 214 - English', { lot: 'Red Hook High School' })}` },
        { mes: `On the road.\n<scene date="Monday" time="08:00" weather="Clear, 4°C" weatherTag="Clear" location="USA | New York City | Brooklyn | En Route | Jin's Lotus | Bunk Room" locationTag="Outdoor" transportMedium="Car" present="" />` },
    ];
    const atlas = buildAtlas(extractObservations(messages, { persona: '' }));
    const classes = classifyPlaces(atlas);
    const lots = resolveLots(atlas, classes);
    const layout = layoutAtlas(atlas, { depth: 99, lots: lots.ids, classes });
    const structure = buildMapPlaces(atlas, layout, { classes, lots, nowId: atlas.observations[0].nodeId });
    assert.ok(structure.transports.some(t => t.name === "Jin's Lotus" && t.inner.includes('Bunk Room')));
    const prompt = buildMapAgentPrompt({
        mode: 'rebuild', story: '', snapshot: { ...structure, date: '', time: '', weather: '' }, world: null,
    });
    assert.match(prompt, /Transports \(context only/);
    assert.match(prompt, /Jin's Lotus \(Bunk Room\)/);
    assert.ok(!structure.knownIds.some(id => atlas.nodes[id]?.name === "Jin's Lotus"));
});
