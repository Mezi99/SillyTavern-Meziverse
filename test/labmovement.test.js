import test from 'node:test';
import assert from 'node:assert/strict';
import { displacement } from '../lab/movement.js';

const move = (...keys) => displacement(new Set(keys), 0, 1);

test('WASD shares arrow speed, including diagonals and overlapping bindings', () => {
    assert.deepEqual(move('KeyW'), move('ArrowUp', 'KeyW'));
    assert.equal(move('KeyS').dz, 2.6);
    assert.equal(move('KeyA').dx, -2.6);
    assert.equal(move('KeyD').dx, 2.6);
    assert.equal(Math.abs(move('KeyW', 'ArrowDown').dz), 0);
    const { dx, dz } = move('KeyW', 'KeyD', 'Shift');
    assert.ok(Math.abs(Math.hypot(dx, dz) - 10) < 1e-10);
});

test('strafe follows camera yaw and frame duration', () => {
    const { dx, dz } = displacement(new Set(['KeyD']), Math.PI / 2, .5);
    assert.ok(Math.abs(dx) < 1e-10);
    assert.equal(dz, -1.3);
});
