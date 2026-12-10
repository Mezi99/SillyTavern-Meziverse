import test from 'node:test';
import assert from 'node:assert/strict';

import { matchModel, modelBansNegatives, snapResolution } from '../src/imagesize.js';

test('a strict model gets the portrait entry it actually makes', () => {
    const chroma = ['1024x1024', '1536x1024', '1024x1536', '512x512', '768x1024', '576x1024', '1024x768', '1024x576'];
    assert.deepEqual(snapResolution(chroma, { width: 768, height: 1280 }), { width: 576, height: 1024 },
        'the 9:16 entry sits nearest 3:5 and the crop trims the bottom, never the top');

    const zturbo = ['256*256', '512*512', '768*768', '1024*1024', '1280*720', '720*1280', '1536*1024', '1024*1536', '1536*1536'];
    assert.deepEqual(snapResolution(zturbo, { width: 768, height: 1280 }), { width: 720, height: 1280 },
        'star separators parse too');
});

test('an exact fit is never moved', () => {
    assert.deepEqual(snapResolution(['512x512', '768x1280'], { width: 768, height: 1280 }), { width: 768, height: 1280 });
});

test('at equal aspect the taller entry wins - the crop must trim the bottom', () => {
    const picked = snapResolution(['900x1500', '600x1000'], { width: 768, height: 1280 });
    assert.deepEqual(picked, { width: 900, height: 1500 }, 'bigger canvas, same ratio, both taller than 3:5');
    const sides = snapResolution(['768x1280', '576x960'], { width: 768, height: 1280 });
    assert.deepEqual(sides, { width: 768, height: 1280 });
});

test('a set with no pixel entries changes nothing', () => {
    assert.deepEqual(snapResolution(['1k', '2k', 'auto'], { width: 768, height: 1280 }), { width: 768, height: 1280 });
    assert.deepEqual(snapResolution(null, { width: 768, height: 1280 }), { width: 768, height: 1280 });
});

test('the model is matched the way the settings spell it', () => {
    const entries = [
        { id: 'chroma', name: 'Chroma' },
        { id: 'z-image-turbo', name: 'Z Image Turbo' },
        { id: 'openai/gpt-image-2.5/flare/text-to-image', name: 'GPT Image 2.5 Flare' },
    ];
    assert.equal(matchModel(entries, 'chroma'), entries[0], 'exact id');
    assert.equal(matchModel(entries, 'Z-Image-Turbo'), entries[1], 'case and loose ends');
    assert.equal(matchModel(entries, 'gpt-image-2.5'), entries[2], 'a slashed id answers to its middle');
    assert.equal(matchModel(entries, 'nonesuch'), null);
    assert.equal(matchModel(entries, ''), null);
});

test('a model that refuses negatives is known by name', () => {
    assert.equal(modelBansNegatives('chroma'), true, 'Chroma 400s on any negative content');
    assert.equal(modelBansNegatives('Chroma'), true);
    assert.equal(modelBansNegatives('z-image-turbo'), false);
    assert.equal(modelBansNegatives(''), false);
    assert.equal(modelBansNegatives(null), false);
});
