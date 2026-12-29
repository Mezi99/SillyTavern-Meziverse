/**
 * The Diorama stage: the Floorplan world seen as a tilted, rotatable tabletop
 * model. The pure camera / flattening / wall / sky core lives in mapiso.js;
 * this module owns the static SVG scene, the per-frame stack, labels and tags,
 * the camera state and gestures, and the walls' tween state. The host (map.js)
 * supplies the current derived state and the shared chart helpers.
 *
 * All state is session-only: it resets on chat change. The look chips and
 * ground live in settings.
 */

import { PIN_R, hashFold, trailWalks } from './mapdata.js';
import { fitLabel } from './mapplan.js';
import { inkTint, mapInk, skyFor } from './terrain.js';
import { vehicleMarkers } from './mapvehicles.js';
import { skyBody, skyStateOf } from './scene.js';
import { mapGroundChoice, mapMode, settings, skyBodiesOn } from './settings.js';
import { terrainStore } from './st.js';
import { weatherGroups } from './terrainweather.js';
import { dioramaExtent, storyBounds } from './mapstage.js';
import {
    ANG_DEFAULT,
    EDGE_NORMALS,
    LIP,
    TILT_DEFAULT,
    TILT_MAX,
    TILT_MIN,
    ZOOM_MAX,
    cameraAt,
    clamp as clampNum,
    clampFocus,
    cssRgb,
    facing,
    facingFactor,
    fitCamera,
    flatMatrix,
    flattenWorld,
    horizonY,
    order as dioOrder,
    project as dioProject,
    roomGeometry,
    segments as dioSegments,
    skyPalette,
    smoothstep as dioSmooth,
    tweenWall,
    unproject as dioUnproject,
    visibleGroundRect,
    wallpaperMatrix,
    zoomFloor,
    zoomWalls,
} from './mapiso.js';

/**
 * @param {object} host map.js state getters and shared helpers
 */
export function createDiorama(host) {
    const esc = host.esc;
    const f1 = host.f1;
    const labelLines = host.labelLines;
    const icon = host.icon;
    const blob = host.blob;
    const blobTop = host.blobTop;
    const lotTiles = host.lotTiles;
    const paint = host.paint;
    const PERF_DEBUG = new URLSearchParams(location.search).has('mzmapperf');
    const perfNow = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
    const perfLog = (label, ms, extra = '') => {
        if (!PERF_DEBUG) return;
        const tail = extra ? ` ${extra}` : '';
        console.debug(`[Meziverse map][perf] ${label}: ${ms.toFixed(1)}ms${tail}`);
    };

    let dioCam = null;
    let dioScene = null;
    let dioSceneKey = null;
    let dioRootEl = null;
    let dioBoundRoot = null;
    let dioWall = new Map();
    let dioRaf = 0;
    let dioGlideRaf = 0;
    let dioTurnRaf = 0;
    let dioHotKey = null;
    let dioPointers = new Map();
    let dioGesture = null;
    let dioDims = null;
    let dioTerrainSig = '';
    let dioInteractAt = 0;
    let dioSettleTimer = 0;
    let dioMotionRaf = 0;
    let dioMotionLast = 0;

const DIO_WALL_RGB = { cool: [44, 57, 60], stone: [53, 51, 46], warm: [58, 48, 41] };
const DIO_EDGE_NAMES = ['N', 'E', 'S', 'W'];
const DIO_EMPTY_WALLS = { N: '', E: '', S: '', W: '' };

const dioId = value => String(value ?? '').replace(/[^a-zA-Z0-9_-]/g, '_');

/* The mock's own deterministic dice (FNV-1a string hash -> mulberry32), so
   its seeded stars and mountain ridge reproduce exactly. */
function dioHs(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i += 1) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}
function dioMul(a) {
    return function draw() {
        a |= 0;
        a = a + 0x6D2B79F5 | 0;
        let t = Math.imul(a ^ a >>> 15, 1 | a);
        t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
        return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
}
const dioRnd = (...key) => dioMul(dioHs(key.join('|')))();

let dioMeasureCtx = null;
/** Text width in screen pixels, measured with the same stack the labels draw in. */
function dioTextWidth(text, size, weight, ls = 0) {
    if (!dioMeasureCtx) dioMeasureCtx = document.createElement('canvas').getContext('2d');
    dioMeasureCtx.font = `${weight} ${size}px Inter, system-ui, sans-serif`;
    return dioMeasureCtx.measureText(text).width + ls * size * text.length;
}

/** The diorama is active only on the world map - a vehicle deck keeps its 2D view.
 *  It also draws the world3d mode when Three.js/WebGL2 is unavailable (fallback). */
function dioramaActive() {
    return (mapMode() === 'diorama' || mapMode() === 'world3d') && !host.insideKey();
}

/* ---------- camera, animation and the settings row ---------- */

function ensureDioCam() {
    if (!dioCam) dioCam = { ang: ANG_DEFAULT, elev: TILT_DEFAULT, s: 1, fx: 0, fy: 0, placed: false };
    return dioCam;
}

function dioStageSize() {
    return {
        w: Math.max(1, host.els().stage?.clientWidth || 1),
        h: Math.max(1, host.els().stage?.clientHeight || 1),
    };
}

function dioCancelGlide() {
    if (dioGlideRaf) cancelAnimationFrame(dioGlideRaf);
    dioGlideRaf = 0;
}

function dioCancelTurn() {
    if (dioTurnRaf) cancelAnimationFrame(dioTurnRaf);
    dioTurnRaf = 0;
}

function dioCancelAnim() {
    dioCancelGlide();
    dioCancelTurn();
}

/** Forget the camera, static scene and animations (a chat change, the lab off). */
function dioReset() {
    dioCancelAnim();
    if (dioRaf) cancelAnimationFrame(dioRaf);
    dioRaf = 0;
    dioCam = null;
    dioScene = null;
    dioSceneKey = null;
    dioRootEl = null;
    dioBoundRoot = null;
    dioHotKey = null;
    dioPointers.clear();
    dioGesture = null;
    dioWall.clear();
    dioTerrainSig = '';
    dioInteractAt = 0;
    if (dioSettleTimer) clearTimeout(dioSettleTimer);
    dioSettleTimer = 0;
    dioCancelMotion();
    host.resetDialDrag();
}

function dioRequestFrame() {
    if (dioRaf || !dioramaActive() || !host.win() || host.win().hidden) return;
    dioRaf = requestAnimationFrame(() => {
        dioRaf = 0;
        if (dioramaActive() && host.win() && !host.win().hidden) dioFrame();
    });
}

/** Keeps the tilt slider, the turn dial and the compass in step with the camera. */
function syncDioValues() {
    if (!host.win()) return;
    const cam = dioCam || { ang: ANG_DEFAULT, elev: TILT_DEFAULT };
    const elevIn = host.win().querySelector('[data-mz-dio="elev"]');
    if (elevIn && document.activeElement !== elevIn && elevIn.value !== String(Math.round(cam.elev))) elevIn.value = String(Math.round(cam.elev));
    if (host.els().dial) {
        const deg = Math.round(cam.ang) % 360;
        if (host.els().dialRing) host.els().dialRing.style.transform = `rotate(${(-(cam.ang || 0)).toFixed(1)}deg)`;
        if (host.els().dialDeg) host.els().dialDeg.textContent = String(deg);
        host.els().dial.setAttribute('aria-valuenow', String(deg));
        host.els().dial.setAttribute('aria-valuetext', `${deg} degrees`);
    }
    if (host.els().compassNeedle) host.els().compassNeedle.setAttribute('transform', `rotate(${(-(cam.ang || 0)).toFixed(1)} 24 24)`);
}

/** A camera glide over the focus/scale - Fit, Now, a rail pick, the zoom buttons. */
function dioGlideTo(target = {}, ms = 420) {
    if (!dioramaActive()) return;
    dioCancelAnim();
    const cam = ensureDioCam();
    const dims = dioScene ? { w: dioScene.w, h: dioScene.h } : dioStageSize();
    const from = { fx: cam.fx, fy: cam.fy, s: cam.s };
    const to = { fx: target.fx ?? from.fx, fy: target.fy ?? from.fy, s: target.s ?? from.s };
    const snap = settings().reducedMotion;
    if (snap || ms <= 0) {
        const prev = { fx: cam.fx, fy: cam.fy };
        cam.fx = to.fx;
        cam.fy = to.fy;
        cam.s = to.s;
        if (target.ang !== undefined) cam.ang = ((target.ang % 360) + 360) % 360;
        if (target.elev !== undefined) cam.elev = clampNum(target.elev, TILT_MIN, TILT_MAX);
        cam.placed = true;
        clampFocus(cam, host.viewBounds(), prev);
        syncDioValues();
        dioRequestFrame();
        return;
    }
    if (!Number.isFinite(to.s) || to.s <= 0) to.s = from.s;
    const t0 = performance.now();
    const step = now => {
        if (!dioramaActive() || !host.win() || host.win().hidden) {
            dioGlideRaf = 0;
            return;
        }
        const k = Math.min(1, (now - t0) / ms);
        const e = 1 - (1 - k) ** 3;
        const prev = { fx: cam.fx, fy: cam.fy };
        cam.fx = from.fx + (to.fx - from.fx) * e;
        cam.fy = from.fy + (to.fy - from.fy) * e;
        cam.s = from.s * (to.s / from.s) ** e;
        cam.placed = true;
        clampFocus(cam, host.viewBounds(), prev);
        dioMarkInteracting();
        syncDioValues();
        dioFrame();
        if (k < 1) dioGlideRaf = requestAnimationFrame(step);
        else dioGlideRaf = 0;
    };
    dioGlideRaf = requestAnimationFrame(step);
    void dims;
}

/** The eased 45 degree buttons and Q/E: the angle eases over 350 ms. */
function dioTurnBy(delta) {
    if (!dioramaActive() || !delta) return;
    dioCancelAnim();
    const cam = ensureDioCam();
    const from = cam.ang || 0;
    if (settings().reducedMotion) {
        cam.ang = (((from + delta) % 360) + 360) % 360;
        syncDioValues();
        dioRequestFrame();
        return;
    }
    const t0 = performance.now();
    const ms = 350;
    const step = now => {
        if (!dioramaActive() || !host.win() || host.win().hidden) {
            dioTurnRaf = 0;
            return;
        }
        const k = Math.min(1, (now - t0) / ms);
        const e = 1 - (1 - k) ** 3;
        cam.ang = (((from + delta * e) % 360) + 360) % 360;
        dioMarkInteracting();
        syncDioValues();
        dioFrame();
        if (k < 1) dioTurnRaf = requestAnimationFrame(step);
        else dioTurnRaf = 0;
    };
    dioTurnRaf = requestAnimationFrame(step);
}

/* ---------- ground, sky, scene assembly ---------- */

function dioTerrainActive() {
    const terr = host.terrain ? host.terrain() : null;
    return !!terr;
}

function dioMakeSceneKey(w, h) {
    const skyOn = settings().mapTerrainSky !== false ? 1 : 0;
    const bodies = skyBodiesOn() ? 1 : 0;
    let recKey = '';
    try {
        recKey = JSON.stringify(terrainStore() || {});
    } catch {
        recKey = '';
    }
    return [
        host.lastSignature() || '',
        host.layoutDepth() ?? '',
        host.layoutPlans() ? 1 : 0,
        host.layoutLots() || '',
        `${w}x${h}`,
        dioTerrainActive() ? 1 : 0,
        skyOn,
        bodies,
        host.trails() ? 1 : 0,
        recKey,
    ].join('|');
}

/** The hour's light from the scene's own clock (latest observation) and the settings. */
function dioSkyState() {
    const obs = host.atlas()?.observations?.[host.atlas().observations.length - 1] || null;
    const skyOn = settings().mapTerrainSky !== false;
    const hour = obs && Number.isFinite(obs.hour) ? obs.hour : null;
    const hasClock = hour !== null;
    const sf = skyFor(hasClock ? hour : 12);
    const tint = skyOn ? sf.tint : [1, 1, 1];
    const night = skyOn ? sf.night : 0;
    const warm = skyOn ? sf.warm : 0.15;
    const palette = skyPalette({ warm, night });
    let body = null;
    if (skyOn && skyBodiesOn() && hasClock) {
        body = skyBody({ hour, sky: skyStateOf(obs) || 'clear', date: obs?.date || '' });
    }
    const regions = Object.values(terrainStore()?.regions || {});
    const rugged = regions.length
        ? regions.reduce((sum, region) => sum + (Number(region?.rugged) || 0), 0) / regions.length
        : 0.55;
    return { obs, skyOn, hour, hasClock, sf, tint, night, warm, palette, body, rugged };
}

/**
 * The watcher seam for wall pictures: today all four walls of a room share
 * its thumbnail; the future watcher supplies a second picture for the
 * opposite walls. Shape: { N, E, S, W } image URLs.
 */
function wallPictures(node) {
    const url = node && node.stops > 0 ? host.thumbOf(node) : '';
    return { N: url, E: url, S: url, W: url };
}

const dioUnionBox = rects => {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const r of rects) {
        if (!r || !Number.isFinite(r.x) || !Number.isFinite(r.y)) continue;
        x0 = Math.min(x0, r.x);
        y0 = Math.min(y0, r.y);
        x1 = Math.max(x1, r.x + r.w);
        y1 = Math.max(y1, r.y + r.h);
    }
    if (!Number.isFinite(x0)) return { x: 0, y: 0, w: 1, h: 1 };
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
};
const dioBoxHit = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;

/** The flattened world, its pictures and the lot groups that cull together. */
function dioBuildScene(w, h, key) {
    const flat = flattenWorld(host.layout());
    const sky = dioSkyState();
    const rec = terrainStore() || {};
    const terrainOn = dioTerrainActive();
    const extent = dioramaExtent(storyBounds(host.layout()));
    const nowItem = host.derived() && host.derived().nowId ? host.layout().anchor(host.derived().nowId) : null;
    const nowKey = nowItem && nowItem.n ? nowItem.n.key : '';

    const rooms = flat.rooms.map((room, idx) => {
        const node = host.atlas().nodes[room.id] || null;
        const stopped = !!(node && node.stops > 0);
        // floors are always the Voronoi tone pattern (the mock's rule); the
        // room's picture lives on the walls only
        const walls = stopped ? wallPictures(node) : DIO_EMPTY_WALLS;
        const geo = roomGeometry(room);
        const roomKey = room.key || (node && node.key) || `room-${idx}`;
        return { ...room, idx, key: roomKey, node, stopped, walls, height: geo.height, now: roomKey === nowKey };
    });

    const pins = flat.pins.map((pin, idx) => {
        const node = host.atlas().nodes[pin.id] || null;
        const stopped = !!(node && node.stops > 0);
        const img = stopped ? host.thumbOf(node) : '';
        const pinKey = pin.key || (node && node.key) || `pin-${idx}`;
        return { ...pin, idx, key: pinKey, node, stopped, img, r: stopped ? PIN_R : 10, now: pinKey === nowKey };
    });

    const roomById = new Map(rooms.map(r => [r.id, r]));
    const pinById = new Map(pins.map(p => [p.id, p]));
    const tags = flat.tags.map(tag => ({
        ...tag,
        roomRefs: tag.rooms.map(id => roomById.get(id)).filter(Boolean),
        pinRefs: tag.pins.map(id => pinById.get(id)).filter(Boolean),
    }));

    // all non-lot containers stay on the stage as outline-only territories
    // with their names anchored on the outline's top pixel - the same blob
    // geometry and casing rule the 2D chart uses, without the filled washes
    const rootFoldOf = id => {
        let node = host.atlas().nodes[id];
        while (node && node.parentId) node = host.atlas().nodes[node.parentId];
        return node ? node.fold : '';
    };
    const containers = host.layout().order.filter(item => !item.pin && !item.lot && !item.wing && !item.attach);
    const labelLotsSet = host.labelLots() ? host.labelLots().ids : null;
    const isLotNode = node => !!labelLotsSet && labelLotsSet.has(node.id);
    const inLotNode = node => {
        for (let up = node.parentId ? host.atlas().nodes[node.parentId] : null; up; up = up.parentId ? host.atlas().nodes[up.parentId] : null) {
            if (labelLotsSet && labelLotsSet.has(up.id)) return true;
        }
        return false;
    };
    const territories = containers.map(item => {
        const node = item.n;
        const level = Number.isFinite(node.level) ? node.level : 3;
        const cls = node.kind === 'mobile' ? 'mobile' : level === 0 ? 'region' : level === 1 ? 'city' : 'plot';
        const amp = level === 0 ? 0.32 : level === 1 ? 0.26 : 0.21;
        const pure = !node.stops && !isLotNode(node) && !inLotNode(node);
        const wing = !isLotNode(node) && inLotNode(node);
        const inner = pure || wing;
        const seed = hashFold(node.fold);
        const label = level <= 1 || inner ? node.name.toUpperCase() : node.name;
        return {
            id: node.id,
            key: node.key,
            name: node.name,
            node,
            level,
            cls,
            inner,
            label,
            ax: item.ax,
            ay: item.ay,
            r: item.r,
            tint: inkTint(rec, rootFoldOf(node.id)),
            d: blob(item.ax, item.ay, item.r, seed, amp),
            top: blobTop(item.ax, item.ay, item.r, seed, amp),
            amp,
        };
    });
    const vehicles = vehicleMarkers(host.layout(), host.atlas(), host.derived());

    // journeys: the same dotted legs the 2D chart draws, laid flat on the ground
    const pointFor = id => host.layout().anchor(id);
    const walks = trailWalks(host.derived().legs, pointFor);
    const recent = host.derived().legs.slice().sort((a, b) => b.order - a.order);
    const lastLegKey = recent[0] && recent[0].key;
    const legs = walks.map(({ leg, d }) => ({
        leg,
        d,
        width: Math.min(2.2, 1.2 + leg.count * 0.25),
        last: leg.key === lastLegKey,
        ride: !!(leg.vehicle || leg.mode),
    }));
    // an unfinished journey: the story is still on the road
    if (host.derived().inTransit && host.derived().fromId) {
        const from = pointFor(host.derived().fromId);
        const b = host.viewBounds();
        if (from) {
            const angle = Math.atan2(from.ay - (b.y0 + b.y1) / 2, from.ax - (b.x0 + b.x1) / 2);
            const ex = from.ax + Math.cos(angle) * 70;
            const ey = from.ay + Math.sin(angle) * 70;
            legs.push({ leg: null, d: `M${f1(from.ax)} ${f1(from.ay)}L${f1(ex)} ${f1(ey)}`, width: 2.6, last: true, ride: true });
        }
    }

    // the culling groups: one per lot (site plate's lot id), boxes in world px
    const lotIds = [];
    for (const plate of flat.plates) if (plate.kind === 'site' && !lotIds.includes(plate.lotId)) lotIds.push(plate.lotId);
    for (const room of rooms) if (room.lotId && !lotIds.includes(room.lotId)) lotIds.push(room.lotId);
    for (const pin of pins) if (pin.lotId && !lotIds.includes(pin.lotId)) lotIds.push(pin.lotId);
    const lots = lotIds.map(id => {
        const plates = flat.plates.filter(p => p.lotId === id);
        const site = plates.find(p => p.kind === 'site') || plates[0] || null;
        const lotRooms = rooms.filter(r => r.lotId === id);
        const lotPins = pins.filter(p => p.lotId === id);
        const raw = dioUnionBox([
            ...plates.map(p => p.box),
            ...lotRooms.map(r => ({ x: r.x, y: r.y, w: r.w, h: r.h })),
            ...lotPins.map(p => ({ x: p.x - 52, y: p.y - 52, w: 104, h: 104 })),
        ]);
        const box = { x: raw.x - 24, y: raw.y - 24, w: raw.w + 48, h: raw.h + 48 };
        const maxHeight = Math.max(36, ...lotRooms.map(r => r.height));
        return { id, site, plates, rooms: lotRooms, pins: lotPins, box, maxHeight };
    });

    const scene = {
        w,
        h,
        key,
        flat,
        doors: flat.doors,
        rooms,
        pins,
        tags,
        lots,
        territories,
        vehicles,
        legs,
        nowKey,
        sky,
        terrainOn,
        extent,
        walks,
        roomByKey: new Map(rooms.map(r => [r.key, r])),
        pinByKey: new Map(pins.map(p => [p.key, p])),
        refs: null,
    };
    const camState = ensureDioCam();
    scene.svg = dioSvgMarkup(scene, camState);
    return scene;
}

function dioDefsMarkup(scene) {
    return `${lotTiles()}<clipPath id="dio-gclip"><rect id="dio-gclip-rect" x="0" y="0" width="${scene.w}" height="${scene.h}"/></clipPath>`;
}

function dioFlatMarkup(scene) {
    const tint = scene.sky.tint;
    const tintColor = `rgb(${tint.map(v => Math.round(Math.min(1, v) * 255)).join(',')})`;
    const night = scene.sky.night || 0;

    const outlineEls = [];
    for (const t of scene.territories) {
        outlineEls.push(`<path class="dio-terr-outline is-${t.cls}${t.inner ? ' is-inner' : ''}" data-node="${esc(t.key)}" data-dio-terr="${esc(t.key)}" style="--mzc-tint:${t.tint}" d="${t.d}"/>`);
    }

    const trailEls = [];
    if (host.trails()) {
        for (const t of scene.flat.trails) {
            trailEls.push(`<path class="mzc-plantrail" d="M${f1(t.ax)} ${f1(t.ay)}Q${f1((t.ax + t.bx) / 2 + 14)} ${f1((t.ay + t.by) / 2 - 14)} ${f1(t.bx)} ${f1(t.by)}"/>`);
        }
        for (const t of scene.flat.links) {
            trailEls.push(`<path class="mzc-plantrail" d="M${f1(t.ax)} ${f1(t.ay)}Q${f1((t.ax + t.bx) / 2 + 14)} ${f1((t.ay + t.by) / 2 - 14)} ${f1(t.bx)} ${f1(t.by)}"/>`);
        }
        for (const leg of scene.legs) {
            // the terrain's lit roads carry land journeys in the Diorama;
            // rides keep the dotted trail, land legs draw no solid line
            if (!leg.ride) continue;
            trailEls.push(`<path class="mzc-leg${leg.last ? ' is-last' : ''}" d="${leg.d}" style="stroke-width:${f1(leg.width)}px"/>`);
        }
    }

    const underGroups = [];
    const nightGroups = [];
    scene.lots.forEach(lot => {
        const plates = lot.plates.slice().sort((a, b) => (a.kind === 'site' ? 0 : 1) - (b.kind === 'site' ? 0 : 1));
        let under = '';
        for (const p of plates) {
            const pi = scene.flat.plates.indexOf(p);
            under += `<g transform="translate(${f1(p.ax)} ${f1(p.ay)})"><defs><mask id="dio-pm-${pi}" maskUnits="userSpaceOnUse" x="${f1(p.box.x - p.ax - 80)}" y="${f1(p.box.y - p.ay - 80)}" width="${f1(p.box.w + 160)}" height="${f1(p.box.h + 160)}"><path d="${p.d}" fill="#fff" filter="url(#mz-lotmask)"/></mask></defs><g class="mzc-lot-platewrap${p.kind === 'inner' ? ' is-inner' : ''}"><path class="mzc-lot-plate" d="${p.d}" fill="url(#${p.kind === 'inner' ? 'mz-g-bld' : 'mz-g-site'})" mask="url(#dio-pm-${pi})"/><path class="mzc-lot-edge" d="${p.d}"/></g></g>`;
        }
        for (const r of lot.rooms) {
            // every diorama floor is the tone's Voronoi tile (the mock's look) -
            // dry ground under the walls, the picture lives on the wallpaper
            under += `<rect class="mzc-roomfloor is-plain tone-${esc(r.tone)}" x="${f1(r.x)}" y="${f1(r.y)}" width="${f1(r.w)}" height="${f1(r.h)}"/>`;
        }
        for (const d of scene.doors) {
            if (d.lotId !== lot.id) continue;
            under += d.vertical
                ? `<rect class="dio-doorstrip" x="${f1(d.at - 1.6)}" y="${f1(d.start)}" width="3.2" height="${f1(d.width)}"/>`
                : `<rect class="dio-doorstrip" x="${f1(d.start)}" y="${f1(d.at - 1.6)}" width="${f1(d.width)}" height="3.2"/>`;
        }
        for (const p of lot.pins) under += `<circle class="dio-pinring" cx="${f1(p.x)}" cy="${f1(p.y)}" r="${f1(p.r + 9)}"/>`;
        underGroups.push(`<g data-dio-lotflat="${esc(lot.id)}">${under}</g>`);

        let nightParts = '';
        if (night > 0.01) {
            const glow = `rgba(232,194,122,${(0.10 + 0.32 * night).toFixed(2)})`;
            for (const p of plates) {
                if (p.kind === 'site') nightParts += `<g transform="translate(${f1(p.ax)} ${f1(p.ay)})"><path class="dio-lotglow" d="${p.d}" fill="${glow}" filter="url(#mz-lotglow)"/></g>`;
            }
        }
        if (night > 0.05) {
            const wash = `rgba(255,196,120,${(0.30 * night).toFixed(2)})`;
            for (const r of lot.rooms) nightParts += `<rect x="${f1(r.x)}" y="${f1(r.y)}" width="${f1(r.w)}" height="${f1(r.h)}" fill="${wash}"/>`;
        }
        if (nightParts) nightGroups.push(`<g data-dio-lotflat="${esc(lot.id)}">${nightParts}</g>`);
    });

    let freeRings = '';
    for (const p of scene.pins) if (!p.lotId) freeRings += `<circle class="dio-pinring" cx="${f1(p.x)}" cy="${f1(p.y)}" r="${f1(p.r + 9)}"/>`;

    const hor = scene.sky.palette?.hor || [188, 220, 240];
    const fallback = `rgb(${hor.map((v, i) => Math.round(v * 0.25 + [30, 45, 40][i] * 0.75)).join(',')})`;
    const ground = scene.terrainOn
        ? ''
        : `<rect class="dio-ground-fallback" x="-8000" y="-8000" width="16000" height="16000" fill="${fallback}"/>`;
    const tintRect = scene.terrainOn
        ? ''
        : `<rect class="dio-tint" x="0" y="0" width="10" height="10" fill="${tintColor}" style="mix-blend-mode:multiply"/>`;
    return `${ground}
<g class="dio-terrs">${outlineEls.join('')}</g>
<g class="dio-trails">${trailEls.join('')}</g>
<g class="dio-under">${underGroups.join('')}${freeRings}</g>
${tintRect}
<g class="dio-night">${nightGroups.join('')}</g>`;
}

function dioSvgMarkup(scene, camState) {
    const cam = cameraAt(camState, scene.w, scene.h);
    // Every world layer is clipped at the horizon (gclip) and the horizon fog
    // sits over all of it: nothing on the map can fly into the sky, and walls,
    // pins and labels fade out as they reach the seam.
    return `<svg class="mzc mzc-dio" data-style="contour" viewBox="0 0 ${scene.w} ${scene.h}" width="${scene.w}" height="${scene.h}" role="img" aria-label="Map of the story's places" style="--mzc-tint:${mapInk(terrainStore() || {})}"><defs>${dioDefsMarkup(scene)}</defs><g class="dio-sky"></g><g class="dio-flatwrap" clip-path="url(#dio-gclip)"><g class="dio-flat" style="isolation:isolate" transform="${flatMatrix(cam)}">${dioFlatMarkup(scene)}</g></g><g class="dio-stack" clip-path="url(#dio-gclip)"></g><g class="dio-hit" clip-path="url(#dio-gclip)"></g><g class="dio-marks" clip-path="url(#dio-gclip)"></g><g class="dio-haze"></g></svg>`;
}

function dioCollectRefs(scene, root) {
    const refs = {
        root,
        sky: root.querySelector('.dio-sky'),
        flat: root.querySelector('.dio-flat'),
        ground: root.querySelector('#dio-ground'),
        tint: root.querySelector('.dio-tint'),
        groundClip: root.querySelector('#dio-gclip-rect'),
        haze: root.querySelector('.dio-haze'),
        stack: root.querySelector('.dio-stack'),
        hit: root.querySelector('.dio-hit'),
        marks: root.querySelector('.dio-marks'),
        lotEls: new Map(),
        terrByKey: new Map(),
    };
    for (const el of root.querySelectorAll('[data-dio-lotflat]')) {
        const id = el.dataset.dioLotflat;
        if (!refs.lotEls.has(id)) refs.lotEls.set(id, []);
        refs.lotEls.get(id).push(el);
    }
    for (const el of root.querySelectorAll('[data-dio-terr]')) refs.terrByKey.set(el.dataset.dioTerr, el);
    scene.refs = refs;
}

/* ---------- the per-frame sky, stack, labels and tags ---------- */

function dioSkySvg(cam, sky, hy0, w, h, ang, terrainOn = false) {
    const pal = sky.palette;
    const zen = cssRgb(pal.zen);
    const hor = cssRgb(pal.hor);
    const night = sky.night || 0;
    const hy = Math.max(1, hy0);
    let o = `<defs><linearGradient id="dio-skg" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="${f1(hy)}"><stop offset="0" stop-color="${zen}"/><stop offset="1" stop-color="${hor}"/></linearGradient><linearGradient id="dio-fogv" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${hor}" stop-opacity=".97"/><stop offset=".5" stop-color="${hor}" stop-opacity=".55"/><stop offset="1" stop-color="${hor}" stop-opacity="0"/></linearGradient><radialGradient id="dio-sunk"><stop offset="0" stop-color="#fff2c0" stop-opacity=".9"/><stop offset=".25" stop-color="#ffd98a" stop-opacity=".45"/><stop offset="1" stop-color="#ffd98a" stop-opacity="0"/></radialGradient><radialGradient id="dio-moonk"><stop offset="0" stop-color="#cfdcff" stop-opacity=".5"/><stop offset="1" stop-color="#cfdcff" stop-opacity="0"/></radialGradient></defs>`;
    if (terrainOn) {
        /* the shader owns the land below the horizon; the sky only covers
           its own half so the canvas shows through beneath */
        const baseH = Math.max(0, Math.min(h, hy0 + 2));
        if (baseH > 0) o += `<rect width="${f1(w)}" height="${f1(baseH)}" fill="${hor}"/>`;
    } else {
        o += `<rect width="${f1(w)}" height="${f1(h)}" fill="${hor}"/>`;
    }
    if (hy > 8) {
        o += `<rect width="${f1(w)}" height="${f1(Math.min(h, hy))}" fill="url(#dio-skg)"/>`;
        // The mock's own seeded stars and the layered ridges: three depths,
        // each with its own scroll rate, frequency and faded haze colour.
        if (night > 0.04) {
            for (let i = 0; i < 110; i += 1) {
                const x = dioRnd('st', 'x', i, 0) * w;
                const y = dioRnd('st', 'y', i, 0) * hy * 0.92;
                if (y < hy - 6) {
                    const r = 0.5 + dioRnd('st', 'r', i, 0) * 0.9;
                    const op = night * (0.25 + 0.65 * dioRnd('st', 'o', i, 0));
                    o += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(2)}" fill="#fff" opacity="${op.toFixed(2)}"/>`;
                }
            }
        }
        const rugged = Number.isFinite(sky.rugged) ? sky.rugged : 0.55;
        const ampScale = 0.55 + 0.75 * rugged;
        const layers = [
            { name: 'far', step: 30, cell: 110, parallax: 5, amp: 9, shade: 0.74 + 0.18 * (1 - night) },
            { name: 'mid', step: 26, cell: 70, parallax: 10, amp: 15, shade: 0.56 + 0.22 * (1 - night) },
            { name: 'near', step: 22, cell: 44, parallax: 16, amp: 23, shade: 0.40 + 0.24 * (1 - night) },
        ];
        for (const layer of layers) {
            const col = cssRgb(pal.hor.map(v => Math.max(0, Math.min(255, Math.round(v * layer.shade)))));
            const amp = layer.amp * ampScale;
            const shiftAng = (ang || 0) * layer.parallax;
            let pts = `-10,${f1(hy + 5)}`;
            for (let x = -10; x <= w + 30; x += layer.step) {
                const shifted = x + shiftAng;
                const n = dioRnd('ridge', layer.name, 'a', Math.floor(shifted / layer.cell), 0);
                const m = dioRnd('ridge', layer.name, 'b', Math.floor(shifted / (layer.cell * 2.7)), 0);
                const hgt = amp * (0.3 + 0.7 * m) * (0.45 + 0.55 * n);
                pts += ` ${x.toFixed(1)},${(hy + 3 - hgt).toFixed(1)}`;
            }
            pts += ` ${f1(w + 12)},${f1(hy + 5)}`;
            o += `<polygon points="${pts}" fill="${col}"/>`;
        }
    }
    const bd = sky.body;
    if (bd && hy > 70) {
        const bx = (bd.x / 100) * w - ((ang || 0) - ANG_DEFAULT) * 1.2;
        const by = Math.min((bd.y / 100) * h * 1.4, hy - 22);
        if (by > 6) {
            const col = `rgb(${bd.rgb})`;
            if (bd.kind === 'moon') {
                o += `<circle cx="${f1(bx)}" cy="${f1(by)}" r="46" fill="url(#dio-moonk)"/><circle cx="${f1(bx)}" cy="${f1(by)}" r="11" fill="${col}"/>`;
            } else if (bd.kind === 'haze') {
                o += `<circle cx="${f1(bx)}" cy="${f1(by)}" r="22" fill="${col}" opacity=".32"/>`;
            } else {
                o += `<circle cx="${f1(bx)}" cy="${f1(by)}" r="70" fill="url(#dio-sunk)"/><circle cx="${f1(bx)}" cy="${f1(by)}" r="13" fill="${col}"/>`;
            }
        }
    }
    return o;
}

/** Does a full-height wall quad of another room overlap the selected room's floor? */
function dioWallHides(room, edge, cam, f, ctx) {
    if (!ctx.selPoly || !ctx.selKey || room.key === ctx.selKey) return false;
    if (!(f > -0.2)) return false;
    const q = dioSegments(room, edge, ctx.scene.doors);
    const h = room.height * ctx.zw;
    const pts = [q.p0, q.p1].flatMap(p => [dioProject(cam, p[0], p[1], 0), dioProject(cam, p[0], p[1], h)]);
    const x0 = Math.min(...pts.map(p => p[0]));
    const x1 = Math.max(...pts.map(p => p[0]));
    const y0 = Math.min(...pts.map(p => p[1]));
    const y1 = Math.max(...pts.map(p => p[1]));
    return x0 < ctx.selPoly.x1 && x1 > ctx.selPoly.x0 && y0 < ctx.selPoly.y1 && y1 > ctx.selPoly.y0;
}

/** One room's stand-up walls: plain quads, wallpaper, top and base lines. */
function dioRoomSvg(r, ctx) {
    const { cam, zw, sz } = ctx;
    const full = r.now || r.key === ctx.selKey;
    const base = DIO_WALL_RGB[r.tone] || DIO_WALL_RGB.warm;
    const wallCol = [base[0] * ctx.tint[0], base[1] * ctx.tint[1], base[2] * ctx.tint[2]];
    const edges = [0, 1, 2, 3].map(e => ({ e, f: facing(e, cam) })).sort((a, b) => b.f - a.f);
    let o = '';
    for (const { e, f } of edges) {
        let tgt = ctx.wallsMode === 'up' ? 1 : ctx.wallsMode === 'down' ? LIP : facingFactor(f, 'cutaway');
        if (ctx.wallsMode === 'cutaway' && dioWallHides(r, e, cam, f, ctx)) tgt = Math.min(tgt, LIP);
        const key = `${r.key}:${e}`;
        let cur = ctx.hm.get(key);
        if (cur === undefined) {
            cur = tgt;
            ctx.hm.set(key, cur);
        }
        if (ctx.reduced) {
            if (cur !== tgt) {
                cur = tgt;
                ctx.hm.set(key, cur);
            }
        } else if (Math.abs(cur - tgt) > 0.004) {
            const step = tweenWall(cur, tgt);
            cur = step.value;
            ctx.hm.set(key, cur);
            if (step.moving) ctx.animating = true;
        } else if (cur !== tgt) {
            cur = tgt;
            ctx.hm.set(key, cur);
        }
        const hh = r.height * cur * zw;
        if (hh < 0.6) continue;
        const q = dioSegments(r, e, ctx.scene.doors);
        const n = EDGE_NORMALS[e];
        const shade = 0.78 + 0.22 * Math.max(0, -(n[0] * cam.sa * 0.7 + n[1] * cam.ca * 0.7) + 0.3);
        const col = `rgb(${wallCol.map(v => Math.round(v * Math.min(1.25, shade + 0.1))).join(',')})`;
        const quads = q.segs.map(s => {
            const A = dioProject(cam, s.a[0], s.a[1], 0);
            const B = dioProject(cam, s.b[0], s.b[1], 0);
            const At = dioProject(cam, s.a[0], s.a[1], hh);
            const Bt = dioProject(cam, s.b[0], s.b[1], hh);
            return [A, B, Bt, At];
        });
        const poly = qd => qd.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
        for (const qd of quads) o += `<polygon points="${poly(qd)}" fill="${col}"/>`;
        if (ctx.wallpaperOn && f > -0.05 && cur * zw > 0.3) {
            const url = (r.walls && r.walls[DIO_EDGE_NAMES[e]]) || '';
            if (url) {
                const id = `dio-wc-${dioId(r.id)}-${e}`;
                const pa = dioProject(cam, q.p0[0], q.p0[1], 0);
                const pb = dioProject(cam, q.p1[0], q.p1[1], 0);
                const flip = pa[0] > pb[0];
                const p0 = flip ? pb : pa;
                const p1 = flip ? pa : pb;
                const Lw = q.len;
                const Hw = r.height;
                const m = wallpaperMatrix(p0, p1, Lw, Hw, sz);
                const op = dioSmooth(-0.05, 0.25, f).toFixed(2);
                const hot = r.key === ctx.hotKey;
                o += `<clipPath id="${id}">${quads.map(qd => `<polygon points="${poly(qd)}"/>`).join('')}</clipPath><g clip-path="url(#${id})" opacity="${op}"><g transform="${m}"><image class="mzc-roomimg${full ? ' is-full' : ''}${hot ? ' is-hot' : ''}" data-room="${esc(r.key)}" href="${esc(url)}" x="0" y="0" width="${Lw}" height="${Hw}" preserveAspectRatio="xMidYMid slice" draggable="false"/></g></g>`;
            }
        }
        for (const qd of quads) {
            o += `<polyline points="${qd[3][0].toFixed(1)},${qd[3][1].toFixed(1)} ${qd[2][0].toFixed(1)},${qd[2][1].toFixed(1)}" stroke="rgba(240,232,214,.75)" stroke-width="1" fill="none"/><line x1="${qd[0][0].toFixed(1)}" y1="${qd[0][1].toFixed(1)}" x2="${qd[1][0].toFixed(1)}" y2="${qd[1][1].toFixed(1)}" stroke="rgba(240,232,214,.35)" stroke-width="1"/>`;
        }
    }
    return o;
}

/** One upright pin: its picture on a standing disc, a ground ellipse below. */
function dioPinSvg(pin, ctx) {
    const cam = ctx.cam;
    const q = dioProject(cam, pin.x, pin.y, 0);
    const rad = Math.max(10, pin.r * cam.s * 0.9);
    const cy = q[1] - rad * 1.1;
    const cls = `mzc-pin is-dio-pin${pin.key === ctx.selKey ? ' is-sel' : ''}${pin.key === ctx.nowKey ? ' is-now' : ''}${pin.stopped ? '' : ' is-passed'}${ctx.flagged && ctx.flagged.has(pin.id) ? ' is-flag' : ''}`;
    let o = `<g class="${cls}" data-node="${esc(pin.key)}" data-dio-pin="${esc(pin.key)}">`;
    o += `<ellipse cx="${f1(q[0])}" cy="${f1(q[1] + 2)}" rx="${f1(rad * 0.9)}" ry="${f1(rad * 0.35)}" fill="#000" opacity=".35"/>`;
    o += `<circle class="mzc-pin-disc" cx="${f1(q[0])}" cy="${f1(cy)}" r="${f1(rad)}"/>`;
    if (pin.img) {
        // unique per rendered pin, never per node id: two entries can share a node
        const cid = `dio-pc-${pin.idx}`;
        o += `<clipPath id="${cid}"><circle cx="${f1(q[0])}" cy="${f1(cy)}" r="${f1(rad)}"/></clipPath><image href="${esc(pin.img)}" x="${f1(q[0] - rad)}" y="${f1(cy - rad)}" width="${f1(rad * 2)}" height="${f1(rad * 2)}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${cid})" draggable="false"/>`;
    } else if (pin.stopped) {
        // passed-through places stay plain icon-free discs; a stop with no
        // picture (or a hub) still wears the place glyph
        o += icon('map', q[0], cy, rad * 0.9);
    }
    o += `<circle class="mzc-pin-ring" cx="${f1(q[0])}" cy="${f1(cy)}" r="${f1(rad)}"/>`;
    if (ctx.flagged && ctx.flagged.has(pin.id)) {
        o += `<g class="mzc-flagdot" transform="translate(${f1(q[0] - rad * 0.7)} ${f1(cy - rad * 0.7)})"><circle r="6.5"/><text y="3.2" text-anchor="middle">!</text></g>`;
    }
    o += '</g>';
    return o;
}

/** One vehicle glyph disc: upright like a pin, at the 2D chart's trail head/berth. */
function dioVehicleSvg(v, ctx) {
    const cam = ctx.cam;
    const q = dioProject(cam, v.x, v.y, 0);
    const rad = Math.max(11, 17 * cam.s * 0.9);
    const cy = q[1] - rad * 1.1;
    const cls = `mzc-ship is-plain is-dio-vehicle${v.now || v.key === ctx.nowKey ? ' is-now' : ''}${v.key === ctx.selKey ? ' is-sel' : ''}`;
    let o = `<g class="${cls}" data-node="${esc(v.key)}" data-dio-vehicle="${esc(v.key)}">`;
    o += `<ellipse cx="${f1(q[0])}" cy="${f1(q[1] + 2)}" rx="${f1(rad * 0.9)}" ry="${f1(rad * 0.35)}" fill="#000" opacity=".35"/>`;
    o += `<circle class="mzc-pin-disc" cx="${f1(q[0])}" cy="${f1(cy)}" r="${f1(rad)}"/>`;
    o += icon(v.glyph, q[0], cy, rad * 1.15);
    o += `<circle class="mzc-pin-ring" cx="${f1(q[0])}" cy="${f1(cy)}" r="${f1(rad)}"/>`;
    if (v.children) o += `<g class="mzc-count mzc-innercount" transform="translate(${f1(q[0] + rad * 0.82)} ${f1(cy + rad * 0.82)})"><circle r="7.5"/><text y="3" text-anchor="middle">${v.children}</text></g>`;
    o += `<title>${esc(v.name)}${v.spotName ? ` \u00b7 ${esc(v.spotName)}` : ''}</title></g>`;
    return o;
}

function dioFlaggedKeys() {
    if (!host.flagsShown() || !host.atlas()) return null;
    const flagged = new Set();
    const sameFlags = host.atlas().flags.same.filter(([a, b]) => host.layout().items[a] || host.layout().items[b]);
    for (const [a, b] of sameFlags) {
        flagged.add(a);
        flagged.add(b);
    }
    Object.values(host.atlas().nodes).forEach(node => {
        if (node.resolved) return;
        if (host.atlas().flags.ambiguous.includes(node.fold) || host.atlas().flags.mobilePending.includes(node.fold)) flagged.add(node.id);
    });
    return flagged;
}

/* ---------- terrain on the Diorama ---------- */

function dioCancelMotion() {
    if (dioMotionRaf) cancelAnimationFrame(dioMotionRaf);
    dioMotionRaf = 0;
    dioMotionLast = 0;
}

function dioMarkInteracting() {
    dioInteractAt = performance.now();
    if (dioSettleTimer) clearTimeout(dioSettleTimer);
    dioSettleTimer = setTimeout(() => {
        dioSettleTimer = 0;
        if (dioramaActive() && host.win() && !host.win().hidden) dioRequestFrame();
    }, 160);
}

function dioStatusMessage(message) {
    const status = host.els().terrainStatus;
    if (!status) return;
    const dot = status.querySelector('.mz-map-terrain-dot');
    if (dot) dot.hidden = true;
    const label = status.lastElementChild;
    if (label) label.textContent = message;
    status.hidden = false;
}

function dioEnsureMotion() {
    const terr = host.terrain ? host.terrain() : null;
    const want = dioramaActive()
        && !!host.win() && !host.win().hidden
        && !!dioScene && !!dioScene.terrainOn
        && !!terr
        && !!settings().mapTerrainAnim && !settings().reducedMotion;
    if (!want) {
        dioCancelMotion();
        return;
    }
    if (dioMotionRaf) return;
    const step = now => {
        dioMotionRaf = 0;
        if (!dioramaActive() || !host.win() || host.win().hidden || !dioScene || !dioScene.terrainOn) return;
        if (!settings().mapTerrainAnim || settings().reducedMotion) return;
        if (now - dioMotionLast >= 32) {
            dioMotionLast = now;
            const cam = cameraAt(ensureDioCam(), dioScene.w, dioScene.h);
            dioDrawTerrain(dioScene, cam);
        }
        dioMotionRaf = requestAnimationFrame(step);
    };
    dioMotionLast = 0;
    dioMotionRaf = requestAnimationFrame(step);
}

function dioDrawTerrain(scene, cam) {
    const terr = host.terrain ? host.terrain() : null;
    const canvas = host.terrainCanvas ? host.terrainCanvas() : null;
    const stage = host.els().stage;
    if (host.terrainFailed && host.terrainFailed()) {
        if (canvas) canvas.hidden = true;
        dioStatusMessage('This map needs WebGL2 for its land. The chart still works.');
        return false;
    }
    if (!scene.terrainOn || !terr) {
        if (canvas) canvas.hidden = true;
        return false;
    }
    const story = storyBounds(host.layout());
    const extent = dioramaExtent(story);
    const rec = terrainStore() || {};
    let recKey = '';
    try { recKey = JSON.stringify(rec); } catch { recKey = ''; }
    const baseKey = `${host.lastSignature() || ''}|${host.layoutDepth() ?? ''}|${host.layoutPlans() ? 1 : 0}|${host.layoutLots() || ''}`;
    const sig = `dio|${baseKey}|${extent}|${recKey}`;
    if (dioTerrainSig !== sig) {
        dioTerrainSig = sig;
        const record = host.terrainRecordForDraw ? host.terrainRecordForDraw(`${baseKey}|diorama`) : rec;
        terr.updateScene({
            layout: host.layout(),
            atlas: host.atlas(),
            derived: host.derived(),
            walks: scene.walks || null,
            record,
            key: baseKey,
            mode: 'diorama',
            extent,
        });
    }
    const width = stage.clientWidth || scene.w;
    const height = stage.clientHeight || scene.h;
    const hy = horizonY(cam);
    const gb = visibleGroundRect(cam, hy);
    const skyOn = settings().mapTerrainSky !== false;
    const animate = !!settings().mapTerrainAnim && !settings().reducedMotion;
    const interact = performance.now() - dioInteractAt < 140;
    const haze = (scene.sky.palette?.hor || [188, 220, 240]).map(v => v / 255);
    const weather = weatherGroups(scene.sky.obs, {
        override: mapGroundChoice(),
        enabled: settings().mapTerrainWeather !== false,
    });
    const mist = Number(weather.mist) || 0;
    const hazeL = Math.max(40, height * (0.16 + 0.34 * mist));
    const hazeA = Math.min(1, 0.95 + 0.05 * mist);
    const drew = terr.draw({
        width,
        height,
        dpr: window.devicePixelRatio || 1,
        interact,
        time: animate ? host.terrainClock() : 0,
        fog: !!settings().mapTerrainFog,
        sky: skyOn ? scene.sky.sf : null,
        acc: mapInk(terrainStore() || {}),
        weather,
        iso: {
            cam,
            horizon: hy,
            haze,
            hazeL,
            hazeA,
            cull: { x0: gb.x, x1: gb.x + gb.w, y0: gb.y, y1: gb.y + gb.h },
        },
    });
    if (drew) {
        if (canvas) {
            canvas.hidden = false;
            canvas.dataset.draws = String((Number(canvas.dataset.draws) || 0) + 1);
        }
        const status = host.els().terrainStatus;
        if (status) status.hidden = true;
    }
    return !!drew;
}

/** One frame: sky, flat-layer transform/cull, the stand-up stack and the marks. */
function dioFrame() {
    if (!dioScene || !host.win() || host.win().hidden || !host.atlas() || !dioramaActive()) return;
    const t0 = perfNow();
    const scene = dioScene;
    const refs = scene.refs;
    const root = refs && refs.root;
    if (!root || !root.isConnected) return;
    const w = scene.w;
    const h = scene.h;
    const camState = ensureDioCam();
    if (!camState.placed) {
        const f = fitCamera(storyBounds(host.layout()), camState, w, h);
        camState.s = f.s;
        camState.fx = f.fx;
        camState.fy = f.fy;
        camState.placed = true;
    }
    const cam = cameraAt(camState, w, h);
    const zw = zoomWalls(cam.s);
    const sz = cam.s * cam.vz;
    const selKey = host.selectedKey() || '';
    const nowKey = scene.nowKey;
    const wallsMode = ['up', 'cutaway', 'down'].includes(settings().mapDioWalls) ? settings().mapDioWalls : 'cutaway';
    const wallpaperOn = settings().mapDioWallpaper !== false;
    const tagsOn = settings().mapDioTags !== false;
    const reduced = !!settings().reducedMotion;

    // 1. sky + horizon
    const hy0 = horizonY(cam);
    paint(refs.sky, dioSkySvg(cam, scene.sky, hy0, w, h, camState.ang, scene.terrainOn));

    // 2. flat layer: one transform, visible ground bounds, ground clip
    refs.flat.setAttribute('transform', flatMatrix(cam));
    const gb = visibleGroundRect(cam, hy0);
    const gAttr = [f1(gb.x), f1(gb.y), f1(gb.w), f1(gb.h)];
    if (refs.ground) {
        refs.ground.setAttribute('x', gAttr[0]);
        refs.ground.setAttribute('y', gAttr[1]);
        refs.ground.setAttribute('width', gAttr[2]);
        refs.ground.setAttribute('height', gAttr[3]);
    }
    if (refs.tint) {
        refs.tint.setAttribute('x', gAttr[0]);
        refs.tint.setAttribute('y', gAttr[1]);
        refs.tint.setAttribute('width', gAttr[2]);
        refs.tint.setAttribute('height', gAttr[3]);
    }
    if (refs.groundClip) {
        refs.groundClip.setAttribute('y', f1(hy0));
        refs.groundClip.setAttribute('height', f1(h - hy0 + 200));
    }
    // fallback-only horizon fog: the shader owns the haze when terrain is on
    if (refs.haze) {
        paint(refs.haze, !scene.terrainOn && hy0 > -150
            ? `<rect x="0" y="${f1(hy0)}" width="${f1(w)}" height="150" fill="url(#dio-fogv)"/>`
            : '');
    }
    dioDrawTerrain(scene, cam);

    // 3. culling: a lot draws when its projected box (with walls) touches the screen
    const lotVis = new Map();
    for (const lot of scene.lots) {
        const b = lot.box;
        const hh = lot.maxHeight * zw;
        let x0 = Infinity;
        let x1 = -Infinity;
        let y0 = Infinity;
        let y1 = -Infinity;
        for (const [cx, cy] of [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]]) {
            const p0 = dioProject(cam, cx, cy, 0);
            const p1 = dioProject(cam, cx, cy, hh);
            x0 = Math.min(x0, p0[0]);
            x1 = Math.max(x1, p0[0]);
            y0 = Math.min(y0, p0[1], p1[1]);
            y1 = Math.max(y1, p0[1]);
        }
        const vis = x0 < w + 80 && x1 > -80 && y0 < h + 100 && y1 > -100;
        lotVis.set(lot.id, vis);
        const els = refs.lotEls.get(lot.id);
        if (els) {
            const want = vis ? '' : 'none';
            for (const el of els) if (el.style.display !== want) el.style.display = want;
        }
    }

    // 4. selected container outlines
    for (const t of scene.territories) {
        const el = refs.terrByKey.get(t.key);
        if (el) el.classList.toggle('is-sel', selKey === t.key);
    }

    // 5. visibility lists + the selected room's projected floor
    const roomVis = new Map();
    for (const r of scene.rooms) {
        if (r.lotId && lotVis.get(r.lotId) === false) {
            roomVis.set(r, false);
            continue;
        }
        roomVis.set(r, true);
    }
    const pinVis = new Map();
    for (const p of scene.pins) {
        let vis;
        if (p.lotId && lotVis.has(p.lotId)) vis = lotVis.get(p.lotId) !== false;
        else {
            const q = dioProject(cam, p.x, p.y, 0);
            vis = q[0] > -60 && q[0] < w + 60 && q[1] > -60 && q[1] < h + 180;
        }
        pinVis.set(p, vis);
    }
    const selRoom = selKey ? scene.roomByKey.get(selKey) || null : null;
    let selPoly = null;
    if (selRoom && roomVis.get(selRoom)) {
        const q = [[selRoom.x, selRoom.y], [selRoom.x + selRoom.w, selRoom.y], [selRoom.x + selRoom.w, selRoom.y + selRoom.h], [selRoom.x, selRoom.y + selRoom.h]]
            .map(([x, y]) => dioProject(cam, x, y, 0));
        selPoly = {
            x0: Math.min(...q.map(p => p[0])),
            x1: Math.max(...q.map(p => p[0])),
            y0: Math.min(...q.map(p => p[1])),
            y1: Math.max(...q.map(p => p[1])),
        };
    }

    // 6. the stand-up stack: rooms and pins in exact painter order
    const flagged = host.flagsShown() ? dioFlaggedKeys() : null;
    const ctx = {
        cam, zw, sz, scene, hm: dioWall, wallsMode, wallpaperOn, selKey, nowKey, selPoly,
        tint: scene.sky.tint, reduced, hotKey: dioHotKey, flagged, animating: false,
    };
    const items = [];
    for (const r of scene.rooms) {
        if (roomVis.get(r)) items.push({ kind: 'room', r, x: r.x, y: r.y, w: r.w, h: r.h });
    }
    for (const p of scene.pins) {
        if (pinVis.get(p)) items.push({ kind: 'pin', p, x: p.x - p.r, y: p.y - p.r, w: p.r * 2, h: p.r * 2 });
    }
    let stack = '';
    for (const it of dioOrder(items, cam)) {
        stack += it.kind === 'pin' ? dioPinSvg(it.p, ctx) : dioRoomSvg(it.r, ctx);
    }
    for (const v of scene.vehicles) {
        const q = dioProject(cam, v.x, v.y, 0);
        if (q[0] < -80 || q[0] > w + 80 || q[1] < -80 || q[1] > h + 80 + 40) continue;
        stack += dioVehicleSvg(v, ctx);
    }
    paint(refs.stack, stack);

    // 7. floor hit polygons (data only; clicks resolve geometrically)
    let hit = '';
    for (const r of scene.rooms) {
        if (!roomVis.get(r)) continue;
        const q = [[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]].map(([x, y]) => dioProject(cam, x, y, 0));
        hit += `<polygon data-room="${esc(r.key)}" data-node="${esc(r.key)}" points="${q.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ')}" fill="transparent"/>`;
    }
    paint(refs.hit, hit);

    // 5. marks: tag leaders, room labels, pin labels, tag texts
    let roomLabels = '';
    for (const r of scene.rooms) {
        if (!roomVis.get(r)) continue;
        const q = [[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]].map(([x, y]) => dioProject(cam, x, y, 0));
        const bx0 = Math.min(...q.map(p => p[0]));
        const bx1 = Math.max(...q.map(p => p[0]));
        const by0 = Math.min(...q.map(p => p[1]));
        const by1 = Math.max(...q.map(p => p[1]));
        const f = fitLabel(r.name, (bx1 - bx0) * 0.7 / cam.s, (by1 - by0) * 0.9 / cam.s);
        const size = f.size * cam.s;
        if (size < 5.5) continue;
        const lh = size * 1.15;
        const cx = (bx0 + bx1) / 2;
        const cy = (by0 + by1) / 2 + size * 0.35 - (f.lines.length - 1) * lh / 2;
        roomLabels += `<text class="mzc-roomlabel" data-thread-room="${esc(r.key)}" x="${f1(cx)}" y="${f1(cy)}" text-anchor="middle" font-size="${f1(size)}" font-weight="600" stroke-width="${f1(size * 0.34)}">${f.lines.map((line, i) => `<tspan x="${f1(cx)}"${i ? ` dy="${f1(lh)}"` : ''}>${esc(line)}</tspan>`).join('')}</text>`;
    }

    let pinLabels = '';
    const pinObstacles = [];
    for (const p of scene.pins) {
        if (!pinVis.get(p)) continue;
        const q = dioProject(cam, p.x, p.y, 0);
        const rad = Math.max(10, p.r * cam.s * 0.9);
        pinObstacles.push({ x0: q[0] - rad, x1: q[0] + rad, y0: q[1] - rad * 2.1, y1: q[1] + rad * 0.4 });
        if (!p.showLabel || cam.s <= 0.7) continue;
        const lines = labelLines(p.name, 16);
        const size = 10;
        const baseY = q[1] + rad * 0.4 + 12;
        const width = Math.max(...lines.map(line => dioTextWidth(line, size, 500, 0))) + 4;
        for (let li = 0; li < lines.length; li += 1) {
            pinLabels += `<text class="mzc-pin-label" data-thread-node="${esc(p.key)}" x="${f1(q[0])}" y="${f1(baseY + li * 11)}" text-anchor="middle" font-size="${size}" font-weight="500">${esc(lines[li])}</text>`;
        }
        pinObstacles.push({ x0: q[0] - width / 2, x1: q[0] + width / 2, y0: baseY - 9, y1: baseY + (lines.length - 1) * 11 + 4 });
    }

    let leaders = '';
    let tagTexts = '';
    const placed = [];
    if (tagsOn) {
        const tagOrder = scene.tags.slice().sort((a, b) => (a.kind === 'site' ? 0 : 1) - (b.kind === 'site' ? 0 : 1));
        for (const tag of tagOrder) {
            if (tag.kind === 'inner' && cam.s < 0.8) continue;
            if (tag.lotId && lotVis.get(tag.lotId) === false) continue;
            let ax;
            let ay;
            if (!tag.roomRefs.length && tag.pinRefs.length) {
                ax = tag.pinRefs.reduce((sum, p) => sum + p.x, 0) / tag.pinRefs.length;
                ay = tag.pinRefs.reduce((sum, p) => sum + p.y, 0) / tag.pinRefs.length;
            } else {
                ax = tag.box.x + tag.box.w / 2;
                ay = tag.box.y + tag.box.h / 2;
            }
            const A = dioProject(cam, ax, ay, 0);
            if (A[0] < -80 || A[0] > w + 80 || A[1] < -80 || A[1] > h + 160) continue;
            let top = A[1];
            for (const r of tag.roomRefs) {
                if (!roomVis.get(r)) continue;
                const z = r.height * zw;
                for (const [px, py] of [[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]]) {
                    top = Math.min(top, dioProject(cam, px, py, z)[1]);
                }
            }
            for (const p of tag.pinRefs) {
                if (!pinVis.get(p)) continue;
                const q = dioProject(cam, p.x, p.y, 0);
                top = Math.min(top, q[1] - Math.max(10, p.r * cam.s * 0.9) * 2.2);
            }
            const site = tag.kind === 'site';
            const size = site ? 12.5 : 8.6;
            const ls = site ? 0.05 : 0.16;
            const text = site ? tag.name : tag.name.toUpperCase();
            const bw = dioTextWidth(text, size, 650, ls) + 12;
            const hgt = size + 8;
            let y = top - (site ? 26 : 16) - hgt;
            const boxAt = () => ({ x0: A[0] - bw / 2, x1: A[0] + bw / 2, y0: y, y1: y + hgt });
            for (let k = 0; k < 8 && (placed.some(b => dioBoxHit(boxAt(), b)) || pinObstacles.some(b => dioBoxHit(boxAt(), b))); k += 1) y -= hgt + 4;
            placed.push(boxAt());
            const ty = y + hgt / 2 + size * 0.36;
            const cls = site ? 'site' : 'inner';
            leaders += `<line class="dio-leader-line is-${cls}" x1="${f1(A[0])}" y1="${f1(y + hgt)}" x2="${f1(A[0])}" y2="${f1(A[1])}"/><ellipse class="dio-leader-ring is-${cls}" cx="${f1(A[0])}" cy="${f1(A[1])}" rx="4" ry="2"/><circle class="dio-leader-dot is-${cls}" cx="${f1(A[0])}" cy="${f1(A[1])}" r="1.6"/>`;
            tagTexts += `<text class="dio-tag is-${cls}" x="${f1(A[0])}" y="${f1(ty)}" text-anchor="middle" font-size="${size}">${esc(text)}</text>`;
        }
    }

    // container labels: anchored on the outline's top pixel (the anchor pin
    // stays fixed there), upright in screen space. They nudge upward/outward
    // around tags, pins and each other, with a thin leader when displaced.
    let terrLeaders = '';
    let terrPins = '';
    let terrNames = '';
    for (const t of scene.territories) {
        const A = dioProject(cam, t.top.x, t.top.y, 0);
        if (A[0] < -220 || A[0] > w + 220 || A[1] < -80 || A[1] > h + 80) continue;
        const isRegion = t.level === 0;
        const isCity = t.level === 1;
        const size = isRegion
            ? clampNum(34 * cam.s, 12, 58)
            : isCity
                ? clampNum(15 * cam.s, 10, 22)
                : clampNum((t.inner ? 9.4 : 12.5) * cam.s, 9, 17);
        const weight = isRegion ? 600 : 650;
        const ls = isRegion ? 0.3 : isCity ? 0.12 : t.inner ? 0.14 : 0.04;
        const text = t.label;
        const bw = dioTextWidth(text, size, weight, ls) + 10;
        const hgt = size * 1.2 + 4;
        const gap = 9;
        const defX = A[0] - bw / 2;
        const defY = A[1] - gap - hgt;
        const candidates = [{ x: defX, y: defY }];
        for (let k = 1; k <= 14; k += 1) {
            const up = k * (hgt + 4);
            candidates.push({ x: defX, y: defY - up });
            const side = Math.ceil(k / 2) * Math.max(22, bw * 0.3);
            candidates.push({ x: defX - side, y: defY - up * 0.55 });
            candidates.push({ x: defX + side, y: defY - up * 0.55 });
        }
        candidates.push({ x: defX, y: A[1] + gap + 4 });
        let pick = null;
        for (const c of candidates) {
            const x = clampNum(c.x, 4, Math.max(4, w - bw - 4));
            const y = clampNum(c.y, 4, Math.max(4, h - hgt - 4));
            const box = { x0: x, x1: x + bw, y0: y, y1: y + hgt };
            if (!placed.some(b => dioBoxHit(box, b)) && !pinObstacles.some(b => dioBoxHit(box, b))) {
                pick = { box };
                break;
            }
        }
        if (!pick) {
            // never drop a visible container label: keep the last clamped slot
            const x = clampNum(defX, 4, Math.max(4, w - bw - 4));
            const y = clampNum(defY - 14 * (hgt + 4), 4, Math.max(4, h - hgt - 4));
            pick = { box: { x0: x, x1: x + bw, y0: y, y1: y + hgt } };
        }
        placed.push(pick.box);
        const box = pick.box;
        const cx = (box.x0 + box.x1) / 2;
        const baseline = box.y0 + hgt / 2 + size * 0.36;
        const nameCls = isRegion ? 'is-region' : isCity ? 'is-city' : t.inner ? 'is-inner' : 'is-site';
        const strokeW = size * (isRegion ? 0.06 : isCity ? 0.2 : 0.3);
        const lx = clampNum(A[0], box.x0 + 6, box.x1 - 6);
        const ly = box.y1;
        const displaced = Math.abs(box.x0 - defX) > 0.5 || Math.abs(box.y0 - defY) > 0.5;
        const leaderDist = Math.hypot(lx - A[0], ly - A[1]);
        if (displaced || leaderDist > gap + 6) {
            terrLeaders += `<line class="dio-terr-leader" x1="${f1(A[0])}" y1="${f1(A[1])}" x2="${f1(lx)}" y2="${f1(ly)}" style="--mzc-tint:${t.tint}"/>`;
        }
        terrPins += `<g class="dio-terr-mark" data-node="${esc(t.key)}" data-dio-terranchor="${esc(t.key)}" style="--mzc-tint:${t.tint}"><circle class="dio-terr-pinring" cx="${f1(A[0])}" cy="${f1(A[1])}" r="5"/><circle class="dio-terr-pin" cx="${f1(A[0])}" cy="${f1(A[1])}" r="2.2"/></g>`;
        terrNames += `<text class="dio-terr-name ${nameCls}" data-node="${esc(t.key)}" x="${f1(cx)}" y="${f1(baseline)}" text-anchor="middle" font-size="${f1(size)}" font-weight="${weight}" stroke-width="${f1(strokeW)}" style="--mzc-tint:${t.tint}">${esc(text)}</text>`;
    }

    paint(refs.marks, `${terrLeaders}${leaders}${terrPins}${roomLabels}${pinLabels}${terrNames}${tagTexts}`);
    host.threadsOverlay()?.syncDiorama({
        atlas: host.atlas(),
        layout: host.layout(),
        scene,
        cam,
        thread: host.threadsUi()?.activeThread() || null,
        last: host.threadsUi()?.activeLast() || null,
        inside: !!host.insideKey(),
    });

    // 9. compass, slider readouts, and keep animating while walls settle
    syncDioValues();
    if (ctx.animating) dioRequestFrame();
    dioEnsureMotion();
    if (PERF_DEBUG && perfNow() - t0 > 24) perfLog('diorama.frame', perfNow() - t0, `(rooms=${scene.rooms.length} pins=${scene.pins.length})`);
}

/* ---------- the diorama's input ---------- */

function dioEventPoint(event) {
    const r = host.els().chart.getBoundingClientRect();
    const w = dioScene ? dioScene.w : 1;
    const h = dioScene ? dioScene.h : 1;
    return {
        x: (event.clientX - r.left) * (w / Math.max(1, r.width)),
        y: (event.clientY - r.top) * (h / Math.max(1, r.height)),
        sx: w / Math.max(1, r.width),
        sy: h / Math.max(1, r.height),
    };
}

function dioPanBy(dx, dy) {
    const cam = ensureDioCam();
    const prev = { fx: cam.fx, fy: cam.fy };
    const dims = dioScene ? { w: dioScene.w, h: dioScene.h } : dioStageSize();
    const c = cameraAt(cam, dims.w, dims.h);
    const a = dioUnproject(c, 0, 0);
    const b = dioUnproject(c, -dx, -dy);
    cam.fx += b[0] - a[0];
    cam.fy += b[1] - a[1];
    cam.placed = true;
    clampFocus(cam, host.viewBounds(), prev);
    dioMarkInteracting();
}

function dioZoomAt(cx, cy, factor) {
    const cam = ensureDioCam();
    const prev = { fx: cam.fx, fy: cam.fy };
    const dims = dioScene ? { w: dioScene.w, h: dioScene.h } : dioStageSize();
    const fitS = fitCamera(host.viewBounds(), cam, dims.w, dims.h).s;
    const next = clampNum(cam.s * factor, zoomFloor(fitS), ZOOM_MAX);
    if (!Number.isFinite(next) || next === cam.s) return;
    const c = cameraAt(cam, dims.w, dims.h);
    const g = dioUnproject(c, cx, cy, cam.s);
    cam.s = next;
    const c2 = cameraAt(cam, dims.w, dims.h);
    const h = dioUnproject(c2, cx, cy, next);
    cam.fx += g[0] - h[0];
    cam.fy += g[1] - h[1];
    cam.placed = true;
    clampFocus(cam, host.viewBounds(), prev);
    dioMarkInteracting();
}

/** What is under a screen point: a vehicle, a pin, a container's anchor pin, a room floor, or a node element. */
function dioPickAt(clientX, clientY) {
    if (!dioScene) return null;
    const rect = host.els().chart.getBoundingClientRect();
    const sx = (clientX - rect.left) * (dioScene.w / Math.max(1, rect.width));
    const sy = (clientY - rect.top) * (dioScene.h / Math.max(1, rect.height));
    const camState = ensureDioCam();
    const cam = cameraAt(camState, dioScene.w, dioScene.h);
    let best = null;
    let bestKind = 'pin';
    let bestD = Infinity;
    for (const v of dioScene.vehicles || []) {
        const q = dioProject(cam, v.x, v.y, 0);
        const rad = Math.max(11, 17 * cam.s * 0.9);
        const cy = q[1] - rad * 1.1;
        const d = Math.hypot(sx - q[0], sy - cy);
        if (d <= rad * 1.05 && d < bestD) {
            bestD = d;
            best = v.key;
            bestKind = 'vehicle';
        }
    }
    for (const pin of dioScene.pins) {
        const q = dioProject(cam, pin.x, pin.y, 0);
        const rad = Math.max(10, pin.r * cam.s * 0.9);
        const cy = q[1] - rad * 1.1;
        const d = Math.hypot(sx - q[0], sy - cy);
        if (d <= rad * 1.05 && d < bestD) {
            bestD = d;
            best = pin.key;
            bestKind = 'pin';
        }
    }
    if (best) return { kind: bestKind, key: best };
    let terrBest = null;
    let terrD = 11;
    for (const t of dioScene.territories || []) {
        const q = dioProject(cam, t.top.x, t.top.y, 0);
        const d = Math.hypot(sx - q[0], sy - q[1]);
        if (d <= terrD) {
            terrD = d;
            terrBest = t.key;
        }
    }
    if (terrBest) return { kind: 'territory', key: terrBest };
    const [gx, gy] = dioUnproject(cam, sx, sy);
    for (const r of dioScene.rooms) {
        if (gx >= r.x && gx <= r.x + r.w && gy >= r.y && gy <= r.y + r.h) return { kind: 'room', key: r.key };
    }
    const el = document.elementFromPoint(clientX, clientY);
    const nodeEl = el && el.closest ? el.closest('[data-node]') : null;
    if (nodeEl && nodeEl.dataset && nodeEl.dataset.node) return { kind: 'node', key: nodeEl.dataset.node };
    return null;
}

function dioSetHot(key) {
    if (key === dioHotKey) return;
    const prev = dioHotKey;
    dioHotKey = key;
    const root = dioRootEl;
    if (!root) return;
    const toggle = (k, on) => {
        if (!k) return;
        let sel;
        try {
            sel = `.mzc-roomimg[data-room="${CSS.escape(k)}"]`;
        } catch {
            return;
        }
        root.querySelectorAll(sel).forEach(el => el.classList.toggle('is-hot', on));
    };
    toggle(prev, false);
    toggle(key, true);
}

function dioStartPinch() {
    const ids = [...dioPointers.keys()].slice(0, 2);
    const a = dioPointers.get(ids[0]);
    const b = dioPointers.get(ids[1]);
    if (!a || !b) return null;
    const rect = host.els().chart.getBoundingClientRect();
    const sxScale = dioScene.w / Math.max(1, rect.width);
    const syScale = dioScene.h / Math.max(1, rect.height);
    const ax = (a.clientX - rect.left) * sxScale;
    const ay = (a.clientY - rect.top) * syScale;
    const bx = (b.clientX - rect.left) * sxScale;
    const by = (b.clientY - rect.top) * syScale;
    return {
        mode: 'pinch',
        ids,
        prevDist: Math.hypot(bx - ax, by - ay) || 1,
        prevAngle: Math.atan2(by - ay, bx - ax) * 180 / Math.PI,
        prevMid: { x: (ax + bx) / 2, y: (ay + by) / 2 },
    };
}

function dioPinchMove() {
    const g = dioGesture;
    if (!g || g.mode !== 'pinch' || !dioScene) return;
    const a = dioPointers.get(g.ids[0]);
    const b = dioPointers.get(g.ids[1]);
    if (!a || !b) return;
    const rect = host.els().chart.getBoundingClientRect();
    const w = dioScene.w;
    const h = dioScene.h;
    const sxScale = w / Math.max(1, rect.width);
    const syScale = h / Math.max(1, rect.height);
    const ax = (a.clientX - rect.left) * sxScale;
    const ay = (a.clientY - rect.top) * syScale;
    const bx = (b.clientX - rect.left) * sxScale;
    const by = (b.clientY - rect.top) * syScale;
    const dist = Math.hypot(bx - ax, by - ay) || 1;
    const angDeg = Math.atan2(by - ay, bx - ax) * 180 / Math.PI;
    const mid = { x: (ax + bx) / 2, y: (ay + by) / 2 };
    const cam = ensureDioCam();
    const prevFocus = { fx: cam.fx, fy: cam.fy };
    const camBefore = cameraAt(cam, w, h);
    const fitS = fitCamera(host.viewBounds(), cam, w, h).s;
    const g0 = dioUnproject(camBefore, g.prevMid.x, g.prevMid.y, cam.s);
    let dAng = angDeg - g.prevAngle;
    while (dAng > 180) dAng -= 360;
    while (dAng < -180) dAng += 360;
    cam.ang = (((cam.ang + dAng) % 360) + 360) % 360;
    cam.s = clampNum(cam.s * (dist / g.prevDist), zoomFloor(fitS), ZOOM_MAX);
    const camAfter = cameraAt(cam, w, h);
    const g1 = dioUnproject(camAfter, g.prevMid.x, g.prevMid.y, cam.s);
    cam.fx += g0[0] - g1[0];
    cam.fy += g0[1] - g1[1];
    const dmsx = mid.x - g.prevMid.x;
    const dmsy = mid.y - g.prevMid.y;
    if (dmsx || dmsy) {
        const camNow = cameraAt(cam, w, h);
        const p0 = dioUnproject(camNow, 0, 0);
        const p1 = dioUnproject(camNow, -dmsx, -dmsy);
        cam.fx += p1[0] - p0[0];
        cam.fy += p1[1] - p0[1];
    }
    cam.placed = true;
    clampFocus(cam, host.viewBounds(), prevFocus);
    g.prevDist = dist;
    g.prevAngle = angDeg;
    g.prevMid = mid;
    dioMarkInteracting();
    syncDioValues();
    dioRequestFrame();
}

let dioSuppressClick = 0;

function onDioPointerDown(event) {
    if (!dioramaActive() || !dioScene) return;
    const root = dioRootEl;
    if (!root) return;
    dioCancelAnim();
    try {
        root.setPointerCapture(event.pointerId);
    } catch { /* the pointer went away mid-gesture */ }
    dioPointers.set(event.pointerId, { clientX: event.clientX, clientY: event.clientY });
    if (event.pointerType === 'touch' && dioPointers.size >= 2) {
        dioGesture = dioStartPinch();
        dioSuppressClick = performance.now() + 400;
        return;
    }
    let mode = 'pan';
    if (event.pointerType !== 'touch') {
        if (event.button === 2 || event.altKey) mode = 'rotate';
        else if (event.button === 1) mode = 'tilt';
    }
    const selectable = event.pointerType === 'touch' || (event.button === 0 && !event.altKey);
    dioGesture = {
        mode,
        pointerId: event.pointerId,
        lastX: event.clientX,
        lastY: event.clientY,
        moved: 0,
        button: event.button,
        touch: event.pointerType === 'touch',
        selectable,
    };
    if (mode !== 'pan' || event.button === 1) event.preventDefault();
}

function onDioPointerMove(event) {
    if (!dioramaActive() || !dioScene) return;
    const prev = dioPointers.get(event.pointerId);
    if (prev) {
        prev.clientX = event.clientX;
        prev.clientY = event.clientY;
    }
    const g = dioGesture;
    if (!g) {
        if (event.pointerType !== 'touch') {
            const pick = dioPickAt(event.clientX, event.clientY);
            dioSetHot(pick && pick.kind === 'room' ? pick.key : '');
        }
        return;
    }
    if (g.mode === 'pinch') {
        dioPinchMove();
        return;
    }
    if (g.pointerId !== event.pointerId) return;
    const dx0 = event.clientX - g.lastX;
    const dy0 = event.clientY - g.lastY;
    g.lastX = event.clientX;
    g.lastY = event.clientY;
    g.moved += Math.abs(dx0) + Math.abs(dy0);
    const pt = dioEventPoint(event);
    const dx = dx0 * pt.sx;
    const dy = dy0 * pt.sy;
    const cam = ensureDioCam();
    if (g.mode === 'rotate') {
        cam.ang = (((cam.ang + dx * 0.4) % 360) + 360) % 360;
    } else if (g.mode === 'tilt') {
        cam.elev = clampNum(cam.elev - dy * 0.25, TILT_MIN, TILT_MAX);
    } else {
        dioPanBy(dx, dy);
    }
    dioMarkInteracting();
    syncDioValues();
    dioRequestFrame();
}

function onDioPointerUp(event) {
    const wasDown = dioPointers.has(event.pointerId);
    dioPointers.delete(event.pointerId);
    const g = dioGesture;
    if (!wasDown) return;
    if (g && g.mode === 'pinch') {
        if (dioPointers.size < 2) {
            if (dioPointers.size === 1) {
                // one finger still down: keep panning, never click on lift
                const [id, p] = [...dioPointers.entries()][0];
                dioGesture = { mode: 'pan', pointerId: id, lastX: p.clientX, lastY: p.clientY, moved: 99, button: 0, touch: true, selectable: false };
            } else {
                dioGesture = null;
            }
        }
        return;
    }
    if (!g || g.pointerId !== event.pointerId) {
        if (!dioPointers.size) dioGesture = null;
        return;
    }
    dioGesture = null;
    if (!g.selectable) return;
    if (g.moved >= (g.touch ? 8 : 4)) return;
    if (g.touch && performance.now() < dioSuppressClick) return;
    if (event.type === 'pointercancel') return;
    const pick = dioPickAt(event.clientX, event.clientY);
    host.select(pick && pick.key ? pick.key : null, false);
}

function onDioWheel(event) {
    if (!dioramaActive() || !dioScene) return;
    event.preventDefault();
    dioCancelAnim();
    const pt = dioEventPoint(event);
    const factor = Math.exp(-event.deltaY * 0.0012);
    dioZoomAt(pt.x, pt.y, factor);
    dioMarkInteracting();
    syncDioValues();
    dioRequestFrame();
}

function bindDioramaChart(root) {
    if (!root || dioBoundRoot === root) return;
    dioBoundRoot = root;
    dioPointers.clear();
    dioGesture = null;
    root.addEventListener('contextmenu', event => event.preventDefault());
    root.addEventListener('pointerdown', onDioPointerDown);
    root.addEventListener('pointermove', onDioPointerMove);
    root.addEventListener('pointerup', onDioPointerUp);
    root.addEventListener('pointercancel', onDioPointerUp);
    root.addEventListener('pointerleave', () => {
        if (!dioPointers.size) dioSetHot('');
    });
    root.addEventListener('wheel', onDioWheel, { passive: false });
}

/** drawChart's diorama arm: static scene once, then a camera frame. */
function drawDioramaChart() {
    if (host.win().hidden || !host.atlas() || !host.layout()) return;
    if (host.ensureTerrain) host.ensureTerrain();
    const t0 = perfNow();
    const dims = dioStageSize();
    const width = host.els().stage.clientWidth || dims.w;
    const height = host.els().stage.clientHeight || dims.h;
    const cam = ensureDioCam();
    if (!host.view().placed || !cam.placed) {
        const f = fitCamera(storyBounds(host.layout()), cam, width, height);
        cam.s = f.s;
        cam.fx = f.fx;
        cam.fy = f.fy;
        cam.placed = true;
        host.view().placed = true;
    }
    const key = dioMakeSceneKey(width, height);
    const existing = host.els().chart.querySelector('.mzc.mzc-dio');
    if (!existing || existing !== dioRootEl || dioSceneKey !== key || !dioScene) {
        const tBuild = perfNow();
        const scene = dioBuildScene(width, height, key);
        const wrote = paint(host.els().chart, scene.svg);
        dioRootEl = host.els().chart.querySelector('.mzc.mzc-dio');
        dioScene = scene;
        dioSceneKey = key;
        if (dioRootEl) {
            dioCollectRefs(scene, dioRootEl);
            bindDioramaChart(dioRootEl);
            if (wrote) {
                // a rebuilt root starts its wall tweens at the target
                dioWall.clear();
            }
        }
        if (PERF_DEBUG) perfLog('diorama.static', perfNow() - tBuild, `(rooms=${scene.rooms.length} pins=${scene.pins.length} lots=${scene.lots.length} wrote=${wrote ? 1 : 0} chars=${scene.svg.length})`);
    }
    dioFrame();
    if (PERF_DEBUG) perfLog('drawDiorama.total', perfNow() - t0, `(size=${width}x${height})`);
}
    return {
        active: dioramaActive,
        stageSize: dioStageSize,
        ensureCam: ensureDioCam,
        reset: dioReset,
        requestFrame: dioRequestFrame,
        cancelAnim: dioCancelAnim,
        cancelTurn: dioCancelTurn,
        cancelWork() {
            if (dioRaf) cancelAnimationFrame(dioRaf);
            dioRaf = 0;
            if (dioSettleTimer) clearTimeout(dioSettleTimer);
            dioSettleTimer = 0;
            dioCancelMotion();
            dioCancelAnim();
        },
        invalidateTerrain() { dioTerrainSig = ''; },
        syncValues: syncDioValues,
        glideTo: dioGlideTo,
        turnBy: dioTurnBy,
        zoomBy(direction) {
            const cam = ensureDioCam();
            const dims = dioStageSize();
            const fitS = fitCamera(host.viewBounds(), cam, dims.w, dims.h).s;
            const next = clampNum(cam.s * (direction > 0 ? 1.35 : 1 / 1.35), zoomFloor(fitS), ZOOM_MAX);
            dioGlideTo({ s: next });
        },
        panToItem(item) {
            const cam = ensureDioCam();
            dioGlideTo({ fx: item.ax, fy: item.ay, s: Math.max(cam.s, item.pin ? 1.4 : 0.9) });
        },
        panToNow(item) {
            const cam = ensureDioCam();
            dioGlideTo({ fx: item.ax, fy: item.ay, s: Math.max(cam.s, 1.3) });
        },
        fit() {
            const cam = ensureDioCam();
            const dims = dioStageSize();
            dioGlideTo(fitCamera(storyBounds(host.layout()), cam, dims.w, dims.h));
        },
        setTilt(value) {
            const cam = ensureDioCam();
            dioCancelAnim();
            cam.elev = clampNum(value, TILT_MIN, TILT_MAX);
            dioMarkInteracting();
            dioRequestFrame();
        },
        drawChart: drawDioramaChart,
    };
}
