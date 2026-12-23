import test from 'node:test';
import assert from 'node:assert/strict';

import {
    DIAL_RESET,
    HINT_MAX,
    angleStep,
    cartCountLine,
    clockText,
    dialTurn,
    hintShouldShow,
    hudClock,
    layerCount,
    normAngle,
    pointerAngle,
} from '../src/maphud.js';
import { ANG_DEFAULT } from '../src/mapiso.js';

test('maphud: the clock reads HH:MM from the scene hour', () => {
    assert.equal(clockText(14), '14:00');
    assert.equal(clockText(14.5), '14:30');
    assert.equal(clockText(0), '00:00');
    assert.equal(clockText(23.999), '00:00', 'rounding past midnight wraps');
    assert.equal(clockText(null), '');
    assert.equal(clockText(undefined), '');
    assert.equal(clockText(Number.NaN), '');
});

test('maphud: the cartouche line carries date and the day-cycle clock chip', () => {
    const day = hudClock({ date: 'Saturday, April 18, 1263', hour: 13 });
    assert.deepEqual(day, { date: 'Saturday, April 18, 1263', time: '13:00', phase: 'Day', night: false });

    const dusk = hudClock({ date: '', hour: 19.5 });
    assert.equal(dusk.time, '19:30');
    assert.equal(dusk.phase, 'Dusk');
    assert.equal(dusk.night, false);

    const night = hudClock({ date: '  ', hour: 23 });
    assert.equal(night.date, '');
    assert.equal(night.phase, 'Night');
    assert.equal(night.night, true, 'the moon shows in the night phase');

    const dawn = hudClock({ hour: 5 });
    assert.equal(dawn.phase, 'Dawn');
    assert.equal(dawn.night, false, 'dawn carries the sun');

    const golden = hudClock({ hour: 17 });
    assert.equal(golden.phase, 'Golden hour');

    const dateOnly = hudClock({ date: 'April 18', hour: null });
    assert.deepEqual(dateOnly, { date: 'April 18', time: '', phase: '', night: false });

    const none = hudClock(null);
    assert.deepEqual(none, { date: '', time: '', phase: '', night: false });
});

test('maphud: the count line hides when there is nothing to count', () => {
    assert.equal(cartCountLine(46, 43), '46 places \u00b7 43 scenes');
    assert.equal(cartCountLine(0, 3), '0 places \u00b7 3 scenes');
    assert.equal(cartCountLine(2, 0), '2 places \u00b7 0 scenes');
    assert.equal(cartCountLine(0, 0), '');
    assert.equal(cartCountLine(undefined, null), '');
});

test('maphud: the dial angle wraps and steps without jumping across north', () => {
    assert.equal(normAngle(360), 0);
    assert.equal(normAngle(-15), 345);
    assert.equal(normAngle(725), 5);
    assert.equal(normAngle(Number.NaN), 0);

    assert.equal(pointerAngle(50, 50, 50, 10), 0, 'straight up is north');
    assert.equal(pointerAngle(50, 50, 90, 50), 90, 'right is east');
    assert.equal(pointerAngle(50, 50, 50, 90), 180, 'down is south');
    assert.equal(pointerAngle(50, 50, 10, 50), 270, 'left is west');

    assert.equal(angleStep(350, 10), 20, 'crossing north forward is a small positive step');
    assert.equal(angleStep(10, 350), -20, 'crossing north backward is a small negative step');
    assert.equal(Math.abs(angleStep(0, 180)), 180);
    assert.equal(Math.abs(angleStep(180, 0)), 180);
});

test('maphud: dragging the dial turns the world the other way and wraps', () => {
    assert.equal(dialTurn(32, 20), 12);
    assert.equal(dialTurn(5, 20), 345, 'below zero wraps to 359...');
    assert.equal(dialTurn(350, -20), 10, 'above 359 wraps round');
    assert.equal(dialTurn(32, 0), 32);
    assert.equal(DIAL_RESET, ANG_DEFAULT, 'double-click resets to the default angle');
    assert.equal(DIAL_RESET, 32);
});

test('maphud: the Layers badge counts the active layers', () => {
    assert.equal(layerCount({}), 0);
    assert.equal(layerCount({ trails: true }), 1);
    assert.equal(layerCount({ trails: true, flags: true, fog: false }), 2);
    assert.equal(layerCount({ trails: true, flags: true, fog: true }), 3);
    assert.equal(layerCount({ trails: false, flags: true, fog: true }), 2);
    assert.equal(layerCount({ trails: true, threads: true }), 2);
    assert.equal(layerCount({ threads: true, last: true }), 2);
    assert.equal(layerCount({ trails: true, flags: true, fog: true, threads: true }), 4);
});

test('maphud: the hint toast shows only the first three diorama entries', () => {
    assert.equal(HINT_MAX, 3);
    assert.equal(hintShouldShow(0), true);
    assert.equal(hintShouldShow(2), true);
    assert.equal(hintShouldShow(3), false);
    assert.equal(hintShouldShow(9), false);
    assert.equal(hintShouldShow(Number.NaN), true, 'a broken counter never blocks the hint');
});
