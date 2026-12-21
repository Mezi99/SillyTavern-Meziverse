/**
 * The diorama's pure core (LAB-DIORAMA - APPROVED v2.18.0, shipped as the
 * map's Diorama mode): the tilted, rotatable camera, the flattened Floorplan
 * world, the painter order, wall/door/height maths, the focus clamp and the
 * sky palette. Nothing here touches the DOM, settings or storage - map.js is
 * the stage that calls these.
 *
 * The camera is orthographic: a ground point (x, y) at height z projects
 * with one 2x2 matrix plus a shift, which is why the flat layer is a single
 * SVG transform and the terrain/canvas stays out of diorama mode.
 */

import { UNIT } from './mapplan.js';
import { weatherTagValue } from './scene.js';

/** Tilt limits in degrees: low enough to show the horizon, high enough to read rooms. */
export const TILT_MIN = 10;
export const TILT_MAX = 70;
export const TILT_DEFAULT = 32;
export const ANG_DEFAULT = 32;

/** Ground distance (world px) from the view centre to the fake horizon. */
export const FAR = 1900;

/** Zoom ceiling; the floor is fit-dependent (zoomFloor). */
export const ZOOM_MAX = 6;

/** The low wall lip (cutaway / Down): fraction of a room's full height. */
export const LIP = 0.16;

/** Wall height grows with zoom: flat floorplan far out, full walls near. */
export function zoomWalls(s) {
    return smoothstep(0.5, 1.1, s);
}

export function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

export function smoothstep(a, b, x) {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
}

/* ---------- camera ---------- */

/**
 * Builds the frame's camera from the view state and the stage size.
 * @param {{ang:number, elev:number, s:number, fx:number, fy:number}} state
 */
export function cameraAt(state, w, h) {
    const a = (state.ang || 0) * Math.PI / 180;
    const e = clamp(state.elev ?? TILT_DEFAULT, TILT_MIN, TILT_MAX) * Math.PI / 180;
    return {
        ca: Math.cos(a),
        sa: Math.sin(a),
        sy: Math.sin(e),
        vz: Math.cos(e),
        s: state.s,
        fx: state.fx,
        fy: state.fy,
        w,
        h,
    };
}

/** Ground point (x, y) at height z -> screen [x, y]. */
export function project(cam, x, y, z = 0) {
    const X = x - cam.fx;
    const Y = y - cam.fy;
    return [
        cam.s * (X * cam.ca - Y * cam.sa) + cam.w / 2,
        cam.s * cam.sy * (X * cam.sa + Y * cam.ca) + cam.h / 2 - cam.s * cam.vz * z,
    ];
}

/** Screen point -> ground (the inverse of project on the ground, z = 0). */
export function unproject(cam, sx, sy, scale = cam.s) {
    const u = (sx - cam.w / 2) / scale;
    const v = (sy - cam.h / 2) / (scale * cam.sy);
    return [cam.fx + u * cam.ca + v * cam.sa, cam.fy - u * cam.sa + v * cam.ca];
}

/** The one matrix every flat-on-the-ground element uses. */
export function flatMatrix(cam) {
    const s = cam.s;
    const e = cam.w / 2 - s * (cam.ca * cam.fx - cam.sa * cam.fy);
    const f = cam.h / 2 - s * cam.sy * (cam.sa * cam.fx + cam.ca * cam.fy);
    return `matrix(${s * cam.ca} ${s * cam.sy * cam.sa} ${-s * cam.sa} ${s * cam.sy * cam.ca} ${e} ${f})`;
}

/** The fake horizon's screen y (may be negative: the screen is all ground). */
export function horizonY(cam) {
    return cam.h / 2 - cam.s * cam.sy * FAR;
}

/**
 * The world-pixel bounds of the ground the screen can see below the horizon
 * (with a margin), for sizing the tile-ground rect and the tile pattern.
 */
export function visibleGroundRect(cam, hy) {
    const yMin = Math.max(0, hy);
    const pts = [
        unproject(cam, -60, yMin),
        unproject(cam, cam.w + 60, yMin),
        unproject(cam, -60, cam.h + 60),
        unproject(cam, cam.w + 60, cam.h + 60),
    ];
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    for (const [x, y] of pts) {
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
    }
    const pad = 60;
    return { x: x0 - pad, y: y0 - pad, w: x1 - x0 + pad * 2, h: y1 - y0 + pad * 2 };
}

/**
 * Where fit() looks: the bounds' centre as focus and the scale that frames
 * the projected bounds with a margin (capped like the 2D fit). Angle and
 * tilt are the user's and are kept.
 */
export function fitCamera(bounds, state, w, h, margin = 70) {
    const spanX = Math.max(1, bounds.x1 - bounds.x0);
    const spanY = Math.max(1, bounds.y1 - bounds.y0);
    const a = (state.ang || 0) * Math.PI / 180;
    const e = clamp(state.elev ?? TILT_DEFAULT, TILT_MIN, TILT_MAX) * Math.PI / 180;
    const ca = Math.abs(Math.cos(a));
    const sa = Math.abs(Math.sin(a));
    const projW = spanX * ca + spanY * sa;
    const projH = Math.sin(e) * (spanX * sa + spanY * ca);
    const s = Math.max(0.02, Math.min(1.25,
        Math.min((w - margin * 2) / Math.max(1, projW), (h - margin * 2) / Math.max(1, projH))));
    return { s, fx: (bounds.x0 + bounds.x1) / 2, fy: (bounds.y0 + bounds.y1) / 2 };
}

/** The lowest zoom the user may reach: 0.3 normally, lower when fit needs it. */
export function zoomFloor(fitS) {
    return Math.min(0.3, fitS * 0.85);
}

/**
 * Keeps a camera focus on the map and makes the horizon a boundary for
 * dragging:
 *  - the focus point (the ground point under screen centre) is clamped to
 *    the world bounds, so the map can never be dragged off into empty land;
 *  - when the world's far edge is currently at or below the horizon, a move
 *    that would push that edge above the horizon is stopped at the horizon
 *    (a small ground margin short of it) along the view direction u. A world
 *    whose bounds already extend past the horizon at this camera (huge
 *    worlds at Fit) is left to the horizon clip + fog instead of snapping its
 *    focus: the previous depth decides whether the horizon stop is armed.
 *
 * Mutates `state.fx` / `state.fy`; returns it.
 *
 * @param {{ang?:number, fx:number, fy:number}} state camera state
 * @param {{x0:number, x1:number, y0:number, y1:number}} bounds world bounds (ground px)
 * @param {{fx:number, fy:number}} prev focus before this camera change
 * @param {{far?:number, margin?:number}} [opts]
 */
export function clampFocus(state, bounds, prev, { far = FAR, margin = 40 } = {}) {
    if (!state || !bounds) return state;
    const { x0, x1, y0, y1 } = bounds;
    if (![x0, x1, y0, y1].every(Number.isFinite)) return state;
    const clampToBounds = () => {
        state.fx = clamp(state.fx, x0, x1);
        state.fy = clamp(state.fy, y0, y1);
    };
    const a = (state.ang || 0) * Math.PI / 180;
    const sa = Math.sin(a);
    const ca = Math.cos(a);
    const minWorld = Math.min(
        x0 * sa + y0 * ca,
        x1 * sa + y0 * ca,
        x1 * sa + y1 * ca,
        x0 * sa + y1 * ca,
    );
    const limit = minWorld + far - margin;
    const prevFocus = prev && Number.isFinite(prev.fx) && Number.isFinite(prev.fy)
        ? prev
        : { fx: state.fx, fy: state.fy };
    const horizonArmed = prevFocus.fx * sa + prevFocus.fy * ca <= limit;
    clampToBounds();
    if (horizonArmed) {
        const depth = state.fx * sa + state.fy * ca;
        if (depth > limit) {
            const excess = depth - limit;
            state.fx -= excess * sa;
            state.fy -= excess * ca;
            clampToBounds();
        }
    }
    return state;
}

/* ---------- the flattened Floorplan world ---------- */

/**
 * The wall two rooms share is the plan's; a room's edges are cut by the doors
 * of the plate (the lot or wing plate whose plan owns the room). This is the
 * plan's own door coordinate convention carried to world pixels by
 * flattenWorld: vertical doors sit on east/west walls at `at`, spanning y from
 * `start` to `start + width`; horizontal ones the other way round.
 *
 * @param {{x:number,y:number,w:number,h:number,plate:string}} room
 * @param {number} edge 0 north, 1 east, 2 south, 3 west
 * @param {Array<object>} doors flattened world doors
 * @returns {{ segs: Array<{a:number[],b:number[]}>, p0:number[], p1:number[], len:number }}
 */
export function segments(room, edge, doors) {
    const P0 = [[room.x, room.y], [room.x + room.w, room.y], [room.x + room.w, room.y + room.h], [room.x, room.y + room.h]];
    const p0 = P0[edge];
    const p1 = P0[(edge + 1) % 4];
    const horiz = edge % 2 === 0;
    const len = horiz ? room.w : room.h;
    const line = horiz ? p0[1] : p0[0];
    const lo = horiz ? room.x : room.y;
    const hi = lo + len;
    const gaps = [];
    for (const d of doors || []) {
        if (room.plate && d.plate !== room.plate) continue;
        if (d.vertical === horiz) continue;
        if (Math.abs(d.at - line) > 0.5) continue;
        const g0 = Math.max(lo, d.start);
        const g1 = Math.min(hi, d.start + d.width);
        if (g1 > g0) gaps.push([g0, g1]);
    }
    gaps.sort((a, b) => a[0] - b[0]);
    let cur = lo;
    const out = [];
    for (const [g0, g1] of gaps) {
        if (g0 > cur) out.push([cur, g0]);
        cur = Math.max(cur, g1);
    }
    if (cur < hi) out.push([cur, hi]);
    const pt = t => (horiz ? [t, line] : [line, t]);
    return {
        segs: out.map(([a, b]) => ({ a: pt(a), b: pt(b) })),
        p0,
        p1,
        len,
    };
}

/** The four edge normals, indexed like edges: N, E, S, W. */
export const EDGE_NORMALS = [[0, -1], [1, 0], [0, 1], [-1, 0]];

/**
 * Wall facing for edge `e`: positive faces away from the viewer (a back
 * wall, drawn tall), negative faces the viewer (a front wall, cut away).
 */
export function facing(edge, cam) {
    const n = EDGE_NORMALS[edge];
    return -(n[0] * cam.sa + n[1] * cam.ca);
}

/**
 * A wall's height factor for a facing: Cutaway grows continuously from the
 * lip to full height over f in [-0.1, 0.35] (no popping at any angle); Up is
 * 1 and Down is the lip.
 */
export function facingFactor(f, mode = 'cutaway') {
    if (mode === 'up') return 1;
    if (mode === 'down') return LIP;
    return LIP + (1 - LIP) * smoothstep(-0.1, 0.35, f);
}

/** One tween step: 28% of the remaining distance, snapping within 0.004. */
export function tweenWall(current, target, step = 0.28, snap = 0.004) {
    if (Math.abs(target - current) <= snap) return { value: target, moving: false };
    const next = current + (target - current) * step;
    if (Math.abs(target - next) <= snap) return { value: target, moving: false };
    return { value: next, moving: true };
}

/**
 * A room's height in world pixels from its NAME and class alone (never from
 * visits): 1 grid unit = 1 metre, with a friendly 1.25 exaggeration. The
 * watcher seam later replaces the body; the drawing never changes.
 *
 * @param {{name:string, cls?:string}} room
 * @returns {{ height: number }}
 */
export function roomGeometry(room) {
    const ceiling = /lobby|great hall|main hall|ballroom|nave|atrium/i.test(room.name || '') ? 3.6
        : room.cls === 'large' ? 3.4 : room.cls === 'small' ? 2.4 : 2.7;
    return { height: ceiling * UNIT * 1.25 };
}

/**
 * The affine that maps a wall's full rectangle (0..Lw by 0..Hw) onto the
 * projected wall between base points p0 and p1 (p0 the one with the smaller
 * screen x, so the picture never mirrors).
 *
 * @returns {string} an SVG matrix(...)
 */
export function wallpaperMatrix(p0, p1, Lw, Hw, sz) {
    const a = (p1[0] - p0[0]) / Lw;
    const b = (p1[1] - p0[1]) / Lw;
    const f = p0[1] - sz * Hw;
    return `matrix(${a} ${b} 0 ${sz} ${p0[0]} ${f})`;
}

/**
 * Paints the stand-up stack back to front: rooms and pins are axis-aligned
 * and disjoint, so for every separated pair one is behind the other. Builds
 * the "A before B" graph and topologically sorts it (Kahn), taking ready
 * items by depth, smallest first; any cycle remainder is appended by depth.
 *
 * @param {Array<{x:number,y:number,w:number,h:number}>} items
 * @param {object} cam cameraAt() result
 * @returns {Array<object>} a permutation of items
 */
export function order(items, cam) {
    const n = items.length;
    if (!n) return [];
    const sa = cam.sa;
    const ca = cam.ca;
    const before = items.map(() => new Set());
    const indeg = new Array(n).fill(0);
    const bx = i => [items[i].x, items[i].x + items[i].w, items[i].y, items[i].y + items[i].h];
    for (let i = 0; i < n; i += 1) {
        for (let j = 0; j < n; j += 1) {
            if (i === j) continue;
            const A = bx(i);
            const B = bx(j);
            let behind = null;
            let w = 0;
            if (A[1] <= B[0] + 1e-6 && Math.abs(sa) > 0.02) {
                behind = sa > 0;
                w = Math.abs(sa);
            } else if (A[0] >= B[1] - 1e-6 && Math.abs(sa) > 0.02) {
                behind = sa < 0;
                w = Math.abs(sa);
            }
            if (A[3] <= B[2] + 1e-6 && Math.abs(ca) > 0.02 && Math.abs(ca) >= w) {
                behind = ca > 0;
            } else if (A[2] >= B[3] - 1e-6 && Math.abs(ca) > 0.02 && Math.abs(ca) >= w) {
                behind = ca < 0;
            }
            if (behind === true && !before[i].has(j)) {
                before[i].add(j);
                indeg[j] += 1;
            }
        }
    }
    const depth = it => (it.x + it.w / 2 - cam.fx) * sa + (it.y + it.h / 2 - cam.fy) * ca;
    const out = [];
    const ready = [];
    items.forEach((_, i) => {
        if (!indeg[i]) ready.push(i);
    });
    while (ready.length) {
        ready.sort((p, q) => depth(items[p]) - depth(items[q]));
        const i = ready.shift();
        out.push(items[i]);
        for (const j of before[i]) {
            indeg[j] -= 1;
            if (indeg[j] === 0) ready.push(j);
        }
    }
    if (out.length < n) {
        const left = items.filter(it => !out.includes(it)).sort((a, b) => depth(a) - depth(b));
        out.push(...left);
    }
    return out;
}

/**
 * Flattens the nested Floorplan layout into one world frame: rooms, doors,
 * plates, every non-room place pin (attachments, hub pins, free pins), the
 * lot/wing tags and the walk trails. Pure: same layout in, same lists out;
 * the renderer resolves pictures and node metadata.
 *
 * @param {object} lay layoutAtlas() output
 * @returns {{ rooms: object[], doors: object[], plates: object[], pins: object[],
 *             tags: object[], trails: object[], links: object[] }}
 */
export function flattenWorld(lay) {
    const out = { rooms: [], doors: [], plates: [], pins: [], tags: [], trails: [], links: [] };
    if (!lay || !Array.isArray(lay.order)) return out;

    const parentOf = new Map();
    const visit = (item, parent) => {
        parentOf.set(item, parent);
        (item.kids || []).forEach(kid => visit(kid, item));
    };
    (lay.roots || []).forEach(root => visit(root, null));

    const ancestorPlate = item => {
        for (let p = parentOf.get(item) || null; p; p = parentOf.get(p) || null) {
            if (p.lot || p.wing) return p;
        }
        return null;
    };
    const ancestorLot = item => {
        for (let p = parentOf.get(item) || null; p; p = parentOf.get(p) || null) {
            if (p.lot) return p;
        }
        return null;
    };
    const plateId = item => (item && item.n ? item.n.id : '');
    const plateParent = new Map();
    for (const item of lay.order) {
        if (item.lot || item.wing) {
            const up = ancestorPlate(item);
            plateParent.set(item.n.id, up ? up.n.id : null);
        }
    }
    const underPlate = (id, top) => {
        for (let at = id; at; at = plateParent.get(at)) {
            if (at === top) return true;
        }
        return false;
    };

    for (const item of lay.order) {
        const node = item.n || {};

        // rooms: the plan's rectangles, carried to absolute coordinates
        if (item.room) {
            const plate = parentOf.get(item) || null;
            const room = item.room;
            const lot = ancestorLot(item) || (plate && plate.lot ? plate : null);
            out.rooms.push({
                id: room.id,
                key: node.key || '',
                nodeId: node.id || room.id,
                name: room.name || node.name || '',
                cls: room.cls || 'med',
                tone: room.tone || 'warm',
                open: !!room.open,
                x: (plate ? plate.ax : item.ax - room.w / 2) + room.x,
                y: (plate ? plate.ay : item.ay - room.h / 2) + room.y,
                w: room.w,
                h: room.h,
                plate: plateId(plate),
                lotId: lot ? lot.n.id : '',
                selfRoom: !!item.selfRoom,
            });
        } else if (item.lot || item.wing) {
            // a lot (site) or an inner plate (a wing) with its outline
            const outline = item.outline || null;
            const box = outline ? outline.box : { x: 0, y: 0, w: 0, h: 0 };
            out.plates.push({
                id: node.id || '',
                key: node.key || '',
                name: node.name || '',
                kind: item.lot ? 'site' : 'inner',
                plateId: node.id || '',
                lotId: item.lot ? (node.id || '') : (ancestorLot(item) ? ancestorLot(item).n.id : (node.id || '')),
                ax: item.ax,
                ay: item.ay,
                d: outline ? outline.d : '',
                box: { x: item.ax + box.x, y: item.ay + box.y, w: box.w, h: box.h },
            });
        }

        // pins: every place that is not a room rectangle. A hub child is the
        // owner's own pin marker: a lot, wing or attachment already draws its
        // own pin (or room), so its hub child is skipped - the same rule the
        // 2D chart applies in renderChart. An ordinary container's hub child
        // stays: it is that container's pin. Skipping the duplicates keeps
        // Armory / Outer courtyard from drawing twice (an unlabeled ghost).
        if (!item.room && (item.attach || item.hub || item.pin)) {
            let skip = false;
            if (item.hub && lay.items) {
                const primary = lay.items[node.id];
                if (primary && (primary.lot || primary.wing || primary.attach)) skip = true;
            }
            const plate = ancestorPlate(item);
            const lot = ancestorLot(item);
            const kind = item.attach ? 'attach' : item.hub ? 'hub' : 'free';
            if (!skip && !(kind === 'free' && !item.pin)) {
                out.pins.push({
                    id: node.id || '',
                    key: node.key || '',
                    nodeId: node.id || '',
                    name: node.name || '',
                    kind,
                    x: item.ax,
                    y: item.ay,
                    // drawn footprint radius: an attach/hub/free leaf is one pin
                    r: item.attach && !item.pin ? 17 : (Number.isFinite(item.r) ? item.r : 17),
                    showLabel: !item.hub,
                    plate: plateId(plate),
                    lotId: lot ? lot.n.id : (plate && plate.lot ? plate.n.id : ''),
                    hug: item.hug ? { x: item.hug.x, y: item.hug.y, r: item.hug.r } : null,
                });
            }
        }
    }

    // doors: each plate's plan doors carried to world pixels
    for (const item of lay.order) {
        if (!(item.lot || item.wing) || !item.plan || !Array.isArray(item.plan.doors)) continue;
        const lot = ancestorLot(item);
        for (const d of item.plan.doors) {
            const vertical = !!d.vertical;
            out.doors.push({
                a: d.a,
                b: d.b,
                into: d.into,
                vertical,
                at: (vertical ? item.ax : item.ay) + d.at,
                start: (vertical ? item.ay : item.ax) + d.start,
                width: d.width,
                g: d.g || null,
                plate: plateId(item),
                lotId: item.lot ? item.n.id : (lot ? lot.n.id : item.n.id),
            });
        }
        // the plan's dotted trails between rooms that do not share a wall
        for (const pair of item.plan.trails || []) {
            const [a, b] = pair || [];
            if (!a || !b) continue;
            out.trails.push({
                plate: plateId(item),
                ax: item.ax + a.x + a.w / 2,
                ay: item.ay + a.y + a.h / 2,
                bx: item.ax + b.x + b.w / 2,
                by: item.ay + b.y + b.h / 2,
            });
        }
        // dotted links between separate structures of the same lot
        for (const pair of item.links || []) {
            const [a, b] = pair || [];
            if (!a || !b) continue;
            out.links.push({
                plate: plateId(item),
                ax: Number.isFinite(a.ax) ? a.ax : item.ax + (a.x || 0),
                ay: Number.isFinite(a.ay) ? a.ay : item.ay + (a.y || 0),
                bx: Number.isFinite(b.ax) ? b.ax : item.ax + (b.x || 0),
                by: Number.isFinite(b.ay) ? b.ay : item.ay + (b.y || 0),
            });
        }
    }

    // tags: one per lot/wing plate; it names every room and pin under it
    for (const plate of out.plates) {
        const ownRooms = out.rooms.filter(r => underPlate(r.plate, plate.plateId)).map(r => r.id);
        const ownPins = out.pins.filter(p => p.plate && underPlate(p.plate, plate.plateId)).map(p => p.id);
        out.tags.push({
            id: plate.id,
            key: plate.key,
            name: plate.name,
            kind: plate.kind,
            plateId: plate.plateId,
            lotId: plate.lotId,
            rooms: ownRooms,
            pins: ownPins,
            box: plate.box,
        });
    }
    return out;
}

/* ---------- ground and sky ---------- */

/** The built-in ground tile kinds, one per weatherTag, in picker order. */
export const GROUND_KINDS = ['sunny', 'rain', 'storm', 'snow', 'fog', 'overcast', 'wind', 'hot', 'scorching', 'freezing', 'frigid'];
const GROUND_ALIASES = { clear: 'sunny', blizzard: 'snow' };

/** A ground kind's display name. */
export function groundLabel(kind) {
    const text = String(kind ?? '');
    return text ? `${text.charAt(0).toUpperCase()}${text.slice(1)}` : '';
}

/**
 * Which tile the ground shows: a manual pick wins; 'auto' reads the
 * scene's weatherTag. Clear (or no weatherTag) uses the Sunny tile.
 */
export function groundTileFor(weatherTag, choice = 'auto') {
    if (GROUND_KINDS.includes(choice)) return choice;
    const tag = weatherTagValue(weatherTag);
    return GROUND_ALIASES[tag] || (GROUND_KINDS.includes(tag) ? tag : 'sunny');
}

const mixRgb = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));

/**
 * Sky zenith/horizon colours derived from skyFor's warmth and night depth -
 * no second time table: the sky keeps the same light as the map's land.
 *
 * @param {{warm?:number, night?:number}} sky skyFor(hour) result (or neutral)
 * @returns {{ zen: number[], hor: number[] }}
 */
export function skyPalette(sky = {}) {
    const warm = clamp(Number(sky.warm ?? 0.15), 0, 1);
    const night = clamp(Number(sky.night ?? 0), 0, 1);
    const w = clamp((warm - 0.15) / 0.85, 0, 1);
    const n = clamp((night - 0.15) / 0.85, 0, 1);
    const dayZen = [74, 134, 200];
    const dayHor = [188, 220, 240];
    const warmZen = [43, 50, 99];
    const warmHor = [236, 168, 120];
    const nightZen = [6, 10, 24];
    const nightHor = [21, 29, 56];
    const zen = mixRgb(mixRgb(dayZen, warmZen, w), nightZen, n);
    const hor = mixRgb(mixRgb(dayHor, warmHor, w), nightHor, n);
    return { zen, hor };
}

/** A packed rgb() colour string from a [r,g,b] triple. */
export function cssRgb(rgb) {
    return `rgb(${Math.round(rgb[0])},${Math.round(rgb[1])},${Math.round(rgb[2])})`;
}
