import test from 'node:test';
import assert from 'node:assert/strict';

import { alphaField, cornerFlip } from '../src/segment.js';

test('a composite RGBA answer carries its matte in the alpha channel', () => {
    const data = new Uint8ClampedArray(2 * 2 * 4);
    data[3] = 255;
    data[7] = 128;
    data[11] = 0;
    data[15] = 64;
    const field = alphaField({ data, width: 2, height: 2, channels: 4 });
    assert.equal(field.width, 2);
    assert.equal(field.height, 2);
    assert.deepEqual([...field.alpha], [1, Math.fround(128 / 255), 0, Math.fround(64 / 255)]);
});

test('a plain mask normalises to 0..1 however it scales', () => {
    const floats = alphaField({ data: new Float32Array([0, 0.5, 1, 1]), width: 2, height: 2, channels: 1 });
    assert.deepEqual([...floats.alpha], [0, 0.5, 1, 1]);

    const bytes = alphaField({ data: new Uint8Array([0, 128, 255, 255]), width: 2, height: 2, channels: 1 });
    assert.deepEqual([...bytes.alpha], [0, Math.fround(128 / 255), 1, 1]);

    const nested = alphaField({ mask: { data: new Float32Array([1, 0, 0, 1]), width: 2, height: 2 } });
    assert.deepEqual([...nested.alpha], [1, 0, 0, 1]);
});

test('an answer without pixels is simply not a matte', () => {
    assert.equal(alphaField(null), null);
    assert.equal(alphaField({ data: [], width: 0, height: 0 }), null);
    assert.equal(alphaField({ data: new Float32Array(2), width: 2, height: 2 }), null, 'short data is refused');
});

test('a matte that speaks backwards is caught by its corners', () => {
    const quiet = new Float32Array(16); // 4x4, all ground
    assert.equal(cornerFlip(quiet, 4, 4), false, 'dark corners read figure-bright');

    const loud = new Float32Array(16).fill(1);
    assert.equal(cornerFlip(loud, 4, 4), true, 'bright corners mean the ground is the bright side');

    const figure = new Float32Array(64); // 8x8, a figure in the middle
    for (let y = 2; y < 6; y += 1) {
        for (let x = 2; x < 6; x += 1) figure[y * 8 + x] = 1;
    }
    assert.equal(cornerFlip(figure, 8, 8), false, 'a figure in the middle never flips');
});
