import test from 'node:test';
import assert from 'node:assert/strict';
import { foundryKit } from '../lab/foundry.js';

test('Foundry arch surrounds and fanlights share geometry and meet at the spring line', () => {
    const pieces = [];
    const kit = foundryKit({
        box(x, y, z, width, height, depth, color, material, geometry) {
            assert.ok([x, y, z, width, height, depth].every(Number.isFinite));
            assert.ok(width > 0 && height > 0 && depth > 0);
            if (geometry) pieces.push({x, y, height, geometry});
        },
    });
    kit.facade();
    const arches = pieces.filter(p => p.geometry.type === 'ShapeGeometry');
    const lights = pieces.filter(p => p.geometry.type === 'CircleGeometry');
    assert.equal(arches.length, 9);
    assert.equal(lights.length, arches.length);
    for (const [i, arch] of arches.entries()) {
        const light = lights[i];
        assert.equal(arch.geometry, arches[0].geometry);
        assert.equal(light.geometry, lights[0].geometry);
        assert.equal(arch.x, light.x);
        assert.equal(arch.y + arch.height / 2, light.y + light.height / 2);
    }
});
