import test from 'node:test';
import assert from 'node:assert/strict';
import {
    WEATHER_PRESETS,
    weatherAutoTag,
    weatherChip,
    weatherGroups,
    weatherLabel,
} from '../src/terrainweather.js';

const ZERO = { wet: 0, snow: 0, dry: 0, ice: 0, mist: 0, cloud: 0, wind: 0 };

test('terrainweather: the eleven presets and labels are present', () => {
    assert.equal(WEATHER_PRESETS.length, 11);
    assert.ok(WEATHER_PRESETS.includes('sunny'));
    assert.ok(WEATHER_PRESETS.includes('scorching'));
    assert.ok(WEATHER_PRESETS.includes('frigid'));
    assert.equal(weatherLabel('auto'), 'Auto');
    assert.equal(weatherLabel('rain'), 'Rain');
    assert.equal(weatherLabel('frigid'), 'Frigid');
    assert.equal(weatherLabel('nonsense'), 'Auto');
    assert.ok(weatherChip('auto'));
    assert.equal(new Set(WEATHER_PRESETS.map(weatherChip)).size, WEATHER_PRESETS.length);
});

test('terrainweather: auto follows the latest scene sky state', () => {
    assert.deepEqual(weatherGroups(null), ZERO);
    assert.deepEqual(weatherGroups({}), ZERO);
    assert.deepEqual(weatherGroups({ weatherTag: 'Clear' }), ZERO);
    assert.deepEqual(weatherGroups({ weatherTag: 'Sunny' }), ZERO);
    assert.deepEqual(weatherGroups({ weatherTag: 'Rain' }), { wet: 0.7, snow: 0, dry: 0, ice: 0, mist: 0.15, cloud: 0.6, wind: 0.2 });
    assert.deepEqual(weatherGroups({ weatherTag: 'Storm' }), { wet: 1, snow: 0, dry: 0, ice: 0, mist: 0.25, cloud: 1, wind: 0.6 });
    assert.deepEqual(weatherGroups({ weatherTag: 'Snow' }), { wet: 0, snow: 0.8, dry: 0, ice: 0, mist: 0.15, cloud: 0.3, wind: 0.1 });
    assert.deepEqual(weatherGroups({ weatherTag: 'Blizzard' }), { wet: 0, snow: 1, dry: 0, ice: 0, mist: 0.35, cloud: 0.5, wind: 1 });
    assert.deepEqual(weatherGroups({ weatherTag: 'Fog' }), { wet: 0.3, snow: 0, dry: 0, ice: 0, mist: 1, cloud: 0.2, wind: 0 });
    assert.deepEqual(weatherGroups({ weatherTag: 'Overcast' }), { wet: 0, snow: 0, dry: 0, ice: 0, mist: 0.2, cloud: 1, wind: 0.1 });
    assert.deepEqual(weatherGroups({ weatherTag: 'Wind' }), { wet: 0, snow: 0, dry: 0, ice: 0, mist: 0, cloud: 0.5, wind: 1 });
});

test('terrainweather: climate tags compose with the sky group', () => {
    assert.deepEqual(weatherGroups({ weatherTag: 'Hot' }), { ...ZERO, dry: 0.6 });
    assert.deepEqual(weatherGroups({ weatherTag: 'Scorching' }), { ...ZERO, dry: 1 });
    assert.deepEqual(weatherGroups({ weatherTag: 'Freezing' }), { ...ZERO, ice: 0.6 });
    assert.deepEqual(weatherGroups({ weatherTag: 'Frigid' }), { ...ZERO, snow: 0.4, ice: 1 });
    // free text can add the sky while the tag carries the temperature
    const freezingRain = weatherGroups({ weatherTag: 'Freezing', weather: 'freezing rain' });
    assert.equal(freezingRain.wet, 0.7);
    assert.equal(freezingRain.ice, 0.6);
    const snowyCold = weatherGroups({ weatherTag: 'Snow', weather: '-10°C' });
    assert.equal(snowyCold.snow, 0.8);
    assert.equal(snowyCold.ice, 0.6);
});

test('terrainweather: a manual preset overrides the scene and enabled=false mutes everything', () => {
    assert.deepEqual(weatherGroups({ weatherTag: 'Storm' }, { override: 'Snow' }),
        { wet: 0, snow: 0.8, dry: 0, ice: 0, mist: 0.15, cloud: 0.3, wind: 0.1 });
    assert.deepEqual(weatherGroups({ weatherTag: 'Storm' }, { override: 'Scorching' }), { ...ZERO, dry: 1 });
    assert.deepEqual(weatherGroups({ weatherTag: 'Storm' }, { override: 'Frigid' }), { ...ZERO, snow: 0.4, ice: 1 });
    assert.deepEqual(weatherGroups({ weatherTag: 'Rain' }, { override: 'Sunny' }), ZERO);
    assert.deepEqual(weatherGroups({ weatherTag: 'Storm' }, { enabled: false }), ZERO);
    assert.deepEqual(weatherGroups({ weatherTag: 'Storm' }, { override: 'bogus' }), ZERO);
    const g = weatherGroups({ weatherTag: 'Rain' });
    for (const v of Object.values(g)) assert.ok(v >= 0 && v <= 1);
});

test('terrainweather: weatherAutoTag names what Auto resolves to', () => {
    assert.equal(weatherAutoTag({ weatherTag: 'Rain' }), 'rain');
    assert.equal(weatherAutoTag({ weatherTag: 'Blizzard' }), 'blizzard');
    assert.equal(weatherAutoTag({ weatherTag: 'Scorching' }), 'scorching');
    assert.equal(weatherAutoTag({ weatherTag: 'Frigid' }), 'frigid');
    assert.equal(weatherAutoTag({ weatherTag: 'Clear' }), 'sunny');
    assert.equal(weatherAutoTag({ weatherTag: '' }), 'sunny');
    assert.equal(weatherAutoTag(null), 'sunny');
    assert.equal(weatherLabel('blizzard'), 'Blizzard');
});
