import test from 'node:test';
import assert from 'node:assert/strict';

import { buildAtlas } from '../src/mapdata.js';
import { classifyPlaces, resolveLots } from '../src/maplots.js';
import { describeScene } from '../src/scene.js';

const obs = (...entries) => entries.map((entry, i) => ({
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

const byName = (atlas, name) => Object.values(atlas.nodes).find(node => node.name === name);

test('the lot attribute: aliases, empties and whitespace', () => {
    assert.equal(describeScene({ attrs: { location: 'A | B', lot: 'A' } }).lot, 'A');
    assert.equal(describeScene({ attrs: { location: 'A | B', site: 'A' } }).lot, 'A', 'the site alias works');
    assert.equal(describeScene({ attrs: { location: 'A | B', lot: '  ' } }).lot, '', 'whitespace is no declaration');
    assert.equal(describeScene({ attrs: { location: 'A | B', lot: '' } }).lot, '', 'an empty value is no declaration');
    assert.equal(describeScene({ attrs: { location: 'A | B' } }).lot, '', 'old tags declare nothing');
});

test('a lot vote lands on the chain level it names', () => {
    const atlas = buildAtlas(obs(
        { chain: ['Kingdom', 'City', 'Palace', 'Armory', 'Training floor'], tag: 'Indoor', lot: 'Palace' },
        { chain: ['Kingdom', 'City', 'Palace', 'East Corridor'], tag: 'Indoor', lot: 'Palace' },
    ));
    assert.equal(byName(atlas, 'Palace').lotVotes, 2, 'two declarations, two votes');
    assert.equal(byName(atlas, 'Training floor').lotVotes, undefined, 'the room itself gets no vote');
    assert.equal(atlas.flags.lotUnmatched, 0);

    const bad = buildAtlas(obs(
        { chain: ['Kingdom', 'City', 'Palace', 'Armory'], tag: 'Indoor', lot: 'Somewhere else' },
    ));
    assert.equal(bad.flags.lotUnmatched, 1, 'a lot that matches nothing is counted, never guessed');
    assert.ok(Object.values(bad.nodes).every(node => !node.lotVotes), '...and votes nothing');
});

test('classifyPlaces: the tag of the scenes that stood there decides', () => {
    // own evidence wins over descendants
    const mixed = buildAtlas(obs(
        { chain: ['Site', 'Armory'], tag: 'Outdoor' },
        { chain: ['Site', 'Armory', 'Training floor'], tag: 'Indoor' },
    ));
    const classes = classifyPlaces(mixed);
    assert.equal(classes.get(byName(mixed, 'Armory').id), 'outdoor', 'its own scenes say outdoor');
    assert.equal(classes.get(byName(mixed, 'Training floor').id), 'indoor');
    assert.equal(classes.get(byName(mixed, 'Site').id), 'indoor', 'a container inherits from below');

    // no evidence at all
    const quiet = buildAtlas(obs({ chain: ['Site', 'Yard'], tag: '' }));
    assert.equal(classifyPlaces(quiet).get(byName(quiet, 'Yard').id), '', 'no evidence is unknown - never a room');

    // ties go to the most recent scene
    const flip = buildAtlas(obs(
        { chain: ['Site', 'Room'], tag: 'Indoor' },
        { chain: ['Elsewhere'], tag: 'Outdoor' },
        { chain: ['Site', 'Room'], tag: 'Outdoor' },
    ));
    assert.equal(classifyPlaces(flip).get(byName(flip, 'Room').id), 'outdoor', 'the latest scene breaks the tie');
    const flop = buildAtlas(obs(
        { chain: ['Site', 'Room'], tag: 'Outdoor' },
        { chain: ['Elsewhere'], tag: 'Indoor' },
        { chain: ['Site', 'Room'], tag: 'Indoor' },
    ));
    assert.equal(classifyPlaces(flop).get(byName(flop, 'Room').id), 'indoor');
});

test('resolveLots: declared, collapsed, overridable', () => {
    const story = buildAtlas(obs(
        { chain: ['Kingdom', 'City', 'Palace', 'Floor', 'Room'], tag: 'Indoor', lot: 'Palace' },
        { chain: ['Kingdom', 'City', 'Palace', 'Floor', 'Other'], tag: 'Indoor', lot: 'Floor' },
    ));
    const palace = byName(story, 'Palace');
    const floor = byName(story, 'Floor');

    const auto = resolveLots(story, classifyPlaces(story), {});
    assert.deepEqual([...auto.ids], [palace.id], 'a floor named by mistake is just part of the house');
    assert.equal(auto.why.get(palace.id), 'declared');

    // a user's Yes adds, a user's No removes and blocks the fallback
    const forced = resolveLots(story, classifyPlaces(story), new Map([[floor.key, true]]));
    assert.ok(forced.ids.has(floor.id), 'the user says Yes, it is a lot');
    assert.equal(forced.why.get(floor.id), 'override');
    const vetoed = resolveLots(story, classifyPlaces(story), new Map([[palace.key, false], [floor.key, true]]));
    assert.ok(!vetoed.ids.has(palace.id), 'a No beats every declaration');
    assert.ok(vetoed.ids.has(floor.id), '...without eating a Yes below it');

    // regions and cities are never lots, whatever anyone says
    const town = buildAtlas(obs(
        { chain: ['Kingdom', 'City', 'Spot'], tag: 'Indoor', lot: 'City' },
        { chain: ['Kingdom', 'City', 'Spot2'], tag: 'Indoor', lot: 'Kingdom' },
    ));
    const small = resolveLots(town, classifyPlaces(town), {});
    assert.equal(small.ids.size, 0, 'a city or a country is not a site');
    assert.equal(small.rejected, 2, 'both rejections are counted for the debug overlay');
});

test('resolveLots: the structural guess for stories nobody declared', () => {
    // the nearest ancestor that owns outdoor ground
    const yard = buildAtlas(obs(
        { chain: ['Land', 'Town', 'House', 'Kitchen'], tag: 'Indoor' },
        { chain: ['Land', 'Town', 'House', 'Yard'], tag: 'Outdoor' },
    ));
    const found = resolveLots(yard, classifyPlaces(yard), {});
    assert.deepEqual([...found.ids], [byName(yard, 'House').id]);
    assert.equal(found.why.get(byName(yard, 'House').id), 'structural');

    // no outdoor ground: the nearest ancestor that is not a floor or wing
    const wing = buildAtlas(obs(
        { chain: ['Land', 'Town', 'Castle', 'West Wing', 'Room'], tag: 'Indoor' },
        { chain: ['Land', 'Town', 'Castle', 'Great Hall'], tag: 'Indoor' },
    ));
    const named = resolveLots(wing, classifyPlaces(wing), {});
    assert.deepEqual([...named.ids], [byName(wing, 'Castle').id], 'a wing is not a site');

    // never a region or city
    const town = buildAtlas(obs({ chain: ['Kingdom', 'City', 'Room'], tag: 'Indoor' }));
    assert.equal(resolveLots(town, classifyPlaces(town), {}).ids.size, 0, 'the place simply stays an ordinary node');

    // a No blocks the node, and the search steps over it
    const veto = buildAtlas(obs(
        { chain: ['Land', 'Town', 'House', 'Kitchen'], tag: 'Indoor' },
        { chain: ['Land', 'Town', 'House', 'Yard'], tag: 'Outdoor' },
    ));
    const house = byName(veto, 'House');
    const blocked = resolveLots(veto, classifyPlaces(veto), new Map([[house.key, false]]));
    assert.equal(blocked.ids.size, 0, 'the fallback never re-adds what the user refused');

    // the nearest site with ground wins for its own place
    const annexed = buildAtlas(obs(
        { chain: ['Land', 'Town', 'House', 'Annex', 'Room'], tag: 'Indoor' },
        { chain: ['Land', 'Town', 'House', 'Annex', 'Porch'], tag: 'Outdoor' },
    ));
    assert.deepEqual([...resolveLots(annexed, classifyPlaces(annexed), {}).ids], [byName(annexed, 'Annex').id],
        'the nearest ancestor that owns ground is the site');

    // no nested lots: two guesses that would nest collapse to the highest
    const nested = buildAtlas(obs(
        { chain: ['Land', 'Town', 'House', 'Annex', 'Room'], tag: 'Indoor' },
        { chain: ['Land', 'Town', 'House', 'Annex', 'Porch'], tag: 'Outdoor' },
        { chain: ['Land', 'Town', 'House', 'Yard'], tag: 'Outdoor' },
        { chain: ['Land', 'Town', 'House', 'Kitchen'], tag: 'Indoor' },
    ));
    const top = resolveLots(nested, classifyPlaces(nested), {});
    assert.deepEqual([...top.ids], [byName(nested, 'House').id], 'a lot never contains another lot');
});

test('the school: its parking lot is never a room', () => {
    const school = buildAtlas(obs(
        { chain: ['USA', 'NYC', 'Queens', 'St. Ignatius Prep', 'Main Hallway'], tag: 'Indoor', lot: 'St. Ignatius Prep' },
        { chain: ['USA', 'NYC', 'Queens', 'St. Ignatius Prep', 'Gym'], tag: 'Indoor', lot: 'St. Ignatius Prep' },
        { chain: ['USA', 'NYC', 'Queens', 'St. Ignatius Prep', 'Parking Lot'], tag: 'Outdoor', lot: 'St. Ignatius Prep' },
    ));
    const prep = byName(school, 'St. Ignatius Prep');
    const classes = classifyPlaces(school);
    assert.equal(classes.get(byName(school, 'Main Hallway').id), 'indoor', 'the hallway is a room');
    assert.equal(classes.get(byName(school, 'Gym').id), 'indoor');
    assert.equal(classes.get(byName(school, 'Parking Lot').id), 'outdoor', 'the parking lot is outdoor ground');

    const lots = resolveLots(school, classes, {});
    assert.deepEqual([...lots.ids], [prep.id], 'the school is the lot');
    const kids = prep.children.map(id => school.nodes[id]);
    const rooms = kids.filter(node => classes.get(node.id) === 'indoor');
    const outside = kids.filter(node => classes.get(node.id) === 'outdoor');
    assert.deepEqual(rooms.map(node => node.name).sort(), ['Gym', 'Main Hallway'], 'rooms only');
    assert.deepEqual(outside.map(node => node.name), ['Parking Lot'], 'attached ground, never a room');
});
