import test from 'node:test';
import assert from 'node:assert/strict';

import { keyOutBackdrop } from '../src/imageprep.js';

/** A little RGBA picture painted by hand. */
function picture(width, height, paint) {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
            const [r, g, b, a = 255] = paint(x, y);
            const at = (y * width + x) * 4;
            data[at] = r;
            data[at + 1] = g;
            data[at + 2] = b;
            data[at + 3] = a;
        }
    }
    return data;
}

const WHITE = [255, 255, 255];
const RED = [200, 40, 40];

function alphaOf(data, width, x, y) {
    return data[(y * width + x) * 4 + 3];
}

test('the backdrop goes transparent and the figure stays', () => {
    // 7x7 of white, with a red figure square in the middle.
    const width = 7;
    const data = picture(width, 7, (x, y) => (x >= 3 && x <= 3 && y >= 2 && y <= 4 ? RED : WHITE));
    keyOutBackdrop(data, width, 7);

    assert.equal(alphaOf(data, width, 0, 0), 0, 'the corner backdrop is gone');
    assert.equal(alphaOf(data, width, 6, 6), 0, 'all four corners are gone');
    assert.equal(alphaOf(data, width, 3, 3), 255, 'the figure stands');
});

test('the fill only takes what the border reaches - the white kimono rule', () => {
    // A white square INSIDE the red figure: white like the backdrop, but
    // the border can never reach it. It is the figure's own white.
    const width = 9;
    const data = picture(width, 9, (x, y) => {
        if (x >= 2 && x <= 6 && y >= 2 && y <= 6) {
            return x >= 4 && x <= 4 && y >= 4 && y <= 4 ? WHITE : RED;
        }
        return WHITE;
    });
    keyOutBackdrop(data, width, 9);

    assert.equal(alphaOf(data, width, 4, 4), 255, 'the interior white stays');
    assert.equal(alphaOf(data, width, 0, 4), 0, 'while the backdrop goes');
});

test('JPEG noise rides along with the backdrop; real colours do not', () => {
    const width = 5;
    const data = picture(width, 5, (x, y) => {
        if (x === 2 && y === 2) return [60, 60, 60]; // the figure
        return [248 + ((x + y) % 3), 250, 252 - ((x * y) % 3)]; // noisy white
    });
    keyOutBackdrop(data, width, 5);

    assert.equal(alphaOf(data, width, 0, 0), 0, 'noisy white is still backdrop');
    assert.equal(alphaOf(data, width, 2, 2), 255, 'the figure never leaks');
});

test('the feather softens the boundary instead of scissoring it', () => {
    // White field with a small grey figure in the middle: its edge pixel
    // is a half blend of figure and backdrop - the anti-aliased seam of a
    // real drawing - and earns partial alpha.
    const width = 5;
    const data = picture(width, 5, (x, y) => {
        if (x === 3 && y >= 1 && y <= 3) return [170, 170, 170]; // the figure's core
        if (x === 2 && y >= 1 && y <= 3) return [213, 213, 213]; // its blended edge
        return WHITE;
    });
    keyOutBackdrop(data, width, 5, { tolerance: 48 });

    assert.equal(alphaOf(data, width, 0, 2), 0, 'the backdrop goes');
    const edge = alphaOf(data, width, 2, 2);
    assert.ok(edge > 0 && edge < 255, `the blended edge is partial (got ${edge})`);
    assert.equal(alphaOf(data, width, 3, 2), 255, 'the core is untouched');
});

test('a figure touching the border is never keyed away', () => {
    const width = 4;
    const data = picture(width, 4, (x, y) => (x === 0 ? RED : WHITE));
    keyOutBackdrop(data, width, 4);

    assert.equal(alphaOf(data, width, 0, 2), 255, 'the border figure stands');
    assert.equal(alphaOf(data, width, 3, 2), 0, 'the backdrop still goes');
});

test('stray brush marks on the backdrop go with it, however dark', () => {
    // White field, a red figure, and a dark fleck floating on the
    // backdrop - the shadow splatter a painterly style loves to drop.
    const width = 12;
    const data = picture(width, 12, (x, y) => {
        if (x >= 5 && x <= 6 && y >= 2 && y <= 9) return RED;
        if (x === 1 && y === 1) return [30, 30, 30];
        return WHITE;
    });
    keyOutBackdrop(data, width, 12);

    assert.equal(alphaOf(data, width, 1, 1), 0, 'the fleck goes with the backdrop');
    assert.equal(alphaOf(data, width, 5, 5), 255, 'the figure stays');
});

test('empty and tiny pictures are safe', () => {
    const data = picture(1, 1, () => WHITE);
    keyOutBackdrop(data, 1, 1);
    assert.equal(alphaOf(data, 1, 0, 0), 0, 'a lone backdrop pixel goes');

    const none = keyOutBackdrop(new Uint8ClampedArray(0), 0, 0);
    assert.equal(none.length, 0, 'nothing to do, nothing broken');
});
