import test from 'node:test';
import assert from 'node:assert/strict';

import {
    buildAtlas,
    deriveLegs,
    extractObservations,
    extractStampObservations,
    foldSegment,
    isTransientFold,
    layoutAtlas,
    splitAspect,
    splitMapChain,
    stoodPlaces,
    travelMode,
    trailWalks,
    walkedPath,
    walkedPoints,
    walkSegments,
    worldMatrix,
} from '../src/mapdata.js';
import { classifyPlaces, resolveLots } from '../src/maplots.js';

const obs = (...chains) => chains.map((chain, i) => ({
    at: { msgIndex: i, tagIndex: 0 },
    chain,
    date: '',
    time: '',
    hour: null,
    weather: '',
    locationTag: '',
    present: [],
}));

// one observation carrying the tag's transportMedium - the only way a
// journey earns a mode
const ride = (chain, transportMedium) => ({ ...obs(chain)[0], transportMedium });

const foldsOf = atlas => Object.values(atlas.nodes).map(node => node.fold);
const byFold = (atlas, fold) => Object.values(atlas.nodes).filter(node => node.fold === fold);

test('splitMapChain splits on | and the separators a model drifts to', () => {
    assert.deepEqual(
        splitMapChain('USA | New York City | St. Vincent\u2019s High School'),
        ['USA', 'New York City', 'St. Vincent\u2019s High School']);
    assert.deepEqual(
        splitMapChain('USA|New York City\u203aLocal Cafe Parking Lot | Jin\u2019s Lotus Emira'),
        ['USA', 'New York City', 'Local Cafe Parking Lot', 'Jin\u2019s Lotus Emira']);
    assert.deepEqual(splitMapChain('A -> B'), ['A', 'B']);
    assert.deepEqual(splitMapChain('Street| Jin'), ['Street', 'Jin']);
    assert.deepEqual(splitMapChain('  '), []);
});

test('splitAspect keeps the name whole unless the qualifier is a view word', () => {
    assert.deepEqual(splitAspect('Jin\u2019s Lotus Emira - Interior'), {
        core: 'Jin\u2019s Lotus Emira',
        aspect: 'Interior',
    });
    assert.deepEqual(splitAspect('Jin\u2019s Lotus Emira (interior)'), {
        core: 'Jin\u2019s Lotus Emira',
        aspect: 'interior',
    });
    assert.deepEqual(splitAspect('Unit 4B - Bedroom'), {
        core: 'Unit 4B - Bedroom',
        aspect: '',
    });
    assert.deepEqual(splitAspect('Main Hallway near Locker Room'), {
        core: 'Main Hallway near Locker Room',
        aspect: '',
    });
});

test('foldSegment folds spelling drift and nothing more', () => {
    assert.equal(foldSegment('St. Vincent\u2019s'), foldSegment('St Vincents'));
    assert.equal(foldSegment('Pier No9'), foldSegment('Pier 9'));
    assert.equal(foldSegment('Pier #9'), foldSegment('Pier 9'));
    assert.equal(foldSegment('PIER 9'), foldSegment('Pier 9'));
    assert.notEqual(foldSegment('Pier 9'), foldSegment('Pier 10'));
    assert.equal(foldSegment('Bike Racks & Parking Lot'), foldSegment('Bike Racks and Parking Lot'));
    assert.equal(foldSegment('Walk-Up'), foldSegment('Walk Up'));
    assert.equal(foldSegment(''), '');
});

test('extractObservations reads every scene tag in story order, mid-reply hops included', () => {
    const messages = [
        {
            mes: 'Before.\n'
                + '<scene date="Day 1, Tuesday" time="9:00 AM" location="USA | New York City | St. Vincent\u2019s High School | Water Polo Locker Room" weatherTag="Rain" weather="Light rain" locationTag="Indoor" present="Jin, Mara" />\n'
                + 'At the lockers.\n'
                + '<scene location="USA | New York City | St. Vincent\u2019s High School | Main Hallway" />\n'
                + 'Walking out.',
        },
        { mes: 'No tags in this one.' },
    ];

    const out = extractObservations(messages);
    assert.equal(out.length, 2);
    assert.deepEqual(out[0].at, { msgIndex: 0, tagIndex: 0 });
    assert.deepEqual(out[1].at, { msgIndex: 0, tagIndex: 1 });
    assert.equal(out[0].chain.length, 4);
    assert.deepEqual(out[1].chain.slice(0, 3), ['USA', 'New York City', 'St. Vincent\u2019s High School']);
    assert.equal(out[0].date, 'Day 1, Tuesday');
    assert.equal(out[0].time, '9:00 AM');
    assert.equal(out[0].weatherTag, 'rain');
    assert.equal(out[1].weatherTag, '');
    assert.deepEqual(out[0].present, ['Jin', 'Mara']);
    const atlas = buildAtlas(out);
    assert.equal(atlas.observations[0].weatherTag, 'rain', 'the atlas keeps the scene weatherTag');
});

test('shape 1: a fixed container with varying spots builds one containment tree', () => {
    const atlas = buildAtlas(obs(
        ['USA', 'New York City', 'St. Vincent\u2019s High School', 'Water Polo Locker Room'],
        ['USA', 'New York City', 'St. Vincent\u2019s High School', 'Main Hallway near Locker Room'],
        ['USA', 'New York City', 'St. Vincent\u2019s High School', 'Outdoor Bike Racks & Parking Lot'],
    ));

    const school = byFold(atlas, 'st vincents high school');
    assert.equal(school.length, 1);
    assert.equal(school[0].kind, 'site');
    assert.equal(school[0].children.length, 3);

    const city = byFold(atlas, 'new york city');
    assert.equal(city[0].kind, 'city');
    assert.equal(school[0].parentId, city[0].id);

    for (const id of school[0].children) assert.equal(atlas.nodes[id].kind, 'spot');
    assert.deepEqual(foldsOf(atlas).sort(), [
        'main hallway near locker room',
        'new york city',
        'outdoor bike racks and parking lot',
        'st vincents high school',
        'usa',
        'water polo locker room',
    ].sort());
    assert.equal(atlas.flags.mobilePending.length, 0);
    assert.equal(Object.values(atlas.nodes).filter(node => node.kind === 'mobile').length, 0);
});

test('explicit En Route: one mobile node per vehicle, with a travelled trail', () => {
    const atlas = buildAtlas(obs(
        ['USA', 'New York City', 'En Route', 'Jin\u2019s Lotus Emira - Interior'],
        ['USA', 'New York City', 'En Route', 'Jin\u2019s Lotus Emira'],
    ));

    const car = byFold(atlas, 'jins lotus emira');
    assert.equal(car.length, 1);
    assert.equal(car[0].kind, 'mobile');
    assert.equal(car[0].parentId, null);
    assert.equal(car[0].key, '~jins lotus emira');
    assert.equal(car[0].name, 'Jin\u2019s Lotus Emira');
    assert.equal(car[0].visits.length, 2);
    assert.equal(car[0].trajectory.length, 2);

    // route context above the keyword is where the car WAS - placed as the
    // trail's crossed levels (visited, never a stop); the keyword itself names
    // no place
    assert.deepEqual(foldsOf(atlas).sort(), ['jins lotus emira', 'new york city', 'usa']);
    assert.deepEqual(
        car[0].trajectory.map(stop => (stop.positionId ? atlas.nodes[stop.positionId].name : null)),
        ['New York City', 'New York City']);
    assert.deepEqual(car[0].trajectory.map(stop => !!stop.moving), [true, true]);
});

test('En Route alone is transport; a bike under a backyard is a place', () => {
    const ride = buildAtlas(obs(['USA', 'Mike\u2019s backyard', 'En Route', 'Mike\u2019s bike']));
    const bike = byFold(ride, 'mikes bike')[0];
    assert.equal(bike.kind, 'mobile');
    assert.equal(bike.key, '~mikes bike');
    assert.equal(byFold(ride, 'en route').length, 0);

    const parked = buildAtlas(obs(['USA', 'Mike\u2019s backyard', 'Mike\u2019s bike']));
    const spot = byFold(parked, 'mikes bike')[0];
    assert.equal(spot.kind, 'spot');
    assert.equal(parked.nodes[spot.parentId].fold, 'mikes backyard');
    assert.equal(Object.values(parked.nodes).filter(node => node.kind === 'mobile').length, 0);

    const street = buildAtlas(obs(['Street', 'The Car'], ['Road', 'The Car']));
    assert.equal(byFold(street, 'the car')[0].kind, 'spot');
    assert.equal(byFold(street, 'street').length, 1);
    assert.equal(byFold(street, 'road').length, 1);
});

test('en route places the route context as the trail - soft, and nothing at the keyword', () => {
    const atlas = buildAtlas(obs(['USA', 'New York City', 'En Route', 'Jin\u2019s Lotus Emira']));

    assert.deepEqual(foldsOf(atlas).sort(), ['jins lotus emira', 'new york city', 'usa']);
    const car = byFold(atlas, 'jins lotus emira')[0];
    assert.equal(car.kind, 'mobile');
    assert.equal(car.key, '~jins lotus emira');
    assert.equal(atlas.observations[0].nodeId, car.id);
    // the crossed levels are soft evidence: visited, never a stop
    const city = byFold(atlas, 'new york city')[0];
    assert.deepEqual(city.visits, [0]);
    assert.equal(city.stops, 0);
});

test('two trips in one vehicle share one node, and a walk is no place at all', () => {
    const atlas = buildAtlas(obs(
        ['Japan', 'Kyoto', 'En Route', 'Night Ferry'],
        ['Japan', 'Kyoto', 'En Route'],
        ['Japan', 'Osaka', 'En Route', 'Night Ferry'],
    ));

    assert.deepEqual(foldsOf(atlas).sort(), ['japan', 'kyoto', 'night ferry', 'osaka']);
    const ferry = byFold(atlas, 'night ferry')[0];
    assert.equal(ferry.kind, 'mobile');
    assert.deepEqual(ferry.visits, [0, 2]);

    // the walk between places is pure transit: no node, but not forgotten
    assert.equal(atlas.observations[1].transit, true);
    assert.equal(atlas.observations[1].nodeId, null);

    // the trail crossed Kyoto, then Osaka
    assert.deepEqual(
        ferry.trajectory.map(stop => (stop.positionId ? atlas.nodes[stop.positionId].name : null)),
        ['Kyoto', 'Osaka']);
});

test('a parked vehicle is a spot of its place until a trip makes it mobile', () => {
    const atlas = buildAtlas(obs(['USA', 'NYC', 'Local Cafe Parking Lot', 'Jin\u2019s Lotus Emira']));

    const car = byFold(atlas, 'jins lotus emira')[0];
    assert.equal(car.kind, 'spot');
    assert.equal(atlas.nodes[car.parentId].fold, 'local cafe parking lot');
    assert.equal(car.key, 'usa/nyc/local cafe parking lot/jins lotus emira');
});

test('stable keys: same-named rooms in different buildings get different keys', () => {
    const atlas = buildAtlas(obs(
        ['USA', 'New York City', 'St. Vincent\u2019s High School', 'Locker Room'],
        ['USA', 'New York City', 'Jammie\u2019s house', 'Locker Room'],
    ));

    const rooms = byFold(atlas, 'locker room');
    assert.equal(rooms.length, 2);
    const keys = rooms.map(room => room.key).sort();
    assert.notEqual(keys[0], keys[1]);
    assert.ok(keys.every(key => key.startsWith('usa/new york city/') && key.endsWith('/locker room')));
    assert.ok(keys.some(key => key.includes('st vincents high school')));
    assert.ok(keys.some(key => key.includes('jammies house')));
});

test('an aspect is the same place, and its interior/exterior flavour is remembered', () => {
    const atlas = buildAtlas(obs(
        ['Garage', 'En Route', 'Jin\u2019s Lotus Emira - Interior'],
        ['Driveway', 'En Route', 'Jin\u2019s Lotus Emira - Interior'],
        ['Parking Lot', 'En Route', 'Jin\u2019s Lotus Emira'],
    ));

    const car = byFold(atlas, 'jins lotus emira');
    assert.equal(car.length, 1);
    assert.equal(car[0].kind, 'mobile');
    assert.ok(car[0].aspects.includes('Interior'));
    assert.equal(car[0].trajectory.length, 3);
});

test('depth healing: bare and middle-dropped chains attach to the known subtree', () => {
    const atlas = buildAtlas(obs(
        ['USA', 'New York City', 'St. Vincent\u2019s High School', 'Water Polo Locker Room'],
        ['St. Vincent\u2019s High School', 'Main Hallway'],
        ['USA', 'New York City', 'Water Polo Locker Room'],
    ));

    const school = byFold(atlas, 'st vincents high school');
    assert.equal(school.length, 1);

    const hallway = byFold(atlas, 'main hallway');
    assert.equal(hallway.length, 1);
    assert.equal(hallway[0].parentId, school[0].id);

    const locker = byFold(atlas, 'water polo locker room');
    assert.equal(locker.length, 1);
    assert.equal(locker[0].parentId, school[0].id);
});

test('two same-named rooms stay two nodes, and a saved verdict settles both', () => {
    const story = () => obs(
        ['Jammie\u2019s house', 'Kitchen'],
        ['Anna\u2019s house', 'Kitchen'],
        ['Kitchen'],
    );
    const atlas = buildAtlas(story());

    const kitchens = byFold(atlas, 'kitchen');
    assert.equal(kitchens.length, 2);
    assert.ok(atlas.flags.ambiguous.includes('kitchen'));
    assert.equal(atlas.flags.mobilePending.length, 0);
    assert.equal(Object.values(atlas.nodes).filter(node => node.kind === 'mobile').length, 0);

    const recent = kitchens.reduce((a, b) => (a.lastSeen > b.lastSeen ? a : b));
    assert.deepEqual(recent.visits, [1, 2]);

    const settled = buildAtlas(story(), { verdicts: { unique: kitchens.map(node => node.key) } });
    assert.equal(settled.flags.ambiguous.length, 0);
    assert.deepEqual(byFold(settled, 'kitchen').map(node => !!node.resolved), [true, true]);
});

test('interleaving other places never splits an explicit mobile place', () => {
    const atlas = buildAtlas(obs(
        ['En Route', 'The Car'],
        ['Jammie\u2019s house', 'Kitchen'],
        ['En Route', 'The Car'],
        ['En Route', 'The Car'],
    ));

    const car = byFold(atlas, 'the car');
    assert.equal(car.length, 1);
    assert.equal(car[0].kind, 'mobile');
    assert.equal(car[0].trajectory.length, 3);
    assert.equal(byFold(atlas, 'kitchen').length, 1);

    // the keyword is route talk, not a place
    assert.equal(byFold(atlas, 'en route').length, 0);
});

test('equivalences fold two spellings onto one place', () => {
    const atlas = buildAtlas(obs(
        ['USA', 'New York City', 'Docks'],
        ['NYC', 'Docks'],
    ), { equivalences: [['NYC', 'New York City']] });

    assert.equal(byFold(atlas, 'new york city').length, 1);
    assert.equal(byFold(atlas, 'docks').length, 1);
    assert.equal(foldsOf(atlas).filter(fold => fold === 'nyc').length, 0);
    assert.equal(atlas.roots.length, 1);
});

test('a name that only sounds generic is still a place', () => {
    const atlas = buildAtlas(obs(['Fifth Street Walk-Up', 'Unit 4B - Bedroom']));

    assert.equal(byFold(atlas, 'fifth street walk up')[0].kind, 'region');
    assert.equal(Object.values(atlas.nodes).filter(node => node.kind === 'transient').length, 0);
    assert.equal(isTransientFold('en route'), true);
    assert.equal(isTransientFold('downtown streets'), true);
    assert.equal(isTransientFold('street'), true);
    assert.equal(isTransientFold('fifth street walk up'), false);
    assert.equal(isTransientFold('local cafe parking lot'), false);
});

test('every observation lands on its deepest node', () => {
    const atlas = buildAtlas(obs(['USA', 'NYC'], ['USA', 'NYC', 'Docks']));

    assert.equal(atlas.observations[0].nodeId, byFold(atlas, 'nyc')[0].id);
    assert.equal(atlas.observations[1].nodeId, byFold(atlas, 'docks')[0].id);
});

test('stamp observations: a story without tags still maps its drawn places', () => {
    const messages = [
        { mes: 'One', extra: { meziverse: { bg: 'bg_1' } } },
        { mes: 'Two', extra: { meziverse: { bg: 'bg_1' } } },
        { mes: 'Three', extra: { meziverse: { bg: 'bg_2' } } },
        { mes: 'Four' },
    ];
    const records = {
        bg_1: { id: 'bg_1', place: 'The Docks' },
        bg_2: { id: 'bg_2', place: 'Jammie’s house | Kitchen' },
    };

    const out = extractStampObservations(messages, records);
    assert.equal(out.length, 3);
    assert.deepEqual(out[0].chain, ['The Docks']);
    assert.deepEqual(out[2].chain, ['Jammie’s house', 'Kitchen']);
    assert.deepEqual(out[1].at, { msgIndex: 1, tagIndex: 0 });

    const atlas = buildAtlas(out);
    assert.ok(Object.values(atlas.nodes).some(node => node.name === 'Kitchen'));
});

/* Synthetic scene tags only: never real story text. */
const tag = place => '<scene date="Day 1, Tuesday" time="9:00 AM" '
    + `location="${place}" locationTag="Indoor" present="" />`;

test('only the selected swipe variant becomes a scene; the others are branch material', () => {
    const hotel = 'The concierge takes their bags.\n'
        + `${tag('USA | New York City | Hotel | Lobby')}\n`;
    const docks = 'The ferry pulls away.\n'
        + `${tag('USA | New York City | Docks | Pier 9')}\n`;
    const message = { mes: hotel, swipes: [hotel, docks], swipe_id: 0 };

    let out = extractObservations([message]);
    assert.equal(out.length, 1);
    assert.deepEqual(out[0].chain, ['USA', 'New York City', 'Hotel', 'Lobby']);

    // the user continues from the other path
    message.swipe_id = 1;
    message.mes = docks;
    out = extractObservations([message]);
    assert.equal(out.length, 1);
    assert.deepEqual(out[0].chain, ['USA', 'New York City', 'Docks', 'Pier 9']);
});

test('the variant list is the truth: a lagging mes mirror never maps the wrong swipe', () => {
    const hotel = tag('USA | New York City | Hotel | Lobby');
    const trip = `${tag('USA | New York City | En Route | Jin')}\n`
        + `${tag('USA | New York City | Docks | Pier 9')}\n`;
    // mes still mirrors the first variant; the selection has already moved on
    const message = { mes: hotel, swipes: [hotel, trip], swipe_id: 1 };

    const out = extractObservations([message]);
    assert.equal(out.length, 2);
    assert.deepEqual(out[0].chain, ['USA', 'New York City', 'En Route', 'Jin']);
    assert.deepEqual(out[1].chain, ['USA', 'New York City', 'Docks', 'Pier 9']);
});

test('a message without a usable variant falls back to mes', () => {
    const text = tag('USA | New York City | Hotel | Lobby');
    assert.equal(extractObservations([{ mes: text }])[0].chain[2], 'Hotel');
    assert.equal(extractObservations([{ mes: text, swipes: [text], swipe_id: 7 }])[0].chain[2], 'Hotel');
    assert.equal(extractObservations([{ mes: text, swipes: [text], swipe_id: -1 }])[0].chain[2], 'Hotel');
});

test('stamp observations follow the selected variant, never a sibling variant', () => {
    const records = {
        bg_hotel: { id: 'bg_hotel', place: 'Hotel | Lobby' },
        bg_docks: { id: 'bg_docks', place: 'Docks | Pier 9' },
    };
    // the mirror is stale: it names the last-stamped variant, not the selected one
    const message = {
        mes: 'One',
        swipes: ['One', 'Two'],
        swipe_id: 0,
        swipe_info: [
            { extra: { meziverse: { bg: 'bg_hotel' } } },
            { extra: { meziverse: { bg: 'bg_docks' } } },
        ],
        extra: { meziverse: { bg: 'bg_docks' } },
    };

    let out = extractStampObservations([message], records);
    assert.equal(out.length, 1);
    assert.deepEqual(out[0].chain, ['Hotel', 'Lobby']);

    message.swipe_id = 1;
    out = extractStampObservations([message], records);
    assert.deepEqual(out[0].chain, ['Docks', 'Pier 9']);
});

test('an unstamped selected variant maps no place at all', () => {
    const records = { bg_hotel: { id: 'bg_hotel', place: 'Hotel | Lobby' } };
    const message = {
        mes: 'Two',
        swipes: ['One', 'Two'],
        swipe_id: 1,
        swipe_info: [{ extra: { meziverse: { bg: 'bg_hotel' } } }, {}],
        extra: { meziverse: { bg: 'bg_hotel' } },
    };

    assert.equal(extractStampObservations([message], records).length, 0);
});

test('a response stops at its last scene tag - only that one owns the picture', () => {
    const message = {
        mes: `${tag('USA | New York City | House | Kitchen')}\n`
            + `${tag('USA | New York City | House | Hallway')}\n`
            + `${tag('USA | New York City | House | Bedroom')}`,
    };
    const out = extractObservations([{ mes: tag('Docks') }, message]);

    assert.deepEqual(out.map(entry => entry.last), [true, false, false, true]);
    assert.deepEqual(
        out.map(entry => entry.chain[entry.chain.length - 1]),
        ['Docks', 'Kitchen', 'Hallway', 'Bedroom']);
});

test('stops: a place counts only the responses that ended there, never the ones passing through', () => {
    const trip = `${tag('USA | New York City | House | Kitchen')}\n`
        + `${tag('USA | New York City | House | Hallway')}\n`
        + `${tag('USA | New York City | House | Bedroom')}`;
    const atlas = buildAtlas(extractObservations([
        { mes: tag('USA | New York City | House | Kitchen') },
        { mes: trip },
    ]));
    const find = fold => Object.values(atlas.nodes).find(node => node.fold === fold);

    assert.equal(find('kitchen').stops, 1);
    assert.equal(find('hallway').stops, 0);
    assert.equal(find('bedroom').stops, 1);
});

test('a passed place promotes the moment a response ends there', () => {
    const trip = `${tag('USA | New York City | House | Kitchen')}\n`
        + `${tag('USA | New York City | House | Hallway')}\n`
        + `${tag('USA | New York City | House | Bedroom')}`;
    const atlas = buildAtlas(extractObservations([
        { mes: trip },
        { mes: tag('USA | New York City | House | Hallway') },
    ]));
    const find = fold => Object.values(atlas.nodes).find(node => node.fold === fold);

    assert.equal(find('hallway').stops, 1);
    assert.equal(find('kitchen').stops, 0);
    assert.equal(find('bedroom').stops, 1);
});

test('legs: a trip by vehicle segments through the levels it crossed', () => {
    const atlas = buildAtlas([
        ...obs(['USA', 'New York City', 'Local Cafe']),
        ride(['USA', 'New York City', 'En Route', 'Jin\u2019s Lotus Emira'], 'car'),
        ...obs(['USA', 'New York City', 'Pier 9']),
    ]);
    const d = deriveLegs(atlas);

    assert.equal(d.legs.length, 2);
    const [out, back] = d.legs;
    assert.deepEqual(
        [atlas.nodes[out.dir[0]].name, atlas.nodes[out.dir[1]].name],
        ['Local Cafe', 'New York City']);
    assert.equal(out.mode.glyph, 'car', 'the tagged car made this segment');
    assert.deepEqual(
        [atlas.nodes[back.dir[0]].name, atlas.nodes[back.dir[1]].name],
        ['New York City', 'Pier 9']);
    assert.equal(back.mode.glyph, 'car', 'the trip\u2019s mode carries to the arrival');
    assert.equal(d.nowId, atlas.nodes[back.dir[1]].id);
    assert.equal(d.inTransit, false);
});

test('legs: a flight changing country segments through the levels it crossed', () => {
    const atlas = buildAtlas([
        ...obs(['Japan', 'Kyoto', 'Temple']),
        ride(['Japan', 'En Route', 'Sky Chariot'], 'plane'),
        ...obs(['USA', 'New York City', 'Hotel']),
    ]);
    const d = deriveLegs(atlas);

    assert.equal(d.legs.length, 2);
    assert.deepEqual(
        [atlas.nodes[d.legs[0].dir[0]].name, atlas.nodes[d.legs[0].dir[1]].name],
        ['Temple', 'Japan']);
    assert.equal(d.legs[0].mode.glyph, 'plane');
    assert.deepEqual(
        [atlas.nodes[d.legs[1].dir[0]].name, atlas.nodes[d.legs[1].dir[1]].name],
        ['Japan', 'Hotel']);
    assert.equal(d.legs[1].mode.glyph, 'plane', 'the flight carries to the landing');
});

test('legs: a teleport with no vehicle gives a leg with no mode', () => {
    const atlas = buildAtlas(obs(['Local Cafe'], ['Docks']));
    const d = deriveLegs(atlas);

    assert.equal(d.legs.length, 1);
    assert.equal(d.legs[0].mode, null);
});

test('legs: a story ending in transit draws an open stub from the last place', () => {
    const atlas = buildAtlas([
        ...obs(['Local Cafe']),
        ride(['En Route', 'Night Ferry'], 'ship'),
        ...obs(['En Route']),
    ]);
    const d = deriveLegs(atlas);

    assert.equal(d.inTransit, true);
    assert.equal(d.legs.length, 0);
    assert.equal(atlas.nodes[d.fromId].name, 'Local Cafe');
    assert.equal(d.transitMode.glyph, 'boat', 'the tag said Ship');
});

test('legs: repeated trips raise the count, never new legs', () => {
    const atlas = buildAtlas(obs(
        ['Port', 'Pier 9'],
        ['En Route', 'Night Ferry'],
        ['Port', 'Harbor'],
        ['En Route', 'Night Ferry'],
        ['Port', 'Pier 9'],
    ));
    const d = deriveLegs(atlas);

    assert.equal(d.legs.length, 1);
    const leg = d.legs[0];
    assert.equal(leg.count, 2);
    assert.deepEqual(leg.at, [2, 4]);
    assert.deepEqual(
        [atlas.nodes[leg.dir[0]].name, atlas.nodes[leg.dir[1]].name],
        ['Harbor', 'Pier 9']);
});

test('legs: a move between two spots of one place is not a journey', () => {
    const atlas = buildAtlas(obs(
        ['USA', 'NYC', 'Jammie\u2019s house', 'Living Room'],
        ['USA', 'NYC', 'Jammie\u2019s house', 'Kitchen'],
    ));
    const d = deriveLegs(atlas);

    assert.equal(d.legs.length, 0);
});

test('legs: who was where rides the located scenes', () => {
    const entry = (chain, present) => ({
        chain,
        at: { msgIndex: 0, tagIndex: 0 },
        present,
        date: '',
        time: '',
        hour: null,
        weather: '',
        locationTag: '',
    });
    const atlas = buildAtlas([entry(['Local Cafe'], ['Jin', 'Mara']), entry(['Docks'], ['Jin'])]);
    const d = deriveLegs(atlas);

    const cafe = Object.values(atlas.nodes).find(node => node.fold === 'local cafe').id;
    const docks = Object.values(atlas.nodes).find(node => node.fold === 'docks').id;
    assert.deepEqual(d.present[cafe], { Jin: 1, Mara: 1 });
    assert.deepEqual(d.present[docks], { Jin: 1 });
});

test('travelMode speaks the tag medium only - a name is never parsed', () => {
    assert.equal(travelMode('walk').glyph, 'walk');
    assert.equal(travelMode('walk').label, 'on foot');
    assert.equal(travelMode('spaceship').glyph, 'rocket');
    assert.equal(travelMode('ship').glyph, 'boat');
    assert.equal(travelMode('animal').label, 'mounted');
    // the classic example is a NAME, and names are display only: no medium,
    // no claim - the generic route glyph
    assert.equal(travelMode('Jin\u2019s Lotus Emira').glyph, 'route');
    assert.equal(travelMode('').glyph, 'route');
    assert.equal(travelMode('').label, 'on the way');
});

test("a journey's mode is the tag's transportMedium - the name decides nothing", () => {
    const ride = (chain, transportMedium) => ({ ...obs(chain)[0], transportMedium });
    const atlas = buildAtlas([
        ...obs(['Garage']),
        ride(['Town', 'En Route', 'Starship Nightjar'], 'walk'),
        ...obs(['Docks']),
    ]);
    const [leg] = deriveLegs(atlas).legs;
    assert.equal(leg.mode.glyph, 'walk');
    assert.equal(leg.vehicle, null);
    assert.equal(atlas.order.length, 2);
});

test('walking along an established street preserves its land subtree and arrival', () => {
    const street = ['Town', 'Market Street'];
    const start = obs([...street, 'Gallery', 'Sidewalk']);
    const walk = { chain: ['Town', 'En Route', 'Market Street'], transportMedium: 'walk' };
    const before = buildAtlas(start);
    const during = buildAtlas([...start, walk]);
    assert.deepEqual(during.nodes, before.nodes);
    assert.equal(deriveLegs(during).transitMode.glyph, 'walk');

    const after = buildAtlas([...start, walk, ...obs([...street, 'Deli', 'Shop'])]);
    const { nowId, legs } = deriveLegs(after);
    assert.equal(after.nodes[nowId].key, 'town/market street/deli/shop');
    assert.equal(legs[0].mode.glyph, 'walk');
    assert.equal(legs[0].vehicle, null);
});

test('an untagged ride keeps the generic route (old chats, no name guessing)', () => {
    const atlas = buildAtlas([
        ...obs(['Garage', 'En Route', 'The Nightjar']),
        ...obs(['Docks', 'En Route', 'The Nightjar']),
    ]);
    const leg = deriveLegs(atlas).legs.find(item => item.mode);
    assert.ok(leg, 'the ride still closes a leg');
    assert.equal(leg.mode.glyph, 'route', 'no medium, no claim');
});

test('a place never moves once placed: a growing story keeps every spot', () => {
    const first = obs(
        ['USA', 'NYC', 'Queens', 'House', 'Kitchen'],
        ['USA', 'NYC', 'Queens', 'House', 'Bedroom'],
        ['USA', 'NYC', 'Queens', 'Shop'],
    );
    const l1 = layoutAtlas(buildAtlas(first), { depth: 99, landings: new Set() });
    // the story grows: a return to an old room and a brand-new place
    const grown = [...first, ...obs(['USA', 'NYC', 'Queens', 'House', 'Kitchen'], ['USA', 'NYC', 'Queens', 'Park'])];
    const l2 = layoutAtlas(buildAtlas(grown), { depth: 99, landings: new Set() });
    const spots = l1.order.filter(item => item.pin || item.lot);
    assert.ok(spots.length >= 3, 'the first story has places');
    for (const item of spots) {
        const after = l2.items[item.n.id];
        assert.ok(after, `${item.n.name} is still on the map`);
        assert.equal(after.ax, item.ax, `${item.n.name} never moves (x)`);
        assert.equal(after.ay, item.ay, `${item.n.name} never moves (y)`);
    }
});

test('stoodPlaces: a land node draws for its own tags - the road never stands', () => {
    const atlas = buildAtlas(obs(
        ['USA', 'Residential Street', 'Accident Site'],
        ['USA', 'Residential Street', 'En Route', 'Night Ferry'],
        ['USA', 'Harbor', 'En Route', 'Night Ferry'],
        ['Harbor', 'Night Ferry'],
    ));
    const find = fold => Object.values(atlas.nodes).find(node => node.fold === fold);
    const stood = stoodPlaces(atlas);

    assert.ok(stood.has(find('accident site').id), 'the land tag stands at its own place');
    assert.ok(!stood.has(find('residential street').id),
        'the street the road crossed stands nowhere - the vehicle marks carry it');
    assert.ok(stood.has(find('harbor').id), 'a scene aboard a parked vehicle stands at the berth');
    assert.ok(!stood.has(find('usa').id), 'a container stands for its own tags only');
});

const coordsOf = layout => layout.order.map(item => [item.n.key, item.ax, item.ay]);

test('layout: the same story draws the same chart, rebuild after rebuild', () => {
    const make = () => buildAtlas(obs(
        ['USA', 'New York City', 'Local Cafe'],
        ['USA', 'New York City', 'Pier 9'],
        ['USA', 'Brooklyn', 'Docks'],
    ));
    assert.deepEqual(coordsOf(layoutAtlas(make(), { depth: 4 })), coordsOf(layoutAtlas(make(), { depth: 4 })));
});

test('layout: a new place claims a free slot and moves nobody', () => {
    const before = buildAtlas(obs(
        ['USA', 'New York City', 'Local Cafe'],
        ['USA', 'New York City', 'Pier 9'],
    ));
    const after = buildAtlas(obs(
        ['USA', 'New York City', 'Local Cafe'],
        ['USA', 'New York City', 'Pier 9'],
        ['USA', 'New York City', 'Harbor'],
    ));
    const a = layoutAtlas(before, { depth: 4 });
    const b = layoutAtlas(after, { depth: 4 });

    for (const id of before.order) {
        assert.equal(b.items[id].ax, a.items[id].ax);
        assert.equal(b.items[id].ay, a.items[id].ay);
    }
    assert.ok(Object.values(after.nodes).some(node => node.fold === 'harbor'));
});

test('layout: a whole new territory appends and leaves the old world alone', () => {
    const before = buildAtlas(obs(
        ['Japan', 'Kyoto', 'Temple'],
        ['Japan', 'Osaka', 'Castle'],
    ));
    const after = buildAtlas(obs(
        ['Japan', 'Kyoto', 'Temple'],
        ['Japan', 'Osaka', 'Castle'],
        ['USA', 'New York City', 'Docks'],
    ));
    const a = layoutAtlas(before, { depth: 4 });
    const b = layoutAtlas(after, { depth: 4 });

    for (const id of before.order) {
        assert.equal(b.items[id].ax, a.items[id].ax);
        assert.equal(b.items[id].ay, a.items[id].ay);
    }
});

test('layout: revisiting a place moves nothing at all', () => {
    const chains = [
        ['USA', 'New York City', 'Local Cafe'],
        ['USA', 'New York City', 'Pier 9'],
    ];
    const a = layoutAtlas(buildAtlas(obs(...chains)), { depth: 4 });
    const b = layoutAtlas(buildAtlas(obs(...chains, ['USA', 'New York City', 'Local Cafe'])), { depth: 4 });
    assert.deepEqual(coordsOf(a), coordsOf(b));
});

test('layout: a huge world loses no place, and no place is ever NaN', () => {
    /* two trees big enough that one root demands more clearance from its
       sibling than the ring sweep reaches - the case that used to drop the
       item (undefined x), poison bounds, and freeze the map at
       translate(NaN NaN). Long stories run to worlds like this. */
    const tree = (root, depth) => {
        const chains = [];
        const walk = path => {
            if (path.length === depth) { chains.push(path); return; }
            walk([...path, `${path.join(' ')}-a`]);
            walk([...path, `${path.join(' ')}-b`]);
        };
        walk([root]);
        return chains;
    };
    const make = () => buildAtlas(obs(...tree('Rome', 6), ...tree('Peru', 6)));
    const layout = layoutAtlas(make(), { depth: 99 });

    const placed = Object.keys(layout.items).filter(key => !key.startsWith('hub:'));
    assert.equal(placed.length, Object.keys(make().nodes).length,
        'every place is placed - a dropped one has no position');
    for (const item of layout.order) {
        assert.ok(Number.isFinite(item.ax) && Number.isFinite(item.ay), `${item.n.key} stands somewhere finite`);
        assert.ok(Number.isFinite(item.r), `${item.n.key} has a finite size`);
    }
    for (const side of ['x0', 'x1', 'y0', 'y1']) {
        assert.ok(Number.isFinite(layout.bounds[side]), `bounds.${side} is finite`);
    }
    assert.deepEqual(coordsOf(layoutAtlas(make(), { depth: 99 })), coordsOf(layout),
        'the stand-in slot is seeded, not random');
});

test('layout: depth collapses children into the parent pin, and the anchor follows', () => {
    const atlas = buildAtlas(obs(
        ['USA', 'New York City', 'Jammie\u2019s house', 'Kitchen'],
        ['USA', 'New York City', 'Jammie\u2019s house', 'Living Room'],
    ));
    const find = fold => Object.values(atlas.nodes).find(node => node.fold === fold);
    const house = find('jammies house');
    const kitchen = find('kitchen');
    const city = find('new york city');

    const wide = layoutAtlas(atlas, { depth: 99 });
    assert.equal(wide.items[kitchen.id].pin, true);

    const shallow = layoutAtlas(atlas, { depth: 3 });
    assert.equal(shallow.items[city.id].pin, false);
    assert.equal(shallow.items[house.id].pin, true);
    assert.equal(shallow.items[kitchen.id], undefined);
    assert.equal(shallow.anchor(kitchen.id).n.id, house.id);

    // a collapsed node draws to its nearest pin; a plate with no pin above it
    // anchors to itself
    assert.equal(shallow.anchor(city.id).n.id, city.id);
});

test('similarity is flagged for the curator, and digits alone never flag', () => {
    const atlas = buildAtlas(obs(
        ['The Docks'],
        ['Docks'],
        ['St. Vincent\u2019s High School'],
        ['St Vincents High'],
        ['Pier 9'],
        ['Pier 10'],
    ));

    const id = fold => byFold(atlas, fold)[0].id;
    const pair = (a, b) => atlas.flags.same.some(([x, y]) =>
        (x === id(a) && y === id(b)) || (x === id(b) && y === id(a)));

    assert.ok(pair('the docks', 'docks'));
    assert.ok(pair('st vincents high school', 'st vincents high'));
    assert.ok(!pair('pier 9', 'pier 10'));
    assert.equal(atlas.flags.same.length, 2);
});

test('similarity never compares a vehicle room with a land place', () => {
    const atlas = buildAtlas(obs(
        ['Corporate Space', 'En Route', 'Mira Spaceship', 'Corridor'],
        ['Corporate Space', 'En Route', 'CV-7742 Shuttle', 'Corridor'],
        ['Corporate Space', 'Helios-9', 'Platform K-22', 'Vault Corridor'],
    ));

    // "corridor" would otherwise look like "vault corridor" and like the
    // other ship's corridor. Vehicles sit apart from places on the rail, so
    // their rooms sit apart in the flag list too.
    assert.equal(atlas.flags.same.length, 0);
});

test('a saved same-place verdict silences its pair for good', () => {
    const story = () => obs(['The Docks'], ['Docks'], ['Pier 9'], ['Pier 10']);
    const first = buildAtlas(story());
    const [a, b] = first.flags.same[0];
    const keys = [first.nodes[a].key, first.nodes[b].key];

    const settled = buildAtlas(story(), { verdicts: { same: [keys] } });
    assert.equal(settled.flags.same.length, 0);
    assert.deepEqual(Object.values(settled.nodes).filter(node => node.resolved).map(node => node.key).sort(), keys.slice().sort());
});

test('the trail: the journey segments through every level the ship crossed', () => {
    const atlas = buildAtlas([
        ...obs(['Corporate Space', 'Outer Rim', 'Mara\u2019s Rest', 'Transit Hub', 'Landing Pad']),
        ride(['Corporate Space', 'Outer Rim', 'Mara\u2019s Rest', 'En Route', 'CV-7742 Shuttle'], 'spaceship'),
        ride(['Corporate Space', 'En Route', 'CV-7742 Shuttle', 'Cockpit'], 'spaceship'),
        ride(['Corporate Space', 'Kessel Drift', 'En Route', 'CV-7742 Shuttle', 'Bunk Room'], 'spaceship'),
        ...obs(['Corporate Space', 'Kessel Drift', 'Kessel\u2019s Rest Station', 'Docking Bay 7']),
    ]);
    const d = deriveLegs(atlas);
    const name = id => atlas.nodes[id].name;

    assert.deepEqual(d.legs.map(leg => [name(leg.dir[0]), name(leg.dir[1])]), [
        ['Landing Pad', 'Mara\u2019s Rest'],
        ['Mara\u2019s Rest', 'Corporate Space'],
        ['Corporate Space', 'Kessel Drift'],
        ['Kessel Drift', 'Docking Bay 7'],
    ]);
    assert.ok(d.legs.every(leg => leg.mode && leg.mode.glyph === 'rocket'), 'the shuttle carries every segment');

    // rooms aboard are places of their own, never leg endpoints
    assert.deepEqual(foldsOf(atlas).filter(fold => fold === 'cockpit' || fold === 'bunk room').sort(), ['bunk room', 'cockpit']);
    const ship = byFold(atlas, 'cv 7742 shuttle')[0];
    assert.deepEqual(
        ship.trajectory.map(stop => (stop.positionId ? atlas.nodes[stop.positionId].name : null)),
        ['Mara\u2019s Rest', 'Corporate Space', 'Kessel Drift']);
    assert.deepEqual(ship.trajectory.map(stop => !!stop.moving), [true, true, true]);
    assert.equal(name(d.nowId), 'Docking Bay 7', 'the story ends on land');
});

test('legs: a reply walks its own scene tags; a shuffle across replies stays silent', () => {
    const at = (msgIndex, tagIndex) => ({ msgIndex, tagIndex });
    const base = { date: '', time: '', hour: null, weather: '', locationTag: '', present: [] };
    const atlas = buildAtlas([
        { ...base, chain: ['Corporate Space', 'Helios-9', 'Platform K-22', 'Docking Port'], at: at(0, 0) },
        { ...base, chain: ['Corporate Space', 'Helios-9', 'Platform K-22', 'Vault Interior'], at: at(0, 1) },
        { ...base, chain: ['Corporate Space', 'Helios-9', 'Platform K-22', 'Vault Interior'], at: at(1, 0) },
        { ...base, chain: ['Corporate Space', 'Helios-9', 'Platform K-22', 'Vault Corridor'], at: at(1, 1) },
        { ...base, chain: ['Corporate Space', 'Helios-9', 'Platform K-22', 'Docking Port'], at: at(2, 0) },
    ]);
    const d = deriveLegs(atlas);
    const name = id => atlas.nodes[id].name;

    assert.deepEqual(d.legs.map(leg => [name(leg.dir[0]), name(leg.dir[1])]), [
        ['Docking Port', 'Vault Interior'],
        ['Vault Interior', 'Vault Corridor'],
    ]);
});

test('layoutAtlas: a vehicle\u2019s rooms live on its deck, never on the world chart', () => {
    const atlas = buildAtlas(obs(
        ['Space', 'En Route', 'CV-7742 Shuttle', 'Cockpit'],
        ['Space', 'En Route', 'CV-7742 Shuttle', 'Bunk Room'],
        ['Space', 'Port', 'Pier 9'],
    ));

    const world = layoutAtlas(atlas, { depth: 99 });
    assert.deepEqual(world.order.map(item => item.n.name).sort(), ['Pier 9', 'Port', 'Space']);
    assert.ok(!world.order.some(item => item.n.name === 'Cockpit'), 'no rooms on the world chart');

    const ship = Object.values(atlas.nodes).find(node => node.kind === 'mobile');
    const deck = layoutAtlas(atlas, { depth: 99, inside: ship.id });
    assert.deepEqual(deck.order.map(item => item.n.name).sort(), ['Bunk Room', 'CV-7742 Shuttle', 'Cockpit']);
    assert.ok(deck.order.filter(item => item.pin).some(item => item.n.name === 'Cockpit'), 'the rooms are pins on the deck');
});

test('walkedPoints: a path that wanders but always lands on its places', () => {
    const pts = walkedPoints(0, 0, 100, 0, 42, 10, 8);
    assert.equal(pts.length, 9);
    assert.deepEqual(pts[0], [0, 0], 'lands exactly where it started');
    assert.deepEqual(pts[pts.length - 1], [100, 0], 'lands exactly on the place');
    assert.deepEqual(pts, walkedPoints(0, 0, 100, 0, 42, 10, 8), 'same journey, same walk');
    assert.notDeepEqual(pts, walkedPoints(0, 0, 100, 0, 43, 10, 8), 'another journey, another walk');
    for (const [, y] of pts) assert.ok(Math.abs(y) <= 12, `the wander stays near the line: ${y}`);
    // the wander fades at the ends - the first step is already tighter
    const mid = pts[Math.floor(pts.length / 2)];
    assert.ok(Math.abs(mid[1]) > 0, 'the path wanders in the middle');
});

test('walkedPath: an SVG path from place to place', () => {
    const d = walkedPath(0, 0, 100, 50, 7, 12, 8);
    assert.match(d, /^M0 0Q/);
    assert.match(d, /L100 50$/);
    assert.ok(d.includes('Q'), 'the walk bends between its steps');
});

test('worldMatrix: the transform carries the exact scale the land is drawn at', () => {
    const m = worldMatrix({ tx: -237.4321, ty: 88.888, s: 0.437 });
    const s = Number(/scale\(([\d.]+)\)/.exec(m)[1]);
    const t = /translate\(([\d.-]+)px,([\d.-]+)px\)/.exec(m);
    assert.ok(Math.abs(s - 0.437) < 1e-4, `the scale is the view's to 4 decimals: ${s}`);
    assert.ok(Math.abs(Number(t[1]) - -237.4321) < 0.011, 'tx survives');
    assert.ok(Math.abs(Number(t[2]) - 88.888) < 0.011, 'ty survives');
    // a rounded scale would slide the chart off the land at any odd zoom
    assert.notEqual(m, 'translate(-237.4px,88.9px) scale(0.4)');
    // a broken view must degrade, never freeze the map at translate(NaN NaN)
    assert.ok(!worldMatrix({ tx: NaN, ty: NaN, s: 0 }).includes('NaN'));
    assert.ok(!worldMatrix({ tx: 5 }).includes('NaN'));
});

test('trailWalks: one journey, one walk everywhere', () => {
    const items = {
        a: { n: { id: 'a' }, ax: 0, ay: 0 },
        b: { n: { id: 'b' }, ax: 100, ay: 0 },
    };
    const pointFor = id => items[id] || null;
    const leg = { a: 'a', b: 'b', key: 'a|b', dir: ['a', 'b'], count: 1 };
    const [w] = trailWalks([leg], pointFor);
    assert.ok(w, 'the walk resolves');
    assert.deepEqual(w.pts[0], [0, 0], 'lands exactly on the first place');
    assert.deepEqual(w.pts[w.pts.length - 1], [100, 0], 'lands exactly on the second');
    assert.match(w.d, /^M0 0/);
    const [again] = trailWalks([leg], pointFor);
    assert.deepEqual(again.pts, w.pts, 'seeded: the same journey walks the same way');
    assert.equal(trailWalks([{ a: 'x', b: 'y', key: 'x|y', dir: ['x', 'y'] }], pointFor).length, 0,
        'ends that left the map are skipped, not fatal');
});

test('trailWalks: repeat journeys bow apart, never on top of each other', () => {
    const items = {
        a: { n: { id: 'a' }, ax: 0, ay: 0 },
        b: { n: { id: 'b' }, ax: 100, ay: 0 },
    };
    const pointFor = id => items[id] || null;
    const legs = [1, 2].map(count => ({ a: 'a', b: 'b', key: 'a|b', dir: ['a', 'b'], count }));
    const walks = trailWalks(legs, pointFor);
    assert.equal(walks.length, 2);
    assert.notDeepEqual(walks[0].pts, walks[1].pts, 'the second walk bows the other way');
    for (const w of walks) {
        assert.deepEqual(w.pts[0], [0, 0], 'still lands on its places');
        assert.deepEqual(w.pts[w.pts.length - 1], [100, 0], 'still lands on its places');
    }
});

test('walkSegments: samples the exact curve the dotted trail draws', () => {
    const pts = walkedPoints(0, 0, 100, 0, 42, 10, 4);
    const seg = walkSegments(pts, 4);
    assert.deepEqual(seg[0], [0, 0], 'starts on the place');
    assert.deepEqual(seg[seg.length - 1], [100, 0], 'lands on the place');
    assert.ok(seg.length > pts.length, 'more samples than the walk itself');
    for (const [x, y] of seg) {
        assert.ok(x >= -1 && x <= 101 && Math.abs(y) <= 12, `the curve never escapes the walk: ${x},${y}`);
    }
    assert.deepEqual(walkSegments(pts, 4), seg, 'deterministic');
});

test('layoutAtlas hubs: a journey lands on a real pin even at a parent place', () => {
    const base = { date: '', time: '', hour: null, weather: '', locationTag: '', present: [], last: false };
    const observations = [
        { ...base, chain: ['City', 'Station', 'Wing', 'Room'], at: { msgIndex: 0, tagIndex: 0 }, last: true },
        { ...base, chain: ['City', 'Station'], at: { msgIndex: 1, tagIndex: 0 }, last: true },
    ];
    const atlas = buildAtlas(observations);
    const derived = deriveLegs(atlas);
    const landings = new Set();
    for (const leg of derived.legs) {
        landings.add(leg.a);
        landings.add(leg.b);
        for (const id of leg.dir || []) landings.add(id);
    }
    const layout = layoutAtlas(atlas, { depth: 99, landings });
    const byName = name => Object.values(atlas.nodes).find(n => n.name === name);
    const stationId = byName('Station').id;
    const hub = layout.items[`hub:${stationId}`];
    assert.ok(hub, 'the expanded place the journey reached gets its own pin');
    assert.equal(hub.pin, true);
    assert.equal(layout.items[stationId].pin, false, 'the blob itself is still the blob');
    assert.equal(layout.anchor(stationId), hub, 'anchor lands on the hub, not the packing centre');
    const blob = layout.items[stationId];
    assert.ok(Math.hypot(hub.ax - blob.ax, hub.ay - blob.ay) < blob.r, 'the hub sits inside the blob');
    for (const kid of blob.kids) {
        if (kid === hub) continue;
        assert.ok(Math.hypot(hub.ax - kid.ax, hub.ay - kid.ay) > kid.r, 'and clear of every child');
    }
    assert.equal(layout.anchor(byName('Room').id), layout.items[byName('Room').id], 'leaf pins land on themselves');
    const again = layoutAtlas(atlas, { depth: 99, landings });
    assert.deepEqual([again.items[`hub:${stationId}`].ax, again.items[`hub:${stationId}`].ay], [hub.ax, hub.ay],
        'same story, same hub - the layout stays put');
});

test('layoutAtlas hubs: only where the story stood, passed or journeyed', () => {
    const base = { date: '', time: '', hour: null, weather: '', locationTag: '', present: [], last: false };
    const observations = [
        { ...base, chain: ['City', 'Station', 'Wing', 'Room'], at: { msgIndex: 0, tagIndex: 0 }, last: true },
    ];
    const atlas = buildAtlas(observations);
    const layout = layoutAtlas(atlas, { depth: 99, landings: new Set() });
    const stationId = Object.values(atlas.nodes).find(n => n.name === 'Station').id;
    assert.equal(layout.items[`hub:${stationId}`], undefined, 'a parent the story never stood in keeps no pin');
});

/* ---------- the floor-plan lab (LAB-FLOORPLAN, src/mapplan.js) ---------- */

/* The no-plans (Node-mode) layout baseline: items as [id, hub, x, y, ax,
   ay, r, pin], bounds, and where every anchor lands. It guards the lab seam
   - with the plans option off the layout must match this exactly, so the
   lab can never move the classic node map. Rebased to the organic scatter
   (v2.17.8) when the base placement changed on purpose; still byte-for-byte
   deterministic (same story in, same chart out). */
const PLAN_BASELINE = '{"items":[["n1",0,0,0,0,0,559.2701,0],["n2",0,0,0,0,0,406.0931,0],["n3",0,0,0,0,0,106.359,0],["n4",0,0,0,0,0,17,1],["n5",0,-17.8794,50.2744,-17.8794,50.2744,17,1],["n6",0,-51.6912,10.4231,-51.6912,10.4231,17,1],["n10",0,-34.8835,-35.821,-34.8835,-35.821,17,1],["n13",0,32.4131,36.9093,32.4131,36.9093,17,1],["n3",1,47.143,-12.4178,47.143,-12.4178,17,1],["n7",0,21.9165,-244.3767,21.9165,-244.3767,102.7356,0],["n8",0,0,0,21.9165,-244.3767,17,1],["n14",0,-14.8458,47.4682,7.0707,-196.9085,17,1],["n7",1,-48.7173,7.9855,-26.8008,-236.3912,17,1],["n2",1,-98.094,-132.3614,-98.094,-132.3614,17,1],["n1",1,-306.6023,-343.2836,-306.6023,-343.2836,17,1],["n11",0,-140.2221,853.5589,-140.2221,853.5589,172.2196,0],["n12",0,0,0,-140.2221,853.5589,17,1],["n11",1,-67.7411,27.7894,-207.9633,881.3482,17,1]],"bounds":{"x0":-559.2701,"x1":559.2701,"y0":-559.2701,"y1":1025.7785},"anchors":[["n1","hub:n1"],["n2","hub:n2"],["n3","hub:n3"],["n4","n4"],["n5","n5"],["n6","n6"],["n7","hub:n7"],["n8","n8"],["n9",null],["n10","n10"],["n11","hub:n11"],["n12","n12"],["n13","n13"],["n14","n14"]]}';

test('lab plans: without the plans option the layout is byte-identical to today', () => {
    const atlas = buildAtlas(obs(
        ['USA', 'Metro City', 'Choi House', 'Hallway'],
        ['USA', 'Metro City', 'Choi House', 'Kitchen'],
        ['USA', 'Metro City', 'Choi House', 'Hallway'],
        ['USA', 'Metro City', 'Choi House', 'Bedroom'],
        ['USA', 'Metro City', 'The Docks', 'Pier 9'],
        ['USA', 'Metro City', 'En Route', 'Jin\u2019s Lotus Emira'],
        ['USA', 'Metro City', 'Choi House', 'Bathroom'],
        ['Fifth Street Walk-Up', 'Unit 4B - Bedroom'],
        ['USA', 'Metro City', 'Choi House', 'Study'],
        ['USA', 'Metro City', 'The Docks', 'Pier 10'],
    ));
    const landings = new Set(Object.values(atlas.nodes).filter(n => n.children.length > 0).map(n => n.id));
    const out = layoutAtlas(atlas, { depth: 4, landings });
    const r4 = v => Math.round(v * 1e4) / 1e4;
    const items = out.order.map(item => [item.n.id, item.hub ? 1 : 0, r4(item.x), r4(item.y), r4(item.ax), r4(item.ay), r4(item.r), item.pin ? 1 : 0]);
    const anchors = Object.values(atlas.nodes).map(n => {
        const a = out.anchor(n.id);
        return [n.id, a ? (a.hub ? `hub:${a.n.id}` : a.n.id) : null];
    });
    const snap = {
        items,
        bounds: Object.fromEntries(Object.entries(out.bounds).map(([k, v]) => [k, r4(v)])),
        anchors,
    };
    assert.equal(JSON.stringify(snap), PLAN_BASELINE,
        'the lab never touches the no-plans code path - the classic node map stays byte-for-byte');
});

const lotObs = (...entries) => entries.map((entry, i) => ({
    at: { msgIndex: i, tagIndex: 0 },
    chain: entry.chain,
    date: '',
    time: '',
    hour: null,
    weather: '',
    locationTag: entry.tag || '',
    lot: entry.lot || '',
    present: [],
    last: false,
}));

const layLots = atlas => {
    const classes = classifyPlaces(atlas);
    const lots = resolveLots(atlas, classes, {});
    return { out: layoutAtlas(atlas, { depth: 99, landings: lots.ids, lots: lots.ids, classes }), classes, lots };
};

test('lots: the school is a plate - rooms as a plan, its ground attached', () => {
    const school = buildAtlas(lotObs(
        { chain: ['USA', 'NYC', 'Queens', 'St. Ignatius Prep', 'Main Hallway'], tag: 'Indoor', lot: 'St. Ignatius Prep' },
        { chain: ['USA', 'NYC', 'Queens', 'St. Ignatius Prep', 'Gym'], tag: 'Indoor', lot: 'St. Ignatius Prep' },
        { chain: ['USA', 'NYC', 'Queens', 'St. Ignatius Prep', 'Parking Lot'], tag: 'Outdoor', lot: 'St. Ignatius Prep' },
        { chain: ['USA', 'NYC', 'Queens', 'St. Ignatius Prep', 'Pool deck'], tag: 'Outdoor', lot: 'St. Ignatius Prep' },
    ));
    const prep = Object.values(school.nodes).find(n => n.name === 'St. Ignatius Prep');
    const { out } = layLots(school);

    const item = out.items[prep.id];
    assert.ok(item.lot, 'the school is a lot');
    assert.ok(item.plan, 'its indoor rooms form a plan');
    assert.equal(item.plan.rooms.length, 2, 'two rooms, one plan');
    const hall = out.items[Object.values(school.nodes).find(n => n.name === 'Main Hallway').id];
    const park = out.items[Object.values(school.nodes).find(n => n.name === 'Parking Lot').id];
    assert.ok(hall.room, 'the hallway is a room');
    assert.equal(hall.x, hall.room.x + hall.room.w / 2, 'the room pin stands at its room centre');
    assert.equal(park.room, undefined, 'the parking lot is never a room');
    assert.ok(park.pin, '...it keeps its pin as an attachment');

    // the plate's outline contains every room and every attachment
    const box = item.outline.box;
    for (const sub of item.kids) {
        assert.ok(
            sub.x >= box.x && sub.x <= box.x + box.w && sub.y >= box.y && sub.y <= box.y + box.h,
            `${sub.n.name} sits inside the plate`);
    }
    // the circle encloses the outline's corners
    for (const [cx, cy] of [[box.x, box.y], [box.x + box.w, box.y], [box.x, box.y + box.h], [box.x + box.w, box.y + box.h]]) {
        assert.ok(Math.hypot(cx, cy) <= item.r, 'the container circle encloses the plate');
    }
    assert.ok(Object.values(out.bounds).every(Number.isFinite), 'bounds stays finite');
    for (const id of Object.keys(school.nodes)) {
        assert.ok(out.anchor(id), `anchor resolves ${id}`);
    }
    const hub = item.kids.find(k => k.hub);
    assert.ok(hub, 'the hub pin is kept, above the plan');
    assert.ok(hub.y < item.plan.rooms.reduce((m, r) => Math.min(m, r.y), Infinity), '...just above the plan');

    // attachments clear the block and each other
    const attachments = item.kids.filter(k => k.pin && !k.hub && !k.room);
    const block = item.block;
    for (const sub of attachments) {
        const dx = Math.max(block.x0 - sub.x, 0, sub.x - block.x1);
        const dy = Math.max(block.y0 - sub.y, 0, sub.y - block.y1);
        assert.ok(Math.hypot(dx, dy) >= sub.r + 14 - 1e-6, `${sub.n.name} clears the plan block`);
    }
    for (let i = 0; i < attachments.length; i += 1) {
        for (let j = i + 1; j < attachments.length; j += 1) {
            assert.ok(
                Math.hypot(attachments[i].x - attachments[j].x, attachments[i].y - attachments[j].y) >= attachments[i].r + attachments[j].r,
                'attachments never overlap');
        }
    }
});

test('lots: inner plates ring the plan; a scene at the plate itself is its room', () => {
    const palace = buildAtlas(lotObs(
        { chain: ['Kingdom', 'City', 'Palace', 'Armory', 'Training floor'], tag: 'Indoor', lot: 'Palace' },
        { chain: ['Kingdom', 'City', 'Palace', 'East Corridor'], tag: 'Indoor', lot: 'Palace' },
        { chain: ['Kingdom', 'City', 'Palace', 'Council Chamber', 'Main Hall'], tag: 'Indoor', lot: 'Palace' },
        { chain: ['Kingdom', 'City', 'Palace', 'Council Chamber'], tag: 'Indoor', lot: 'Palace' },
    ));
    const byName = name => Object.values(palace.nodes).find(n => n.name === name);
    const { out } = layLots(palace);

    const item = out.items[byName('Palace').id];
    assert.ok(item.lot && item.plan, 'the palace grounds hold the direct rooms');
    assert.equal(item.plan.rooms.length, 1, 'the corridor is a room on the grounds');

    const armory = out.items[byName('Armory').id];
    assert.ok(armory.wing && armory.outline, 'the armory is an inner plate with a shape of its own');
    assert.equal(armory.plan.rooms.length, 1, 'its covered floor is the room inside');

    const council = out.items[byName('Council Chamber').id];
    assert.ok(council.wing && council.plan && council.outline, 'the council chamber is an inner plate');
    assert.equal(council.plan.rooms.length, 2, 'its hall AND the chamber itself - a scene ended there');
    const self = out.items[`hub:${byName('Council Chamber').id}`];
    assert.ok(self && self.selfRoom && self.room, 'the self-room sits inside its own plate');

    // the inner plates ring the central block and never overlap it
    const block = item.block;
    for (const plate of [armory, council]) {
        const b = plate.outline.box;
        const rect = { x: plate.x + b.x, y: plate.y + b.y, w: b.w, h: b.h };
        const gap = Math.max(block.x0 - (rect.x + rect.w), rect.x - block.x1, block.y0 - (rect.y + rect.h), rect.y - block.y1);
        assert.ok(gap >= 12 - 1e-6, `${plate.n.name} rings the grounds`);
    }
});

test('lots: every plate hugs its own rooms - and nothing else', () => {
    const palace = buildAtlas(lotObs(
        { chain: ['Kingdom', 'City', 'Palace', 'Armory'], tag: 'Outdoor', lot: 'Palace' },
        { chain: ['Kingdom', 'City', 'Palace', 'Armory', 'Training floor'], tag: 'Indoor', lot: 'Palace' },
        { chain: ['Kingdom', 'City', 'Palace', 'East Corridor'], tag: 'Indoor', lot: 'Palace' },
        { chain: ['Kingdom', 'City', 'Palace', 'Council Chamber', 'Main Hall'], tag: 'Indoor', lot: 'Palace' },
        { chain: ['Kingdom', 'City', 'Palace', 'Prince\u2019s Quarters', 'Private Study'], tag: 'Indoor', lot: 'Palace' },
        { chain: ['Kingdom', 'City', 'Palace', 'Infirmary Wing', 'Apprentices\u2019 Corridor'], tag: 'Indoor', lot: 'Palace' },
        { chain: ['Kingdom', 'City', 'Palace', 'Infirmary Wing', 'Dispensary'], tag: 'Indoor', lot: 'Palace' },
    ));
    const byName = name => Object.values(palace.nodes).find(n => n.name === name);
    const { out } = layLots(palace);
    const item = out.items[byName('Palace').id];
    const inner = ['Council Chamber', 'Prince\u2019s Quarters', 'Infirmary Wing'].map(name => out.items[byName(name).id]);
    assert.ok(item.lot && inner.every(p => p && p.wing && p.outline), 'the palace and its three inner plates');

    // every plate's own rooms lie inside its own outline box
    for (const plate of [item, ...inner]) {
        const box = plate.outline.box;
        const own = plate.kids.filter(kid => kid.room);
        assert.ok(own.length > 0, `${plate.n.name} holds its rooms`);
        for (const kid of own) {
            assert.ok(kid.x >= box.x && kid.x <= box.x + box.w && kid.y >= box.y && kid.y <= box.y + box.h,
                `${kid.n.name} sits inside ${plate.n.name}'s plate`);
        }
    }
    // inner plates never overlap each other
    for (let i = 0; i < inner.length; i += 1) {
        for (let j = i + 1; j < inner.length; j += 1) {
            const bi = inner[i].outline.box;
            const bj = inner[j].outline.box;
            const a = { x: inner[i].x + bi.x, y: inner[i].y + bi.y, w: bi.w, h: bi.h };
            const b = { x: inner[j].x + bj.x, y: inner[j].y + bj.y, w: bj.w, h: bj.h };
            assert.ok(!(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h),
                `${inner[i].n.name} and ${inner[j].n.name} never overlap`);
        }
    }
    // the lot's plate contains every inner plate, and no outer room hides in one
    const outer = item.outline.box;
    for (const plate of inner) {
        const pb = plate.outline.box;
        const b = { x: plate.x + pb.x, y: plate.y + pb.y, w: pb.w, h: pb.h };
        assert.ok(b.x >= outer.x - 1 && b.x + b.w <= outer.x + outer.w + 1
            && b.y >= outer.y - 1 && b.y + b.h <= outer.y + outer.h + 1,
            `${plate.n.name} lies inside the palace plate`);
        for (const kid of item.kids) {
            if (!kid.room) continue;
            assert.ok(!(kid.x >= b.x && kid.x <= b.x + b.w && kid.y >= b.y && kid.y <= b.y + b.h),
                `${kid.n.name} never hides inside ${plate.n.name}`);
        }
    }
    // the armory is ground: a hugging shape with its own node and its
    // children's nodes inside - every story place shows
    const armory = out.items[byName('Armory').id];
    assert.ok(armory.attach && !armory.plan, 'the armory is ground, never a plan');
    assert.ok(armory.hug, 'the armory hugs its own');
    const dots = [{ x: 0, y: 0, r: 17 }, ...armory.kids.map(k => ({ x: k.x, y: k.y, r: k.r || 17 }))];
    assert.ok(dots.length >= 2, 'the armory node AND its children');
    for (const dot of dots) {
        assert.ok(Math.hypot(dot.x - armory.hug.x, dot.y - armory.hug.y) + dot.r <= armory.hug.r + 1e-6,
            'every node of the sub-lot rides inside its shape');
    }
    for (const kid of armory.kids) {
        assert.ok(Number.isFinite(kid.x) && Number.isFinite(kid.y), `${kid.n.name} is drawn, never collapsed away`);
    }
});

test('lots: one room is enough - a lone bedroom plates and plans', () => {
    const cabin = buildAtlas(lotObs(
        { chain: ['Land', 'Town', 'Cabin', 'Room'], tag: 'Indoor', lot: 'Cabin' },
    ));
    const cabinOut = layLots(cabin).out;
    const cabinItem = cabinOut.items[Object.values(cabin.nodes).find(n => n.name === 'Cabin').id];
    assert.ok(cabinItem.lot && cabinItem.outline, 'the one-room cabin plates');
    assert.ok(cabinItem.plan && cabinItem.plan.rooms.length === 1, 'and plans its one room');
    const cabinRoom = cabinItem.kids.find(k => k.n.name === 'Room');
    assert.ok(cabinRoom.room, 'the bedroom is a room, never a node');

    // one room plus ground: a plate AND a plan
    const shed = buildAtlas(lotObs(
        { chain: ['Land', 'Town', 'Shed', 'Room'], tag: 'Indoor', lot: 'Shed' },
        { chain: ['Land', 'Town', 'Shed', 'Yard'], tag: 'Outdoor', lot: 'Shed' },
    ));
    const shedOut = layLots(shed).out;
    const shedItem = shedOut.items[Object.values(shed.nodes).find(n => n.name === 'Shed').id];
    assert.ok(shedItem.lot && shedItem.outline, 'ground earns the shed a plate');
    assert.ok(shedItem.plan && shedItem.plan.rooms.length === 1, 'one room still plans');
    const roomSub = shedItem.kids.find(k => k.n.name === 'Room');
    assert.ok(roomSub.room, 'the single room is a room');
});

test('lots: an outdoor container is the lot\u2019s ground, never a wing', () => {
    const palace = buildAtlas(lotObs(
        { chain: ['Kingdom', 'City', 'Palace', 'Armory'], tag: 'Outdoor', lot: 'Palace' },
        { chain: ['Kingdom', 'City', 'Palace', 'Armory', 'Training floor'], tag: 'Indoor', lot: 'Palace' },
        { chain: ['Kingdom', 'City', 'Palace', 'East Corridor'], tag: 'Indoor', lot: 'Palace' },
        { chain: ['Kingdom', 'City', 'Palace', 'Council Chamber', 'Main Hall'], tag: 'Indoor', lot: 'Palace' },
    ));
    const byName = name => Object.values(palace.nodes).find(n => n.name === name);
    const { out } = layLots(palace);
    const item = out.items[byName('Palace').id];
    assert.ok(item.lot, 'the palace is a lot');

    const armory = out.items[byName('Armory').id];
    assert.ok(armory.attach, 'the armory is the lot\u2019s outdoor ground, whatever it holds');
    assert.equal(armory.wing, undefined, '...never a wing plan');
    assert.equal(armory.room, undefined, '...and never a room');
    assert.ok(out.items[byName('Training floor').id].pin, 'its covered floor rides inside it');

    const council = out.items[byName('Council Chamber').id];
    assert.ok(council.wing && council.plan, 'an indoor container with rooms is still a wing');
});

test('lots: a door needs two rooms, scene after scene', () => {
    const planKeys = atlas => {
        const { out } = layLots(atlas);
        const item = Object.values(out.items).find(i => i.lot && i.plan);
        return [
            ...item.plan.doors.map(d => [d.a, d.b].sort().join('|')),
            ...item.plan.trails.map(([a, b]) => [a.id, b.id].sort().join('|')),
        ].sort();
    };
    const key = (atlas, a, b) => {
        const id = Object.fromEntries(Object.values(atlas.nodes).map(n => [n.name, n.id]));
        return [id[a], id[b]].sort().join('|');
    };

    const adjacent = buildAtlas(lotObs(
        { chain: ['Land', 'Town', 'House', 'A'], tag: 'Indoor', lot: 'House' },
        { chain: ['Land', 'Town', 'House', 'B'], tag: 'Indoor', lot: 'House' },
        { chain: ['Land', 'Town', 'House', 'A'], tag: 'Indoor', lot: 'House' },
        { chain: ['Land', 'Town', 'House', 'C'], tag: 'Indoor', lot: 'House' },
        { chain: ['Land', 'Town', 'House', 'C'], tag: 'Indoor', lot: 'House' },
    ));
    assert.deepEqual(planKeys(adjacent), [key(adjacent, 'A', 'B'), key(adjacent, 'A', 'C')].sort(),
        'consecutive scenes in two rooms are one pair; a repeated room is none');

    const elsewhere = buildAtlas(lotObs(
        { chain: ['Land', 'Town', 'House', 'A'], tag: 'Indoor', lot: 'House' },
        { chain: ['Far', 'Away', 'Docks', 'Pier 9'], tag: 'Outdoor' },
        { chain: ['Land', 'Town', 'House', 'B'], tag: 'Indoor', lot: 'House' },
    ));
    assert.deepEqual(planKeys(elsewhere), [], 'a scene elsewhere in between breaks the pair');

    const transit = buildAtlas(lotObs(
        { chain: ['Land', 'Town', 'House', 'A'], tag: 'Indoor', lot: 'House' },
        { chain: ['En Route'], tag: '' },
        { chain: ['Land', 'Town', 'House', 'B'], tag: 'Indoor', lot: 'House' },
    ));
    assert.deepEqual(planKeys(transit), [], 'a transit observation stands nowhere, so it pairs nothing');
});
