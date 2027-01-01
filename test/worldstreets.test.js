import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three.module.js';
import { buildStreets, hasCars, parkingBays, roadPoint, roadDistance } from '../src/worldstreets.js';
import { plantTrees, treeSeason } from '../src/worldtrees.js';
import * as props from '../src/cityprops.js';

const world = { genre: 'modern', era: 'present day, late November 2026', terrain: { pattern: 'urban' } };
const a = { id: 'a', x: 0, y: 0, halfW: 40, halfD: 37, style: { kind: 'house' } };
const road = { a, dx: 900, dy: 0, length: 900, curve: 0.12 };

test('vehicles need an appropriate modern setting and era', () => {
    assert.ok(hasCars(world));
    for (const era of ['', '1750', 'modern car-free city', 'pre-industrial', 'post-apocalyptic 2024']) {
        assert.equal(hasCars({ ...world, era }), false);
    }
    assert.equal(hasCars({ ...world, genre: 'fantasy' }), false);
    assert.equal(hasCars({ ...world, terrain: { pattern: 'grassy' } }), false);
});

test('road surface, curbs and parking use one curve', () => {
    assert.deepEqual(roadPoint(road, 0), [0, 0]);
    assert.deepEqual(roadPoint(road, 1), [900, 0]);
    for (const t of [0.1, 0.5, 0.9]) {
        const [x, y] = roadPoint(road, t);
        assert.ok(roadDistance([road], x, y, 35) < 0.001);
        assert.ok(Math.abs(roadDistance([road], ...roadPoint(road, t, 11), 35) - 11) < 0.3);
    }
});

test('street meshes sit below the lot pavement and toggle independently', () => {
    const draw = (places, visible) => {
        const root = new THREE.Group();
        buildStreets(THREE, root, { world, urban: true, roads: [road], bays: [], places, context: [] }, visible);
        const heights = new Set();
        for (const mesh of root.children) {
            assert.equal(mesh.material.map, null);
            const pos = mesh.geometry.attributes.position;
            assert.equal(pos.count % 3, 0);
            for (let i = 0; i < pos.count; i++) {
                assert.ok(Number.isFinite(pos.getX(i)) && Number.isFinite(pos.getY(i)));
                heights.add(pos.getZ(i));
            }
        }
        return heights;
    };
    const street = draw([], true);
    const lot = draw([a], false);
    assert.ok(street.size > 3 && lot.size > 2);
    assert.ok(Math.max(...street) < Math.min(...lot));
    assert.deepEqual(draw([a], true), new Set([...street, ...lot]));
    assert.equal(draw([], false).size, 0);
});

test('prop meshes are normalized and every index references a vertex', () => {
    for (const source of Object.values(props)) {
        for (const [xyz, indices] of source) {
            assert.equal(xyz.length % 3, 0);
            assert.equal(indices.length % 3, 0);
            assert.ok(xyz.every((n, i) => Number.isInteger(n) && (i % 3 === 2 ? n >= 0 && n <= 1000 : Math.abs(n) <= 500)));
            assert.ok(indices.every(i => Number.isInteger(i) && i >= 0 && i < xyz.length / 3));
        }
    }
});

test('parking stays outside the travel lane and clear of lots and intersections', () => {
    const data = { world, roads: [road], distanceToSite: () => 190 };
    const [bay] = parkingBays(data);
    assert.ok(roadDistance([road], bay.x, bay.y, 100) > 22);
    assert.deepEqual(parkingBays({ ...data, distanceToSite: () => 10 }), []);
    assert.deepEqual(parkingBays({ ...data, roads: [road, { ...road }] }), []);
    assert.deepEqual(parkingBays({ ...data, world: { ...world, genre: 'historical' } }), []);
});

test('street trees share three silhouettes, skip overlapping crowns and follow the ground', () => {
    const root = new THREE.Group();
    const spots = [[-1, 0, 1], [1, 0, 1], [50, 0, 1], [100, 0, 1], [150, 0, 1]];
    const random = (key, x) => {
        if (key === 'treekind' && x < 0) return 0;
        if (key === 'column' && x === 50) return 0;
        return 0.6;
    };
    const zoom = plantTrees(THREE, root, spots, { world, urban: true, zAt: x => x * 0.1 }, random);
    assert.equal(root.children.length, 8);
    const litter = root.children.filter(m => m.name === 'fallen');
    assert.equal(litter.length, 2);
    zoom(.3);
    assert.ok(litter.every(m => !m.visible));
    assert.ok(root.children.filter(m => m.name === 'trunk').every(m => m.geometry.drawRange.count === m.geometry.index.count / 9));
    const crown = root.children.find(m => m.name === 'crown').geometry;
    assert.equal(crown.drawRange.count, crown.index.count / 4);
    zoom(.8);
    assert.equal(crown.drawRange.count, crown.index.count / 2);
    zoom(2);
    assert.equal(crown.drawRange.count, Infinity);
    assert.ok(litter.every(m => m.visible));
    const crowns = root.children.filter(m => m.name === 'crown');
    assert.equal(crowns.length, 3);
    assert.equal(crowns.reduce((sum, m) => sum + m.count, 0), 4);
    for (const mesh of root.children) {
        const pos = mesh.geometry.attributes.position;
        assert.ok(pos.array.every(Number.isFinite));
        assert.ok(mesh.geometry.index.array.every(i => i < pos.count));
        for (let i = 0; i < mesh.count; i++) {
            const matrix = new THREE.Matrix4();
            mesh.getMatrixAt(i, matrix);
            const { x, z } = new THREE.Vector3().setFromMatrixPosition(matrix);
            assert.ok(Math.abs(z - x * 0.1) < 0.001);
        }
    }
});

test('street tree colours track the story calendar and terrain', () => {
    assert.equal(treeSeason('2026-03-19'), 'spring');
    assert.equal(treeSeason('Saturday, November 28, 2026'), 'autumn');
    assert.equal(treeSeason('midwinter, January'), 'winter');
    assert.equal(treeSeason('unknown'), 'summer');
    function trees(date, pattern = 'urban') {
        const root = new THREE.Group();
        plantTrees(THREE, root, [[0, 0, 1]], {
            date, world: { ...world, terrain: { pattern } }, urban: true, zAt: () => 0,
        }, () => .65);
        return root.children;
    }
    const spring = trees('2026-04-19');
    const fall = trees('2026-10-19');
    assert.equal(spring.length, 2);
    assert.equal(fall.length, 3);
    assert.equal(trees('2026-10-19', 'snowy').length, 2);
    assert.deepEqual(spring[1].instanceMatrix.array, fall[1].instanceMatrix.array);
    assert.notDeepEqual(spring[1].instanceColor.array, fall[1].instanceColor.array);
});
