/**
 * Weather groups on the land: the scene's latest weatherTag (or the user's
 * ground weather override) resolved into the seven material strengths the
 * light shader applies as uniforms. Pure: no DOM, no storage, no random.
 */

import { climateOf, skyStateOf, weatherTagValue } from './scene.js';

/** Ground weather picker presets (Auto is handled separately). */
export const WEATHER_PRESETS = ['sunny', 'rain', 'storm', 'snow', 'fog', 'overcast', 'wind', 'hot', 'scorching', 'freezing', 'frigid'];

const LABELS = {
    auto: 'Auto',
    sunny: 'Sunny',
    clear: 'Clear',
    blizzard: 'Blizzard',
    rain: 'Rain',
    storm: 'Storm',
    snow: 'Snow',
    fog: 'Fog',
    overcast: 'Overcast',
    wind: 'Wind',
    hot: 'Hot',
    scorching: 'Scorching',
    freezing: 'Freezing',
    frigid: 'Frigid',
};

/** Small colour chips for the preset cards (no textures). */
const CHIPS = {
    auto: 'linear-gradient(135deg, #7d9a6f 0%, #4a6970 55%, #33465a 100%)',
    sunny: '#8a9c6a',
    rain: '#5d7d8a',
    storm: '#3d4f63',
    snow: '#d7e1ea',
    fog: '#9aa8a8',
    overcast: '#7c878c',
    wind: '#8a9b8b',
    hot: '#b38a5c',
    scorching: '#c7713f',
    freezing: '#9fc4d6',
    frigid: '#cfe2ee',
};

const EMPTY = Object.freeze({ wet: 0, snow: 0, dry: 0, ice: 0, mist: 0, cloud: 0, wind: 0 });

/* C.2 material groups per sky state. */
const SKY_GROUPS = {
    clear: null,
    sunny: null,
    rain: { wet: 0.7, mist: 0.15, cloud: 0.6, wind: 0.2 },
    storm: { wet: 1, mist: 0.25, cloud: 1, wind: 0.6 },
    snow: { snow: 0.8, mist: 0.15, cloud: 0.3, wind: 0.1 },
    blizzard: { snow: 1, mist: 0.35, cloud: 0.5, wind: 1 },
    fog: { wet: 0.3, mist: 1, cloud: 0.2 },
    overcast: { mist: 0.2, cloud: 1, wind: 0.1 },
    wind: { cloud: 0.5, wind: 1 },
};

/** Display label for a ground weather choice. */
export function weatherLabel(tag) {
    return LABELS[tag] || LABELS.auto;
}

/** CSS chip background for a ground weather choice. */
export function weatherChip(tag) {
    return CHIPS[tag] || CHIPS.auto;
}

/** Which weather preset Auto resolves to for a scene (for the Auto card label). */
export function weatherAutoTag(scene) {
    const direct = weatherTagValue(scene?.weatherTag || '');
    if (WEATHER_PRESETS.includes(direct)) return direct;
    const sky = skyStateOf(scene || {}) || '';
    if (sky === 'blizzard') return 'blizzard';
    if (WEATHER_PRESETS.includes(sky)) return sky;
    return 'sunny';
}

/**
 * Resolve weather material strengths for the ground shader.
 *
 * @param {object|null} scene latest observation ({ weatherTag, weather })
 * @param {{override?:string, enabled?:boolean}} [opts] ground override + the user's switch
 * @returns {{wet:number,snow:number,dry:number,ice:number,mist:number,cloud:number,wind:number}}
 */
export function weatherGroups(scene, { override = 'auto', enabled = true } = {}) {
    if (enabled === false) return { ...EMPTY };
    let source = scene;
    const choice = String(override || 'auto').toLowerCase();
    if (choice && choice !== 'auto') {
        if (!WEATHER_PRESETS.includes(choice)) return { ...EMPTY };
        source = { weatherTag: choice };
    }
    if (!source) return { ...EMPTY };

    const out = { ...EMPTY };
    let sky = '';
    let climate = null;
    try { sky = skyStateOf(source) || ''; } catch { sky = ''; }
    try { climate = climateOf(source); } catch { climate = null; }
    const row = SKY_GROUPS[sky];
    if (row) {
        for (const key of Object.keys(row)) out[key] = Math.max(out[key], row[key]);
    }
    if (climate && climate.kind === 'heat') {
        out.dry = Math.max(out.dry, climate.intensity === 'heavy' ? 1 : 0.6);
    } else if (climate && climate.kind === 'freeze') {
        if (climate.intensity === 'heavy') {
            out.snow = Math.max(out.snow, 0.4);
            out.ice = Math.max(out.ice, 1);
        } else {
            out.ice = Math.max(out.ice, 0.6);
        }
    }
    for (const key of Object.keys(out)) out[key] = Math.max(0, Math.min(1, out[key]));
    return out;
}
