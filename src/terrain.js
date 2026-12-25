/* Terrain - the map's land, drawn by code.
 *
 * The map's terrain is a shader under the chart: the landmasses are the
 * territory blobs themselves (the same name-seeded outlines the SVG draws),
 * and everything the shader needs to know about the STORY is one small
 * record per chat. This module is the quiet half of that: it derives the
 * record entirely by code - no calls, no requests, no picture files - and
 * answers the pure questions the renderer asks (what the sky is doing at
 * this hour and where the story has earned the fog to part).
 *
 * The GL half (shader sources in terrainshaders.js, the controller below)
 * consumes exactly what is defined here and adds nothing to it.
 *
 * The record - `chatMetadata.meziverse.terrain` - is deliberately plain
 * JSON the user can open and edit:
 *
 *   { seed: 3,
 *     sea: '#143a45', shallow: '#2b7b82', town: '#b9b2a4',
 *     regions: { 'maras rest': { rugged: .4, forest: .5, water: .3,
 *                                colors: ['#8c9b62', '#456b3b', '#8d8779'] } } }
 *
 * A record is DERIVED, never stored twice: the palette comes from the
 * region's own background pictures (the watcher already painted what the
 * world looks like), the ratios from the words those pictures were painted
 * from, the temperature from the story's weathers. Same chat, same record -
 * only Reseed changes the noise behind it.
 */

import { hashFold, trailWalks, walkSegments } from './mapdata.js';
import { dioramaRegionRadii } from './mapstage.js';
import { TERRAIN_FS, TERRAIN_VS } from './terrainshaders.js';

const PERF_DEBUG = typeof location !== 'undefined' && new URLSearchParams(location.search).has('mzmapperf');
const perfNow = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
const perfLog = (label, ms, extra = '') => {
    if (!PERF_DEBUG) return;
    const tail = extra ? ` ${extra}` : '';
    console.debug(`[Meziverse map][perf] ${label}: ${ms.toFixed(1)}ms${tail}`);
};

/* ---------- numbers ---------- */

const clamp = (value, lo, hi) => Math.min(hi, Math.max(lo, value));
const r2 = value => Math.round(value * 100) / 100;

/* ---------- colour helpers (pure; the sampler that feeds us lives in the
   renderer, where there is a canvas to sample) ---------- */

function toRgb(sample) {
    if (Array.isArray(sample)) return sample;
    const text = String(sample || '').trim();
    const hex = /^#?([0-9a-f]{6})$/i.exec(text);
    if (!hex) return null;
    const n = parseInt(hex[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex(rgb) {
    return '#' + rgb.map(v => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
}

function rgbToHsl([r, g, b]) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    const d = max - min;
    if (!d) return [0, 0, l];
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h;
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    else if (max === g) h = ((b - r) / d + 2) / 6;
    else h = ((r - g) / d + 4) / 6;
    return [h * 360, s, l];
}

function hslToRgb([h, s, l]) {
    h = ((h % 360) + 360) % 360 / 360;
    if (!s) return [l * 255, l * 255, l * 255];
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const at = t => {
        t = ((t % 1) + 1) % 1;
        if (t < 1 / 6) return p + (q - p) * 6 * t;
        if (t < 1 / 2) return q;
        if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
        return p;
    };
    return [at(h + 1 / 3) * 255, at(h) * 255, at(h - 1 / 3) * 255];
}

/* Angle mixing takes the short way round - warmth must never drag a colour
   the long way through the wheel. */
function mixHue(hue, target, amount) {
    let d = ((target - hue + 540) % 360) - 180;
    return (hue + d * amount + 360) % 360;
}

/* A palette warms toward desert sun and cools toward snow light - the same
   land seen under the story's own climate. */
function warmHex(hex, temp) {
    if (!temp) return hex;
    const [h, s, l] = rgbToHsl(toRgb(hex));
    const target = temp > 0 ? 38 : 214;
    const shifted = mixHue(h, target, Math.abs(temp) * 0.22);
    return toHex(hslToRgb([shifted, clamp(s + Math.abs(temp) * 0.05, 0, 1), clamp(l + temp * 0.035, 0, 1)]));
}

/* ---------- the record: ratios from words ---------- */

/* What the watcher's pictures were painted from. The words are stems with a
   soft tail (trees, wooded, rocky) and are always matched at word starts -
   "important" never counts as a port. */
const LOOK_WORDS = {
    forest: ['forest', 'tree', 'wood', 'jungle', 'cedar', 'pine', 'grove', 'canopy', 'moss', 'fern', 'leaf', 'meadow', 'thicket'],
    water: ['river', 'lake', 'sea', 'ocean', 'coast', 'harbour', 'harbor', 'port', 'pier', 'rain', 'swamp', 'marsh', 'bay', 'beach', 'island', 'canal', 'water', 'stream', 'pond'],
    rugged: ['mountain', 'cliff', 'rock', 'boulder', 'glacier', 'canyon', 'desert', 'dune', 'peak', 'ridge', 'crag', 'cave', 'volcano', 'stone', 'quarry', 'ravine'],
    urban: ['city', 'street', 'station', 'tower', 'building', 'shop', 'market', 'subway', 'rail', 'road', 'avenue', 'plaza', 'office', 'apartment', 'warehouse', 'factory'],
};

const WORD_RE = {};
for (const [key, words] of Object.entries(LOOK_WORDS)) {
    WORD_RE[key] = new RegExp(words.map(word => `\\b${word}(?:s|es|ed|ing|y)?\\b`).join('|'), 'g');
}

const saturate = hits => hits / (hits + 2);

/**
 * How rugged, wooded and wet a place looks, read off the words its pictures
 * were painted from. Urban words are a counterweight: a city district is
 * not a forest however green its parks.
 *
 * With nothing to read, the region's own name seeds plausible defaults -
 * deterministic, so the record never wobbles between loads.
 *
 * @param {string[]} texts bg prompts and place names
 * @param {string} fold the region's folded key (the seed when silent)
 * @returns {{rugged:number, forest:number, water:number}} ratios in 0..1
 */
export function ratiosFromText(texts, fold) {
    const body = (texts || []).join(' \n ').toLowerCase();
    let total = 0;
    const hits = {};
    for (const [key, re] of Object.entries(WORD_RE)) {
        re.lastIndex = 0;
        const found = body.match(re);
        hits[key] = found ? found.length : 0;
        total += hits[key];
    }
    if (!total) {
        const h = hashFold(fold);
        return {
            rugged: r2(0.2 + (h % 100) / 250),
            forest: r2(0.15 + ((h >> 7) % 100) / 200),
            water: r2(0.1 + ((h >> 14) % 100) / 300),
        };
    }
    const fs = saturate(hits.forest);
    const ws = saturate(hits.water);
    const rs = saturate(hits.rugged);
    const us = saturate(hits.urban);
    return {
        rugged: r2(clamp(0.3 + 0.55 * rs - 0.1 * us, 0, 1)),
        forest: r2(clamp(0.3 + 0.55 * fs - 0.25 * us, 0, 1)),
        water: r2(clamp(0.22 + 0.5 * ws - 0.1 * us, 0, 1)),
    };
}

/* ---------- the record: palette from pictures ---------- */

/**
 * Three colours for one region - land, forest, highland - chosen from the
 * pixels of the region's own background pictures. The land is the middle
 * light, the forest the darkest saturated thing in frame, the highland the
 * brightest. No pictures (or no colour in them) falls back to a seeded
 * triple that keeps each region its own character.
 *
 * @param {Array<number[]|string>} samples [r,g,b] 0..255 or #rrggbb
 * @param {string} fold the region's folded key (the seed when empty)
 * @returns {string[]} three #rrggbb colours
 */
export function paletteFromSamples(samples, fold) {
    const rgbs = (samples || []).map(toRgb).filter(Boolean);
    if (rgbs.length < 3) {
        const h = hashFold(fold);
        const hue = h % 360;
        return [
            toHex(hslToRgb([hue, 0.26, 0.42])),
            toHex(hslToRgb([(hue + 30) % 360, 0.34, 0.28])),
            toHex(hslToRgb([(hue + 355) % 360, 0.18, 0.62])),
        ];
    }
    const hsl = rgbs.map(rgb => ({ rgb, hsl: rgbToHsl(rgb) }));
    const byLight = hsl.slice().sort((a, b) => a.hsl[2] - b.hsl[2] || a.hsl[0] - b.hsl[0]);
    const land = byLight[Math.floor(byLight.length / 2)].rgb;
    const landL = rgbToHsl(land)[2];
    const darker = byLight.filter(entry => entry.hsl[2] < landL);
    const forestEntry = darker.slice().sort((a, b) => b.hsl[1] - a.hsl[1])[0];
    const highEntry = byLight[byLight.length - 1];
    const forest = forestEntry
        ? forestEntry.rgb
        : hslToRgb([rgbToHsl(land)[0], clamp(rgbToHsl(land)[1] + 0.1, 0, 1), clamp(landL - 0.18, 0, 1)]);
    const high = hslToRgb([rgbToHsl(highEntry.rgb)[0], highEntry.hsl[1], clamp(highEntry.hsl[2] + 0.12, 0, 1)]);
    return [toHex(land), toHex(forest), toHex(high)];
}

/* ---------- the record: climate from the story's weather ---------- */

/* Word starts only, tails open: "thunderstorm", "snowing" and "desert heat"
   all read - a weather string is short and compound by nature. */
const COLD = /\b(snow|blizzard|ice|icy|frost|freez|cold|winter|sleet|hail)/;
const HOT = /\b(hot|heat|scorch|desert|sand|summer|warm|tropic)/;

/**
 * How warm the story's world reads, -1 (snow and ice) to +1 (desert heat),
 * from the weathers the scene tags have carried. 0 when the story has said
 * nothing about temperature - the palette then keeps its own voice.
 *
 * @param {Array<{weather:string}>} observations
 * @returns {number} -1..1
 */
export function climateTemp(observations) {
    let sum = 0;
    let count = 0;
    for (const entry of observations || []) {
        const text = String(entry.weather || '').toLowerCase();
        if (!text) continue;
        if (COLD.test(text)) { sum -= 1; count += 1; }
        if (HOT.test(text)) { sum += 1; count += 1; }
    }
    return count ? r2(clamp(sum / count, -1, 1)) : 0;
}

/* ---------- the record: derivation ---------- */

const SEA_BASE = '#143a45';
const SHALLOW_BASE = '#2b7b82';
const TOWN_BASE = '#b9b2a4';

/**
 * The whole terrain record for one chat, derived by code. Every input is
 * something the extension already holds: the regions from the atlas, the
 * pictures from the watcher's store, the words those pictures were painted
 * from, the weathers from the scene tags.
 *
 * @param {object} spec
 * @param {Array<{fold:string, name:string}>} spec.regions the world's top-level places
 * @param {Record<string, Array>} [spec.samplesByRegion] pixels per region fold
 * @param {Record<string, string[]>} [spec.textsByRegion] bg prompts / names per region fold
 * @param {Array<{weather:string}>} [spec.observations] for the climate hint
 * @param {number} [spec.seed] noise seed; Reseed bumps it
 * @returns {object} the record (see the module doc)
 */
export function deriveTerrainRecord({ regions = [], samplesByRegion = {}, textsByRegion = {}, observations = [], seed = 0 } = {}) {
    const temp = climateTemp(observations);
    const out = {
        seed: seed >>> 0,
        // the water keeps its own teal: a warm shift here made every lake
        // read as amber-rimmed blue glass (the mockup's water never warmed)
        sea: SEA_BASE,
        shallow: SHALLOW_BASE,
        town: warmHex(TOWN_BASE, temp),
        regions: {},
    };
    for (const region of regions) {
        const colors = paletteFromSamples(samplesByRegion[region.fold] || [], region.fold)
            .map(hex => warmHex(hex, temp));
        out.regions[region.fold] = {
            ...ratiosFromText(textsByRegion[region.fold] || [], region.fold),
            colors,
        };
    }
    return out;
}

const HEX6 = /^#[0-9a-f]{6}$/i;

/**
 * Check a hand-edited record before the map believes it. Forgiving where it
 * can be (missing ratios fall back to derivation defaults) and strict where
 * it must be (colors are colors).
 *
 * @param {string|object} input JSON text or a parsed object
 * @returns {{ok:true, record:object}|{ok:false, error:string}}
 */
export function validateTerrainRecord(input) {
    let record = input;
    if (typeof input === 'string') {
        try {
            record = JSON.parse(input);
        } catch {
            return { ok: false, error: 'not valid JSON' };
        }
    }
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
        return { ok: false, error: 'needs to be an object' };
    }
    if (!record.regions || typeof record.regions !== 'object' || Array.isArray(record.regions)) {
        return { ok: false, error: 'needs a "regions" object' };
    }
    for (const key of ['sea', 'shallow', 'town']) {
        if (record[key] !== undefined && !HEX6.test(record[key])) {
            return { ok: false, error: `"${key}" must be a #rrggbb colour` };
        }
    }
    for (const [fold, region] of Object.entries(record.regions)) {
        if (!region || typeof region !== 'object') {
            return { ok: false, error: `region "${fold}" must be an object` };
        }
        if (!Array.isArray(region.colors) || region.colors.length !== 3 || region.colors.some(c => !HEX6.test(c))) {
            return { ok: false, error: `region "${fold}" needs three #rrggbb colours` };
        }
        for (const ratio of ['rugged', 'forest', 'water']) {
            if (region[ratio] !== undefined && !(Number.isFinite(region[ratio]) && region[ratio] >= 0 && region[ratio] <= 1)) {
                return { ok: false, error: `region "${fold}" ${ratio} must be a number in 0..1` };
            }
        }
    }
    return { ok: true, record };
}

/* ---------- the sky: hour to light ---------- */

/* Keyframes of one day: tint (screen-space multiplier), sun elevation in
   degrees, how warm the light reads and how far night has fallen. The
   renderer lerps between them, so 6am is a slow dawn and not a switch. */
const SKY_KEYS = [
    { h: 0, tint: [0.50, 0.58, 0.82], elev: -18, warm: 0.05, night: 1 },
    { h: 5, tint: [0.60, 0.63, 0.82], elev: -4, warm: 0.25, night: 0.72 },
    { h: 7, tint: [1.04, 0.88, 0.78], elev: 14, warm: 0.9, night: 0.15 },
    { h: 12, tint: [1, 1, 1], elev: 62, warm: 0.15, night: 0 },
    { h: 17, tint: [1, 0.97, 0.9], elev: 26, warm: 0.35, night: 0 },
    { h: 19, tint: [1.02, 0.82, 0.72], elev: 7, warm: 1, night: 0.2 },
    { h: 21, tint: [0.72, 0.7, 0.88], elev: -9, warm: 0.35, night: 0.7 },
    { h: 24, tint: [0.50, 0.58, 0.82], elev: -18, warm: 0.05, night: 1 },
];

/**
 * What the light is doing at an hour of the story: the tint over the land,
 * the sun's elevation for the hillshade, how warm and how deep the night.
 * Unknown hours read as plain day - a map that cannot tell the time still
 * shows the land.
 *
 * @param {number|null} hour 0..23 (null = unknown)
 * @returns {{tint:number[], sun:number[], warm:number, night:number}} sun is [x,y,z]
 */
export function skyFor(hour) {
    const h = Number.isFinite(hour) ? ((hour % 24) + 24) % 24 : 12;
    let a = SKY_KEYS[0];
    let b = SKY_KEYS[SKY_KEYS.length - 1];
    for (let i = 0; i < SKY_KEYS.length - 1; i += 1) {
        if (h >= SKY_KEYS[i].h && h <= SKY_KEYS[i + 1].h) {
            a = SKY_KEYS[i];
            b = SKY_KEYS[i + 1];
            break;
        }
    }
    const span = b.h - a.h || 1;
    const t = clamp((h - a.h) / span, 0, 1);
    const mix = (x, y) => x + (y - x) * t;
    const tint = [0, 1, 2].map(i => r2(mix(a.tint[i], b.tint[i])));
    const elev = mix(a.elev, b.elev);
    const warm = r2(mix(a.warm, b.warm));
    const night = r2(mix(a.night, b.night));
    // the sun walks east to west across the day; elevation decides its height
    const az = Math.PI * (h / 12 - 1);
    const el = elev * Math.PI / 180;
    const sun = [r2(Math.cos(el) * Math.cos(az)), r2(Math.cos(el) * -Math.sin(az)), r2(Math.sin(el))];
    return { tint, sun, warm, night };
}


/* ---------- the towns: where the story stood ---------- */

/**
 * The town field's sources: the place pins the story discovered through
 * narration. Each narrated pin gets a fixed, local paved glow (constant by
 * level/type - never by visit count, never by a territory's blob radius) so
 * the terrain shows through and no whole land is washed beige. "Discovered"
 * is uniform: a stood-in place and a passed-through place both count.
 * Fog clearing stays separate (200 now / 160 stopped / 112 passed).
 *
 * @param {object} layout `layoutAtlas` output (items with ax/ay/r/pin)
 * @param {object} atlas `buildAtlas` output (nodes carry stops/level/kind)
 * @param {object} derived `deriveLegs` output (nowId)
 * @returns {{pins:Array<{ax:number,ay:number,size:number,r:number}>,
 *            ters:Array<{ax:number,ay:number,r:number,w:number}>,
 *            land:Array<{ax:number,ay:number,r:number}>}}
 */
export function townSources(layout, atlas, derived) {
    const items = (layout && layout.items) || {};
    const nodes = (atlas && atlas.nodes) || {};
    const pins = [];
    const land = [];
    for (const item of Object.values(items)) {
        const id = item.n && item.n.id;
        const node = nodes[id];
        if (!node || node.kind === 'mobile' || node.kind === 'transient') continue;
        // The places-hull: every leaf and lot must sit on land, so the land
        // expands to contain them - a place is never in the sea, and more
        // places just grow the land (uncapped). Wide enough to reach past the
        // flattened town core, so the expanded land shows real terrain.
        if (item.pin) land.push({ ax: item.ax, ay: item.ay, r: Math.max(item.r || 17, 62) });
        else if (item.lot || item.wing) land.push({ ax: item.ax, ay: item.ay, r: (item.r || 40) + 42 });
        if (!item.pin) continue;
        const now = derived && derived.nowId === id;
        const stops = node.stops || 0;
        const level = Number.isFinite(node.level) ? node.level : 3;
        pins.push({
            ax: item.ax,
            ay: item.ay,
            // discovered through narration = paved, uniform (stood or passed through);
            // fixed by type, never by visit count and never a territory blob
            size: level <= 1 ? 130 : level === 2 ? 100 : 75,
            r: now ? 200 : stops ? 160 : 112,
        });
    }
    // No territory (ters) wash: towns paint at discovered places only, never a whole blob.
    return { pins, ters: [], land };
}

/**
 * The road's walks: the same-region legs the story walked, each as points
 * along the very curve the SVG's dotted trail draws - so the lit road lies
 * on the trail to the pixel. The renderer budgets segments per frame; the
 * curves let it sample finer up close and coarser at fit.
 *
 * @param {object} layout `layoutAtlas` output (items with ax/ay)
 * @param {object} atlas `buildAtlas` output (nodes carry parentId)
 * @param {object} derived `deriveLegs` output (legs)
 * @param {Array<object>} [walks] `trailWalks` output (derived here when omitted)
 * @returns {Array<Array<[number, number]>>} one point list per road
 */
export function roadCurves(layout, atlas, derived, walks = null) {
    const items = (layout && layout.items) || {};
    /* resolve exactly like the SVG's pointFor: the layout's anchor (pins and
       hubs first) - never a raw blob centre, or the road runs beside the
       trail instead of under it */
    const pointFor = id => (layout && layout.anchor ? layout.anchor(id) : items[id]) || null;
    const trail = walks || trailWalks((derived && derived.legs) || [], pointFor);
    const curves = [];
    for (const step of trail) {
        const { leg } = step;
        /* land journeys only: the rides keep their dotted trail (and in Flat
           mode there are no paths at all - every leg stays dotted there) */
        if (leg.vehicle || leg.mode) continue;
        curves.push(walkSegments(step.pts));
    }
    return curves;
}

/* ---------- fog of war: what the story has earned ----------
 * The fog is analytic now - the light shader's pin loop breathes the
 * clearings. What remains here is the towns' source selection. */

/* ---------- the renderer ----------
 *
 * One fullscreen triangle. The bake pass evaluates the world height, towns,
 * road distance and region id once per texel into a float texture; the light
 * pass reads those fields every frame and shades the land. A device without
 * float render targets falls back to the live-field shader. The terrain IS
 * the map's own layout seen as land: the territory blobs become the
 * landmasses (regionField reproduces the exact seeded outlines the SVG draws),
 * the journey legs become roads and clearings in the fog. Everything the
 * story knows about itself is analytic: towns (townField), roads (roadDist)
 * and fog clearings (the light pass pin loop).
 *
 * Adapted from the mockup's shader (MapPlanA) and Abyssal Garden's look
 * techniques - caustics, hillshading, the adaptive pixel budget. Ink is
 * the v1 look; more looks are branches on this same ground.
 */

export const TERRAIN_QUALITY = [
    { name: 'Low', res: 0.6, oct: 4, px: 0.45e6 },
    { name: 'Medium', res: 0.85, oct: 6, px: 0.9e6 },
    { name: 'High', res: 1, oct: 8, px: 4e6 },
];

/* Same little generator mapdata seeds its packing with - two modules, one
   deterministic world. */
const randomFrom = seed => {
    let s = seed >>> 0 || 1;
    return () => {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        return s / 4294967296;
    };
};

const hexToRgb = hex => {
    const n = parseInt(String(hex || '').replace('#', ''), 16) || 0;
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

const rgbToHex = values => `#${values.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;

/**
 * A light tint of one region's own ground: the shader's dark green land the
 * region colour tints, lifted to the sage the map reads as. To go back to
 * the designer's jade (plus a theme hint), return '#77c2aa' here and from
 * mapInk: two lines.
 *
 * @param {object} record the terrain record
 * @param {string} fold the region's fold
 * @returns {string} a light tint hex
 */
export function inkTint(record, fold) {
    const colors = record && record.regions && record.regions[fold] && record.regions[fold].colors;
    const [r, g, b] = hexToRgb((colors && colors[0]) || '#8c9b62').map(v => v * 255);
    // the land the shader actually paints: a dark green, tinted by the region
    const mix = [28 * 0.7 + r * 0.3, 48 * 0.7 + g * 0.3, 45 * 0.7 + b * 0.3];
    return rgbToHex(mix.map(v => v * 1.8 + 42));
}

/**
 * The map's structural ink: one tint over the whole chart (the trail, the
 * shader's lines), the same sage averaged over the land's colours.
 *
 * @param {object} record the terrain record
 * @returns {string} a hex colour
 */
export function mapInk(record) {
    const bases = Object.values((record && record.regions) || {})
        .map(region => (region.colors || [])[0])
        .filter(Boolean);
    const list = bases.length ? bases : ['#8c9b62'];
    const avg = [0, 1, 2].map(i => list.reduce((sum, hex) => sum + hexToRgb(hex)[i] * 255, 0) / list.length);
    const mix = [28 * 0.7 + avg[0] * 0.3, 48 * 0.7 + avg[1] * 0.3, 45 * 0.7 + avg[2] * 0.3];
    return rgbToHex(mix.map(v => v * 1.8 + 42));
}

/* ---------- the GL controller ---------- */

const MAX_PIN = 48;
const MAX_TER = 20;
const MAX_LAND = 48;
const MAX_LEG = 64;

/**
 * The terrain renderer: one per map window, thrown away on context loss and
 * quietly rebuilt. Everything it draws is decoration - the map above it keeps
 * every click and never learns it exists.
 *
 * Single live pass: the shader evaluates height, towns, lakes, roads, weather
 * and sky per fragment for the frame's camera. No bake targets, no float
 * textures, no async compile pipeline.
 *
 * @param {HTMLCanvasElement} canvas where the land goes
 * @param {{quality?:number}} [opts] initial quality tier index
 */
export function createTerrain(canvas, { quality = 2 } = {}) {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: true, premultipliedAlpha: false, powerPreference: 'high-performance' });
    if (!gl) return null;

    const compile = (type, source) => {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
        return shader;
    };

    let prog = null;
    const U = {};
    try {
        prog = gl.createProgram();
        const vs = compile(gl.VERTEX_SHADER, TERRAIN_VS);
        const fs = compile(gl.FRAGMENT_SHADER, TERRAIN_FS);
        gl.attachShader(prog, vs);
        gl.attachShader(prog, fs);
        gl.linkProgram(prog);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
        gl.detachShader(prog, vs);
        gl.detachShader(prog, fs);
        gl.deleteShader(vs);
        gl.deleteShader(fs);
    } catch (error) {
        console.error('[Meziverse] terrain shader:', error);
        return null;
    }
    gl.useProgram(prog);

    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const aLoc = gl.getAttribLocation(prog, 'a');
    const uniformCount = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < uniformCount; i += 1) {
        const info = gl.getActiveUniform(prog, i);
        if (info) U[info.name.replace(/\[0\]$/, '')] = gl.getUniformLocation(prog, info.name);
    }

    /* scene state, set by updateScene and then read frame after frame */
    let scene = null;
    let disposed = false;
    const pinBuf = new Float32Array(MAX_PIN * 4);
    const terBuf = new Float32Array(MAX_TER * 4);
    const landBuf = new Float32Array(MAX_LAND * 4);
    const legBuf = new Float32Array(MAX_LEG * 4);
    let qIndex = clamp(Number.isFinite(quality) ? quality : 2, 0, TERRAIN_QUALITY.length - 1);

    /* Session-only quality guard: a GPU timer (when the driver exposes one)
       watches what frames really cost. After warm-up, three genuinely slow
       frames in a row step the tier down for this session only - it is never
       written to settings, so the quality the user chose returns next open. */
    const timerExt = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    const timerQuery = timerExt ? gl.createQuery() : null;
    let timerOut = false;
    let slowStreak = 0;
    let warm = 4;

    function setSceneUniforms() {
        if (!scene) return;
        gl.uniform4fv(U.uReg, scene.reg);
        gl.uniform4fv(U.uRegB, scene.regB);
        gl.uniform4fv(U.uRegP, scene.regP);
        gl.uniform3fv(U.uRC, scene.rc);
        gl.uniform1i(U.uNR, scene.nRegions);
        gl.uniform3fv(U.uSea, scene.sea);
        gl.uniform3fv(U.uShallow, scene.shallow);
        gl.uniform3fv(U.uTownC, scene.town);
        gl.uniform2f(U.uSeedV, scene.seed[0], scene.seed[1]);
        gl.uniform1f(U.uRelief, 1.6);
        gl.uniform1f(U.uWater, 2.0);
        gl.uniform1f(U.uForest, 1.6);
        gl.uniform1f(U.uTowns, 1.4);
    }

    function fillSceneBuffers(Uu, rect, caps) {
        const x0 = rect.x0;
        const x1 = rect.x1;
        const y0 = rect.y0;
        const y1 = rect.y1;
        let np = 0;
        for (const pin of scene.pins) {
            if (np >= caps.pin) break;
            if (pin.ax < x0 || pin.ax > x1 || pin.ay < y0 || pin.ay > y1) continue;
            pinBuf.set([pin.ax, pin.ay, pin.size, pin.r], np * 4);
            np += 1;
        }
        let nt = 0;
        for (const ter of scene.ters) {
            if (nt >= caps.ter) break;
            if (ter.ax + ter.r < x0 || ter.ax - ter.r > x1 || ter.ay + ter.r < y0 || ter.ay - ter.r > y1) continue;
            terBuf.set([ter.ax, ter.ay, ter.r, ter.w], nt * 4);
            nt += 1;
        }
        let nlh = 0;
        for (const lh of scene.land) {
            if (nlh >= caps.land) break;
            if (lh.ax + lh.r < x0 || lh.ax - lh.r > x1 || lh.ay + lh.r < y0 || lh.ay - lh.r > y1) continue;
            landBuf.set([lh.ax, lh.ay, lh.r, 1], nlh * 4);
            nlh += 1;
        }
        const visible = scene.legs.filter(pts => pts.some(([qx, qy]) => qx > x0 && qx < x1 && qy > y0 && qy < y1));
        const per = Math.max(1, Math.floor(caps.leg / Math.max(1, visible.length)));
        let nl = 0;
        for (const pts of visible) {
            const emit = (a, b) => {
                if (nl >= caps.leg) return;
                legBuf.set([a[0], a[1], b[0], b[1]], nl * 4);
                nl += 1;
            };
            const n = pts.length - 1;
            if (n <= 0) continue;
            const stride = Math.max(1, Math.ceil(n / per));
            let prev = 0;
            for (let i = stride; i < n; i += stride) {
                emit(pts[prev], pts[i]);
                prev = i;
            }
            emit(pts[prev], pts[n]);
        }
        gl.uniform4fv(Uu.uPin, pinBuf);
        gl.uniform1i(Uu.uNP, np);
        gl.uniform4fv(Uu.uTer, terBuf);
        gl.uniform1i(Uu.uNT, nt);
        gl.uniform4fv(Uu.uLand, landBuf);
        gl.uniform1i(Uu.uNLand, nlh);
        gl.uniform4fv(Uu.uLeg, legBuf);
        gl.uniform1i(Uu.uNL, nl);
    }

    function buildScene(input) {
        const { layout, atlas, derived = null, walks = null, record = null, mode = '', extent = 0 } = input || {};
        const roots = ((layout && layout.roots) || []).slice(0, 24);
        const reg = new Float32Array(24 * 4);
        const regB = new Float32Array(24 * 4);
        const regP = new Float32Array(24 * 4);
        const rc = new Float32Array(24 * 9);
        const dioramaMode = mode === 'diorama';
        const dioramaRadii = dioramaMode ? dioramaRegionRadii(roots, record, extent) : null;
        roots.forEach((root, i) => {
            const fold = root.n.fold;
            const region = (record && record.regions && record.regions[fold])
                || { ...ratiosFromText([], fold), colors: paletteFromSamples([], fold) };
            const rand = randomFrom(hashFold(fold));
            const radius = dioramaRadii ? (dioramaRadii[i]?.radius ?? root.r) : root.r;
            reg.set([root.ax, root.ay, radius, 0], i * 4);
            regB.set([rand() * 6, rand() * 6, rand() * 6, 0.32], i * 4);
            regP.set([region.rugged, region.forest, region.water, 0], i * 4);
            (region.colors || []).slice(0, 3).forEach((color, k) => rc.set(hexToRgb(color), i * 9 + k * 3));
        });
        const towns = townSources(layout, atlas, derived);
        const rec = record || {};
        return {
            reg,
            regB,
            regP,
            rc,
            nRegions: roots.length,
            pins: towns.pins,
            ters: towns.ters,
            land: towns.land,
            legs: roadCurves(layout, atlas, derived, walks),
            sea: hexToRgb(rec.sea || '#143a45'),
            shallow: hexToRgb(rec.shallow || '#2b7b82'),
            town: hexToRgb(rec.town || '#b9b2a4'),
            seed: [(rec.seed || 0) * 91.7 + 3.1, (rec.seed || 0) * 53.3 + 8.9],
        };
    }

    /**
     * A new story (or record): rebuild the uniform arrays and upload the
     * scene uniforms. Rare - only when the atlas/layout/record changes.
     */
    const updateScene = (input) => {
        if (disposed) return;
        scene = buildScene(input);
        if (!scene) return;
        gl.useProgram(prog);
        setSceneUniforms();
        warm = 4;
        slowStreak = 0;
    };

    /**
     * One frame. Static unless the caller hands time in - the land only
     * moves when the story's sky says so.
     */
    const draw = ({
        width, height, dpr = 1, tx = 0, ty = 0, s = 1, interact = false,
        time = 0, sky = null, fog = false, acc = '#77c2aa', iso = null, weather = null,
    }) => {
        if (disposed || !scene) return false;
        const q = TERRAIN_QUALITY[qIndex];
        /* full resolution at rest; while the hand is moving the land draws
           at 0.6 so pans and zooms stay fluid, and the caller's idle timer
           repaints the settled frame sharp */
        let k = dpr * (interact ? 0.6 : q.res);
        if (width * height * k * k > q.px) k = Math.sqrt(q.px / Math.max(1, width * height));
        const w = Math.max(2, Math.round(width * k));
        const h = Math.max(2, Math.round(height * k));
        if (canvas.width !== w || canvas.height !== h) {
            canvas.width = w;
            canvas.height = h;
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, w, h);
        gl.useProgram(prog);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        if (aLoc >= 0) {
            gl.enableVertexAttribArray(aLoc);
            gl.vertexAttribPointer(aLoc, 2, gl.FLOAT, false, 0, 0);
        }

        const skyNow = sky || { tint: [1, 1, 1], sun: [0, 0, 1], night: 0 };
        const isIso = !!(iso && iso.cam);
        const sx = Math.max(0.01, s);
        const zoom = isIso ? Math.max(0.01, Number(iso.cam.s) || 0.01) : sx;
        gl.uniform2f(U.uRes, w, h);
        gl.uniform1f(U.uTime, time);
        gl.uniform1f(U.uOct, Math.min(q.oct, Math.max(3, Math.round(3 + Math.log2(Math.max(0.5, zoom)) * 1.5 + (q.oct - 4) / 2))));
        gl.uniform1f(U.uFog, fog ? 1 : 0);
        gl.uniform1f(U.uNight, skyNow.night || 0);
        gl.uniform3fv(U.uTint, skyNow.tint);
        gl.uniform3fv(U.uSun, skyNow.sun);
        gl.uniform3fv(U.uAcc, hexToRgb(acc));
        const wx = weather || {};
        gl.uniform1f(U.uWet, Number(wx.wet) || 0);
        gl.uniform1f(U.uSnow, Number(wx.snow) || 0);
        gl.uniform1f(U.uDry, Number(wx.dry) || 0);
        gl.uniform1f(U.uIce, Number(wx.ice) || 0);
        gl.uniform1f(U.uMist, Number(wx.mist) || 0);
        gl.uniform1f(U.uCloud, Number(wx.cloud) || 0);
        gl.uniform1f(U.uWind, Number(wx.wind) || 0);
        if (isIso) {
            const cam = iso.cam;
            const cs = Math.max(0.0001, cam.s);
            const sy = Math.max(0.05, cam.sy);
            gl.uniformMatrix2fv(U.uM, false, new Float32Array([
                cam.ca / cs, -cam.sa / cs,
                cam.sa / (cs * sy), cam.ca / (cs * sy),
            ]));
            gl.uniform2f(U.uCenter, cam.fx, cam.fy);
            gl.uniform1f(U.uMode, 1);
            gl.uniform1f(U.uCss, 1 / Math.max(1e-6, k));
            gl.uniform1f(U.uScale, cam.s * (w / Math.max(1, width)));
            gl.uniform1f(U.uZ, cam.s);
            gl.uniform1f(U.uHy, Math.max(0, Number(iso.horizon) || 0));
            gl.uniform1f(U.uHzL, Math.max(40, Number.isFinite(iso.hazeL) ? iso.hazeL : height * 0.16));
            gl.uniform1f(U.uHzA, Number.isFinite(iso.hazeA) ? iso.hazeA : 0.95);
            const haze = Array.isArray(iso.haze) && iso.haze.length === 3 ? iso.haze : [0.62, 0.68, 0.70];
            gl.uniform3f(U.uHaze, haze[0], haze[1], haze[2]);
        } else {
            gl.uniformMatrix2fv(U.uM, false, new Float32Array([1, 0, 0, 1]));
            gl.uniform2f(U.uCenter, (width / 2 - tx) / sx, (height / 2 - ty) / sx);
            gl.uniform1f(U.uMode, 0);
            gl.uniform1f(U.uCss, 1);
            gl.uniform1f(U.uScale, s * (w / Math.max(1, width)));
            gl.uniform1f(U.uZ, s);
            gl.uniform1f(U.uHy, 0);
            gl.uniform1f(U.uHzL, 1);
            gl.uniform1f(U.uHzA, 0);
            gl.uniform3f(U.uHaze, 0.62, 0.68, 0.70);
        }
        setSceneUniforms();

        let x0;
        let x1;
        let y0;
        let y1;
        if (isIso) {
            const c = iso.cull;
            if (c && [c.x0, c.x1, c.y0, c.y1].every(Number.isFinite)) {
                x0 = c.x0 - 120;
                x1 = c.x1 + 120;
                y0 = c.y0 - 120;
                y1 = c.y1 + 120;
            } else {
                x0 = iso.cam.fx - 1e5;
                x1 = iso.cam.fx + 1e5;
                y0 = iso.cam.fy - 1e5;
                y1 = iso.cam.fy + 1e5;
            }
        } else {
            const cx = (width / 2 - tx) / sx;
            const cy = (height / 2 - ty) / sx;
            x0 = cx - width / 2 / sx - 120;
            x1 = cx + width / 2 / sx + 120;
            y0 = cy - height / 2 / sx - 120;
            y1 = cy + height / 2 / sx + 120;
        }
        const pinCap = qIndex >= 2 ? 48 : qIndex === 1 ? 36 : 24;
        const terCap = qIndex >= 2 ? 20 : qIndex === 1 ? 14 : 10;
        fillSceneBuffers(U, { x0, x1, y0, y1 }, { pin: pinCap, ter: terCap, land: 48, leg: MAX_LEG });

        /* harvest the previous frame's GPU time before starting this one */
        if (timerExt && timerQuery && timerOut && gl.getQueryParameter(timerQuery, gl.QUERY_RESULT_AVAILABLE)) {
            timerOut = false;
            const ns = gl.getQueryParameter(timerQuery, gl.QUERY_RESULT);
            if (!gl.getParameter(timerExt.GPU_DISJOINT_EXT)) {
                if (warm > 0) warm -= 1;
                else if (ns > 40e6 && qIndex > 0) {
                    slowStreak += 1;
                    if (slowStreak >= 3) {
                        slowStreak = 0;
                        qIndex -= 1;
                    }
                } else slowStreak = 0;
            }
        }
        const timed = !!(timerExt && timerQuery && !timerOut);
        if (timed) gl.beginQuery(timerExt.TIME_ELAPSED_EXT, timerQuery);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        if (timed) {
            gl.endQuery(timerExt.TIME_ELAPSED_EXT);
            timerOut = true;
        }
        return true;
    };

    return {
        ok: true,
        updateScene,
        draw,
        dispose() {
            if (disposed) return;
            disposed = true;
            try {
                gl.deleteProgram(prog);
                gl.deleteBuffer(buffer);
                if (timerQuery) gl.deleteQuery(timerQuery);
            } catch { /* context may already be gone */ }
        },
        get quality() { return qIndex; },
        setQuality(index) { qIndex = clamp(Number(index) || 0, 0, TERRAIN_QUALITY.length - 1); warm = 4; slowStreak = 0; },
    };
}
