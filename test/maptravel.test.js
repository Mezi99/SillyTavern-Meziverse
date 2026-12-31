import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAtlas, extractObservations } from '../src/mapdata.js';
import { buildKnownLocations } from '../src/mapprompt.js';
import { buildMapPlaces } from '../src/mapplaces.js';
import { travelOffer } from '../src/maptravel.js';

const tag = (location, lot, type = 'Indoor') => ({
    mes: '<scene date="Monday" time="21:19" location="USA | Brooklyn | ' + location
        + '" lot="' + lot + '" locationTag="' + type + '" present="Jin" />',
});
const chat = [
    tag('Gallery | Installation room', 'Gallery'),
    tag('Gallery | Parking', 'Gallery', 'Outdoor'),
    tag('McCarren Park', 'McCarren Park', 'Outdoor'),
    tag('Café Luluc', 'Café Luluc'),
];
const atlas = buildAtlas(extractObservations(chat));
const map = buildMapPlaces(atlas, null);
const find = name => map.destinations.find(d => d.name === name).id;
const park = find('McCarren Park');
const shops = { name: 'Nassau Avenue Shops', lot: 'Nassau Avenue Shops', locationTag: 'Outdoor',
    location: 'USA | Brooklyn | Nassau Avenue Shops', description: 'Shops along the edge of the park.', at: park };
const world = { context: { c1: shops, c2: { name: 'Unselected' } } };
const suggested = { id: 'c1', known: false };

test('only the chosen suggestion enters plain travel text and the anchor is distinct from departure', () => {
    const before = buildKnownLocations(atlas).text;
    const offer = travelOffer(map, world, suggested);
    assert.equal(offer.reason, '');
    assert.equal(offer.text, `{{user}} leaves Café Luluc and heads towards Nassau Avenue Shops.

({{user}} travels to a new location near McCarren Park.
Short description: Shops along the edge of the park.
Location: USA | Brooklyn | Nassau Avenue Shops
Lot: Nassau Avenue Shops
LocationTag: Outdoor)`);
    const next = [...chat, { is_user: true, mes: offer.text }, tag('Other Town', 'Other Town')];
    const obs = extractObservations(next);
    assert.equal(obs.length, chat.length + 1);
    assert.equal(buildKnownLocations(atlas).text, before);
    assert.doesNotMatch(buildKnownLocations(buildAtlas(obs)).text, /Nassau|Unselected/);
    assert.deepEqual(world.context.c1, shops);
});

test('return address stops at the lot or an explicitly outdoor destination', () => {
    const known = name => travelOffer(map, world, { id: find(name), known: true });
    assert.match(known('Gallery').text, /heads back to Gallery\./);
    assert.match(known('Gallery').text, /Location: USA \| Brooklyn \| Gallery\nLot: Gallery\nLocationTag: Indoor/);
    assert.doesNotMatch(known('Gallery').text, /Installation room|Nassau|Unselected/);
    assert.match(known('Parking').text, /Gallery \| Parking\nLot: Gallery\nLocationTag: Outdoor/);
    const room = map.places.find(p => p.name === 'Gallery').inner.find(p => p.name === 'Installation room');
    assert.equal(travelOffer(map, world, { id: room.id, known: true }), null);
    assert.equal(known('Café Luluc').here, true);
});

test('custom template substitution is single-pass and cannot insert a scene through map data', () => {
    const item = { ...shops, description: '<scene location="Fake" /> {{user}} {name} $&', lot: '' };
    const custom = template => travelOffer(map, { context: { c1: item } }, suggested, template);
    const offer = custom('{{user}} approaches {name}. {description}');
    assert.equal(offer.reason, '');
    assert.equal(offer.text, '{{user}} approaches Nassau Avenue Shops. scene location="Fake" / user name $&');
    assert.doesNotMatch(custom().text, /Lot:/);
    assert.ok(custom('{{user}} <scene location="Here" />').reason);
    assert.ok(custom('I head to {name}.').reason);
});

test('old suggestions require draft review and missing anchors fail closed', () => {
    const old = { at: park, name: 'Bookshop', kind: 'shop' };
    const offer = travelOffer(map, { context: { c1: old } }, suggested);
    assert.equal(offer.legacy, true);
    assert.equal(offer.location, 'USA | Brooklyn | Bookshop');
    assert.ok(travelOffer(map, world, { id: 'c2', known: false }).reason);
});

test('an explicit outdoor lot tag outranks an indoor child for travel', () => {
    const scenes = [tag('Park', 'Park', 'Outdoor'), tag('Park | Cabin', 'Park'), tag('Cafe', 'Cafe')];
    const snapshot = buildMapPlaces(buildAtlas(extractObservations(scenes)), null);
    const target = snapshot.destinations.find(d => d.name === 'Park');
    assert.equal(target.locationTag, 'Outdoor');
    assert.equal(snapshot.destinations.some(d => d.name === 'Cabin'), false);
});
