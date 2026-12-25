import test from 'node:test';
import assert from 'node:assert/strict';
import { vehicleMarkers } from '../src/mapvehicles.js';

test('mapvehicles: a parked vehicle sits beside its berth with its medium glyph', () => {
    const layout = {
        items: {
            a: { ax: 100, ay: 100, r: 17, pin: true },
            b: { ax: 300, ay: 100, r: 17, pin: true },
        },
    };
    const atlas = {
        nodes: {
            a: { id: 'a', key: 'place/a', name: 'A', kind: 'spot', parentId: null },
            b: { id: 'b', key: 'place/b', name: 'B', kind: 'spot', parentId: null },
            boat: {
                id: 'boat', key: '~boat', name: 'The Boat', kind: 'mobile', medium: 'ship',
                trajectory: [{ obs: 0, positionId: 'b', moving: false }],
                children: ['cabin', 'car'],
            },
            cabin: { id: 'cabin', key: '~boat/cabin', name: 'Cabin', kind: 'room', parentId: 'boat' },
            car: { id: 'car', key: '~car', name: 'Car', kind: 'mobile', medium: 'car', trajectory: [], children: [] },
        },
    };
    const derived = { nowId: 'cabin', legs: [{ vehicle: 'boat', dir: ['a', 'b'] }] };
    const out = vehicleMarkers(layout, atlas, derived);
    assert.equal(out.length, 1);
    assert.deepEqual(out[0], {
        id: 'boat', key: '~boat', name: 'The Boat', x: 322, y: 78,
        glyph: 'm-boat', children: 1, spotName: 'B', now: true,
    });
});

test('mapvehicles: a vehicle under way sits on the trail head and uses its mode glyph', () => {
    const layout = {
        items: {
            a: { ax: 0, ay: 0, r: 17, pin: true },
            b: { ax: 200, ay: 80, r: 17, pin: true },
        },
    };
    const atlas = {
        nodes: {
            a: { id: 'a', key: 'a', name: 'A', kind: 'spot', parentId: null },
            b: { id: 'b', key: 'b', name: 'B', kind: 'spot', parentId: null },
            plane: {
                id: 'plane', key: '~plane', name: 'Citation', kind: 'mobile', medium: 'plane',
                trajectory: [
                    { obs: 0, positionId: 'a', moving: false },
                    { obs: 1, positionId: 'b', moving: true },
                ],
                children: [],
            },
        },
    };
    const derived = { nowId: 'plane', legs: [{ vehicle: 'plane', dir: ['a', 'b'] }] };
    const [pin] = vehicleMarkers(layout, atlas, derived);
    assert.equal(pin.x, 200);
    assert.equal(pin.y, 80);
    assert.equal(pin.glyph, 'm-plane');
    assert.equal(pin.spotName, 'B');
    assert.equal(pin.now, true);
    assert.equal(pin.children, 0);
});

test('mapvehicles: unknown medium falls back to route glyph and headless vehicles are skipped', () => {
    const layout = { items: {} };
    const atlas = {
        nodes: {
            ghost: { id: 'ghost', key: '~ghost', name: 'Ghost', kind: 'mobile', medium: 'teleport', trajectory: [], children: [] },
            walker: { id: 'walker', key: '~walker', name: 'Walker', kind: 'mobile', medium: '', trajectory: [{ obs: 0, positionId: 'nowhere', moving: false }], children: [] },
        },
    };
    assert.deepEqual(vehicleMarkers(layout, atlas, { legs: [] }), []);
    assert.doesNotThrow(() => vehicleMarkers(null, null, null));
});
