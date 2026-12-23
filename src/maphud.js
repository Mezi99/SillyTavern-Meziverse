/**
 * The map menu's pure helpers (v2.18.1): the top-left cartouche's date and
 * scene clock, the camera dial's angle maths, the Layers badge count and the
 * diorama hint counter. Nothing here touches the DOM, settings or storage -
 * map.js is the stage that calls these.
 */

import { ANG_DEFAULT } from './mapiso.js';
import { daypart } from './scene.js';

/** The dial's double-click reset: the map's default tabletop angle. */
export const DIAL_RESET = ANG_DEFAULT;

/** How many diorama entries see the gesture hint. */
export const HINT_MAX = 3;

const PHASE_LABELS = {
    dawn: 'Dawn',
    day: 'Day',
    golden: 'Golden hour',
    dusk: 'Dusk',
    night: 'Night',
};

/** Wraps a turn angle into 0..359.999...; a missing value reads as 0. */
export function normAngle(deg) {
    const d = Number(deg);
    if (!Number.isFinite(d)) return 0;
    return ((d % 360) + 360) % 360;
}

/** A decimal hour as HH:MM (14.5 -> '14:30'); no clock -> ''. */
export function clockText(hour) {
    if (!Number.isFinite(hour)) return '';
    const total = ((Math.round(hour * 60) % 1440) + 1440) % 1440;
    const hh = Math.floor(total / 60);
    const mm = total % 60;
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/**
 * The cartouche's first line, read from the latest observation: the date,
 * the HH:MM clock, the day-cycle phase and whether the sun has set. Every
 * missing part comes back empty so the stage can hide it on its own.
 *
 * @param {{date?:string, hour?:number|null}|null} obs
 * @returns {{date:string, time:string, phase:string, night:boolean}}
 */
export function hudClock(obs) {
    if (!obs) return { date: '', time: '', phase: '', night: false };
    const hour = Number.isFinite(obs.hour) ? obs.hour : null;
    const date = typeof obs.date === 'string' ? obs.date.trim() : '';
    const time = clockText(hour);
    const part = hour === null ? '' : daypart(hour);
    return {
        date,
        time,
        phase: part ? (PHASE_LABELS[part] || '') : '',
        night: part === 'night',
    };
}

/** The cartouche's second line: 'N places · M scenes', or '' when neither exists. */
export function cartCountLine(places, scenes) {
    const p = Math.max(0, Math.floor(Number(places) || 0));
    const s = Math.max(0, Math.floor(Number(scenes) || 0));
    if (!p && !s) return '';
    return `${p} places \u00b7 ${s} scenes`;
}

/** The pointer's angle around the dial centre: degrees clockwise from up. */
export function pointerAngle(cx, cy, x, y) {
    return normAngle((Math.atan2(x - cx, -(y - cy)) * 180) / Math.PI);
}

/** The shortest signed step from one pointer angle to the next (-180..180). */
export function angleStep(from, to) {
    let d = normAngle(to) - normAngle(from);
    if (d > 180) d -= 360;
    if (d <= -180) d += 360;
    return d;
}

/**
 * A dial drag step: the pointer moving clockwise (positive delta) turns the
 * world the other way, the ring rotating under the fixed centre.
 */
export function dialTurn(startAngle, delta) {
    return normAngle(startAngle - delta);
}

/** How many of the Layers rows are on (trails, flags, fog, the character views). */
export function layerCount(layers = {}) {
    return ['trails', 'flags', 'fog', 'threads', 'last'].reduce((n, key) => n + (layers[key] ? 1 : 0), 0);
}

/** Whether the hint toast may show: only the first HINT_MAX diorama entries. */
export function hintShouldShow(seen, max = HINT_MAX) {
    const n = Number(seen);
    return !(Number.isFinite(n) && n >= max);
}
