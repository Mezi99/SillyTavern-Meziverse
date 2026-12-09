import test from 'node:test';
import assert from 'node:assert/strict';

import { applyMatte, resizeAlpha } from '../src/imageprep.js';

test('the matte rides the resize bilinear - the soft ring stays soft', () => {
    const alpha = new Float32Array([0, 1, 0, 1]); // 2x2
    const out = resizeAlpha(alpha, 2, 2, 4, 4);
    assert.equal(out.length, 16);
    assert.equal(out[0], 0, 'the ground corner stays dark');
    assert.equal(out[3], 1, 'the figure corner stays bright');
    assert.equal(out[15], 1);
    assert.equal(out[12], 0, 'and the far ground corner stays dark through the scale');
    assert.ok(Math.abs(out[1] - 0.25) < 1e-6, 'between samples the field blends');
});

test('a matte already at the canvas size lands one-to-one', () => {
    const alpha = new Float32Array([0, 0.5, 1]);
    const out = resizeAlpha(alpha, 3, 1, 3, 1);
    assert.deepEqual([...out], [0, 0.5, 1]);
});

test('the matte becomes the picture\'s own alpha - soft, never hardened', () => {
    const data = new Uint8ClampedArray(16).fill(200);
    applyMatte(data, new Float32Array([0, 0.5, 1, 0.25]));
    assert.equal(data[3], 0);
    assert.equal(data[7], 128);
    assert.equal(data[11], 255);
    assert.equal(data[15], 64);
    assert.equal(data[0], 200, 'the RGB never moves');
});

test('a matte wider than the picture never runs off the array', () => {
    const data = new Uint8ClampedArray(8); // two pixels
    applyMatte(data, new Float32Array([1, 1, 1, 1]));
    assert.equal(data[3], 255);
    assert.equal(data[7], 255);
});
