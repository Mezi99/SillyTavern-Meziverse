import test from 'node:test';
import assert from 'node:assert/strict';

import { borderKey, clearPockets, keyOutBackdrop } from '../src/imageprep.js';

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
    // real drawing - and earns partial alpha. A narrow band only: a
    // garment's edge is not a seam.
    const width = 5;
    const data = picture(width, 5, (x, y) => {
        if (x === 3 && y >= 1 && y <= 3) return [170, 170, 170]; // the figure's core
        if (x === 2 && y >= 1 && y <= 3) return [213, 213, 213]; // its blended edge
        return WHITE;
    });
    keyOutBackdrop(data, width, 5, { tolerance: 60 });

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

test('the pocket pass clears enclosed backdrop - the gap between arm and torso', () => {
    // A red figure with an exact-white pocket sealed inside it: the
    // border fill can never reach it, the pocket pass knows it anyway.
    const width = 60;
    const data = picture(width, 60, (x, y) => {
        const inSquare = x >= 4 && x <= 55 && y >= 4 && y <= 55;
        const inPocket = x >= 5 && x <= 12 && y >= 5 && y <= 12;
        return inSquare && !inPocket ? RED : WHITE;
    });
    keyOutBackdrop(data, width, 60);
    assert.equal(alphaOf(data, width, 8, 8), 255, 'the fill leaves the pocket standing');

    clearPockets(data, width, 60);
    assert.equal(alphaOf(data, width, 8, 8), 0, 'the pass takes it');
    assert.equal(alphaOf(data, width, 30, 30), 255, 'the figure stands');
});

test('the pocket pass never takes the figure whites', () => {
    const width = 60;

    // An off-white collar patch: bright, but not EXACTLY the key.
    const collar = picture(width, 60, (x, y) => {
        const inSquare = x >= 4 && x <= 55 && y >= 4 && y <= 55;
        const inPatch = x >= 5 && x <= 12 && y >= 5 && y <= 12;
        return inSquare ? (inPatch ? [248, 247, 244] : RED) : WHITE;
    });
    keyOutBackdrop(collar, width, 60);
    clearPockets(collar, width, 60);
    assert.equal(alphaOf(collar, width, 8, 8), 255, 'the collar keeps its cloth');

    // A large shallow white: too big to be a pocket, whatever its colour.
    const blouse = picture(width, 60, (x, y) => {
        const inSquare = x >= 4 && x <= 55 && y >= 4 && y <= 55;
        const inBand = y >= 5 && y <= 12 && x >= 5 && x <= 50;
        return inSquare ? (inBand ? WHITE : RED) : WHITE;
    });
    keyOutBackdrop(blouse, width, 60);
    clearPockets(blouse, width, 60);
    assert.equal(alphaOf(blouse, width, 30, 8), 255, 'the blouse is no pocket');
});

test('the pocket growth stops at an ink line', () => {
    // A pocket ringed by dark ink: the pocket goes, the rim does not.
    const width = 60;
    const data = picture(width, 60, (x, y) => {
        const inSquare = x >= 4 && x <= 55 && y >= 4 && y <= 55;
        const inPocket = x >= 6 && x <= 11 && y >= 6 && y <= 11;
        const inRing = x >= 4 && x <= 13 && y >= 4 && y <= 13;
        if (!inSquare) return WHITE;
        if (inPocket) return WHITE;
        if (inRing) return [30, 30, 30];
        return RED;
    });
    keyOutBackdrop(data, width, 60);
    clearPockets(data, width, 60);

    assert.equal(alphaOf(data, width, 8, 8), 0, 'the pocket goes');
    assert.equal(alphaOf(data, width, 5, 5), 255, 'the ink line stands');
});

test('the pocket pass bows out on a painted backdrop', () => {
    // A border that spreads across colours is a painted ground: nothing
    // here is "exactly one colour", so nothing is safe to pocket-clear.
    const width = 60;
    const data = picture(width, 60, (x, y) => {
        const inRed = x <= 30 && y <= 30;
        const inPocket = x >= 24 && x <= 27 && y >= 24 && y <= 27;
        if (inRed) return inPocket ? WHITE : RED;
        return WHITE;
    });
    keyOutBackdrop(data, width, 60);
    const before = alphaOf(data, width, 25, 25);

    clearPockets(data, width, 60);
    assert.equal(alphaOf(data, width, 25, 25), before, 'the pass keeps its hands off');
});

test('a tight key spares a fair-skinned figure with no outline', () => {
    // Fair skin sits 55 from flat white - a generous key walks straight
    // into it; the tight per-style key does not.
    const width = 40;
    const data = picture(width, 40, (x, y) => (
        x >= 10 && x <= 29 && y >= 10 && y <= 29 ? [255, 226, 208] : WHITE
    ));
    keyOutBackdrop(data, width, 40, { tolerance: 30 });

    assert.equal(alphaOf(data, width, 20, 20), 255, 'the skin stands');
    assert.equal(alphaOf(data, width, 1, 1), 0, 'the backdrop still goes');
});

test('a faint gradient backdrop still reaches every corner', () => {
    const width = 20;
    const data = picture(width, 20, (x, y) => (
        x >= 6 && x <= 13 && y >= 6 && y <= 13 ? RED : [255 - Math.round((x / 19) * 15), 255 - Math.round((x / 19) * 15), 255 - Math.round((x / 19) * 15)]
    ));
    keyOutBackdrop(data, width, 20);

    assert.equal(alphaOf(data, width, 0, 0), 0);
    assert.equal(alphaOf(data, width, 19, 0), 0);
    assert.equal(alphaOf(data, width, 0, 19), 0);
    assert.equal(alphaOf(data, width, 19, 19), 0);
    assert.equal(alphaOf(data, width, 9, 9), 255);
});

test('the ink wall stops the fill however light the line and however near the white', () => {
    // A near-white figure (well inside the fill's tight band) inside a
    // LIGHT pastel outline: only the wall saves it. The old dark-only
    // wall let light lines leak whole garments.
    const width = 30;
    const data = picture(width, 30, (x, y) => {
        const inOutline = x >= 8 && x <= 21 && y >= 8 && y <= 21;
        const inCore = x >= 10 && x <= 19 && y >= 10 && y <= 19;
        if (inCore) return [250, 250, 250];
        if (inOutline) return [190, 160, 160];
        return WHITE;
    });
    keyOutBackdrop(data, width, 30, { tolerance: 200 });

    assert.equal(alphaOf(data, width, 1, 1), 0, 'the backdrop goes');
    assert.equal(alphaOf(data, width, 15, 15), 255, 'the figure stands behind its pale ink');
});

test('a figure standing on the bottom edge keeps its feet', () => {
    // A bust crop cuts THROUGH the figure: the bottom row is garment, not
    // backdrop, and must never seed the fill. Near-white garment, drawn
    // outline on three sides, cropped flat at the bottom - exactly the
    // apron-on-the-bottom-row case.
    const width = 20;
    const data = picture(width, 20, (x, y) => {
        const inFigure = x >= 8 && x <= 11 && y >= 6;
        const inOutline = (x === 7 || x === 12) && y >= 6 && y <= 19;
        if (inOutline) return [60, 60, 60];
        if (y === 5 && x >= 7 && x <= 12) return [60, 60, 60];
        return inFigure ? WHITE : [252, 252, 252];
    });
    keyOutBackdrop(data, width, 20, { tolerance: 30 });

    assert.equal(alphaOf(data, width, 9, 15), 255, 'the white garment keeps standing');
    assert.equal(alphaOf(data, width, 1, 1), 0, 'the backdrop still goes');
});

test('a white garment on a chroma ground keeps every thread', () => {
    // The Mocha case, solved at the prompt: white apron on pale mint is a
    // distance no flood can mistake.
    const width = 30;
    const data = picture(width, 30, (x, y) => (
        x >= 10 && x <= 19 && y >= 6 && y <= 29 ? WHITE : [185, 230, 205]
    ));
    keyOutBackdrop(data, width, 30, { tolerance: 30 });

    assert.equal(alphaOf(data, width, 15, 15), 255, 'the apron is whole');
    assert.equal(alphaOf(data, width, 2, 2), 0, 'the mint goes');
});

test('the pocket key follows the ground - hue on chroma, strict on white', () => {
    // Shaded ground (~15 from its own key) goes where the ground is
    // chromatic - a shadow keeps the key's hue - and stays where the key
    // is white, because a pale garment is indistinguishable there.
    const width = 60;
    const chroma = picture(width, 60, (x, y) => {
        const inSquare = x >= 4 && x <= 55 && y >= 4 && y <= 55;
        const inPocket = x >= 5 && x <= 12 && y >= 5 && y <= 12;
        return inSquare && !inPocket ? RED : (inPocket ? [175, 222, 196] : [185, 230, 205]);
    });
    keyOutBackdrop(chroma, width, 60);
    clearPockets(chroma, width, 60);
    assert.equal(alphaOf(chroma, width, 8, 8), 0, 'shaded ground is still ground');
    assert.equal(alphaOf(chroma, width, 30, 30), 255, 'and the figure stands');

    // The shadow family: darker, hue-drifted ground (~20 off the key's
    // hue, far in brightness) is still ground.
    const shadowed = picture(width, 60, (x, y) => {
        const inSquare = x >= 4 && x <= 55 && y >= 4 && y <= 55;
        const inPocket = x >= 5 && x <= 12 && y >= 5 && y <= 12;
        return inSquare && !inPocket ? RED : (inPocket ? [140, 190, 180] : [185, 230, 205]);
    });
    keyOutBackdrop(shadowed, width, 60);
    clearPockets(shadowed, width, 60);
    assert.equal(alphaOf(shadowed, width, 8, 8), 0, 'a shadow keeps the ground family');

    const onWhite = picture(width, 60, (x, y) => {
        const inSquare = x >= 4 && x <= 55 && y >= 4 && y <= 55;
        const inPocket = x >= 5 && x <= 12 && y >= 5 && y <= 12;
        return inSquare && !inPocket ? RED : (inPocket ? [242, 242, 242] : WHITE);
    });
    keyOutBackdrop(onWhite, width, 60);
    clearPockets(onWhite, width, 60);
    assert.equal(alphaOf(onWhite, width, 8, 8), 255, 'a pale garment keeps its cloth on a white key');
});

test('ink speckle no longer shields tiny pockets', () => {
    // A 3x3 pocket - speckled styles shatter pockets into fragments this
    // small - used to slip under the area floor.
    const width = 60;
    const data = picture(width, 60, (x, y) => {
        const inSquare = x >= 4 && x <= 55 && y >= 4 && y <= 55;
        const inPocket = x >= 6 && x <= 8 && y >= 6 && y <= 8;
        return inSquare && !inPocket ? RED : WHITE;
    });
    keyOutBackdrop(data, width, 60);
    clearPockets(data, width, 60);
    assert.equal(alphaOf(data, width, 7, 7), 0, 'nine pixels of backdrop are still backdrop');
});

test('empty and tiny pictures are safe', () => {
    const data = picture(1, 1, () => WHITE);
    keyOutBackdrop(data, 1, 1);
    assert.equal(alphaOf(data, 1, 0, 0), 0, 'a lone backdrop pixel goes');

    const none = keyOutBackdrop(new Uint8ClampedArray(0), 0, 0);
    assert.equal(none.length, 0, 'nothing to do, nothing broken');
});


