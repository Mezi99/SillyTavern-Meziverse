import test from 'node:test';
import assert from 'node:assert/strict';

import { buildAtlas, extractObservations, layoutAtlas } from '../src/mapdata.js';
import { classifyPlaces, resolveLots } from '../src/maplots.js';
import { buildMapAgentPrompt, buildMapPlaces, firstStopForReply } from '../src/mapplaces.js';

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

test('turn prompt asks for context only around newly appeared map places and restores worldContext', () => {
    const { atlas, classes, lots, layout, nowId } = fixture();
    const structure = buildMapPlaces(atlas, layout, { classes, lots, nowId });
    const school = structure.places.find(p => p.name === 'Red Hook High School');
    const van = structure.places.find(p => p.name === 'Van Brunt Street');

    // all map places known already -> no context, no [NEW]
    const storedAll = {
        world: { name: 'Red Hook' },
        places: Object.fromEntries(structure.places.map(p => [p.id, { kind: 'other' }])),
        context: { c1: { id: 'c1', name: 'Diner', kind: 'shop', at: school.id, dir: 'e', dist: 2, description: 'A diner.' } },
    };
    const settled = buildMapAgentPrompt({ mode: 'turn', story: 'x', last: 'y', snapshot: { ...structure, date: '', time: '', weather: '' }, world: storedAll });
    assert.match(settled, /no new map places appeared this turn\. Do NOT add new context places/);
    assert.ok(!/\[NEW\]/.test(settled));
    assert.match(settled, /<worldContext>\nContext places already written/);
    assert.match(settled, /c1 \| Diner \| shop \| at /);

    // a new lot appears (school missing from stored world)
    const storedMissing = { ...storedAll, places: { [van.id]: { kind: 'other' } } };
    const grew = buildMapAgentPrompt({ mode: 'turn', story: 'x', last: 'y', snapshot: { ...structure, date: '', time: '', weather: '' }, world: storedMissing });
    assert.match(grew, new RegExp(`- ${school.id} \\| Lot: Red Hook High School \\[NEW\\]`));
    assert.match(grew, new RegExp(`- ${van.id} \\| Place: Van Brunt Street\\n`));
    assert.match(grew, /these map places just appeared this turn: n4 \(Red Hook High School\)/);
    assert.match(grew, /add 4 to 6 context places around each new map place only/);
    assert.ok(!grew.includes(`- ${van.id} | Place: Van Brunt Street [NEW]`));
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

test('only the final tagged stop qualifies for consideration, even across a walk and a later plain-text turn', () => {
    const lot = 'Gallery';
    const prefix = 'Country | City | District | ';
    const messages = [
        { mes: scene(prefix + 'Library', { lot: 'Library' }) },
        { is_user: true, mes: 'I head to the gallery. (Location: Country | City | District | Gallery)' },
        { mes: [
            scene(prefix + 'Square', { indoor: false }),
            scene(prefix + 'En Route | Main Street', { indoor: false }).replace(' />', ' transportMedium="Walk" />'),
            scene(prefix + 'Gallery | Main Hall', { lot }),
        ].join('\n') },
        { mes: 'Untagged follow-up.' },
    ];
    const observations = extractObservations(messages);
    assert.deepEqual(observations.map(o => [o.at.msgIndex, o.last]), [[0,true],[2,false],[2,false],[2,true]]);
    const atlas = buildAtlas(observations);
    assert.equal(atlas.observations[2].transit, true);
    const classes = classifyPlaces(atlas);
    const lots = resolveLots(atlas, classes);
    const layout = layoutAtlas(atlas, { depth: 99, lots: lots.ids, classes });
    const map = buildMapPlaces(atlas, layout, { classes, lots, nowId: atlas.observations.at(-1).nodeId });
    assert.equal(map.now.placeName, lot);
    assert.ok(map.places.some(p => p.name === 'Square'));
    assert.equal(map.places.some(p => p.name === 'Main Hall'), false);
});

test('lot-only scenes and new rooms retain one building identity, while outdoor tags survive grouping', () => {
    const lot = 'South Apartments';
    const messages = ['', ' | Bedroom', ' | Parking', ' | Rooftop'].map((suffix, index) => ({
        mes: scene('Country | City | District | ' + lot + suffix, { lot, indoor: index < 2 }),
    }));
    const atlas = buildAtlas(extractObservations(messages));
    const classes = classifyPlaces(atlas);
    const lots = resolveLots(atlas, classes);
    const layout = layoutAtlas(atlas, { depth: 99, lots: lots.ids, classes });
    const map = buildMapPlaces(atlas, layout, { classes, lots, nowId: atlas.observations.at(-1).nodeId });
    assert.deepEqual(atlas.observations.map(o => o.locationTag), ['indoor','indoor','outdoor','outdoor']);
    assert.equal(map.now.placeName, lot);
    for (const o of atlas.observations) assert.equal(map.placeOf[o.nodeId], map.now.placeId);
});

function travelMap(messages) {
    return buildMapPlaces(buildAtlas(extractObservations(messages)), null, { messages });
}

test('bedroom targets its building, outdoor descendants have separate targets and one shared first stop', () => {
    const lot = 'South Apartments';
    const prefix = 'Country | City | District | ' + lot;
    const map = travelMap(['Bedroom', 'Parking', 'Roof', 'Kitchen', ''].map((room, i) => ({
        mes: scene(prefix + (room ? ' | ' + room : ''), { lot, indoor: i !== 1 && i !== 2 }),
    })));
    assert.deepEqual(map.destinations.map(d => d.name), [lot, 'Parking', 'Roof']);
    const building = firstStopForReply(map, 0);
    assert.equal(building.name, lot);
    for (const inner of building.inner) {
        const outdoor = ['Parking', 'Roof'].includes(inner.name);
        assert.equal(map.destinationOf[inner.id], outdoor ? inner.id : building.id);
        const target = map.destinations.find(d => d.id === map.destinationOf[inner.id]);
        assert.equal(target.lot, lot);
        assert.equal(target.location, outdoor ? inner.fullChain : prefix);
        assert.equal(target.locationTag, outdoor ? 'Outdoor' : 'Indoor');
    }
    for (const i of [1, 2, 3, 4]) assert.equal(firstStopForReply(map, i), null);
});

test('pass-through qualifies only at a later stop, never on a terminal walk, ride or untagged turn', () => {
    const outside = name => scene('Country | City | District | ' + name, { indoor: false });
    const ride = medium => outside('En Route | ' + (medium === 'Walk' ? 'Lane' : 'Taxi'))
        .replace(' />', ' transportMedium="' + medium + '" />');
    const map = travelMap([
        { mes: outside('Square') + outside('Beach') },
        { mes: outside('Square') + ride('Walk') },
        { mes: outside('Square') + ride('Car') },
        { mes: 'No tags.' },
        { mes: outside('Square'), is_user: true },
        { mes: outside('Square'), is_system: true },
        { mes: outside('Square') },
        { mes: outside('Beach') },
    ]);
    assert.equal(firstStopForReply(map, 0).name, 'Beach');
    for (const i of [1, 2, 3, 4, 5, 7, 8]) assert.equal(firstStopForReply(map, i), null);
    const square = firstStopForReply(map, 6);
    assert.equal(square.name, 'Square');
    const shifted = travelMap([{ mes: outside('Hill') }, { mes: outside('Square') }]);
    const old = firstStopForReply(shifted, 1);
    assert.notEqual(old.id, square.id);
    assert.equal(firstStopForReply(map, 6, new Set([old.key])), null);
});

test('outdoor locations remain destinations when the chain later gains children', () => {
    const root = 'Country | City | District | Beach';
    const map = travelMap([root, root + ' | Jetty'].map(location => ({ mes: scene(location, { indoor: false }) })));
    assert.deepEqual(map.destinations.map(d => d.name), ['Beach', 'Jetty']);
});
