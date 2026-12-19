import test from 'node:test';
import assert from 'node:assert/strict';

import { parseTags } from '../src/tags.js';
import {
    INDOOR_EFFECTS,
    assignBandSides,
    climateOf,
    climatePlan,
    clockHour,
    daypart,
    describeScene,
    describeScenes,
    describeSpeech,
    describeSpeeches,
    hourFromWords,
    indoorEffect,
    indoorLight,
    indoorPlan,
    indoorSide,
    initials,
    isBuriedPlace,
    isExpressionLabel,
    isUsableScene,
    locationTagValue,
    moonPhase,
    moonShape,
    parseClock,
    resolveScene,
    roomEffect,
    sceneAt,
    seenNameCounts,
    seenNames,
    skyBody,
    skyStateOf,
    splitDate,
    splitLocation,
    splitPresent,
    temperatureC,
    transportMediumValue,
    weatherEffect,
    weatherIntensity,
    weatherPlan,
    weatherTagValue,
    windLean,
    windowWeather,
} from '../src/scene.js';

const tag = mes => parseTags(mes)[0];

test('splitDate keeps the date and lifts the trailing clock', () => {
    assert.deepEqual(splitDate('Tuesday, March 4 \u00b7 9:40 PM'), {
        date: 'Tuesday, March 4',
        time: '9:40 PM',
    });
    assert.deepEqual(splitDate('20:17'), { date: '', time: '20:17' });
    assert.deepEqual(splitDate('8 PM'), { date: '', time: '8 PM' });
    assert.deepEqual(splitDate('Tuesday \u00b7 14.20'), { date: 'Tuesday', time: '14.20' });
    assert.deepEqual(splitDate('March 4'), { date: 'March 4', time: '' });
    assert.deepEqual(splitDate(''), { date: '', time: '' });
});

test('splitLocation keeps the deepest level and the whole path', () => {
    assert.deepEqual(splitLocation('The city | Docks | Pier 9'), {
        place: 'Pier 9',
        placeFull: 'The city | Docks | Pier 9',
        levels: ['The city', 'Docks', 'Pier 9'],
    });
    assert.equal(splitLocation('The Docks').place, 'The Docks');
    assert.equal(splitLocation('A | B | ').levels.length, 2);
    assert.equal(splitLocation('').place, '');
});

test('splitPresent drops the persona, then duplicates', () => {
    assert.deepEqual(splitPresent('Mara, Ilya, Wren', ''), ['Mara', 'Ilya', 'Wren']);
    assert.deepEqual(splitPresent('Mara Voss, Mara, Ilya', 'Mara Voss'), ['Ilya']);
    assert.deepEqual(splitPresent('Mara, mara, MARA'), ['Mara']);
    assert.deepEqual(splitPresent('  Mara ,  Ilya  ', 'Wren'), ['Mara', 'Ilya']);
});

test('initials take the first and last words', () => {
    assert.equal(initials('Mara Voss'), 'MV');
    assert.equal(initials('Mara'), 'M');
    assert.equal(initials('Jean-Luc Picard'), 'JP');
    assert.equal(initials('  '), '');
});

test('a scene is usable only when closed and carrying date, place or cast', () => {
    assert.equal(isUsableScene(tag('<scene />')), false);
    assert.equal(isUsableScene(tag('<scene weather="Rain" />')), false);
    assert.equal(isUsableScene(tag('<scene present="  " />')), false);
    assert.equal(isUsableScene(tag('<scene date="Day 1" />')), true);
    assert.equal(isUsableScene(tag('<scene location="The Docks">')), true);
    assert.equal(isUsableScene(tag('<scene present="Mara" />')), true);
    assert.equal(isUsableScene(tag('<scene date="Day 1"')), false);
});

test('describeScene resolves every display field', () => {
    const scene = describeScene(tag('<scene date="Tuesday \u00b7 9:40 PM" location="The city | Docks" weather="Rain" present="Mara, Wren" />'), {
        persona: 'Ilya',
    });

    assert.equal(scene.date, 'Tuesday');
    assert.equal(scene.time, '9:40 PM');
    assert.equal(scene.dateRaw, 'Tuesday \u00b7 9:40 PM');
    assert.equal(scene.place, 'Docks');
    assert.equal(scene.placeFull, 'The city | Docks');
    assert.deepEqual(scene.levels, ['The city', 'Docks']);
    assert.equal(scene.weather, 'Rain');
    assert.deepEqual(scene.present, ['Mara', 'Wren']);
});

test('describeScenes keeps every usable scene and drops the rest', () => {
    const message = {
        mes: '<scene />intro<scene date="Day 1" />mid<scene date="Day 2">end',
    };

    const scenes = describeScenes(message);
    assert.deepEqual(scenes.map(entry => entry.scene.date), ['Day 1', 'Day 2']);
});

test('describeScenes caches on identity and rereads when mes changes', () => {
    const message = { mes: '<scene date="Day 1" />' };

    const first = describeScenes(message);
    assert.equal(describeScenes(message), first);

    message.mes = '<scene date="Day 2" />';
    const second = describeScenes(message);
    assert.notEqual(second, first);
    assert.equal(second[0].scene.date, 'Day 2');
});

test('resolveScene takes the last scene of the shown message', () => {
    const messages = [{ mes: '<scene date="Day 1" />one<scene date="Day 2" />two' }];

    const found = resolveScene(messages, 0);
    assert.equal(found.index, 0);
    assert.equal(found.scene.date, 'Day 2');
});

test('resolveScene walks back to the most recent earlier scene', () => {
    const messages = [
        { mes: '<scene date="Day 1" present="Mara" />' },
        { mes: 'prose only' },
        { mes: '<scene date="Day 3" present="Wren" />' },
        { mes: 'more prose' },
    ];

    assert.equal(resolveScene(messages, 1).scene.date, 'Day 1');
    assert.equal(resolveScene(messages, 2).scene.date, 'Day 3');
    assert.equal(resolveScene(messages, 3).scene.date, 'Day 3');
    assert.equal(resolveScene(messages, 99).scene.date, 'Day 3');
});

test('resolveScene applies the persona filter', () => {
    const messages = [{ mes: '<scene date="Day 1" present="Ilya, Mara, Wren" />' }];

    assert.deepEqual(resolveScene(messages, 0, { persona: 'Ilya' }).scene.present, ['Mara', 'Wren']);
});

test('resolveScene returns null when nothing is usable', () => {
    assert.equal(resolveScene([], 0), null);
    assert.equal(resolveScene([{ mes: 'no scene' }], 0), null);
    assert.equal(resolveScene([{ mes: '<scene />' }], 0), null);
});

test('sceneAt is the older name for resolveScene', () => {
    assert.equal(sceneAt, resolveScene);
});

test('parseClock lifts the clock and its hour', () => {
    assert.deepEqual(parseClock('19:12'), { time: '19:12', hour: 19 });
    assert.deepEqual(parseClock('7:12 PM'), { time: '7:12 PM', hour: 19 });
    assert.deepEqual(parseClock('around 8 PM'), { time: '8 PM', hour: 20 });
    assert.deepEqual(parseClock('14.20'), { time: '14.20', hour: 14 });
    assert.deepEqual(parseClock('Early Evening'), { time: 'Early Evening', hour: 18 });
    assert.deepEqual(parseClock('noonish'), { time: 'noonish', hour: 12 });
    assert.deepEqual(parseClock(''), { time: '', hour: null });
});

test('clockHour reads 12-hour and 24-hour clocks alike', () => {
    assert.equal(clockHour('9:40 PM'), 21);
    assert.equal(clockHour('12 AM'), 0);
    assert.equal(clockHour('12 PM'), 12);
    assert.equal(clockHour('20:17'), 20);
    assert.equal(clockHour('8 PM'), 20);
    assert.equal(clockHour('14.20'), 14);
    assert.equal(clockHour('13:00 approx'), 13);
    assert.equal(clockHour(''), null);
});

test('hourFromWords knows the shape of a day', () => {
    assert.equal(hourFromWords('Friday, Early Evening'), 18);
    assert.equal(hourFromWords('morning'), 9);
    assert.equal(hourFromWords('early morning'), 7);
    assert.equal(hourFromWords('late afternoon'), 16);
    assert.equal(hourFromWords('Midnight bell'), 0);
    assert.equal(hourFromWords('late night'), 2);
    assert.equal(hourFromWords('Tuesday, March 4'), null);
});

test('describeScene follows the clock precedence chain', () => {
    const withTime = describeScene(tag('<scene date="Friday, Mid-April" time="19:12" />'));
    assert.equal(withTime.time, '19:12');
    assert.equal(withTime.timeRaw, '19:12');
    assert.equal(withTime.hour, 19);
    assert.equal(withTime.date, 'Friday, Mid-April');

    const legacy = describeScene(tag('<scene date="Friday, Mid-April, 7:12 PM" />'));
    assert.equal(legacy.time, '7:12 PM');
    assert.equal(legacy.hour, 19);

    const words = describeScene(tag('<scene date="Friday, Early Evening" />'));
    assert.equal(words.time, '');
    assert.equal(words.hour, 18);

    const slips = describeScene(tag('<scene date="Friday" time="Early Evening" />'));
    assert.equal(slips.time, 'Early Evening');
    assert.equal(slips.hour, 18);

    const none = describeScene(tag('<scene date="Friday, Mid-April" />'));
    assert.equal(none.time, '');
    assert.equal(none.hour, null);
});

test('describeScene reads the weather and location tags, spelling forgiving', () => {
    const scene = describeScene(tag('<scene date="Day 1" weatherTag="Rain" locationTag="Outdoor" />'));
    assert.equal(scene.weatherTag, 'rain');
    assert.equal(scene.locationTag, 'outdoor');

    const folded = describeScene(tag('<scene date="Day 1" weathertag="Blizzard" location_tag="\'Indoor\'" />'));
    assert.equal(folded.weatherTag, 'blizzard');
    assert.equal(folded.locationTag, 'indoor');

    const bare = describeScene(tag('<scene date="Day 1" />'));
    assert.equal(bare.weatherTag, '');
    assert.equal(bare.locationTag, '');
});

test('weatherTagValue folds synonyms and forgets the rest', () => {
    assert.equal(weatherTagValue('Rain'), 'rain');
    assert.equal(weatherTagValue('THUNDER'), 'storm');
    assert.equal(weatherTagValue('Blizzard'), 'blizzard');
    assert.equal(weatherTagValue('light rain'), 'rain');
    assert.equal(weatherTagValue('Clear skies'), 'clear');
    assert.equal(weatherTagValue('Sleet'), 'snow');
    assert.equal(weatherTagValue('dust storm'), 'storm');
    assert.equal(weatherTagValue('xyzzy'), '');
    assert.equal(weatherTagValue(''), '');
    assert.equal(weatherTagValue(weatherTagValue('Sleet')), 'snow');
});

test('locationTagValue folds synonyms and forgets the rest', () => {
    assert.equal(locationTagValue('Indoor'), 'indoor');
    assert.equal(locationTagValue('OUTDOOR'), 'outdoor');
    assert.equal(locationTagValue("'Outdoor'"), 'outdoor');
    assert.equal(locationTagValue('outside'), 'outdoor');
    assert.equal(locationTagValue('inside'), 'indoor');
    assert.equal(locationTagValue(''), '');
    assert.equal(locationTagValue('submarine'), '');
});

test('transportMediumValue keeps the twelve and folds the near-misses', () => {
    for (const value of ['Walk', 'Bike', 'Car', 'Truck', 'Bus', 'Train', 'Plane', 'Spaceship', 'Carriage', 'Ship', 'Animal', 'Other']) {
        assert.equal(transportMediumValue(value), value.toLowerCase(), `${value} reads itself`);
    }
    assert.equal(transportMediumValue('walking'), 'walk');
    assert.equal(transportMediumValue('on foot'), 'walk');
    assert.equal(transportMediumValue('taxi'), 'car');
    assert.equal(transportMediumValue('cargo truck'), 'truck', 'the longest fit wins, never a prefix of a cousin');
    assert.equal(transportMediumValue('subway'), 'train');
    assert.equal(transportMediumValue('ferry'), 'ship');
    assert.equal(transportMediumValue('dragon'), 'plane');
    assert.equal(transportMediumValue('hoverbike'), 'bike');
    assert.equal(transportMediumValue('buggy'), 'carriage');
    assert.equal(transportMediumValue('teleporter'), 'other', 'a present value never comes back empty');
    assert.equal(transportMediumValue(''), '', 'an absent value stays absent');
});

test('describeScene carries the transportMedium', () => {
    const scene = describeScene(tag('<scene date="Day 1" location="Town | En Route | Sedan" transportMedium="Car" />'));
    assert.equal(scene.transportMedium, 'car');
    const spelled = describeScene(tag('<scene date="Day 1" location="Town | En Route" transport_medium="Walk" />'));
    assert.equal(spelled.transportMedium, 'walk', 'the spelling drift still parses');
    const bare = describeScene(tag('<scene date="Day 1" location="Town | Kitchen" />'));
    assert.equal(bare.transportMedium, '', 'old tags declare nothing');
});

test('weatherEffect plays only outdoors, and clear plays too', () => {
    const scene = mes => describeScene(tag(mes));
    assert.equal(weatherEffect(scene('<scene date="Day 1" weatherTag="Rain" locationTag="Outdoor" />')), 'rain');
    assert.equal(weatherEffect(scene('<scene date="Day 1" weatherTag="Storm" locationTag="Outdoor" />')), 'storm');
    assert.equal(weatherEffect(scene('<scene date="Day 1" weatherTag="Rain" locationTag="Indoor" />')), '');
    assert.equal(weatherEffect(scene('<scene date="Day 1" weatherTag="Rain" />')), '');
    assert.equal(weatherEffect(scene('<scene date="Day 1" weatherTag="Clear" locationTag="Outdoor" />')), 'clear');
    assert.equal(weatherEffect(scene('<scene date="Day 1" weatherTag="xyzzy" locationTag="Outdoor" />')), '', 'an unknown tag shows nothing');
    assert.equal(weatherEffect(null), '');

    // a climate tag earns its SKY: hot days show a sun, cold ones a clear sky
    assert.equal(weatherEffect(scene('<scene date="Day 1" weatherTag="Scorching" locationTag="Outdoor" />')), 'sunny');
    assert.equal(weatherEffect(scene('<scene date="Day 1" weatherTag="Frigid" locationTag="Outdoor" />')), 'clear');
    assert.equal(weatherEffect(scene('<scene date="Day 1" weatherTag="Freezing, light snow" locationTag="Outdoor" />')), 'snow');
    assert.equal(weatherEffect(scene('<scene date="Day 1" weatherTag="Hot" locationTag="Indoor" />')), '');
});

test('weatherIntensity scales from the free-text weather', () => {
    assert.equal(weatherIntensity('Heavy rain, 8\u00b0C'), 'heavy');
    assert.equal(weatherIntensity('drizzle, mild'), 'light');
    assert.equal(weatherIntensity('Clear, golden sunset light'), 'light');
    assert.equal(weatherIntensity('Rain'), 'med');
    assert.equal(weatherIntensity(''), 'med');
});

test('weatherPlan gathers state, intensity and the hour of the light', () => {
    const scene = describeScene(tag('<scene date="Friday" time="19:12" weather="heavy rain" weatherTag="Storm" locationTag="Outdoor" />'));
    assert.deepEqual(weatherPlan(scene), { state: 'storm', intensity: 'heavy', hour: 19, lean: 0 });

    const sun = describeScene(tag('<scene date="Friday" time="9:00" weather="clear skies" weatherTag="Sunny" locationTag="Outdoor" />'));
    assert.deepEqual(weatherPlan(sun), { state: 'sunny', intensity: 'med', hour: 9, lean: 0 });

    const indoors = describeScene(tag('<scene date="Friday" time="19:12" weather="heavy rain" weatherTag="Storm" locationTag="Indoor" />'));
    assert.equal(weatherPlan(indoors), null);

    // and the wind's words lean the fall along with the plan
    const gale = describeScene(tag('<scene date="Friday" time="9:00" weather="rain, from the west" weatherTag="Rain" locationTag="Outdoor" />'));
    assert.ok(weatherPlan(gale).lean < 0, 'a west wind pushes the fall rightward');
});

test('windLean reads the wind words and leans the fall', () => {
    // no wind words, no lean
    assert.equal(windLean(''), 0);
    assert.equal(windLean('Rain, 12\u00b0C'), 0);
    assert.equal(windLean('Clear skies'), 0);

    // strength words scale it; still air never leans
    assert.ok(Math.abs(windLean('gusty rain')) >= Math.abs(windLean('breezy rain')));
    assert.equal(windLean('calm, still air'), 0);
    assert.equal(windLean('windless snow'), 0);

    // direction speaks through sources and targets alike - and the signs
    // are opposite (the degrees add to the curtain's own rotation, which
    // leans the fall down-left)
    assert.ok(windLean('rain, winds from the west') < 0, 'from the west blows rightward');
    assert.ok(windLean('rain, winds from the east') > 0, 'from the east blows leftward');
    assert.ok(windLean('rain blowing toward the east') < 0);
    assert.ok(windLean('rain, drifting westward') > 0);
    assert.ok(windLean('rain, westerly gusts') < 0);
    assert.ok(Math.abs(windLean('strong wind from the northwest')) >= 8);
    assert.equal(windLean('north wind'), 0, 'a north wind keeps the fall vertical');

    // a blizzard is wind by definition, even with no wind words at all
    assert.notEqual(windLean('', 'blizzard'), 0);
    assert.notEqual(windLean('whiteout', 'blizzard'), 0);
    assert.equal(windLean('', 'rain'), 0);
});

test('climateOf reads the tag first, then numbers, then words', () => {
    // the four climate tags speak for themselves
    assert.deepEqual(climateOf({ weatherTag: 'scorching', weather: 'Scorching, 43\u00b0C' }), { kind: 'heat', intensity: 'heavy' });
    assert.deepEqual(climateOf({ weatherTag: 'hot', weather: 'Hot' }), { kind: 'heat', intensity: 'med' });
    assert.deepEqual(climateOf({ weatherTag: 'freezing', weather: '' }), { kind: 'freeze', intensity: 'med' });
    assert.deepEqual(climateOf({ weatherTag: 'frigid', weather: '' }), { kind: 'freeze', intensity: 'heavy' });

    // numbers and words still work under other tags
    assert.deepEqual(climateOf({ weatherTag: 'snow', weather: 'Light snow, -15\u00b0C' }), { kind: 'freeze', intensity: 'heavy' });
    assert.equal(climateOf({ weatherTag: 'clear', weather: 'Clear and cool, 13\u00b0C' }), null);
    assert.deepEqual(climateOf({ weatherTag: 'sunny', weather: 'Sunny, 35 C' }), { kind: 'heat', intensity: 'med' });
    assert.deepEqual(climateOf({ weatherTag: 'clear', weather: '104\u00b0F heatwave' }), { kind: 'heat', intensity: 'heavy' });
    assert.deepEqual(climateOf({ weatherTag: 'wind', weather: 'frigid wind' }), { kind: 'freeze', intensity: 'heavy' });
    assert.equal(climateOf({ weatherTag: 'clear', weather: 'cool and breezy' }), null);

    // a stated mild temperature outranks stray words
    assert.equal(climateOf({ weatherTag: 'clear', weather: 'hot day, 13\u00b0C' }), null);

    // temperatureC folds fahrenheit and tolerates spellings
    assert.equal(temperatureC('41\u00b0C'), 41);
    assert.equal(temperatureC('-12 C'), -12);
    assert.ok(Math.abs(temperatureC('105\u00b0F') - 40.56) < 0.02);
    assert.equal(temperatureC('warm'), null);

    // and the plan knows when it happens in a room
    assert.equal(climatePlan({ weatherTag: 'hot' }, 'indoor').room, true);
    assert.equal(climatePlan({ weatherTag: 'hot' }, 'outdoor').room, false);
    assert.equal(climatePlan({ weatherTag: 'clear' }, 'outdoor'), null);
});

test('skyStateOf maps climate tags through their sky', () => {
    assert.equal(skyStateOf({ weatherTag: 'scorching', weather: 'Scorching, 43\u00b0C' }), 'sunny');
    assert.equal(skyStateOf({ weatherTag: 'scorching', weather: 'Scorching, smoke and haze' }), 'fog');
    assert.equal(skyStateOf({ weatherTag: 'freezing', weather: 'Freezing, light snow' }), 'snow');
    assert.equal(skyStateOf({ weatherTag: 'frigid', weather: 'Frigid, -20\u00b0C' }), 'clear');
    assert.equal(skyStateOf({ weatherTag: 'rain', weather: 'Rain' }), 'rain');
    assert.equal(skyStateOf({ weatherTag: 'clear', weather: '' }), 'clear');
    assert.equal(skyStateOf({ weatherTag: '', weather: '' }), '');
});

test('daypart bands the clock', () => {
    assert.equal(daypart(null), 'day');
    assert.equal(daypart(6), 'dawn');
    assert.equal(daypart(9), 'day');
    assert.equal(daypart(17.5), 'golden');
    assert.equal(daypart(19), 'dusk');
    assert.equal(daypart(23), 'night');
    assert.equal(daypart(2), 'night');
});

test('windowWeather shows the outside only through an indoor window', () => {
    assert.equal(windowWeather('rain', 'indoor'), 'rain');
    assert.equal(windowWeather('rain', 'outdoor'), '');
    assert.equal(windowWeather('blizzard', 'indoor'), 'snow');
    assert.equal(windowWeather('storm', 'indoor'), 'storm');
    assert.equal(windowWeather('', 'indoor'), '');
    assert.equal(windowWeather('sunny', 'indoor'), '');

    // and a buried room has no glass to run on
    assert.equal(windowWeather('rain', 'indoor', 'The keep | The Catacombs'), '');
    assert.equal(windowWeather('rain', 'indoor', 'Flat 4B | Bedroom'), 'rain');
});

test('isBuriedPlace reads the room out of the name', () => {
    assert.ok(isBuriedPlace('The keep | The Catacombs'));
    assert.ok(isBuriedPlace('Crystal Caves'));
    assert.ok(isBuriedPlace('Dungeon Cell 3'));
    assert.ok(isBuriedPlace('the abandoned mines'));
    assert.ok(!isBuriedPlace('Flat 4B | Bedroom'));
    assert.ok(!isBuriedPlace('The kitchen'));
    assert.ok(!isBuriedPlace(''));
});

test('roomEffect draws from the pool the hour allows', () => {
    assert.ok(['candle', 'fireplace', 'lamp', 'dust'].includes(roomEffect(7, 'night')));
    assert.equal(roomEffect(0, 'night', { windowWx: true }), 'candle');
    assert.ok(['candle', 'fireplace', 'lamp'].includes(roomEffect(3, 'night', { windowWx: true })), 'a rainy window takes the shaft and the dust out');

    // a cold room keeps a hearth within reach
    assert.equal(roomEffect(3, 'day', { cold: true }), 'fireplace');
    assert.ok(['window', 'dust', 'lamp'].includes(roomEffect(1, 'day')));

    // an unknown light band falls back to the day pool
    assert.ok(['window', 'dust', 'lamp'].includes(roomEffect(2, 'nonsense')));
});

test('skyBody walks the sun and the moon along the sky', () => {
    const noon = skyBody({ hour: 13, sky: 'sunny' });
    assert.equal(noon.kind, 'sun');
    assert.ok(Math.abs(noon.x - 50) < 1.5);
    assert.ok(noon.y <= 11);

    const morning = skyBody({ hour: 7, sky: 'clear' });
    const evening = skyBody({ hour: 18.5, sky: 'clear' });
    assert.ok(morning.x < 25 && evening.x > 75, 'the sun climbs from the left and sets on the right');
    assert.ok(morning.y > noon.y && evening.y > noon.y, 'lower at the edges');

    // only clear skies show a body; overcast hides it behind a smudge
    assert.equal(skyBody({ hour: 12, sky: 'rain' }), null);
    assert.equal(skyBody({ hour: 12, sky: 'storm' }), null);
    assert.equal(skyBody({ hour: 12, sky: 'overcast' }).kind, 'haze');
    assert.equal(skyBody({ hour: null, sky: 'clear' }), null, 'no clock, no claim');

    assert.equal(skyBody({ hour: 23, sky: 'clear' }).kind, 'moon');
    assert.equal(skyBody({ hour: 23, sky: 'storm' }), null);
    const n1 = skyBody({ hour: 21, sky: 'clear' });
    const n2 = skyBody({ hour: 4, sky: 'clear' });
    assert.ok(n1.x < n2.x, 'the moon crosses left to right too');

    // kept to the top third of the frame, where painted skies are
    assert.ok(skyBody({ hour: 12, sky: 'sunny' }).y <= 30);
    assert.ok(skyBody({ hour: 19.9, sky: 'sunny' }).y <= 30);
});

test('moonPhase reads the scene date, and an unknown date shows full', () => {
    assert.equal(moonPhase('nonsense').known, false);
    assert.equal(moonPhase('nonsense').k, 1);
    assert.ok(moonPhase('Friday, November 13, 2026').k < 0.3);
    assert.ok(moonPhase('Friday, November 27, 2026').k > 0.9);
});

test('moonShape names the phase the terminator cuts', () => {
    assert.equal(moonShape(0.03), 'new');
    assert.equal(moonShape(0.2), 'crescent');
    assert.equal(moonShape(0.5), 'gibbous');
    assert.equal(moonShape(0.7), 'gibbous');
    assert.equal(moonShape(0.98), 'full');
    assert.equal(moonShape(1), 'full');
    assert.equal(moonShape(0), 'new');
});

test('indoorEffect is seeded by the place and wears the hour band', () => {
    const scene = mes => describeScene(tag(mes));
    const kitchen = scene('<scene date="Day 1" time="13:00" location="Japan | Kyoto | House | Kitchen" locationTag="Indoor" />');
    assert.ok(INDOOR_EFFECTS.includes(indoorEffect(kitchen)));

    const sameRoom = scene('<scene date="Day 2" time="14:00" location="Japan | Kyoto | House | Kitchen" locationTag="Indoor" />');
    assert.equal(indoorEffect(sameRoom), indoorEffect(kitchen), 'the room keeps its mood inside an hour band');

    assert.equal(indoorEffect(scene('<scene date="Day 1" location="Kitchen" locationTag="Outdoor" />')), '');
    assert.equal(indoorEffect(null), '');

    // by day the pool is window/dust/lamp; at night it is candle/fireplace/lamp/dust
    for (let i = 0; i < 50; i += 1) {
        assert.ok(['window', 'dust', 'lamp'].includes(
            indoorEffect(scene(`<scene date="Day 1" time="13:00" location="Town | Street ${i} | House ${i} | Room" locationTag="Indoor" />`))));
        assert.ok(['candle', 'fireplace', 'lamp', 'dust'].includes(
            indoorEffect(scene(`<scene date="Day 1" time="23:00" location="Town | Street ${i} | House ${i} | Room" locationTag="Indoor" />`))));
    }

    // every room across the hours eventually wears every mood
    const seen = new Set();
    for (let i = 0; i < 200; i += 1) {
        for (const hour of [9, 18, 23]) {
            seen.add(indoorEffect(scene(`<scene date="Day 1" time="${hour}:00" location="Town | Street ${i} | House ${i} | Room" locationTag="Indoor" />`)));
        }
    }
    assert.deepEqual([...seen].sort(), [...INDOOR_EFFECTS].sort());
});

test('indoorSide stays with the room, indoorLight follows the clock', () => {
    const scene = mes => describeScene(tag(mes));
    const room = scene('<scene date="Day 1" time="13:00" location="Town | House | Kitchen" locationTag="Indoor" />');
    assert.ok(['left', 'right'].includes(indoorSide(room)));
    assert.equal(indoorSide(scene('<scene date="Day 9" location="Town | House | Kitchen" locationTag="Indoor" />')), indoorSide(room));

    assert.equal(indoorLight(7), 'morning');
    assert.equal(indoorLight(13), 'day');
    assert.equal(indoorLight(18), 'evening');
    assert.equal(indoorLight(22), 'night');
    assert.equal(indoorLight(3), 'night');
    assert.equal(indoorLight(null), 'day');
});

test('indoorPlan gathers the room, its side and its light', () => {
    const scene = describeScene(tag('<scene date="Day 1" time="18:30" location="Town | House | Kitchen" locationTag="Indoor" />'));
    const plan = indoorPlan(scene);
    assert.ok(INDOOR_EFFECTS.includes(plan.state));
    assert.ok(['left', 'right'].includes(plan.side));
    assert.equal(plan.light, 'evening');

    assert.equal(indoorPlan(describeScene(tag('<scene date="Day 1" location="Kitchen" locationTag="Outdoor" />'))), null);
    assert.equal(indoorPlan(null), null);
});

test('describeSpeech reads who speaks, how, and what', () => {
    const speech = describeSpeech(tag('<speech character="Mike" tone="wry">"Not my fault."</speech>'));

    assert.equal(speech.character, 'Mike');
    assert.equal(speech.tone, 'wry');
    assert.equal(speech.body, '"Not my fault."');
    assert.equal(speech.words, 'Not my fault.');
});

test('describeSpeech forgives spellings and lifts one quote pair', () => {
    const alias = describeSpeech(tag('<speech Speaker="mara" MOOD="soft">\'again\'</speech>'));
    assert.equal(alias.character, 'mara');
    assert.equal(alias.tone, 'soft');
    assert.equal(alias.words, 'again');

    const curly = describeSpeech(tag('<speech character="A">\u201cstop\u201d</speech>'));
    assert.equal(curly.words, 'stop');

    const inner = describeSpeech(tag('<speech character="A">"He said "stop" loudly."</speech>'));
    assert.equal(inner.words, 'He said "stop" loudly.');

    const plain = describeSpeech(tag('<speech character="A">plain words</speech>'));
    assert.equal(plain.words, 'plain words');
    assert.equal(plain.body, 'plain words');

    const bare = describeSpeech(tag('<speech>"no speaker"</speech>'));
    assert.equal(bare.character, '');
    assert.equal(bare.tone, '');
    assert.equal(bare.words, 'no speaker');
});

test('describeSpeech refuses half tags and other tags', () => {
    const half = parseTags('<speech character="Mike">"unfinished')[0];
    assert.equal(describeSpeech(half), null);
    assert.equal(describeSpeech(tag('<scene date="Day 1" />')), null);
    assert.equal(describeSpeech(null), null);
});

test('describeSpeech keeps tone free text and expression a sprite label', () => {
    const speech = describeSpeech(tag('<speech character="Damien" tone="low, certain" expression="approval">"Done."</speech>'));
    assert.equal(speech.tone, 'low, certain');
    assert.equal(speech.expression, 'approval');

    const emotion = describeSpeech(tag('<speech character="Damien" tone="harder" emotion="annoyance">"Now."</speech>'));
    assert.equal(emotion.expression, 'annoyance', 'emotion is an accepted spelling');

    const none = describeSpeech(tag('<speech character="Damien">"Quiet."</speech>'));
    assert.equal(none.tone, '');
    assert.equal(none.expression, '');
});

test('describeSpeech bridges the legacy mood field by its value', () => {
    const label = describeSpeech(tag('<speech character="Mara" tone="cold" mood="grief">"Oh."</speech>'));
    assert.equal(label.expression, 'grief', 'a label in mood reads as the expression');
    assert.equal(label.tone, 'cold', 'the free-text tone is untouched');

    const delivery = describeSpeech(tag('<speech character="Mara" mood="softly, through tears">"Oh."</speech>'));
    assert.equal(delivery.tone, 'softly, through tears', 'not a label: mood stays a tone fallback');
    assert.equal(delivery.expression, '');

    const both = describeSpeech(tag('<speech character="Mara" expression="joy" mood="grief">"Oh."</speech>'));
    assert.equal(both.expression, 'joy', 'expression wins over mood');

    const order = describeSpeech(tag('<speech mood="grief" character="Mara" tone="flat">"Oh."</speech>'));
    assert.equal(order.expression, 'grief');
    assert.equal(order.tone, 'flat', 'attribute order never decides a field');
});

test('isExpressionLabel knows the 28 and nothing else', () => {
    assert.equal(isExpressionLabel('approval'), true);
    assert.equal(isExpressionLabel('JOY'), true);
    assert.equal(isExpressionLabel('softly'), false);
    assert.equal(isExpressionLabel(''), false);
    assert.equal(isExpressionLabel(null), false);
});

test('assignBandSides: first speaker left, second right, stable per reply', () => {
    const sides = assignBandSides(['Jae', 'Damien', 'Jae', 'Akira', 'Damien']);
    assert.equal(sides.get('jae'), '');
    assert.equal(sides.get('damien'), 'is-r');
    assert.equal(sides.get('akira'), '', 'a third speaker returns left');
    assert.equal(sides.size, 3, 'a character keeps one side for the whole reply');

    assert.deepEqual([...assignBandSides([]).keys()], []);
});

test('describeSpeeches gathers a message in order, cached', () => {
    const message = {
        mes: 'She smiled. <speech character="Mike" tone="wry">"Of course."</speech> Then '
            + '<speech character="Mara" mood="cold">"Never."</speech> Left.',
    };

    const first = describeSpeeches(message);
    assert.deepEqual(first.map(speech => speech.character), ['Mike', 'Mara']);
    assert.deepEqual(first.map(speech => speech.tone), ['wry', 'cold']);
    assert.deepEqual(first.map(speech => speech.words), ['Of course.', 'Never.']);

    assert.equal(describeSpeeches(message), first);

    message.mes = '<speech character="Only">"one"</speech>';
    const again = describeSpeeches(message);
    assert.deepEqual(again.map(speech => speech.character), ['Only']);

    assert.deepEqual(describeSpeeches(null), []);
    assert.deepEqual(describeSpeeches('a string'), []);
});

test('seenNames: every name any scene ever carried, first-seen order', () => {
    const messages = [
        { mes: '<scene present="Mara Vane, Kai" />' },
        { mes: 'plain prose, no tags at all' },
        { mes: '<scene present="kai, Sol" />' },
    ];
    assert.deepEqual(seenNames(messages), ['Mara Vane', 'Kai', 'Sol']);
});

test('seenNames: the persona never counts, and neither does nothing', () => {
    assert.deepEqual(seenNames([{ mes: '<scene present="Mara, Akira" />' }], 'Akira'), ['Mara']);
    assert.deepEqual(seenNames(null), []);
    assert.deepEqual(seenNames([{ mes: 'no scenes here' }]), []);
});

test('seenNameCounts: most-seen first, once per turn however many tags', () => {
    const messages = [
        { mes: '<scene present="Mara, Kai" /><scene present="Mara" />' },
        { mes: '<scene present="kai, Sol" />' },
        { mes: 'plain prose, no tags at all' },
        { mes: '<scene present="Kai" />' },
    ];
    assert.deepEqual(seenNameCounts(messages), [
        { name: 'Kai', count: 3 },
        { name: 'Mara', count: 1 },
        { name: 'Sol', count: 1 },
    ]);
});

test('seenNameCounts: the persona never counts, and neither does nothing', () => {
    assert.deepEqual(seenNameCounts([{ mes: '<scene present="Mara, Akira" />' }], 'Akira'), [{ name: 'Mara', count: 1 }]);
    assert.deepEqual(seenNameCounts(null), []);
});
