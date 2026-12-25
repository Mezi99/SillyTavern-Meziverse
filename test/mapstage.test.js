import test from 'node:test';
import assert from 'node:assert/strict';
import {
    DIO_WATER_EXPAND_LIMIT,
    dioramaExtent,
    dioramaExpands,
    dioramaRegionRadii,
    dioramaRegionRadius,
    storyBounds,
} from '../src/mapstage.js';

test('mapstage: storyBounds includes occupied items and ignores pure containers', () => {
    const layout = {
        order: [
            { n: { fold: 'usa' }, ax: 100000, ay: 0, r: 100000 },                 // pure container
            { n: { fold: 'city' }, ax: -50000, ay: 20000, r: 40000 },              // pure container
            { n: { fold: 'house' }, lot: true, ax: 100, ay: 40, r: 60 },
            { n: { fold: 'cafe' }, pin: true, ax: 300, ay: -20, r: 17 },
            { n: { fold: 'park' }, wing: true, ax: 200, ay: 120, r: 50 },
        ],
        bounds: { x0: -100000, x1: 100000, y0: -100000, y1: 100000 },
    };
    const b = storyBounds(layout);
    assert.ok(b.x0 <= 100 - 60 - 24);
    assert.ok(b.x1 >= 300 + 17 + 24);
    assert.ok(b.y0 <= -20 - 17 - 24);
    assert.ok(b.y1 >= 120 + 50 + 24);
    assert.ok(b.x1 - b.x0 < 1200, 'pure territory blobs do not drive the frame');
});

test('mapstage: storyBounds falls back to layout bounds, then finite defaults', () => {
    const fb = storyBounds({
        order: [{ ax: 0, ay: 0, r: 50000 }],
        bounds: { x0: -10, x1: 30, y0: -5, y1: 15 },
    });
    assert.deepEqual(fb, { x0: -10, x1: 30, y0: -5, y1: 15 });
    assert.deepEqual(storyBounds(null), { x0: 0, y0: 0, x1: 1, y1: 1 });
    const weird = storyBounds({ order: [{ pin: true, ax: NaN, ay: 0, r: 10 }], bounds: { x0: NaN } });
    assert.deepEqual(weird, { x0: 0, y0: 0, x1: 1, y1: 1 });
});

test('mapstage: dioramaExtent takes the larger side in world units', () => {
    assert.equal(dioramaExtent({ x0: 0, x1: 400, y0: 0, y1: 250 }), 400);
    assert.equal(dioramaExtent({ x0: 0, x1: 100, y0: 0, y1: 320 }), 320);
    assert.equal(dioramaExtent({ x0: 0, x1: 0, y0: 0, y1: 0 }), 1);
    assert.equal(dioramaExtent(null), 1);
});

test('mapstage: region radius expands land-heavy regions, keeps water-heavy ones', () => {
    assert.equal(dioramaRegionRadius(400, 0.2, 600), 1800);
    assert.equal(dioramaRegionRadius(400, 0.5, 600), 1800, 'threshold itself expands');
    assert.equal(dioramaRegionRadius(400, 0.51, 600), 400);
    assert.equal(dioramaRegionRadius(3000, 0.1, 600), 3000, 'never shrinks an existing radius');
    assert.equal(dioramaRegionRadius(400, 0.9, 600, 0.95), 1800, 'threshold is tunable');
    assert.equal(DIO_WATER_EXPAND_LIMIT, 0.5);
});

test('mapstage: dioramaRegionRadii expands a single master location by water ratio', () => {
    const record = { regions: { land: { water: 0.2 }, coast: { water: 0.8 }, missing: {} } };
    const land = dioramaRegionRadii([{ n: { fold: 'land' }, r: 300 }], record, 500);
    assert.equal(land[0].radius, 1500);
    const coast = dioramaRegionRadii([{ n: { fold: 'coast' }, r: 500 }], record, 500);
    assert.equal(coast[0].radius, 500);
    const fallback = dioramaRegionRadii([{ n: { fold: 'missing' }, r: 200 }], record, 500);
    assert.equal(fallback[0].radius, 1500, 'missing region reads as water 0 (land-heavy)');
});

test('mapstage: multiple master locations keep their own radii so they stay separate landmasses', () => {
    const roots = [
        { n: { fold: 'land' }, r: 300 },
        { n: { fold: 'coast' }, r: 500 },
        { n: { fold: 'missing' }, r: 200 },
    ];
    const record = { regions: { land: { water: 0.2 }, coast: { water: 0.8 } } };
    const radii = dioramaRegionRadii(roots, record, 500);
    assert.equal(radii[0].radius, 300);
    assert.equal(radii[1].radius, 500);
    assert.equal(radii[2].radius, 200);
    assert.equal(radii[1].water, 0.8);
    assert.equal(dioramaExpands(roots), false);
    assert.equal(dioramaExpands([{ n: { fold: 'land' }, r: 300 }]), true);
    assert.equal(dioramaExpands([]), true);
});
