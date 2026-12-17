/**
 * What a `<scene>` tag says, and which scene belongs to the turn being read.
 *
 * Pure like tags.js: the chat is an array of messages, a message is `mes`, and
 * nothing here stores or edits either. Persona filtering is passed in because
 * only the caller knows SillyTavern's persona name.
 */

import { parseMessage, scenesOf, speechesOf } from './tags.js';

/* A trailing clock: 9:40 PM, 20:17, 8 PM, or a tolerated 14.20. */
const TIME = /(?:\b\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AaPp]\.?\s*[Mm]\.?)?|\b\d{1,2}\s*[AaPp]\.?\s*[Mm]\.?|\b\d{1,2}[.,]\d{2}\b)/g;

const TRAILING_SEPARATORS = /[\s,;:|\-\u2013\u2014\u00b7]+$/;

const describeCache = new WeakMap();
const speechCache = new WeakMap();

function text(value) {
    return typeof value === 'string' ? value : '';
}

/** Lower-cased, single-spaced, Unicode-normalised, for identity comparisons. */
function nameKey(name) {
    const value = text(name);
    const normalised = typeof value.normalize === 'function' ? value.normalize('NFC') : value;
    return normalised.trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Splits a scene's date value into the date words and its trailing clock.
 *
 * @param {string} value e.g. 'Tuesday, March 4 · 9:40 PM'
 * @returns {{date:string, time:string}}
 */
export function splitDate(value) {
    const raw = text(value).trim();
    if (!raw) return { date: '', time: '' };

    TIME.lastIndex = 0;
    let last = null;
    let match;

    while ((match = TIME.exec(raw))) {
        last = match;
        if (match[0].length === 0) TIME.lastIndex += 1;
    }

    if (!last) return { date: raw, time: '' };

    return {
        date: raw.slice(0, last.index).replace(TRAILING_SEPARATORS, '').trim(),
        time: last[0].replace(/\s+/g, ' ').trim(),
    };
}

/**
 * The hour a clock value stands for, 0-23.
 *
 * Handles the shapes the TIME regex lifts ('9:40 PM', '20:17', '8 PM',
 * '14.20') and, when no clock is in sight, the day words stories use instead
 * ('Early Evening' -> 18). Anything else answers null: no clock, no claim.
 *
 * @param {string} value
 * @returns {number|null}
 */
export function clockHour(value) {
    const raw = text(value).toLowerCase().replace(/\s+/g, ' ').trim();
    if (!raw) return null;

    const match = raw.match(/(\d{1,2})(?:[:.](\d{2}))?(?::(\d{2}))?/);
    if (!match) return hourFromWords(raw);

    let hour = parseInt(match[1], 10);
    const tail = raw.slice(match.index + match[0].length).trim();
    if (/^[ap]\.?\s*m?\b/.test(tail)) hour = (hour % 12) + (tail[0] === 'p' ? 12 : 0);

    return ((hour % 24) + 24) % 24;
}

/* Day words to hours, longest phrases first so 'early evening' wins over
   'evening' and 'midnight' over 'night'. */
const DAY_WORDS = [
    [/(?:early\s+)?dawn|sunrise/, 6],
    [/early\s+morning/, 7],
    [/morning/, 9],
    [/early\s+afternoon/, 13],
    [/late\s+afternoon/, 16],
    [/afternoon/, 15],
    [/midday|noon/, 12],
    [/early\s+evening/, 18],
    [/evening|dusk|sunset/, 19],
    [/twilight/, 20],
    [/midnight/, 0],
    [/late\s+night/, 2],
    [/night/, 22],
];

/**
 * The hour a stretch of day words plausibly stands for, or null.
 *
 * @param {string} value e.g. 'Friday, Early Evening'
 * @returns {number|null}
 */
export function hourFromWords(value) {
    const raw = text(value).toLowerCase();
    if (!raw) return null;

    for (const [pattern, hour] of DAY_WORDS) {
        if (pattern.test(raw)) return hour;
    }

    return null;
}

/**
 * The clock a time field stands for: its clock text and the hour behind it.
 *
 * A field without a clock still speaks - the day words carry an approximate
 * hour - and its words are shown as they were written.
 *
 * @param {string} value e.g. '19:12', '7:12 PM', 'Early Evening'
 * @returns {{time:string, hour:number|null}}
 */
export function parseClock(value) {
    const raw = text(value).trim();
    if (!raw) return { time: '', hour: null };

    TIME.lastIndex = 0;
    let last = null;
    let match;

    while ((match = TIME.exec(raw))) {
        last = match;
        if (match[0].length === 0) TIME.lastIndex += 1;
    }

    if (!last) return { time: raw, hour: hourFromWords(raw) };

    return {
        time: last[0].replace(/\s+/g, ' ').trim(),
        hour: clockHour(last[0]),
    };
}

/* The weather effect states, and the words that name them. The exact list
   the tag contract asks for is Clear/Sunny/Rain/Storm/Snow/Fog/Overcast/Wind;
   the extra words are leniency for replies that spell things their own way.
   'blizzard' is the one composed state: snow carried on the wind. */
const WEATHER_WORDS = [
    ['blizzard', ['blizzard', 'whiteout']],
    ['storm', ['storm', 'thunder', 'thunderstorm', 'lightning', 'tempest']],
    ['rain', ['rain', 'rainy', 'drizzle', 'shower', 'downpour', 'pouring']],
    ['snow', ['snow', 'snowy', 'flurry', 'flurries', 'sleet', 'snowfall']],
    ['fog', ['fog', 'foggy', 'mist', 'misty', 'haze', 'hazy']],
    ['overcast', ['overcast', 'cloudy', 'cloud', 'clouds']],
    ['wind', ['wind', 'windy', 'breeze', 'breezy', 'gust', 'gale']],
    // The four climate states: how hot or cold it is, not what the sky does.
    // They sit after the sky words on purpose - the forgiving scan below runs
    // by `includes` in this order, so 'freezing rain' still resolves to rain
    // and the climate comes from the number or the words instead.
    ['scorching', ['scorching', 'blistering', 'searing', 'sweltering']],
    ['hot', ['hot', 'heatwave']],
    ['frigid', ['frigid', 'bitter', 'arctic', 'subzero']],
    ['freezing', ['freezing', 'icy']],
    ['sunny', ['sunny', 'sun', 'sunshine', 'sunlit', 'sunset', 'sunrise']],
    ['clear', ['clear', 'fine', 'fair', 'none']],
];

/**
 * The effect state a weatherTag names, or '' for none. Exact values first,
 * then a forgiving word scan. Idempotent: a normalized state maps to itself.
 *
 * @param {string} value
 * @returns {string} one of the WEATHER_WORDS ids, or ''
 */
export function weatherTagValue(value) {
    const raw = text(value).trim().toLowerCase().replace(/['"]/g, '');
    if (!raw) return '';

    for (const [id, words] of WEATHER_WORDS) {
        if (words.includes(raw)) return id;
    }

    for (const [id, words] of WEATHER_WORDS) {
        if (words.some(word => raw.includes(word))) return id;
    }

    return '';
}

/**
 * Whether the scene plays outdoors. Strict: effects show only when the tag
 * says 'Outdoor' outright - a forgotten tag means no effect, never rain
 * indoors.
 *
 * @param {string} value
 * @returns {'indoor'|'outdoor'|''}
 */
export function locationTagValue(value) {
    const raw = text(value).trim().toLowerCase().replace(/['"]/g, '');
    if (!raw) return '';

    if (['outdoor', 'outdoors', 'outside', 'exterior', 'out'].includes(raw)) return 'outdoor';
    if (['indoor', 'indoors', 'inside', 'interior', 'in'].includes(raw)) return 'indoor';

    return '';
}

/* The transportMedium vocabulary: the twelve the tag contract allows, and
   the near-misses that fold onto them (a sloppy LLM still lands right).
   An unrecognised but present value reads 'other' - never guessed from a
   vehicle's NAME, which is display only. */
const TRANSPORT_WORDS = [
    ['walk', ['walk', 'walking', 'foot', 'on foot', 'run', 'running', 'hike', 'hiking', 'sprint', 'crawl', 'swim', 'swimming']],
    ['bike', ['bike', 'bicycle', 'cycle', 'cycling', 'motorbike', 'motorcycle', 'scooter', 'moped', 'skateboard', 'skates', 'ski', 'skis']],
    ['car', ['car', 'taxi', 'cab', 'suv', 'limo', 'limousine', 'jeep', 'automobile', 'roadster', 'sedan', 'coupe', 'van', 'rickshaw']],
    ['truck', ['truck', 'lorry', 'pickup', 'semi', 'rig', 'tractor', 'van truck']],
    ['bus', ['bus', 'coach', 'tram', 'trolley', 'streetcar', 'shuttle bus']],
    ['train', ['train', 'rail', 'railway', 'railroad', 'subway', 'metro', 'monorail', 'locomotive', 'tram train', 'underground']],
    ['plane', ['plane', 'airplane', 'aeroplane', 'jet', 'flight', 'aircraft', 'helicopter', 'chopper', 'airship', 'dirigible', 'balloon', 'glider', 'seaplane', 'dropship', 'wyvern', 'dragon', 'griffin', 'hawk', 'eagle', 'wing']],
    ['spaceship', ['spaceship', 'space ship', 'spacecraft', 'starship', 'star ship', 'shuttle', 'rocket', 'pod', 'orbiter', 'freighter', 'lander', 'hovercar', 'speeder', 'cruiser', 'destroyer', 'frigate', 'corvette', 'yacht ship']],
    ['carriage', ['carriage', 'wagon', 'cart', 'caravan', 'sled', 'sleigh', 'palanquin', 'chariot', 'buggy', 'carriage cart']],
    ['ship', ['ship', 'boat', 'ferry', 'yacht', 'vessel', 'skiff', 'canoe', 'kayak', 'barge', 'galleon', 'raft', 'submarine', 'dinghy', 'sailboat', 'schooner', 'steamboat', 'gondola', 'hovercraft']],
    ['animal', ['animal', 'horse', 'steed', 'mount', 'camel', 'donkey', 'mule', 'elephant', 'wolf', 'bear', 'stag', 'beast', 'pony', 'mare', 'stallion', 'puma', 'tiger', 'lion', 'griffin mount']],
];

/**
 * The scene's transportMedium, normalised: exactly the tag contract's
 * twelve values ('walk' ... 'other'), '' when the tag carries none. This is
 * the ONLY way the map reads a journey's mode - never the vehicle's name.
 *
 * @param {string} value
 * @returns {'walk'|'bike'|'car'|'truck'|'bus'|'train'|'plane'|'spaceship'|'carriage'|'ship'|'animal'|'other'|''}
 */
export function transportMediumValue(value) {
    const raw = text(value).trim().toLowerCase().replace(/['"]/g, '');
    if (!raw) return '';

    for (const [id, words] of TRANSPORT_WORDS) {
        if (words.includes(raw)) return id;
    }
    /* Loose scan: prefer the longest word that fits, so "cargo truck" reads
       truck, not car. */
    let best = '';
    let bestWord = '';
    for (const [id, words] of TRANSPORT_WORDS) {
        for (const word of words) {
            if (raw.includes(word) && word.length > bestWord.length) {
                best = id;
                bestWord = word;
            }
        }
    }
    return best || 'other';
}

/* The free-text weather's tone words: they scale an effect, never pick one. */
const INTENSITY_HEAVY = ['heavy', 'downpour', 'pouring', 'torrential', 'intense', 'blizzard', 'howling', 'fierce', 'relentless', 'driving'];
const INTENSITY_LIGHT = ['light', 'gentle', 'mild', 'faint', 'slight', 'weak', 'drizzle', 'drizzly', 'sparse', 'patchy', 'thin', 'scattered', 'flurry', 'flurries', 'barely', 'soft'];

/**
 * How hard the weather reads: 'light', 'med' or 'heavy', from the free-text
 * weather field. No tone words, no claim - 'med'.
 *
 * @param {string} value
 * @returns {'light'|'med'|'heavy'}
 */
export function weatherIntensity(value) {
    const raw = text(value).toLowerCase();
    if (!raw) return 'med';

    if (INTENSITY_HEAVY.some(word => raw.includes(word))) return 'heavy';
    if (INTENSITY_LIGHT.some(word => raw.includes(word))) return 'light';

    return 'med';
}

/* The free text's wind words: how hard it blows, and from where. Like the
   tone words above, they tune what already plays - never pick an effect. */
const WIND_STRONG = ['hurricane', 'violent', 'gale', 'gust', 'strong', 'fierce', 'howling', 'bluster', 'whipping'];
const WIND_MED = ['steady', 'breez', 'windy', 'crosswind', 'wind', 'blow', 'drift'];
const WIND_STILL = ['still', 'calm', 'hushed', 'airless', 'windless', 'dead air'];

/**
 * The lean the falling curtain earns from the free text's wind words, in
 * degrees to ADD to the rain curtain's rotation. The base look leans 11deg
 * (the fall drifts down-left), so a wind blowing toward the right of the
 * screen takes negative degrees and one blowing left takes positive. No wind
 * words, no lean (0) - except a blizzard, which is wind by definition.
 *
 * @param {string} value the free-text weather field
 * @param {string} [state] the effect state, for the blizzard fallback
 * @returns {number} degrees, roughly -10..10
 */
export function windLean(value, state = '') {
    const raw = text(value).toLowerCase();
    if (!raw.trim()) return state === 'blizzard' ? 8 : 0;

    const force = WIND_STRONG.some(word => raw.includes(word)) ? 10
        : WIND_STILL.some(word => raw.includes(word)) ? 0
            : WIND_MED.some(word => raw.includes(word)) ? 6 : 0;

    // The drift: a source names where the wind comes FROM (from the west
    // blows east); a target names where it blows TO (toward the west drifts
    // left). The captures only take compass/direction words, so "blowing
    // toward the east" never captures the word "toward". A "-ward" suffix
    // speaks of the drift, anything else of the source.
    const fromWord = w => /west/.test(w) ? 1 : /east/.test(w) ? -1 : 0;
    const toWord = w => /east|right/.test(w) ? 1 : /west|left/.test(w) ? -1 : 0;

    let drift = null;
    const source = /\b(?:from|out of)\s+(?:the\s+)?([a-z]*(?:west|east|north|south)[a-z]*)\b/.exec(raw);
    const target = /\b(?:toward|towards|to|blowing)\s+(?:the\s+)?([a-z]*(?:east|west)[a-z]*|left|right)\b/.exec(raw);
    const tail = raw.replace(/^.*\b(?:from|out of)\s+(?:the\s+)?[a-z]+\b/, '');
    const facing = /\b([a-z]*(?:west|east|north|south)[a-z]*|(?:left|right)ward)\b/.exec(tail);
    if (source) drift = fromWord(source[1]);
    else if (target) drift = toWord(target[1]);
    else if (facing) drift = /ward$/.test(facing[1]) ? toWord(facing[1]) : fromWord(facing[1]);

    // A named direction is a wind even without a strength word. Still air
    // stays still whatever else the text says. A named north/south wind
    // keeps the fall vertical.
    if (drift !== null) return drift ? -drift * (force || 6) : 0;
    // wind words but no direction: the wind pushes the fall the way it
    // already leans (down-left). A blizzard is wind by definition.
    if (force) return force;
    return state === 'blizzard' ? 8 : 0;
}

/* ---------- climate: heat and freeze ----------
   The weatherTag carries four temperature states: Hot / Scorching /
   Freezing / Frigid. They are climate, not sky, so they compose: the
   free-text weather still decides whether snow is falling. Sources,
   strongest first:
   1. the weatherTag itself
   2. a number in the free-text weather: "41°C", "-12 C", "105°F"
   3. words in the free text: sweltering, frigid, frost...
   2 and 3 let a plain Snow tag with "-15°C" still freeze, and keep old
   chats working. */
export const CLIMATE_TAGS = {
    hot: ['heat', 'med'], scorching: ['heat', 'heavy'],
    freezing: ['freeze', 'med'], frigid: ['freeze', 'heavy'],
};

const TEMP_RE = /(-?\d+(?:[.,]\d+)?)\s*(?:°|º|˚|degrees?)?\s*(c|f|celsius|fahrenheit)\b/i;

/** The temperature a string stands for, in Celsius - or null for no claim. */
export function temperatureC(value) {
    const m = TEMP_RE.exec(String(value ?? ''));
    if (!m) return null;
    const n = parseFloat(m[1].replace(',', '.'));
    if (!Number.isFinite(n)) return null;
    return /^f/i.test(m[2]) ? (n - 32) * 5 / 9 : n;
}

const HEAT_HEAVY = ['scorching', 'blistering', 'searing', 'sweltering', 'heatwave', 'heat wave', 'baking', 'boiling', 'furnace', 'inferno'];
const HEAT_MED = ['hot', 'sultry', 'sizzling', 'oppressive', 'muggy', 'burning sun'];
const FREEZE_HEAVY = ['frigid', 'bitter', 'arctic', 'bone-chilling', 'bone chilling', 'sub-zero', 'subzero', 'below zero', 'polar', 'biting'];
const FREEZE_MED = ['freezing', 'icy', 'frost', 'frosty', 'frozen', 'ice cold', 'ice-cold', 'wintry'];

/**
 * How hot or cold the scene is, or null when it makes no claim. A stated
 * mild number outranks stray words.
 *
 * @param {{weather?:string, weatherTag?:string}|null} scene
 * @returns {{kind:'heat'|'freeze', intensity:'med'|'heavy'}|null}
 */
export function climateOf(scene) {
    const tag = CLIMATE_TAGS[weatherTagValue(scene?.weatherTag)];
    if (tag) return { kind: tag[0], intensity: tag[1] };

    const weather = text(scene?.weather).toLowerCase();
    const c = temperatureC(weather);
    if (c !== null) {
        if (c >= 40) return { kind: 'heat', intensity: 'heavy' };
        if (c >= 33) return { kind: 'heat', intensity: 'med' };
        if (c <= -12) return { kind: 'freeze', intensity: 'heavy' };
        if (c <= -2) return { kind: 'freeze', intensity: 'med' };
        return null; // a stated mild temperature outranks stray words
    }

    const has = list => list.some(w => weather.includes(w));
    if (has(HEAT_HEAVY)) return { kind: 'heat', intensity: 'heavy' };
    if (has(FREEZE_HEAVY)) return { kind: 'freeze', intensity: 'heavy' };
    if (has(HEAT_MED)) return { kind: 'heat', intensity: 'med' };
    if (has(FREEZE_MED)) return { kind: 'freeze', intensity: 'med' };
    return null;
}

/** Same, plus whether the scene is a room (felt, not blasted). */
export function climatePlan(scene, locationValue) {
    const c = climateOf(scene);
    if (!c) return null;
    return { ...c, room: locationValue !== 'outdoor' };
}

/* The SKY a scene shows. A climate tag says how hot or cold it is, not what
   the sky does: look in the free text for a sky word, else Hot/Scorching
   mean a sun and Freezing/Frigid a clear cold sky. */
const SKY_WORDS = [
    ['blizzard', ['blizzard', 'whiteout']],
    ['storm', ['storm', 'thunder', 'lightning', 'tempest']],
    ['rain', ['rain', 'drizzle', 'shower', 'downpour']],
    ['snow', ['snow', 'flurr', 'sleet']],
    ['fog', ['fog', 'mist', 'haze']],
    ['overcast', ['overcast', 'cloud']],
    ['wind', ['windy', 'breez', 'gust', 'gale']],
];

/**
 * The sky the scene shows - the weatherTag's state, with the four climate
 * tags mapped through their free text (or their default sky).
 *
 * @param {{weather?:string, weatherTag?:string}|null} scene
 * @returns {string} one of the WEATHER_WORDS ids, or ''
 */
export function skyStateOf(scene) {
    const tag = weatherTagValue(scene?.weatherTag);
    if (!tag) return '';
    if (!CLIMATE_TAGS[tag]) return tag;
    const weather = text(scene?.weather).toLowerCase();
    for (const [id, words] of SKY_WORDS) if (words.some(w => weather.includes(w))) return id;
    return CLIMATE_TAGS[tag][0] === 'heat' ? 'sunny' : 'clear';
}

/**
 * The effect state a scene earns - the SKY it shows, but only outdoors.
 * 'clear' plays its stars and horizon glow now; everything unknown or
 * indoor answers ''.
 *
 * @param {{weatherTag?:string, locationTag?:string}|null} scene
 * @returns {string}
 */
export function weatherEffect(scene) {
    const state = skyStateOf(scene);
    if (!state) return '';

    return locationTagValue(scene?.locationTag) === 'outdoor' ? state : '';
}

/**
 * The whole weather plan for a scene - what plays, how hard, the hour the
 * light sits at and how the wind leans the fall - or null when nothing plays.
 *
 * @param {object|null} scene
 * @returns {{state:string, intensity:'light'|'med'|'heavy', hour:number|null, lean:number}|null}
 */
export function weatherPlan(scene) {
    const state = weatherEffect(scene);
    if (!state) return null;

    return {
        state,
        intensity: weatherIntensity(scene?.weather),
        hour: Number.isFinite(scene?.hour) ? scene.hour : null,
        lean: windLean(scene?.weather, state),
    };
}

/* ---------- time of day, sun and moon ----------
   `daypart` colours every effect and picks the stars and horizon glow;
   `skyBody` walks one body along an arc with the clock. */

/** 'dawn' 5-7, 'day' 8-16, 'golden' 17-18, 'dusk' 19-20, 'night' 21-4. No clock -> 'day'. */
export function daypart(hour) {
    if (!Number.isFinite(hour)) return 'day';
    const h = ((Math.floor(hour) % 24) + 24) % 24;
    if (h >= 5 && h < 8) return 'dawn';
    if (h >= 8 && h < 17) return 'day';
    if (h >= 17 && h < 19) return 'golden';
    if (h >= 19 && h < 21) return 'dusk';
    return 'night';
}

const lerp = (a, b, t) => a + (b - a) * t;
const mix = (c1, c2, t) => c1.map((v, i) => Math.round(lerp(v, c2[i], t))).join(', ');

/** Illumination 0..1 and waxing flag from a date string; unparsable -> full. */
export function moonPhase(dateText) {
    const raw = text(dateText).replace(/\s+·.*$/, '').trim();
    const ms = Date.parse(raw);
    if (!Number.isFinite(ms)) return { k: 1, waxing: true, known: false };
    const days = ms / 86400000 + 2440587.5 - 2451550.1;
    const phase = ((days / 29.530588853) % 1 + 1) % 1;
    return { k: (1 - Math.cos(2 * Math.PI * phase)) / 2, waxing: phase < 0.5, known: true };
}

/**
 * The body on the sky for an hour: the sun 06-20 and the moon 20-06, both
 * travelling left to right along an arc kept to the top third of the frame
 * (where painted skies are). An overcast sky hides it behind a soft smudge;
 * rain, storm, snow, fog and wind show nothing at all.
 *
 * @param {{hour:number|null, sky:string, date?:string}} p
 * @returns {{kind:'sun'|'moon'|'haze', x:number, y:number, rgb:string, d:number, k?:number, dir?:number, elev:number}|null}
 */
export function skyBody({ hour, sky, date }) {
    if (!Number.isFinite(hour)) return null;
    const h = ((hour % 24) + 24) % 24;
    const day = h >= 6 && h < 20;
    const p = day ? (h - 6) / 14 : (((h - 20) + 24) % 24) / 10;
    const arc = (p - 0.5) * 2;
    const elev = 1 - arc * arc;                       // 0 at the horizon, 1 at the top
    const x = 8 + p * 84;
    const y = 10 + 20 * arc * arc;

    if (day) {
        if (sky === 'overcast') return { kind: 'haze', x, y, rgb: '236, 238, 244', d: 9, elev };
        if (sky !== 'clear' && sky !== 'sunny') return null;
        const t = Math.min(1, Math.max(0, (elev - 0.25) / 0.5)); // 0 low and red, 1 high and white
        return { kind: 'sun', x, y, elev, d: lerp(9, 6.2, t),
                 rgb: mix([255, 132, 60], [255, 224, 128], t) };
    }
    if (sky === 'overcast') return { kind: 'haze', x, y, rgb: '176, 192, 226', d: 8, elev };
    if (sky !== 'clear' && sky !== 'sunny') return null;
    const ph = moonPhase(date);
    return { kind: 'moon', x, y, elev, d: 6.2, rgb: '206, 220, 255',
             k: ph.k, dir: ph.waxing ? -1 : 1 };
}

/**
 * The shape the moon wears at an illumination: 'new', 'crescent', 'gibbous'
 * or 'full'. The CSS cuts the terminator from these four.
 *
 * @param {number} k illumination 0..1
 * @returns {'new'|'crescent'|'gibbous'|'full'}
 */
export function moonShape(k) {
    if (k < 0.04) return 'new';
    if (k > 0.97) return 'full';
    return k < 0.5 ? 'crescent' : 'gibbous';
}

/* ---------- indoor effects ----------
   Weather's quiet twin: what the room is alive with. No tag names it - the
   place is born with its mood (seeded, stable per room), and the hour now
   narrows the pool it is drawn from. All five are calm by design. */

export const INDOOR_EFFECTS = ['candle', 'fireplace', 'window', 'dust', 'lamp'];

/* The weather an indoor scene sees through its window. */
const WINDOW_OF = { rain: 'rain', storm: 'storm', snow: 'snow', blizzard: 'snow', fog: 'fog' };

/* Words that say the room is buried in the earth: no glass anywhere, so no
   weather ever runs on a pane down here. Tokens, singularised, so "Caves"
   and "the Catacombs" fold onto the words. */
const BURIED_WORDS = ['cave', 'cavern', 'grotto', 'dungeon', 'cellar', 'catacomb', 'crypt', 'tunnel', 'sewer', 'mine', 'bunker', 'underground', 'undercroft', 'subway', 'barrow', 'tomb'];

/**
 * Whether a place name says the room is underground. A buried room has no
 * window: the glass effects never show there. Only ever removes an effect,
 * so a false alarm costs one pane of rain.
 *
 * @param {string} place
 * @returns {boolean}
 */
export function isBuriedPlace(place) {
    const tokens = text(place).toLowerCase().split(/[^a-z]+/).filter(Boolean);
    return tokens.some(t => BURIED_WORDS.includes(t.replace(/s$/, '')));
}

/** The weather an indoor scene sees through its window, or ''. */
export function windowWeather(weatherState, locationValue, place = '') {
    if (locationValue !== 'indoor' || isBuriedPlace(place)) return '';
    return WINDOW_OF[weatherState] || '';
}

/* The room's mood follows the hour: day pours through the window, night
   burns low. */
export const ROOM_POOLS = {
    morning: ['window', 'dust', 'lamp'],
    day: ['window', 'dust', 'lamp'],
    evening: ['lamp', 'candle', 'fireplace', 'window'],
    night: ['candle', 'fireplace', 'lamp', 'dust'],
};

/**
 * Pick from the pool the hour allows; the place's seed still decides which,
 * so a room is stable within an hour band. Cold rooms always get a hearth in
 * the pool; a rainy window replaces the plain light shaft.
 *
 * @param {number} seed the place's stable seed
 * @param {'morning'|'day'|'evening'|'night'} light
 * @param {{cold?:boolean, windowWx?:boolean}} [options]
 * @returns {string} one of INDOOR_EFFECTS
 */
export function roomEffect(seed, light, { cold = false, windowWx = false } = {}) {
    let pool = [...(ROOM_POOLS[light] || ROOM_POOLS.day)];
    if (cold && !pool.includes('fireplace')) pool.push('fireplace');
    if (windowWx) pool = pool.filter(e => e !== 'window' && e !== 'dust');
    if (!pool.length) pool = ['lamp'];
    return pool[seed % pool.length];
}

/* A stable seed from a place name - FNV-1a over a folded key. Kept local on
   purpose: backgrounds.js already leans on this file. */
function seedOf(value) {
    const raw = text(value).trim().toLowerCase().replace(/\s+/g, ' ');
    let hash = 2166136261;

    for (let i = 0; i < raw.length; i += 1) {
        hash ^= raw.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }

    return hash >>> 0;
}

/**
 * The indoor effect a scene's place is born with, or '' when not indoors.
 * The place's seed still decides which effect the room wears, but the hour
 * narrows the pool it is drawn from - and a cold room always keeps a hearth
 * in reach while a rainy window steals the plain light shaft.
 *
 * @param {object|null} scene
 * @returns {string} one of INDOOR_EFFECTS, or ''
 */
export function indoorEffect(scene) {
    if (locationTagValue(scene?.locationTag) !== 'indoor') return '';

    const place = text(scene?.placeFull) || text(scene?.place);
    return roomEffect(
        seedOf(place),
        indoorLight(scene?.hour),
        {
            cold: climateOf(scene)?.kind === 'freeze',
            windowWx: !!windowWeather(skyStateOf(scene), 'indoor', place),
        }
    );
}

/**
 * Which side of the frame the room's light lives on - seeded beside the
 * effect, so the room's whole mood stays its own.
 *
 * @param {object|null} scene
 * @returns {'left'|'right'}
 */
export function indoorSide(scene) {
    const place = text(scene?.placeFull) || text(scene?.place);
    return seedOf(`${place}\u0000side`) % 2 ? 'right' : 'left';
}

/**
 * The light a window lets in at an hour - the daycycle's one indoor echo.
 *
 * @param {number|null} hour
 * @returns {'morning'|'day'|'evening'|'night'}
 */
export function indoorLight(hour) {
    if (!Number.isFinite(hour)) return 'day';
    if (hour >= 6 && hour < 11) return 'morning';
    if (hour >= 11 && hour < 17) return 'day';
    if (hour >= 17 && hour < 20) return 'evening';
    return 'night';
}

/**
 * The whole indoor plan for a scene - what plays, on which side, under which
 * light - or null when the scene is not indoors.
 *
 * @param {object|null} scene
 * @returns {{state:string, side:'left'|'right', light:'morning'|'day'|'evening'|'night'}|null}
 */
export function indoorPlan(scene) {
    const state = indoorEffect(scene);
    if (!state) return null;

    return {
        state,
        side: indoorSide(scene),
        light: indoorLight(scene?.hour),
    };
}

/**
 * Splits a location path on `|` and keeps the deepest level for the header.
 *
 * @param {string} value e.g. 'The city | Docks | Pier 9'
 * @returns {{place:string, placeFull:string, levels:string[]}}
 */
export function splitLocation(value) {
    const raw = text(value).trim();
    const levels = raw.split('|').map(level => level.trim()).filter(Boolean);

    return {
        place: levels.length ? levels[levels.length - 1] : raw,
        placeFull: raw,
        levels,
    };
}

/**
 * The cast for a scene, without the persona.
 *
 * Drops the full persona name, and the first word of a multi-word persona, so
 * "you" never stands in the cast. Duplicates collapse case-insensitively and
 * the scene's own order is kept.
 *
 * @param {string} value comma-separated names
 * @param {string} [persona]
 * @returns {string[]}
 */
export function splitPresent(value, persona = '') {
    const names = text(value).split(',').map(name => name.trim()).filter(Boolean);
    const person = text(persona).trim();
    const blocked = new Set();

    if (person) {
        blocked.add(nameKey(person));
        const first = person.split(/\s+/)[0];
        if (first && first !== person) blocked.add(nameKey(first));
    }

    const seen = new Set();
    const present = [];

    for (const name of names) {
        const key = nameKey(name);
        if (!key || blocked.has(key) || seen.has(key)) continue;
        seen.add(key);
        present.push(name);
    }

    return present;
}

/**
 * Every name any scene tag of these messages ever carried - the chat's
 * whole cast history, first-seen order, persona excluded. The Character
 * Library's "This chat" filter reads this.
 *
 * @param {object[]} messages
 * @param {string} [persona]
 * @returns {string[]}
 */
export function seenNames(messages, persona = '') {
    const seen = new Set();
    const names = [];

    for (const message of messages || []) {
        for (const { scene } of describeScenes(message, { persona })) {
            for (const name of scene.present || []) {
                const key = nameKey(name);
                if (!key || seen.has(key)) continue;
                seen.add(key);
                names.push(name);
            }
        }
    }

    return names;
}

/**
 * Every name any scene tag ever carried, with how many turns named it -
 * the "named in 14 turns" line under the library's seen rows. Most-seen
 * first; ties keep first-seen order (the sort is stable). A name counts
 * once per turn however many tags of that turn carried it.
 *
 * @param {object[]} messages
 * @param {string} [persona]
 * @returns {{name: string, count: number}[]}
 */
export function seenNameCounts(messages, persona = '') {
    const order = [];
    const counts = new Map();

    for (const message of messages || []) {
        const seenHere = new Set();
        for (const { scene } of describeScenes(message, { persona })) {
            for (const name of scene.present || []) {
                const key = nameKey(name);
                if (!key || seenHere.has(key)) continue;
                seenHere.add(key);
                if (!counts.has(key)) {
                    counts.set(key, { name, count: 0 });
                    order.push(key);
                }
                counts.get(key).count += 1;
            }
        }
    }

    return order.map(key => counts.get(key)).sort((a, b) => b.count - a.count);
}

/** Up to two letters for a portrait plate: 'Mara Voss' becomes 'MV'. */
export function initials(name) {
    const words = text(name).trim().split(/\s+/).filter(Boolean);
    if (!words.length) return '';

    const letters = words.length === 1
        ? [Array.from(words[0])[0]]
        : [Array.from(words[0])[0], Array.from(words[words.length - 1])[0]];

    return letters.join('').toUpperCase();
}

/**
 * One stable hue per name (0-359) - the colour a placeholder plate wears,
 * so the same person keeps the same ink wherever their name shows up.
 */
export function hueOf(name) {
    let hash = 2166136261;

    for (const char of String(name)) {
        hash ^= char.codePointAt(0);
        hash = Math.imul(hash, 16777619);
    }

    return Math.abs(hash) % 360;
}

/** A scene worth showing: complete, and at least one of date, place or cast. */
export function isUsableScene(tag) {
    if (!tag || tag.name !== 'scene' || !tag.closed) return false;
    const attrs = tag.attrs || {};
    return !!(text(attrs.date).trim() || text(attrs.location).trim() || text(attrs.present).trim());
}

/** The first attribute answering one of several spellings, or ''. The
 * spellings win in the order asked - never in the tag's own attribute
 * order, so `<speech mood tone>` and `<speech tone mood>` resolve alike. */
function pickAttr(attrs, ...names) {
    const byKey = new Map();
    for (const [key, value] of Object.entries(attrs || {})) {
        if (!byKey.has(key.toLowerCase())) byKey.set(key.toLowerCase(), value);
    }
    for (const name of names) {
        const hit = byKey.get(name.toLowerCase());
        if (hit != null) return text(hit);
    }
    return '';
}

/**
 * The display fields of one scene tag.
 *
 * The clock follows a precedence chain: the tag's own `time` field first,
 * then a trailing clock inside `date` (older tags), then the day words the
 * date carries ('Early Evening'), and finally no claim at all.
 *
 * @param {object} tag
 * @param {{persona?: string}} [options]
 * @returns {{date:string, time:string, timeRaw:string, hour:number|null, place:string, placeFull:string, levels:string[], weather:string, weatherTag:string, locationTag:string, lot:string, transportMedium:string, present:string[], dateRaw:string}}
 */
export function describeScene(tag, { persona = '' } = {}) {
    const attrs = tag?.attrs || {};
    const dateRaw = text(attrs.date).trim();
    const timeRaw = pickAttr(attrs, 'time');
    const legacy = splitDate(dateRaw);

    let time = '';
    let hour = null;

    if (timeRaw.trim()) {
        const clock = parseClock(timeRaw);
        time = clock.time;
        hour = clock.hour;
    } else if (legacy.time) {
        time = legacy.time;
        hour = clockHour(legacy.time);
    } else {
        hour = hourFromWords(dateRaw);
    }

    const location = splitLocation(attrs.location);

    return {
        date: legacy.date,
        time,
        dateRaw,
        timeRaw: timeRaw.trim(),
        hour,
        place: location.place,
        placeFull: location.placeFull,
        levels: location.levels,
        weather: text(attrs.weather).trim(),
        weatherTag: weatherTagValue(pickAttr(attrs, 'weatherTag', 'weather_tag', 'weather-tag')),
        locationTag: locationTagValue(pickAttr(attrs, 'locationTag', 'location_tag', 'location-tag')),
        // LAB-FLOORPLAN: the LLM names the lot (the whole site) for indoor
        // scenes - absent for outdoor scenes and old chats.
        lot: text(pickAttr(attrs, 'lot', 'site')).trim(),
        // The journey's mode, spelled by the tag (En Route scenes only) -
        // absent for old chats; never guessed from a vehicle's name.
        transportMedium: transportMediumValue(pickAttr(attrs, 'transportMedium', 'transport_medium', 'transport-medium', 'transport')),
        present: splitPresent(attrs.present, persona),
    };
}

/**
 * The usable scenes of one message, in order, cached on identity + `mes` +
 * persona. Every complete scene is returned; nothing is collapsed.
 *
 * @param {object} message
 * @param {{persona?: string}} [options]
 * @returns {Array<{tag:object, scene:object}>}
 */
export function describeScenes(message, { persona = '' } = {}) {
    if (!message || typeof message !== 'object') return [];

    const { mes, tags } = parseMessage(message);
    const person = text(persona);
    const hit = describeCache.get(message);
    if (hit && hit.mes === mes && hit.persona === person) return hit.scenes;

    const scenes = scenesOf(tags)
        .filter(isUsableScene)
        .map(tag => ({ tag, scene: describeScene(tag, { persona: person }) }));

    describeCache.set(message, { mes, persona: person, scenes });
    return scenes;
}

/* ---------- speech ---------- */

/**
 * The labels SillyTavern's own expression system suggests - its
 * `DEFAULT_EXPRESSIONS`, the GoEmotions set. The shared vocabulary of
 * expression sprites and the speech tag's `expression` field. Suggested on
 * upload, never enforced: the true label set of a character is their
 * folder's file names.
 */
export const SUGGESTED_LABELS = [
    'admiration', 'amusement', 'anger', 'annoyance', 'approval', 'caring',
    'confusion', 'curiosity', 'desire', 'disappointment', 'disapproval',
    'disgust', 'embarrassment', 'excitement', 'fear', 'gratitude', 'grief',
    'joy', 'love', 'nervousness', 'optimism', 'pride', 'realization',
    'relief', 'remorse', 'sadness', 'surprise', 'neutral',
];

const SUGGESTED_SET = new Set(SUGGESTED_LABELS);

/** Whether a value reads as one of the 28 sprite labels (case-folded). */
export function isExpressionLabel(value) {
    const clean = String(value ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
    return !!clean && SUGGESTED_SET.has(clean);
}

/**
 * Which immersive band side each speaker of one reply stands on: the first
 * speaker left, the second right, a third back left - and a character keeps
 * their side for the whole reply. Keys are folded names.
 */
export function assignBandSides(names) {
    const sides = new Map();
    let at = 0;
    for (const name of names || []) {
        const key = String(name ?? '').trim().toLowerCase();
        if (!key || sides.has(key)) continue;
        sides.set(key, at % 2 ? 'is-r' : '');
        at += 1;
    }
    return sides;
}

/* One matched outer quote pair, whatever the keyboard: straight, curly,
   single or double. */
const QUOTE_PAIRS = [['"', '"'], ["'", "'"], ['\u201c', '\u201d'], ['\u2018', '\u2019']];

/** Lifts one matched outer quote pair off a spoken line; inner quotes stay. */
function unquote(line) {
    const clean = text(line).trim();

    for (const [open, close] of QUOTE_PAIRS) {
        if (clean.length >= 2 && clean.startsWith(open) && clean.endsWith(close)) {
            return clean.slice(open.length, clean.length - close.length).trim();
        }
    }

    return clean;
}

/**
 * The display fields of one speech tag: who speaks, how, in what
 * expression, and what.
 *
 * `body` is the line as authored - quote marks included, because plain prose
 * (the bubbles off, or the log) must show it exactly as the format asks the
 * model to write it. `words` lifts one matched outer quote pair: the bubble
 * itself is the quoting.
 *
 * `tone` is free-text delivery ("low, certain") - display only, it never
 * picks a sprite. `expression` is the sprite vocabulary, one of the 28
 * labels, and what the narration's faces follow. The two fields are
 * separate: `emotion` is an accepted spelling of `expression`, and `mood`
 * is the legacy bridge - a label there reads as the expression (tags
 * written before the rename keep their data), anything else stays a tone
 * fallback (very old tags used `mood` as delivery). `expression` wins.
 *
 * @param {object} tag
 * @returns {{character:string, tone:string, expression:string, body:string, words:string}|null}
 */
export function describeSpeech(tag) {
    if (!tag || tag.name !== 'speech' || !tag.closed) return null;

    const attrs = tag.attrs || {};
    const body = text(tag.body).trim();

    let expression = pickAttr(attrs, 'expression', 'emotion').trim();
    let tone = pickAttr(attrs, 'tone').trim();
    const mood = pickAttr(attrs, 'mood').trim();

    if (mood) {
        if (isExpressionLabel(mood)) {
            if (!expression) expression = mood;
        } else if (!tone) {
            tone = mood;
        }
    }

    return {
        character: pickAttr(attrs, 'character', 'speaker', 'name').trim(),
        tone,
        expression,
        body,
        words: unquote(body),
    };
}

/**
 * Every complete speech tag of one message, in order, with its display
 * fields. Cached on identity + `mes`, like the scenes.
 *
 * @param {object} message
 * @returns {Array<{character:string, tone:string, expression:string, body:string, words:string}>}
 */
export function describeSpeeches(message) {
    if (!message || typeof message !== 'object') return [];

    const { mes, tags } = parseMessage(message);
    const hit = speechCache.get(message);
    if (hit && hit.mes === mes) return hit.speeches;

    const speeches = speechesOf(tags)
        .map(describeSpeech)
        .filter(Boolean);

    speechCache.set(message, { mes, speeches });
    return speeches;
}

/**
 * The scene that governs a turn: the last usable scene in the shown message,
 * or the most recent earlier one when the shown message has none.
 *
 * @param {object[]} messages SillyTavern's chat array
 * @param {number} at the shown message's index
 * @param {{persona?: string}} [options]
 * @returns {{tag:object, index:number, scene:object}|null}
 */
export function resolveScene(messages, at, { persona = '' } = {}) {
    const list = Array.isArray(messages) ? messages : [];
    if (!list.length) return null;

    let index = Number.isInteger(at) ? at : list.length - 1;
    if (index >= list.length) index = list.length - 1;

    for (let i = index; i >= 0; i -= 1) {
        const scenes = describeScenes(list[i], { persona });
        if (!scenes.length) continue;

        const last = scenes[scenes.length - 1];
        return { tag: last.tag, index: i, scene: last.scene };
    }

    return null;
}

/** The older name for `resolveScene`. */
export const sceneAt = resolveScene;
