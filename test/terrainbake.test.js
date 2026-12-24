import test from 'node:test';
import assert from 'node:assert/strict';
import {
    bakeBox,
    bakeResolution,
    growBox,
    heightSignature,
    nextPow2,
    stripRects,
} from '../src/terrainbake.js';

test('terrainbake: nextPow2 rounds up to a power of two', () => {
    assert.equal(nextPow2(1), 1);
    assert.equal(nextPow2(2), 2);
    assert.equal(nextPow2(3), 4);
    assert.equal(nextPow2(513), 1024);
    assert.equal(nextPow2(0), 1);
});

test('terrainbake: bakeBox covers roots with wobble margin, land hull, pins and padding', () => {
    const box = bakeBox({
        roots: [{ ax: 0, ay: 0, r: 100 }],
        land: [{ ax: 50, ay: 0, r: 50 }],
        pins: [{ ax: 0, ay: 60, size: 75 }],
    });
    // raw bounds: x [-132, 132] (root 100 * 1.32), y [-132, 135] (pin 60 + 75)
    const padX = 264 * 0.2 + 200;
    const padY = 267 * 0.2 + 200;
    assert.ok(Math.abs(box.x - (-132 - padX)) < 1e-9);
    assert.ok(Math.abs(box.w - (264 + padX * 2)) < 1e-9);
    assert.ok(Math.abs(box.y - (-132 - padY)) < 1e-9);
    assert.ok(Math.abs(box.h - (267 + padY * 2)) < 1e-9);
    for (const value of Object.values(box)) assert.ok(Number.isFinite(value));
});

test('terrainbake: bakeBox is deterministic and finite when empty or partial', () => {
    const a = bakeBox({ roots: [{ ax: 10, ay: 20, r: 30 }] });
    const b = bakeBox({ roots: [{ ax: 10, ay: 20, r: 30 }] });
    assert.deepEqual(a, b);
    const empty = bakeBox();
    assert.ok(Object.values(empty).every(Number.isFinite));
    assert.ok(empty.w > 0 && empty.h > 0);
    const partial = bakeBox({ roots: [{ ax: 0, ay: 0, r: NaN }, null], pins: [{ ax: NaN, ay: 0 }] });
    assert.ok(Object.values(partial).every(Number.isFinite));
});

test('terrainbake: bakeResolution is a power of two clamped to 512..2048', () => {
    assert.equal(bakeResolution({ w: 100, h: 100 }), 512);
    assert.equal(bakeResolution({ w: 2048, h: 100 }), 1024);
    assert.equal(bakeResolution({ w: 4096, h: 100 }), 2048);
    assert.equal(bakeResolution({ w: 20000, h: 20000 }), 2048);
    const n = bakeResolution({ w: 1500, h: 900 });
    assert.ok(n >= 512 && n <= 2048 && (n & (n - 1)) === 0);
});

test('terrainbake: stripRects partitions every row once and maps world y through the box', () => {
    const box = { x: -100, y: -50, w: 400, h: 200 };
    const strips = stripRects(box, 512, 16);
    assert.equal(strips.length, 16);
    let nextRow = 0;
    let nextY = box.y;
    for (const strip of strips) {
        assert.equal(strip.row0, nextRow);
        assert.ok(strip.row1 > strip.row0);
        assert.ok(Math.abs(strip.rect.x - box.x) < 1e-9);
        assert.ok(Math.abs(strip.rect.w - box.w) < 1e-9);
        assert.ok(Math.abs(strip.rect.y - nextY) < 1e-9);
        assert.ok(Math.abs(strip.rect.h - (box.h * (strip.row1 - strip.row0)) / 512) < 1e-9);
        nextRow = strip.row1;
        nextY = strip.rect.y + strip.rect.h;
    }
    assert.equal(nextRow, 512);
    assert.ok(Math.abs(nextY - (box.y + box.h)) < 1e-9);
    // 16 strips; world rects tile from box.y to box.y + box.h
    assert.ok(Math.abs(strips.reduce((sum, s) => sum + s.rect.h, 0) - box.h) < 1e-9);
});

test('terrainbake: growBox doubles around its centre', () => {
    const box = { x: -100, y: 20, w: 300, h: 160 };
    const grown = growBox(box);
    assert.deepEqual(grown, { x: -250, y: -60, w: 600, h: 320 });
    assert.ok(Math.abs((grown.x + grown.w / 2) - (box.x + box.w / 2)) < 1e-9);
    assert.ok(Math.abs((grown.y + grown.h / 2) - (box.y + box.h / 2)) < 1e-9);
});

test('terrainbake: heightSignature follows height-only inputs only', () => {
    const base = { key: 'a|b|c', mode: 'node', extent: 0, seed: 3, regions: [{ rugged: 0.4, water: 0.3 }, { rugged: 0.2, water: 0.1 }] };
    assert.equal(heightSignature(base), heightSignature({ ...base, regions: base.regions.map(r => ({ ...r })) }));
    assert.notEqual(heightSignature(base), heightSignature({ ...base, key: 'a|b|d' }));
    assert.notEqual(heightSignature(base), heightSignature({ ...base, mode: 'diorama' }));
    assert.notEqual(heightSignature(base), heightSignature({ ...base, extent: 1000 }));
    assert.notEqual(heightSignature(base), heightSignature({ ...base, seed: 4 }));
    assert.notEqual(heightSignature(base), heightSignature({ ...base, regions: [{ rugged: 0.5, water: 0.3 }, base.regions[1]] }));
    assert.notEqual(heightSignature(base), heightSignature({ ...base, regions: [base.regions[0], { rugged: 0.2, water: 0.2 }] }));
    // colours / forest are not part of the signature
    assert.equal(heightSignature(base), heightSignature({ ...base, colors: ['#000000'], forest: 0.9 }));
});
