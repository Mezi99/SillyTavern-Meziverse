import test from 'node:test';
import assert from 'node:assert/strict';
import { galleryGlass } from '../lab/finishes.js';
import { Vector3 } from '../vendor/three.module.js';

test('gallery probe skips repeat captures and restores the active target', () => {
    const glass = galleryGlass({value: 1}, {value: 0}, {value: null});
    const sky = {position: new Vector3(1, 2, 3)};
    const initial = {};
    let active = initial, calls = 0;
    const renderer = {
        getRenderTarget: () => active,
        setRenderTarget(target) { active = target; },
        render() {
            assert.notEqual(active, initial);
            assert.equal(glass.material.visible, false);
            calls++;
        },
    };
    glass.capture(renderer, {}, sky);
    glass.capture(renderer, {}, sky);
    assert.equal(calls, 1);
    assert.equal(active, initial);
    assert.equal(glass.material.visible, true);
    assert.deepEqual(sky.position.toArray(), [1, 2, 3]);
    glass.invalidate();
    glass.capture(renderer, {}, sky);
    assert.equal(calls, 2);
    renderer.render = () => { throw new Error('render interrupted'); };
    glass.invalidate();
    assert.throws(() => glass.capture(renderer, {}, sky), /render interrupted/);
    assert.equal(active, initial);
    assert.equal(glass.material.visible, true);
    assert.deepEqual(sky.position.toArray(), [1, 2, 3]);
});
