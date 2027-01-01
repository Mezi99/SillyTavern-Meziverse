/**
 * The World3D stage: the 4th map mode's Three.js lab renderer.
 *
 * Mirrors `createDiorama`'s host contract so map.js's `stage` facade can
 * dispatch between the two. It draws the map's map-level places (lots and
 * standalone places from mapplaces.js) as a hybrid illustrated 3D miniature:
 * an organic relief island with a painted ground map and sea, buildings,
 * roofs, roads, trees, far landmarks and agent-listed context places - all
 * driven by the Map Agent's `worldSpec` (chatMetadata.meziverse.world). No
 * genre heuristics live here: colours, architecture, atmosphere and
 * surroundings come from the agent's spec; this file only turns the spec into
 * geometry and texture and validates bounds.
 *
 * Three.js is loaded lazily (dynamic import of the vendored module) and only
 * when `world3d` is first drawn. If the import or WebGL2 fails the stage
 * reports `fallback() === true` and the map's facade hands the chart to the
 * Diorama renderer, so the mode never shows a blank stage.
 *
 * The camera is an orthographic Three.js camera built to match
 * `mapiso.project` pixel for pixel (same ang/elev/s/fx/fy camera state as the
 * diorama), so the DOM label overlay lines up with the 3D geometry and all
 * the existing map controls (tilt slider, turn dial, zoom, fit, Now, Q/E)
 * keep working unchanged.
 */

import {
    ANG_DEFAULT,
    TILT_DEFAULT,
    TILT_MAX,
    TILT_MIN,
    ZOOM_MAX,
    cameraAt,
    clampFocus,
    fitCamera,
    project,
    unproject,
    zoomFloor,
} from './mapiso.js';
import { storyBounds } from './mapstage.js';
import { buildMapPlaces } from './mapplaces.js';
import { promotedAnchors } from './worldidentity.js';
import { travelOffer } from './maptravel.js';
import { mapMode, settings, mapTravelTemplate, mapAgentOn } from './settings.js';
import { worldStore, currentChatId, stComposer } from './st.js';
import { daypart } from './scene.js';
import { weatherAutoTag } from './terrainweather.js';
import { WEATHERS, resolveWorldSpec } from './worldspec.js';

const LOG = '[Meziverse world3d]';
const DIST_UNIT = 92;      // world px per context-place distance unit
const FLOOR_H = 25;        // world px per building floor
const GROUND_Z = 1.2;      // top of the flat built-up ground (terrain flat zone is z=0)
const WATER_Z = -9;
const CAM_D = 6000;        // how far the orthographic camera sits back along its view axis
const MARGIN = 300;
const WINDOW_CAP = 2600;
const PERF = typeof location !== 'undefined' && new URLSearchParams(location.search).has('mz3dperf');
const IS_COARSE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

const clampNum = (v, lo, hi) => Math.max(lo, Math.min(hi, Number.isFinite(Number(v)) ? Number(v) : lo));
const perfNow = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());

/* ---------- deterministic noise and dice (no Math.random: a chat rebuilds identically) ---------- */

function hashStr(s) {
    let h = 2166136261;
    const str = String(s);
    for (let i = 0; i < str.length; i += 1) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

function rnd01(...parts) {
    let h = hashStr(parts.join('|'));
    h += 0x6D2B79F5;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function randFrom(seed) {
    let a = seed >>> 0;
    return () => {
        a = a + 0x6D2B79F5 | 0;
        let t = Math.imul(a ^ a >>> 15, 1 | a);
        t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
        return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
}

function hash2(ix, iy, seed) {
    let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iy | 0, 668265263) ^ Math.imul(seed | 0, 2246822519);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function vnoise(x, y, seed) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const a = hash2(ix, iy, seed);
    const b = hash2(ix + 1, iy, seed);
    const c = hash2(ix, iy + 1, seed);
    const d = hash2(ix + 1, iy + 1, seed);
    return (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sy;
}

function fbm(x, y, seed, octaves = 3) {
    let sum = 0;
    let amp = 0.55;
    let freq = 1;
    let norm = 0;
    for (let i = 0; i < octaves; i += 1) {
        sum += vnoise(x * freq, y * freq, seed + i * 131) * amp;
        norm += amp;
        amp *= 0.5;
        freq *= 2.03;
    }
    return sum / norm;
}

const DIR_VEC = {
    n: [0, -1], ne: [0.7071, -0.7071], e: [1, 0], se: [0.7071, 0.7071],
    s: [0, 1], sw: [-0.7071, 0.7071], w: [-1, 0], nw: [-0.7071, -0.7071],
};

function neighbourPosition(anchor, item) {
    const [dx, dy] = DIR_VEC[item.dir] || DIR_VEC.e;
    const spread = (rnd01('ctx', item.id, item.name) - 0.5) * 30;
    return {
        x: anchor.x + dx * item.dist * DIST_UNIT - dy * spread,
        y: anchor.y + dy * item.dist * DIST_UNIT + dx * spread,
    };
}

function neighbourShape(id, name, style) {
    const seed = `ctx|${id}|${name}`;
    const outdoor = ['park', 'garden', 'plaza', 'outdoor'].includes(style.kind);
    const halfW = clampNum(34 * clampNum(style.footprint, 0.5, 3.5), 16, 92);
    return {
        outdoor, halfW, halfD: halfW,
        height: outdoor ? 2 : clampNum(style.floors, 1, 24) * FLOOR_H * (0.8 + rnd01('ctxh', seed) * 0.2),
        tone: 0.9 + rnd01('ctxtone', seed) * 0.2,
        trees: outdoor ? 4 : Math.round(rnd01('ctxt', seed) * 2),
    };
}

function smoothstep(a, b, x) {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a || 1)));
    return t * t * (3 - 2 * t);
}

/* ---------- sRGB colour helpers for the painted ground and sky ---------- */

function rgbOf(hex, fallback = [128, 128, 128]) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex ?? '').trim());
    if (!m) return fallback.slice();
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function hexOfRgb(rgb) {
    const clampByte = v => Math.max(0, Math.min(255, Math.round(Number(v) || 0)));
    return `#${[0, 1, 2].map(i => clampByte(rgb[i]).toString(16).padStart(2, '0')).join('')}`;
}

function mixRgb(a, b, t) {
    const k = clampNum(t, 0, 1);
    return [0, 1, 2].map(i => a[i] + (b[i] - a[i]) * k);
}

/** amount > 0 lightens toward white, amount < 0 darkens toward black. */
function liftRgb(rgb, amount) {
    const k = clampNum(amount, -1, 1);
    const target = k >= 0 ? 255 : 0;
    return rgb.map(v => v + (target - v) * Math.abs(k));
}

function lumaRgb(rgb) {
    return (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
}

function lumaHex(hex) {
    return lumaRgb(rgbOf(hex));
}

function cssRgba(rgb, alpha = 1) {
    return `rgba(${Math.round(rgb[0])},${Math.round(rgb[1])},${Math.round(rgb[2])},${clampNum(alpha, 0, 1)})`;
}

function liftHexSrgb(hex, amount) {
    return hexOfRgb(liftRgb(rgbOf(hex), amount));
}

function mixHexSrgb(a, b, t) {
    return hexOfRgb(mixRgb(rgbOf(a), rgbOf(b), t));
}

/** Convex hull (monotone chain) of [x, y] points, counter-clockwise. */
function convexHull(points) {
    const pts = points.slice().sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
    if (pts.length <= 2) return pts;
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower = [];
    for (const p of pts) {
        while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
        lower.push(p);
    }
    const upper = [];
    for (let i = pts.length - 1; i >= 0; i -= 1) {
        const p = pts[i];
        while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
        upper.push(p);
    }
    lower.pop();
    upper.pop();
    return lower.concat(upper);
}

/** SVG path for a smooth closed curve through projected [x, y] points. */
function smoothClosedPath(pts) {
    if (!pts || pts.length < 3) return '';
    const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const first = mid(pts[0], pts[1]);
    let d = `M${first[0].toFixed(1)} ${first[1].toFixed(1)}`;
    for (let i = 1; i <= pts.length; i += 1) {
        const p = pts[i % pts.length];
        const q = pts[(i + 1) % pts.length];
        const m = mid(p, q);
        d += `Q${p[0].toFixed(1)} ${p[1].toFixed(1)} ${m[0].toFixed(1)} ${m[1].toFixed(1)}`;
    }
    return `${d}Z`;
}

/** SVG polyline path for projected [x, y] points. */
function openPath(pts) {
    if (!pts || !pts.length) return '';
    return pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('');
}

/** A deterministic double lightning flash returning 0..1 for the storm sky. */
function stormFlash(nowSec, seed) {
    const period = 8.7 + (seed % 5) * 0.42;
    const phase = (nowSec + (seed % 7) * 0.63) % period;
    if (phase < period - 0.72) return 0;
    const u = (phase - (period - 0.72)) / 0.72;
    let f = Math.max(0, Math.sin(u * Math.PI)) ** 2;
    if (u > 0.15 && u < 0.32) f = Math.max(f, 0.85);
    if (u > 0.52 && u < 0.62) f = Math.max(f, 0.55);
    return f;
}

/* ---------- the stage ---------- */

/**
 * @param {object} host map.js state getters and shared helpers (same shape as createDiorama's host)
 */
export function createWorld3d(host) {
    let camState = null;
    let rootEl = null;
    let canvas = null;
    let labelsEl = null;
    let cardEl = null;
    let jsonEl = null;
    let statusEl = null;
    let hudEl = null;
    let loadEl = null;
    let cardFor = null;

    let loadState = 'idle';   // idle | loading | ready | failed
    let failed = false;
    let THREE = null;
    let renderer = null;
    let camera = null;
    let basis = null;
    let scene = null;
    let model = null;
    let sceneKey = '';
    let modelDirty = true;

    let raf = 0;
    let glideRaf = 0;
    let turnRaf = 0;
    let motionRaf = 0;
    let motionLast = 0;
    let suppressClick = 0;
    let boundRoot = null;
    const pointers = new Map();
    let gesture = null;

    let placeLabels = [];     // { el, x, y, z, key, kind, priority, isNow }
    let contextLabels = [];   // { el, x, y, z, id, priority }
    let territoryLabels = []; // { el, x, y, z, key, priority }
    let labelNodes = [];      // every positioned label for the frame loop
    let mapmarksEl = null;    // svg overlay: territory loops + journey trails
    let trailShapes = [];     // { el, pts: [{x,y,z}] }
    let territoryShapes = []; // { el, pts: [[x,y]], level }
    let worldMeta = null;     // { name, genre, era, summary, time, weather }

    /* camera state (same fields as mapiso's) */

    function world3dActive() {
        return mapMode() === 'world3d' && !host.insideKey();
    }

    function ensureCam() {
        if (!camState) camState = { ang: ANG_DEFAULT, elev: TILT_DEFAULT, s: 1, fx: 0, fy: 0, placed: false };
        return camState;
    }

    function stageSize() {
        const stage = host.els().stage;
        return { w: Math.max(1, stage?.clientWidth || 1), h: Math.max(1, stage?.clientHeight || 1) };
    }

    function isReady() {
        return loadState === 'ready' && !!renderer && !failed;
    }

    /* ---------- HUD & status ---------- */

    function refreshStatus() {
        if (!statusEl) return;
        const detail = window.__mzMapAgentStatus;
        const rebuild = hudEl?.querySelector('[data-mz-w3d="rebuild"]');
        if (rebuild) rebuild.disabled = !!detail?.busy;
        const nearby = cardEl?.querySelector('[data-mz-w3d="nearby"]');
        if (nearby) nearby.disabled = !!detail?.busy;
        const idle = worldMeta ? `${worldMeta.name}${worldMeta.era ? ` \u00b7 ${worldMeta.era}` : ''}` : '';
        statusEl.textContent = detail?.status || (isReady() ? idle : loadState === 'failed' ? '3D unavailable \u2014 showing the diorama' : 'Loading 3D\u2026');
    }

    function updateJsonPanel() {
        if (!jsonEl) return;
        const body = jsonEl.querySelector('pre');
        if (!body) return;
        const record = worldStore();
        body.textContent = record ? JSON.stringify(record, null, 2) : 'No world written yet. Press Rebuild world to ask the Map Agent.';
    }

    function showJson(show) {
        if (!jsonEl) return;
        if (show) updateJsonPanel();
        jsonEl.hidden = !show;
        rootEl?.querySelector('[data-mz-w3d="json"]')?.setAttribute('aria-expanded', String(!!show));
    }

    /* ---------- the travel card ---------- */

    function hideCard() {
        if (cardEl) cardEl.hidden = true;
        cardFor = null;
        for (const item of contextLabels) item.el.classList.remove('is-open');
    }

    function openCard(id, known = false) {
        const offer = travelOffer(model?.structure, model?.spec, { id, known }, mapTravelTemplate(known));
        if (!offer || !cardEl) return hideCard();
        cardFor = { ...offer, chatId: currentChatId() };
        for (const c of contextLabels) c.el.classList.toggle('is-open', !known && c.id === id);
        const near = offer.near ? ' near ' + offer.near : '';
        cardEl.querySelector('small').textContent = known
            ? (offer.here ? 'Current place' : 'Known place') + ' · ' + offer.locationTag
            : 'Suggested' + near;
        cardEl.querySelector('h4').textContent = offer.name;
        cardEl.querySelector('p').textContent = known ? offer.location : offer.description;
        cardEl.querySelector('pre').textContent = offer.text;
        const preview = cardEl.querySelector('details');
        preview.hidden = !!offer.reason;
        preview.open = false;
        const nearby = cardEl.querySelector('[data-mz-w3d="nearby"]');
        const site = known && model.structure.places.find(p => p.id === id);
        nearby.hidden = !site || !mapAgentOn() || !model.structure.narratedKeys.has(site.key)
            || model.record.expandedKeys?.includes(site.key)
            || Object.values(model.spec.context).some(c => c.at === id && c.location);
        nearby.disabled = !!window.__mzMapAgentStatus?.busy;
        const draft = !!stComposer()?.value.trim();
        const travel = cardEl.querySelector('[data-mz-w3d="travel"]');
        const edit = cardEl.querySelector('[data-mz-w3d="draft"]');
        travel.disabled = offer.legacy || draft;
        edit.textContent = draft ? 'Append to draft' : 'Edit draft';
        cardEl.querySelector('.mz-w3d-card-foot').hidden = !!offer.reason;
        cardEl.querySelector('.mz-w3d-card-hint').textContent = offer.reason
            || (offer.legacy ? 'Older suggestion. Review its inferred address in a draft.'
                : draft ? 'Your existing draft will be kept.' : 'Travel here sends a message to the story.');
        cardEl.hidden = false;
        // keep it inside the chart on tiny stages
        const chart = host.els().chart;
        const w = chart?.clientWidth || 0;
        cardEl.classList.toggle('is-narrow', w < 460);
    }

    /* ---------- DOM root ---------- */

    function ensureRoot() {
        const chart = host.els().chart;
        if (!chart) return null;
        if (rootEl && rootEl.parentElement === chart) return rootEl;
        if (!rootEl) {
            rootEl = document.createElement('div');
            rootEl.className = 'mzc-w3d';
            rootEl.innerHTML = `
                <canvas class="mzc-w3d-canvas" aria-hidden="true"></canvas>
                <div class="mzc-w3d-vignette" aria-hidden="true"></div>
                <svg class="mz-w3d-mapmarks" aria-hidden="true"></svg>
                <div class="mzc-w3d-labels"></div>
                <div class="mz-w3d-hud" data-mz-w3d-hud>
                    <span class="mz-w3d-hud-dot" aria-hidden="true"></span>
                    <button type="button" class="mz-w3d-btn" data-mz-w3d="rebuild" title="Restyle the world and fill missing neighbourhoods at final stops. For one place, use Suggest nearby on its card.">Rebuild world</button>
                    <button type="button" class="mz-w3d-btn" data-mz-w3d="json" aria-expanded="false" title="Show the Map Agent's world spec">World JSON</button>
                    <span class="mz-w3d-status" data-mz-w3d-status role="status" aria-live="polite"></span>
                </div>
                <div class="mz-w3d-json" data-mz-w3d="jsonpanel" hidden><button type="button" class="mz-w3d-json-x" data-mz-w3d="jsonclose" aria-label="Close world JSON">\u00d7</button><pre></pre></div>
                <aside class="mz-w3d-card" hidden>
                    <button type="button" class="mz-w3d-card-x" data-mz-w3d="cardclose" aria-label="Close">\u00d7</button>
                    <small class="mz-w3d-card-kind"></small>
                    <h4></h4>
                    <p></p>
                    <details><summary>Preview message</summary><pre></pre></details>
                    <div class="mz-w3d-card-foot">
                        <button type="button" class="mz-w3d-travel" data-mz-w3d="travel">Travel here</button>
                        <button type="button" class="mz-w3d-travel is-draft" data-mz-w3d="draft">Edit draft</button>
                    </div>
                    <button type="button" class="mz-w3d-travel is-draft" data-mz-w3d="nearby" hidden title="Ask the Map Agent once for places near this destination without travelling">Suggest nearby</button>
                    <div class="mz-w3d-card-hint" role="status"></div>
                </aside>
                <div class="mz-w3d-loading" data-mz-w3d="loading">Building the world\u2026</div>`;
            canvas = rootEl.querySelector('.mzc-w3d-canvas');
            mapmarksEl = rootEl.querySelector('.mz-w3d-mapmarks');
            labelsEl = rootEl.querySelector('.mzc-w3d-labels');
            cardEl = rootEl.querySelector('.mz-w3d-card');
            jsonEl = rootEl.querySelector('.mz-w3d-json');
            statusEl = rootEl.querySelector('[data-mz-w3d-status]');
            hudEl = rootEl.querySelector('[data-mz-w3d-hud]');
            loadEl = rootEl.querySelector('[data-mz-w3d="loading"]');
        }
        chart.replaceChildren(rootEl);
        bindRoot(rootEl);
        return rootEl;
    }

    function showLoading(show) {
        if (loadEl) loadEl.hidden = !show;
    }

    function bindRoot(root) {
        if (boundRoot === root) return;
        boundRoot = root;
        root.addEventListener('contextmenu', event => event.preventDefault());
        root.addEventListener('pointerdown', onPointerDown);
        root.addEventListener('pointermove', onPointerMove);
        root.addEventListener('pointerup', onPointerUp);
        root.addEventListener('pointercancel', onPointerUp);
        root.addEventListener('wheel', onWheel, { passive: false });
        root.addEventListener('click', onClick);
    }

    /** A rebuild of the chart root (mode switch, paint) drops our DOM; restore it. */
    function reattachRoot() {
        const chart = host.els().chart;
        if (!rootEl || !chart) return;
        if (rootEl.parentElement !== chart) {
            chart.replaceChildren(rootEl);
            boundRoot = rootEl;
        }
    }

    /* ---------- Three lazy load ---------- */

    function startLoad() {
        if (loadState === 'loading' || loadState === 'ready' || loadState === 'failed') return;
        loadState = 'loading';
        refreshStatus();
        showLoading(true);
        (async () => {
            let mod = null;
            try {
                mod = await import('../vendor/three.module.js');
            } catch (error) {
                console.warn(`${LOG} Three.js failed to load`, error);
                fail('Three.js failed to load');
                return;
            }
            if (!world3dActive()) {
                // the user left the mode while the module was in flight
                loadState = 'idle';
                showLoading(false);
                return;
            }
            try {
                const gl = canvas.getContext('webgl2', { alpha: true, antialias: true, powerPreference: 'high-performance' });
                if (!gl) {
                    fail('WebGL2 is unavailable');
                    return;
                }
                THREE = mod;
                renderer = new THREE.WebGLRenderer({ canvas, context: gl, alpha: true, antialias: true, powerPreference: 'high-performance' });
                renderer.setClearColor(0x000000, 0);
                renderer.outputColorSpace = THREE.SRGBColorSpace;
                renderer.shadowMap.enabled = true;
                renderer.shadowMap.type = THREE.PCFSoftShadowMap;
                renderer.shadowMap.autoUpdate = false;
                renderer.toneMapping = THREE.ACESFilmicToneMapping;
                renderer.toneMappingExposure = 1.12;
                camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -8000, 8000);
                basis = new THREE.Matrix4();
                loadState = 'ready';
                showLoading(false);
                refreshStatus();
                announceReady();
            } catch (error) {
                console.warn(`${LOG} WebGL2 renderer failed`, error);
                fail(String(error?.message || error));
            }
        })();
    }

    function fail(reason) {
        failed = true;
        loadState = 'failed';
        showLoading(false);
        if (loadEl) loadEl.textContent = '3D unavailable';
        refreshStatus();
        console.warn(`${LOG} falling back to the diorama: ${reason}`);
        try {
            window.dispatchEvent(new CustomEvent('meziverse-world', { detail: { type: '3d-fallback', reason } }));
        } catch { /* no window */ }
    }

    function announceReady() {
        try {
            window.dispatchEvent(new CustomEvent('meziverse-world', { detail: { type: '3d-ready' } }));
        } catch { /* no window */ }
    }

    /* ---------- model: story places, context places, landmarks ---------- */

    function buildModel() {
        const atlas = host.atlas();
        const layout = host.layout();
        const derived = host.derived();
        const rawRecord = worldStore();
        const spec = resolveWorldSpec(rawRecord);
        const world = spec.world;
        // Re-evaluate the sky on every scene, including known stops with no agent call.
        const scene = atlas?.observations?.at(-1);
        if (Number.isFinite(scene?.hour)) {
            const period = daypart(scene.hour);
            world.atmosphere.time = period === 'golden' ? 'dusk' : period;
        }
        if (scene?.weatherTag || scene?.weather) {
            const sky = weatherAutoTag(scene);
            world.atmosphere.weather = sky === 'blizzard' ? 'snow' : WEATHERS.includes(sky) ? sky : 'clear';
        }
        const arch = world.architecture;
        const chatSeedText = `${rawRecord ? world.name : ''}|${world.genre}|${world.era}|${host.lastSignature?.() || ''}`.slice(0, 96);
        const rng = randFrom(hashStr(chatSeedText) || 7);
        const nowId = derived?.nowId || '';
        const items = layout?.items || {};

        // the same map-level grouping the Map Agent and the chat injection read:
        // lots first, other map places outside lots, inner locations as context only
        const structure = buildMapPlaces(atlas, layout, {
            classes: host.lotClasses?.() || null,
            lots: host.lotInfo?.() || null,
            nowId,
        });

        const bounds = storyBounds(layout);
        const storyCenter = { x: (bounds.x0 + bounds.x1) / 2, y: (bounds.y0 + bounds.y1) / 2 };

        const normAnchor = a => {
            if (!a) return null;
            if (Number.isFinite(a.x) && Number.isFinite(a.y)) return { x: a.x, y: a.y };
            if (Number.isFinite(a.ax) && Number.isFinite(a.ay)) return { x: a.ax, y: a.ay };
            return null;
        };
        const anchorOfItem = item => {
            if (!item) return null;
            if (item.plan && Number.isFinite(item.plan.ax) && Number.isFinite(item.plan.ay)) return { x: item.plan.ax, y: item.plan.ay };
            return normAnchor({ ax: item.ax, ay: item.ay });
        };

        /* anchors of the map places (lots + standalone places) */
        const originalAnchors = new Map();
        for (const mp of structure.places) {
            const anchor = normAnchor(mp.anchor) || anchorOfItem(items[mp.id]) || normAnchor(layout?.anchor?.(mp.id));
            if (anchor) originalAnchors.set(mp.id, anchor);
        }
        const identity = rawRecord?.identity;
        const placeAnchors = promotedAnchors(originalAnchors, identity, neighbourPosition);
        const anchorForId = id => {
            if (!id) return null;
            const mapped = structure.placeOf?.[id] || id;
            if (placeAnchors.has(mapped)) return placeAnchors.get(mapped);
            if (placeAnchors.has(id)) return placeAnchors.get(id);
            const it = items[mapped] || items[id];
            return anchorOfItem(it) || normAnchor(layout?.anchor?.(id));
        };

        /* flatten terrain under every part of every map place (inner rooms too) */
        const placeIds = new Set(structure.places.map(place => place.id));
        const flatAnchors = [];
        const seenAnchors = new Set();
        const pushAnchor = (x, y) => {
            if (!Number.isFinite(x) || !Number.isFinite(y)) return;
            const key = `${Math.round(x * 10)}|${Math.round(y * 10)}`;
            if (seenAnchors.has(key)) return;
            seenAnchors.add(key);
            flatAnchors.push([x, y]);
        };
        for (const it of layout?.order || []) {
            const nid = it?.n?.id;
            if (!nid) continue;
            const pid = placeIds.has(nid) ? nid : (structure.placeOf?.[nid] || null);
            if (!pid) continue;
            pushAnchor(it.ax, it.ay);
        }
        for (const anchor of placeAnchors.values()) pushAnchor(anchor.x, anchor.y);

        /* map-level places: one mass per lot and per standalone place */
        const places = [];
        for (const mp of structure.places) {
            const node = atlas?.nodes?.[mp.id];
            const anchor = placeAnchors.get(mp.id);
            if (!node || !anchor) continue;
            const isLot = mp.kind === 'lot';
            const override = spec.places[node.id] || null;
            const source = identity?.dormant?.[identity.promoted?.[mp.id]];
            const seedKey = source?.id || mp.key;
            const defaultsFloors = Math.round(arch.minHeight + (arch.maxHeight - arch.minHeight) * rnd01('floors', seedKey, node.fold));
            const style = {
                kind: override?.kind ?? (mp.kind === 'place' && mp.indoor === 'outdoor' ? 'outdoor' : 'other'),
                floors: clampNum(override?.floors ?? defaultsFloors, 1, 24),
                footprint: clampNum(override?.footprint ?? (0.85 + rnd01('fp', seedKey) * 0.3), 0.5, 3.5),
                roof: override?.roof ?? arch.roof,
                wall: override?.wall ?? world.materials.wall,
                roofColor: override?.roofColor ?? world.materials.roof,
                accent: override?.accent ?? world.palette.accent,
                landmark: override?.landmark === true,
                windows: override?.windows !== false,
                trees: clampNum(override?.trees ?? 0, 0, 16),
                note: override?.note || '',
            };
            // per-place tone variation so a street of one material still reads as many buildings
            const tone = 0.9 + rnd01('tone', seedKey) * 0.2;
            const outdoorKind = style.kind === 'outdoor' || style.kind === 'park' || style.kind === 'garden' || style.kind === 'plaza';
            let halfW;
            let halfD;
            if (isLot && mp.outline && Number.isFinite(mp.outline.w) && Number.isFinite(mp.outline.h)) {
                // the lot's layout plate gives its site footprint; keep the mass
                // inside the plate so a pad reads around it
                const base = 0.3 * style.footprint;
                halfW = clampNum(mp.outline.w * base, 24, 170);
                halfD = clampNum(mp.outline.h * base, 24, 150);
            } else {
                halfW = clampNum(34 * style.footprint, 16, 96);
                halfD = halfW;
            }
            const height = outdoorKind ? 2.0 : style.floors * FLOOR_H * (style.kind === 'tower' || style.kind === 'office' ? 1.28 : 1);
            const place = {
                id: node.id, seedKey,
                key: node.key,
                name: node.name,
                level: node.level,
                kind: mp.kind,
                x: anchor.x,
                y: anchor.y,
                isNow: mp.isNow && structure.destinationOf[nowId] === mp.id,
                visits: node.visits.length,
                stops: node.stops || 0,
                indoor: mp.indoor || '',
                style, tone, halfW, halfD, height,
                plan: null,
                trees: style.trees,
                isSelected: host.selectedKey() === node.key,
                nowInside: mp.nowInside || [],
                interiorCount: (mp.interior || []).length,
            };
            if (source) Object.assign(place, neighbourShape(source.id, source.name, style));
            places.push(place);
            if (style.trees && !outdoorKind) {
                for (let i = 0; i < style.trees; i += 1) {
                    const a = rng() * Math.PI * 2;
                    const d = Math.max(halfW, halfD, 24) + 22 + rng() * 34;
                    pushAnchor(anchor.x + Math.cos(a) * d, anchor.y + Math.sin(a) * d);
                }
            }
        }

        // Outdoor children get selectable pins around the footprint, never
        // duplicate buildings, neighbourhoods or road endpoints.
        const attachments = [];
        const byLot = new Map();
        for (const target of structure.destinations) {
            if (target.id === target.placeId) continue;
            if (!byLot.has(target.placeId)) byLot.set(target.placeId, []);
            byLot.get(target.placeId).push(target);
        }
        for (const parent of places) {
            const group = byLot.get(parent.id) || [];
            group.forEach((target, i) => {
                const node = atlas.nodes[target.id];
                const angle = 2 * Math.PI * i / group.length;
                const radius = Math.max(90, Math.hypot(parent.halfW, parent.halfD) + 32, group.length * 22);
                attachments.push({
                    ...target, x: parent.x + Math.cos(angle) * radius, y: parent.y + Math.sin(angle) * radius,
                    isNow: target.id === nowId, isSelected: host.selectedKey() === target.key,
                    visits: node.visits.length, stops: node.stops || 0,
                    style: { note: parent.name }, attachment: true,
                });
            });
        }

        /* geographic containers (regions, cities, areas) stay quiet territory labels */
        const territories = [];
        for (const node of Object.values(atlas?.nodes || {})) {
            if (!node || node.kind === 'mobile' || node.kind === 'transient') continue;
            if (placeIds.has(node.id)) continue;
            if (structure.placeOf?.[node.id]) continue;   // inside a lot - an inner location
            const item = items[node.id];
            if (!item || item.room) continue;
            const kids = (node.children || [])
                .map(id => atlas.nodes[id])
                .filter(kid => kid && kid.kind !== 'mobile' && kid.kind !== 'transient');
            if (!kids.length) continue;
            const anchor = anchorOfItem(item) || anchorForId(node.id);
            if (!anchor) continue;
            territories.push({
                id: node.id, key: node.key, name: node.name, level: node.level,
                x: anchor.x, y: anchor.y, z: GROUND_Z + 14,
                priority: (node.level === 0 ? 1 : 2) + node.visits.length * 0.01,
            });
        }

        const nowPlace = attachments.find(p => p.isNow) || places.find(place => place.isNow) || null;
        const nowAnchor = nowPlace ? { x: nowPlace.x, y: nowPlace.y } : anchorForId(structure.now?.placeId || nowId) || storyCenter;

        /* context places (the Map Agent's surroundings) */
        const context = [];
        const ctxEntries = Object.entries(spec.context);
        for (const [id, c] of ctxEntries) {
            const anchor = c.at === 'now' || !c.at ? nowAnchor : (anchorForId(c.at) || nowAnchor);
            const { x, y } = neighbourPosition(anchor, c);
            const kind = c.kind || 'other';
            const entry = {
                id, name: c.name, kind, description: c.description, travelable: c.travelable,
                at: c.at, dir: c.dir, dist: c.dist,
                x, y, ...neighbourShape(id, c.name, c),
                roof: c.roof,
                wall: c.wall,
                roofColor: c.roofColor,
                accent: c.accent,
                floors: c.floors,
                windows: true,
                landmark: false,
            };
            context.push(entry);
            pushAnchor(x, y);
        }

        /* the world's far landmarks */
        const landmarks = (world.landmarks || []).map((l, i) => {
            const [dx, dy] = DIR_VEC[l.dir] || DIR_VEC.n;
            const radius = 420 + rnd01('lmr', i, l.name) * 260;
            return {
                ...l, index: i,
                x: storyCenter.x + dx * radius,
                y: storyCenter.y + dy * radius,
                radius,
            };
        });

        /* terrain extents around every place */
        let x0 = bounds.x0, x1 = bounds.x1, y0 = bounds.y0, y1 = bounds.y1;
        for (const [ax, ay] of flatAnchors) { x0 = Math.min(x0, ax); x1 = Math.max(x1, ax); y0 = Math.min(y0, ay); y1 = Math.max(y1, ay); }
        for (const l of landmarks) { x0 = Math.min(x0, l.x); x1 = Math.max(x1, l.x); y0 = Math.min(y0, l.y); y1 = Math.max(y1, l.y); }
        const cx = (x0 + x1) / 2;
        const cy = (y0 + y1) / 2;
        const halfW = Math.max(360, (x1 - x0) / 2 + MARGIN);
        const halfH = Math.max(300, (y1 - y0) / 2 + MARGIN);

        /* the organic island around the map places (content-hugging, not the full grid) */
        let ax0 = Infinity, ay0 = Infinity, ax1 = -Infinity, ay1 = -Infinity;
        for (const [ax, ay] of flatAnchors) {
            ax0 = Math.min(ax0, ax); ax1 = Math.max(ax1, ax);
            ay0 = Math.min(ay0, ay); ay1 = Math.max(ay1, ay);
        }
        if (!Number.isFinite(ax0)) { ax0 = ax1 = storyCenter.x; ay0 = ay1 = storyCenter.y; }
        const island = {
            cx: (ax0 + ax1) / 2,
            cy: (ay0 + ay1) / 2,
            rx: Math.max(390, (ax1 - ax0) / 2 + 215),
            ry: Math.max(325, (ay1 - ay0) / 2 + 215),
        };

        /* terrain height function: flat under every place/road, island coast and
           sea outside, hills and inland basins on open land */
        const flatSpan = 68;
        const outerSpan = 400;
        const amp = 18 + world.terrain.relief * 105;
        const microAmp = 5 + world.terrain.relief * 12;
        const basinDepth = 20 + world.terrain.water * 62;
        const seabedDepth = 14 + world.terrain.water * 10;
        const seed = (hashStr(chatSeedText) ^ 0x9e3779b9) >>> 0;
        const zAt = (x, y) => {
            // organic island silhouette: a noisy superellipse around the map places
            const nfx = (x - island.cx) / island.rx;
            const nfy = (y - island.cy) / island.ry;
            const en = Math.pow(Math.pow(Math.abs(nfx), 2.6) + Math.pow(Math.abs(nfy), 2.6), 1 / 2.6);
            const edge = (fbm(x / 560, y / 560, seed + 31, 2) - 0.5) * 0.30
                + (fbm(x / 200, y / 200, seed + 41, 2) - 0.5) * 0.12;
            const landness = 1 - (en + edge);
            const coast = smoothstep(-0.10, 0.055, landness);

            let minD = Infinity;
            for (let i = 0; i < flatAnchors.length; i += 1) {
                const f = flatAnchors[i];
                const d = Math.hypot(x - f[0], y - f[1]);
                if (d < minD) minD = d;
            }
            const outer = smoothstep(flatSpan, flatSpan + outerSpan, minD);
            const n = fbm(x / 420, y / 420, seed, 3);
            const n2 = fbm(x / 780 + 17, y / 780 - 9, seed + 7, 2);
            const hills = (n * 0.75 + n2 * 0.35) * amp;
            const micro = (fbm(x / 128, y / 128, seed + 53, 2) - 0.34) * microAmp;
            let basin = 0;
            if (world.terrain.water > 0.02) {
                const b = fbm(x / 640 + 4.3, y / 640 + 9.7, seed + 19, 2);
                const th = 0.68 - world.terrain.water * 0.26;
                basin = Math.max(0, (b - th) / (1 - th + 0.001)) * basinDepth * outer;
            }
            const landZ = outer * (hills + micro * (0.35 + 0.65 * outer) - basin);
            const seabed = WATER_Z - seabedDepth - fbm(x / 260, y / 260, seed + 61, 2) * seabedDepth * 0.45;
            return seabed + (landZ - seabed) * coast;
        };

        return {
            spec, world, record: rawRecord ? rawRecord : {}, places, attachments, context, landmarks, territories, structure,
            bounds, storyCenter, cx, cy, halfW, halfH, zAt, amp, basinDepth, seed, island,
            anchors: flatAnchors, nowId, nowPlace,
            empty: !rawRecord || (!rawRecord.world && !places.length),
        };
    }

    /* ---------- scene construction ---------- */

    function makeMaterial(color, { rough = 0.88, metal = 0.02, flat = true, emissive = null, emissiveIntensity = 0, transparent = false, opacity = 1 } = {}) {
        const mat = new THREE.MeshStandardMaterial({
            color: new THREE.Color(color),
            roughness: rough,
            metalness: metal,
            flatShading: flat,
            transparent,
            opacity,
        });
        if (emissive) {
            mat.emissive = new THREE.Color(emissive);
            mat.emissiveIntensity = emissiveIntensity;
        }
        return mat;
    }

    function shadeMat(hex, factor) {
        const c = new THREE.Color(hex);
        const hsl = { h: 0, s: 0, l: 0 };
        c.getHSL(hsl);
        c.setHSL(hsl.h, hsl.s, clampNum(hsl.l * factor, 0.02, 0.96));
        return `#${c.getHexString()}`;
    }

    /* ---------- painted terrain ground & water textures (hybrid look) ---------- */

    function paintGroundTexture(data) {
        const world = data.world;
        const pattern = world.terrain.pattern;
        const terrainSpec = world.terrain;
        const aspect = clampNum(data.halfH / data.halfW, 0.42, 2.4);
        const longSide = 2048;
        const cw = Math.max(512, aspect <= 1 ? longSide : Math.round(longSide / aspect));
        const ch = Math.max(512, aspect <= 1 ? Math.round(longSide * aspect) : longSide);
        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;

        const worldX0 = data.cx - data.halfW;
        const worldY0 = data.cy - data.halfH;
        const sx = cw / (2 * data.halfW);
        const sy = ch / (2 * data.halfH);
        const X = x => (x - worldX0) * sx;
        const Y = y => (y - worldY0) * sy;
        const rnd = randFrom(hashStr(`ground|${world.name}|${pattern}|${terrainSpec.green}|${terrainSpec.rock}|${world.density}`) || 17);

        // palette in sRGB; lift the darkest greys so a grey world still shows layers
        const groundRaw = rgbOf(world.palette.ground);
        const ground = liftRgb(groundRaw, clampNum((0.4 - lumaRgb(groundRaw)) * 1.25, 0, 0.42));
        const roadRaw = rgbOf(world.materials.road);
        const road = liftRgb(roadRaw, clampNum((0.46 - lumaRgb(roadRaw)) * 1.15, 0, 0.4));
        const trim = rgbOf(world.materials.trim);
        const accent = rgbOf(world.palette.accent);
        const greenTone = pattern === 'snowy' ? [172, 188, 191]
            : pattern === 'sandy' ? [154, 152, 100]
                : pattern === 'alien' ? mixRgb(accent, [66, 92, 68], 0.4)
                    : [88, 126, 76];
        const green = mixRgb(ground, greenTone, clampNum(0.34 + terrainSpec.green * 0.48, 0.2, 0.86));
        const greenDeep = liftRgb(green, -0.07);
        const greenLight = liftRgb(green, 0.1);
        const rock = mixRgb([128, 122, 112], ground, 0.34);
        const dark = liftRgb(ground, -0.17);
        const light = liftRgb(ground, 0.16);
        const sand = mixRgb([203, 184, 148], ground, 0.18);
        const snow = mixRgb([236, 241, 244], ground, 0.06);

        let base = ground;
        if (pattern === 'snowy') base = mixRgb(ground, snow, 0.58);
        else if (pattern === 'sandy') base = mixRgb(ground, sand, 0.52);
        else if (pattern === 'rocky') base = mixRgb(ground, rock, 0.3);
        else if (pattern === 'alien') base = mixRgb(ground, accent, 0.12);
        else if (pattern === 'urban' || pattern === 'industrial') base = mixRgb(ground, road, 0.2);
        ctx.fillStyle = hexOfRgb(base);
        ctx.fillRect(0, 0, cw, ch);

        const blot = (x, y, rx, ry, color, alpha, rot = 0) => {
            if (rx <= 0 || ry <= 0) return;
            ctx.save();
            ctx.translate(x, y);
            ctx.rotate(rot);
            ctx.scale(rx, ry);
            const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
            grad.addColorStop(0, cssRgba(color, alpha));
            grad.addColorStop(0.62, cssRgba(color, alpha * 0.58));
            grad.addColorStop(1, cssRgba(color, 0));
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(0, 0, 1, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
        };

        /* soft tonal patches across the land */
        for (let i = 0; i < 110; i += 1) {
            const x = rnd() * cw;
            const y = rnd() * ch;
            const rx = (0.06 + rnd() * 0.2) * cw;
            const ry = (0.05 + rnd() * 0.16) * ch;
            let color = rnd() < 0.5 ? light : dark;
            let alpha = 0.08 + rnd() * 0.11;
            if (pattern === 'grassy' || pattern === 'farmland') {
                color = rnd() < 0.6 ? (rnd() < 0.5 ? green : greenDeep) : (rnd() < 0.5 ? light : dark);
                alpha = rnd() < 0.65 ? 0.12 + rnd() * 0.15 : 0.06 + rnd() * 0.07;
            } else if (pattern === 'urban' || pattern === 'industrial') {
                if (rnd() < 0.28) { color = rnd() < 0.55 ? green : greenLight; alpha = 0.07 + rnd() * 0.1; }
                else { color = rnd() < 0.5 ? road : (rnd() < 0.5 ? light : dark); alpha = 0.06 + rnd() * 0.1; }
            } else if (pattern === 'sandy') {
                color = rnd() < 0.5 ? sand : liftRgb(sand, -0.08);
                alpha = 0.13 + rnd() * 0.12;
            } else if (pattern === 'snowy') {
                color = rnd() < 0.55 ? snow : mixRgb(snow, ground, 0.5);
                alpha = 0.12 + rnd() * 0.12;
            } else if (pattern === 'rocky') {
                color = rnd() < 0.5 ? rock : dark;
                alpha = 0.1 + rnd() * 0.12;
            } else if (pattern === 'alien') {
                color = rnd() < 0.5 ? accent : light;
                alpha = 0.07 + rnd() * 0.1;
            }
            blot(x, y, rx, ry, color, alpha, rnd() * Math.PI);
        }

        const drawGrid = (spacingWorld, streetAlpha, lineWorld) => {
            const spacing = Math.max(22, spacingWorld * sx);
            const diag = Math.hypot(cw, ch);
            const cols = Math.ceil(diag / 2 / spacing) + 1;
            const roadW = Math.max(4, lineWorld * sx);
            ctx.save();
            ctx.translate(cw / 2, ch / 2);
            ctx.rotate((rnd() - 0.5) * 0.34);
            // faint varied blocks
            for (let gy = -cols; gy <= cols; gy += 1) {
                for (let gx = -cols; gx <= cols; gx += 1) {
                    const px = gx * spacing;
                    const py = gy * spacing;
                    if (Math.abs(px) > diag / 2 || Math.abs(py) > diag / 2) continue;
                    const pick = rnd();
                    const fill = pick < 0.3 ? road : pick < 0.6 ? light : pick < 0.82 ? dark : green;
                    const a = pick < 0.82 ? 0.045 + rnd() * 0.06 : 0.08 + rnd() * 0.08;
                    ctx.fillStyle = cssRgba(fill, a);
                    ctx.fillRect(px, py, spacing, spacing);
                }
            }
            ctx.lineCap = 'butt';
            for (let k = -cols; k <= cols; k += 1) {
                const pos = k * spacing;
                ctx.strokeStyle = cssRgba(road, streetAlpha);
                ctx.lineWidth = roadW;
                ctx.beginPath(); ctx.moveTo(-diag, pos); ctx.lineTo(diag, pos); ctx.stroke();
                ctx.beginPath(); ctx.moveTo(pos, -diag); ctx.lineTo(pos, diag); ctx.stroke();
                ctx.strokeStyle = cssRgba(liftRgb(road, 0.22), 0.24);
                ctx.lineWidth = Math.max(1, roadW * 0.16);
                ctx.beginPath(); ctx.moveTo(-diag, pos - roadW * 0.5); ctx.lineTo(diag, pos - roadW * 0.5); ctx.stroke();
                ctx.beginPath(); ctx.moveTo(pos - roadW * 0.5, -diag); ctx.lineTo(pos - roadW * 0.5, diag); ctx.stroke();
            }
            // pocket parks / green squares
            const parkBlots = pattern === 'urban' ? 5 : 2;
            for (let i = 0; i < parkBlots; i += 1) {
                const x = (rnd() - 0.5) * cw * 0.95;
                const y = (rnd() - 0.5) * ch * 0.95;
                const r = Math.min(cw, ch) * (0.07 + rnd() * 0.1);
                blot(x, y, r * 1.25, r, green, 0.2 + rnd() * 0.12, rnd());
                blot(x, y, r * 0.7, r * 0.55, greenLight, 0.16, rnd());
            }
            ctx.restore();
        };

        if (pattern === 'urban' || pattern === 'industrial') {
            drawGrid(pattern === 'industrial' ? 190 : 138, pattern === 'industrial' ? 0.44 : 0.52, pattern === 'industrial' ? 17 : 13);
            if (pattern === 'industrial') {
                // rail lines / yard strokes
                ctx.save();
                for (let i = 0; i < 6; i += 1) {
                    const y = rnd() * ch;
                    ctx.strokeStyle = cssRgba(dark, 0.2);
                    ctx.lineWidth = Math.max(1.5, 3 * sy);
                    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(cw, y + (rnd() - 0.5) * 60); ctx.stroke();
                    ctx.strokeStyle = cssRgba(liftRgb(road, 0.25), 0.16);
                    ctx.lineWidth = 1;
                    ctx.beginPath(); ctx.moveTo(0, y + 3); ctx.lineTo(cw, y + 3 + (rnd() - 0.5) * 60); ctx.stroke();
                }
                ctx.restore();
            }
        } else if (pattern === 'farmland') {
            const cell = Math.max(46, Math.min(cw, ch) / 10);
            ctx.save();
            ctx.translate(cw / 2, ch / 2);
            ctx.rotate((rnd() - 0.5) * 0.24);
            const cols = Math.ceil(Math.hypot(cw, ch) / cell) + 2;
            for (let gy = -cols; gy <= cols; gy += 1) {
                for (let gx = -cols; gx <= cols; gx += 1) {
                    const px = gx * cell;
                    const py = gy * cell;
                    if (Math.abs(px) > cw * 0.72 || Math.abs(py) > ch * 0.72) continue;
                    const pick = rnd();
                    const color = pick < 0.3 ? green : pick < 0.55 ? greenDeep : pick < 0.75 ? greenLight : pick < 0.88 ? [rnd() * 30 + 160, 150, 86] : sand;
                    ctx.fillStyle = cssRgba(color, 0.1 + rnd() * 0.14);
                    ctx.fillRect(px, py, cell * 0.94, cell * 0.94);
                    ctx.strokeStyle = cssRgba(dark, 0.09);
                    ctx.lineWidth = 1;
                    ctx.strokeRect(px, py, cell * 0.94, cell * 0.94);
                }
            }
            ctx.restore();
            // rural lanes
            ctx.strokeStyle = cssRgba(road, 0.22);
            ctx.lineWidth = Math.max(2, 4 * sx);
            for (let i = 0; i < 4; i += 1) {
                ctx.beginPath();
                let px = rnd() * cw;
                let py = rnd() * ch;
                ctx.moveTo(px, py);
                for (let k = 0; k < 4; k += 1) {
                    px += (rnd() - 0.5) * cw * 0.4;
                    py += (rnd() - 0.5) * ch * 0.4;
                    ctx.lineTo(px, py);
                }
                ctx.stroke();
            }
        } else if (pattern === 'grassy') {
            for (let i = 0; i < 55; i += 1) {
                const x = rnd() * cw;
                const y = rnd() * ch;
                const r = Math.min(cw, ch) * (0.025 + rnd() * 0.085);
                blot(x, y, r * 1.3, r, rnd() < 0.5 ? greenDeep : greenLight, 0.14 + rnd() * 0.12, rnd());
            }
            // winding footpaths
            ctx.strokeStyle = cssRgba(light, 0.2);
            ctx.setLineDash([Math.max(3, 8 * sx), Math.max(3, 7 * sx)]);
            ctx.lineWidth = Math.max(1.5, 3 * sx);
            for (let i = 0; i < 4; i += 1) {
                ctx.beginPath();
                let px = rnd() * cw, py = rnd() * ch;
                ctx.moveTo(px, py);
                for (let k = 0; k < 5; k += 1) {
                    px += (rnd() - 0.5) * cw * 0.36;
                    py += (rnd() - 0.5) * ch * 0.36;
                    ctx.quadraticCurveTo(px + (rnd() - 0.5) * 80, py + (rnd() - 0.5) * 80, px, py);
                }
                ctx.stroke();
            }
            ctx.setLineDash([]);
        } else if (pattern === 'sandy' || pattern === 'snowy' || pattern === 'rocky') {
            const waveColor = pattern === 'snowy' ? mixRgb(ground, snow, 0.4) : pattern === 'sandy' ? liftRgb(sand, 0.12) : rock;
            const stroke = pattern === 'rocky' ? dark : liftRgb(waveColor, 0.18);
            for (let i = 0; i < 44; i += 1) {
                const y = rnd() * ch;
                const x = rnd() * cw;
                const len = (0.08 + rnd() * 0.26) * cw;
                ctx.strokeStyle = cssRgba(stroke, 0.1 + rnd() * 0.12);
                ctx.lineWidth = Math.max(1, (pattern === 'rocky' ? 2.5 : 1.6) * sx + rnd());
                ctx.beginPath();
                const steps = pattern === 'rocky' ? 4 : 12;
                for (let k = 0; k <= steps; k += 1) {
                    const px = x + (k / steps) * len;
                    const py = y + Math.sin(k * 0.8 + i) * (2 + rnd() * 5) + (pattern === 'rocky' ? (k % 2 ? 6 : -4) : 0);
                    if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
                }
                ctx.stroke();
            }
        } else if (pattern === 'alien') {
            for (let i = 0; i < 26; i += 1) {
                const x = rnd() * cw;
                const y = rnd() * ch;
                const r = Math.min(cw, ch) * (0.03 + rnd() * 0.08);
                ctx.strokeStyle = cssRgba(mixRgb(accent, base, 0.35), 0.2);
                ctx.lineWidth = Math.max(1, 2.5 * sx);
                ctx.beginPath();
                ctx.arc(x, y, r, 0, Math.PI * 2);
                ctx.stroke();
                blot(x, y, r * 1.6, r * 1.6, accent, 0.08, rnd());
            }
        }

        /* pavement / lawn aprons around every listed building so pads blend into the ground */
        const apron = liftRgb(road, 0.12);
        for (const p of data.places || []) {
            if (!Number.isFinite(p.x)) continue;
            const rx = Math.max(26, (p.halfW || 26) * sx * 2.1);
            const ry = Math.max(26, (p.halfD || 26) * sy * 2.1);
            const pk = p.style && (p.style.kind === 'park' || p.style.kind === 'garden');
            blot(X(p.x), Y(p.y), rx, ry, pk ? greenLight : apron, pk ? 0.24 : 0.22, 0);
        }
        for (const c of data.context || []) {
            if (!Number.isFinite(c.x)) continue;
            const rx = Math.max(22, c.halfW * sx * 2.1);
            const ry = Math.max(22, c.halfD * sy * 2.1);
            const pk = c.kind === 'park' || c.kind === 'garden';
            blot(X(c.x), Y(c.y), rx, ry, pk ? greenLight : apron, pk ? 0.22 : 0.18, 0);
        }

        /* topographic contour strokes on the hills */
        const nx = 72;
        const ny = 56;
        const field = new Float32Array((nx + 1) * (ny + 1));
        for (let j = 0; j <= ny; j += 1) {
            const wy = worldY0 + (j / ny) * data.halfH * 2;
            for (let i = 0; i <= nx; i += 1) {
                const wx = worldX0 + (i / nx) * data.halfW * 2;
                field[j * (nx + 1) + i] = data.zAt(wx, wy);
            }
        }
        const levels = [6, 16, 28, 44, 64, 88].filter(level => level < Math.max(24, data.amp * 1.04));
        ctx.lineWidth = Math.max(1, Math.min(2, cw / 1100));
        for (const level of levels) {
            ctx.strokeStyle = cssRgba(dark, 0.16);
            ctx.beginPath();
            for (let j = 0; j < ny; j += 1) {
                for (let i = 0; i < nx; i += 1) {
                    const idx = j * (nx + 1) + i;
                    const a = field[idx];
                    const b = field[idx + 1];
                    const c2 = field[idx + nx + 2];
                    const d2 = field[idx + nx + 1];
                    if ((a < level) === (b < level) && (b < level) === (c2 < level) && (c2 < level) === (d2 < level)) continue;
                    const pts = [];
                    const t = (v1, v2) => (level - v1) / ((v2 - v1) || 0.0001);
                    if ((a < level) !== (b < level)) pts.push([(i + t(a, b)) / nx * cw, j / ny * ch]);
                    if ((b < level) !== (c2 < level)) pts.push([(i + 1) / nx * cw, (j + t(b, c2)) / ny * ch]);
                    if ((c2 < level) !== (d2 < level)) pts.push([(i + t(d2, c2)) / nx * cw, (j + 1) / ny * ch]);
                    if ((d2 < level) !== (a < level)) pts.push([(i + t(d2, a)) / nx * cw, (j + 1) / ny * ch]);
                    if (pts.length >= 2) {
                        ctx.moveTo(pts[0][0], pts[0][1]);
                        ctx.lineTo(pts[1][0], pts[1][1]);
                        if (pts.length === 4) {
                            ctx.moveTo(pts[2][0], pts[2][1]);
                            ctx.lineTo(pts[3][0], pts[3][1]);
                        }
                    }
                }
            }
            ctx.stroke();
        }

        /* paper grain + faint fibers for the hybrid illustrated feel */
        const tile = document.createElement('canvas');
        tile.width = 192;
        tile.height = 192;
        const tctx = tile.getContext('2d');
        if (tctx) {
            const img = tctx.createImageData(192, 192);
            const nr = randFrom(hashStr(`grain|${world.name}|${pattern}`) || 23);
            for (let i = 0; i < img.data.length; i += 4) {
                const v = 128 + (nr() * 2 - 1) * 110;
                img.data[i] = v; img.data[i + 1] = v; img.data[i + 2] = v; img.data[i + 3] = 255;
            }
            tctx.putImageData(img, 0, 0);
            ctx.save();
            ctx.globalAlpha = 0.055;
            ctx.globalCompositeOperation = 'overlay';
            ctx.fillStyle = ctx.createPattern(tile, 'repeat');
            ctx.fillRect(0, 0, cw, ch);
            ctx.restore();
        }
        for (let i = 0; i < 130; i += 1) {
            const x = rnd() * cw;
            const y = rnd() * ch;
            const len = 10 + rnd() * 46;
            const ang = rnd() < 0.5 ? (rnd() - 0.5) * 0.35 : Math.PI / 2 + (rnd() - 0.5) * 0.35;
            ctx.strokeStyle = cssRgba(rnd() < 0.5 ? light : dark, 0.035 + rnd() * 0.035);
            ctx.lineWidth = 0.8;
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
            ctx.stroke();
        }

        const tex = new THREE.CanvasTexture(canvas);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.flipY = false;
        tex.wrapS = THREE.ClampToEdgeWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.anisotropy = Math.min(8, renderer?.capabilities?.getMaxAnisotropy?.() || 4);
        tex.needsUpdate = true;
        void trim;
        return tex;
    }

    function paintWaterTexture(data) {
        const world = data.world;
        const size = 256;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        const waterRaw = rgbOf(world.palette.water);
        const water = liftRgb(waterRaw, clampNum((0.45 - lumaRgb(waterRaw)) * 1.1, 0, 0.42));
        ctx.fillStyle = hexOfRgb(water);
        ctx.fillRect(0, 0, size, size);
        const rnd = randFrom(hashStr(`water|${world.name}|${world.terrain.water}`) || 29);
        for (let i = 0; i < 64; i += 1) {
            const y = rnd() * size;
            const x = rnd() * size;
            const len = 14 + rnd() * 38;
            const amp = 0.8 + rnd() * 2.2;
            const color = rnd() < 0.5 ? liftRgb(water, 0.16) : liftRgb(water, -0.1);
            ctx.strokeStyle = cssRgba(color, 0.13 + rnd() * 0.15);
            ctx.lineWidth = 0.8 + rnd() * 1.4;
            for (const offset of [-size, 0, size]) {
                ctx.beginPath();
                for (let k = 0; k <= 8; k += 1) {
                    const px = x + offset + (k / 8) * len;
                    const py = y + Math.sin((k / 8) * Math.PI * 2 + i) * amp;
                    if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
                }
                ctx.stroke();
            }
        }
        const tex = new THREE.CanvasTexture(canvas);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.repeat.set(42, 42);
        tex.anisotropy = Math.min(4, renderer?.capabilities?.getMaxAnisotropy?.() || 2);
        tex.needsUpdate = true;
        return tex;
    }

    function paintFacadeTexture(style) {
        const size = 256;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        ctx.fillStyle = '#f5f5f3';
        ctx.fillRect(0, 0, size, size);
        const rnd = randFrom(hashStr(`facade|${style}`) || 31);
        const line = (alpha) => `rgba(20, 18, 16, ${alpha})`;
        const hi = (alpha) => `rgba(255, 255, 255, ${alpha})`;

        const horizontal = (gap, alpha, width = 1.4) => {
            ctx.strokeStyle = line(alpha);
            ctx.lineWidth = width;
            for (let y = gap; y < size; y += gap) {
                ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(size, y + 0.5); ctx.stroke();
            }
        };
        // subtle mottling shared by every style
        for (let i = 0; i < 160; i += 1) {
            const x = rnd() * size, y = rnd() * size, r = 3 + rnd() * 10;
            ctx.fillStyle = rnd() < 0.5 ? line(0.03) : hi(0.05);
            ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
        }

        if (style === 'brick' || style === 'mixed') {
            const rows = 10;
            const rowH = size / rows;
            horizontal(rowH, 0.28, 2);
            for (let r = 0; r < rows; r += 1) {
                const off = (r % 2) * 16 + (style === 'mixed' ? rnd() * 8 : 0);
                ctx.strokeStyle = line(0.16);
                ctx.lineWidth = 1.2;
                for (let x = off; x < size + 32; x += 32) {
                    ctx.beginPath();
                    ctx.moveTo(x + 0.5, r * rowH + 1);
                    ctx.lineTo(x + 0.5, (r + 1) * rowH - 1);
                    ctx.stroke();
                }
            }
            if (style === 'mixed') {
                ctx.fillStyle = hi(0.08);
                for (let i = 0; i < 6; i += 1) ctx.fillRect(rnd() * size, rnd() * size, 30 + rnd() * 50, 14 + rnd() * 20);
            }
        } else if (style === 'stone') {
            const rows = 4;
            const rowH = size / rows;
            horizontal(rowH, 0.3, 2.6);
            for (let r = 0; r < rows; r += 1) {
                ctx.strokeStyle = line(0.2);
                ctx.lineWidth = 1.8;
                let x = (r % 2) * 22;
                while (x < size) {
                    ctx.beginPath();
                    ctx.moveTo(x + 0.5, r * rowH + 1);
                    ctx.lineTo(x + 0.5, (r + 1) * rowH - 1);
                    ctx.stroke();
                    x += 48 + rnd() * 30;
                }
                ctx.strokeStyle = hi(0.12);
                ctx.lineWidth = 1;
                ctx.beginPath(); ctx.moveTo(0, r * rowH + 3); ctx.lineTo(size, r * rowH + 3); ctx.stroke();
            }
        } else if (style === 'timber') {
            horizontal(16, 0.26, 1.6);
            ctx.strokeStyle = line(0.15);
            ctx.lineWidth = 1.3;
            for (let r = 0; r < 16; r += 1) {
                const x = rnd() * size;
                ctx.beginPath(); ctx.moveTo(x, r * 16 + 1); ctx.lineTo(x, r * 16 + 15); ctx.stroke();
            }
        } else if (style === 'concrete') {
            ctx.strokeStyle = line(0.2);
            ctx.lineWidth = 1.8;
            for (let i = 0; i <= 4; i += 1) {
                const p = i * size / 4;
                ctx.beginPath(); ctx.moveTo(p + 0.5, 0); ctx.lineTo(p + 0.5, size); ctx.stroke();
                ctx.beginPath(); ctx.moveTo(0, p + 0.5); ctx.lineTo(size, p + 0.5); ctx.stroke();
            }
            for (let i = 0; i < 90; i += 1) {
                ctx.fillStyle = line(0.06);
                ctx.fillRect(rnd() * size, rnd() * size, 1 + rnd() * 2, 1 + rnd() * 2);
            }
        } else if (style === 'glass') {
            ctx.strokeStyle = line(0.3);
            ctx.lineWidth = 2.4;
            for (let x = 0; x <= size; x += 32) { ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, size); ctx.stroke(); }
            ctx.lineWidth = 1.8;
            for (let y = 0; y <= size; y += 48) { ctx.beginPath(); ctx.moveTo(0, y + 0.5); ctx.lineTo(size, y + 0.5); ctx.stroke(); }
            ctx.strokeStyle = hi(0.35);
            ctx.lineWidth = 1.4;
            for (let i = 0; i < 5; i += 1) {
                const x = rnd() * size, y = rnd() * size;
                ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 22, y - 36); ctx.stroke();
            }
        } else if (style === 'metal') {
            ctx.strokeStyle = line(0.22);
            ctx.lineWidth = 1.6;
            for (let x = 0; x <= size; x += 24) { ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, size); ctx.stroke(); }
            for (let y = 32; y < size; y += 64) {
                ctx.fillStyle = line(0.25);
                for (let x = 12; x < size; x += 24) ctx.fillRect(x, y, 2, 2);
            }
        } else if (style === 'adobe') {
            for (let i = 0; i < 8; i += 1) {
                const y = i * size / 8 + 8;
                ctx.strokeStyle = line(0.14);
                ctx.lineWidth = 2;
                ctx.beginPath();
                for (let x = 0; x <= size; x += 16) {
                    const yy = y + Math.sin(x * 0.06 + i) * 2;
                    if (x === 0) ctx.moveTo(x, yy); else ctx.lineTo(x, yy);
                }
                ctx.stroke();
            }
        } else if (style === 'crystal') {
            ctx.strokeStyle = line(0.16);
            ctx.lineWidth = 1.4;
            for (let i = 0; i < 18; i += 1) {
                const x = rnd() * size, y = rnd() * size, a = rnd() * Math.PI, l = 20 + rnd() * 46;
                ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); ctx.stroke();
            }
            for (let i = 0; i < 6; i += 1) {
                ctx.fillStyle = hi(0.1);
                ctx.beginPath();
                const x = rnd() * size, y = rnd() * size;
                ctx.moveTo(x, y); ctx.lineTo(x + 30 + rnd() * 30, y + 10); ctx.lineTo(x + 15, y + 40); ctx.closePath(); ctx.fill();
            }
        } else if (style === 'organic') {
            ctx.strokeStyle = line(0.16);
            ctx.lineWidth = 1.6;
            for (let i = 0; i < 14; i += 1) {
                const x = rnd() * size, y = rnd() * size, r = 14 + rnd() * 34;
                ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
            }
            horizontal(24, 0.1, 1.2);
        } else {
            horizontal(24, 0.18, 1.4);
        }

        const tex = new THREE.CanvasTexture(canvas);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.anisotropy = Math.min(4, renderer?.capabilities?.getMaxAnisotropy?.() || 2);
        tex.needsUpdate = true;
        return tex;
    }

    function buildSceneData(data) {
        const { world } = data;
        const pattern = world.terrain.pattern;
        const facadeTex = paintFacadeTexture(world.architecture.style);
        const roadBase = liftHexSrgb(world.materials.road, lumaHex(world.materials.road) < 0.36 ? 0.16 : 0.05);
        const lawnHex = mixHexSrgb(
            world.palette.ground,
            world.terrain.pattern === 'snowy' ? '#dfe7e8' : world.terrain.pattern === 'sandy' ? '#a1a26d' : '#5f8a54',
            clampNum(0.34 + world.terrain.green * 0.48, 0.2, 0.86),
        );
        const mats = {
            wall: makeMaterial(world.materials.wall),
            roof: makeMaterial(world.materials.roof, { rough: 0.78 }),
            ground: makeMaterial(liftHexSrgb(world.palette.ground, 0.04), { rough: 0.98 }),
            pad: makeMaterial(liftHexSrgb(roadBase, 0.1), { rough: 0.95 }),
            walk: makeMaterial(liftHexSrgb(roadBase, 0.24), { rough: 0.93 }),
            road: makeMaterial(liftHexSrgb(roadBase, 0.12), { rough: 0.92, flat: false }),
            park: makeMaterial(lawnHex, { rough: 0.96 }),
            pond: makeMaterial(liftHexSrgb(world.palette.water, lumaHex(world.palette.water) < 0.42 ? 0.16 : 0), { rough: 0.24, metal: 0.2 }),
            trunk: makeMaterial(shadeMat(world.materials.roof, 0.55), { rough: 0.95 }),
            accent: makeMaterial(world.palette.accent, { rough: 0.6, metal: 0.15 }),
            trim: makeMaterial(world.materials.trim, { rough: 0.8 }),
            dark: makeMaterial(liftHexSrgb(world.materials.trim, -0.58), { rough: 0.86 }),
            glass: makeMaterial(world.materials.glass, { rough: 0.25, metal: 0.35, emissive: '#ffd27a', emissiveIntensity: 0.05 }),
        };
        const local = new Map();

        const wallFor = hex => {
            const key = `w|${hex}`;
            if (!local.has(key)) local.set(key, makeMaterial(hex));
            const material = local.get(key);
            if (facadeTex && material.map !== facadeTex) {
                material.map = facadeTex;
                material.needsUpdate = true;
            }
            return material;
        };
        const roofFor = hex => {
            const key = `r|${hex}`;
            if (!local.has(key)) local.set(key, makeMaterial(hex, { rough: 0.76 }));
            return local.get(key);
        };
        const trimFor = hex => {
            const key = `t|${hex}`;
            if (!local.has(key)) local.set(key, makeMaterial(hex, { rough: 0.8 }));
            return local.get(key);
        };
        const accentFor = hex => {
            const key = `a|${hex}`;
            if (!local.has(key)) local.set(key, makeMaterial(hex, { rough: 0.62, metal: 0.12 }));
            return local.get(key);
        };
        const allMats = () => [...Object.values(mats), ...local.values()];

        /* box geometry with world-scaled UVs so facade patterns tile evenly */
        const makeWallGeo = (w, d, h, unit = 16) => {
            const g = new THREE.BoxGeometry(Math.max(0.5, w), Math.max(0.5, d), Math.max(0.5, h));
            const uv = g.attributes.uv;
            for (let i = 0; i < uv.count; i += 1) {
                const face = Math.floor(i / 4);
                const u = uv.getX(i);
                const v = uv.getY(i);
                if (face < 2) uv.setXY(i, v * d / unit, u * h / unit);
                else if (face < 4) uv.setXY(i, u * w / unit, v * h / unit);
                else uv.setXY(i, u * w / unit, v * d / unit);
            }
            return g;
        };

        /* simple base roof geometries */
        const geos = {
            flatSlab: new THREE.BoxGeometry(1, 1, 1),
            box: new THREE.BoxGeometry(1, 1, 1),
            cone: new THREE.ConeGeometry(1, 1, 8).rotateX(Math.PI / 2).translate(0, 0, 0.5),
            dome: new THREE.SphereGeometry(1, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2),
            ico: new THREE.IcosahedronGeometry(1, 1),
            trunk: new THREE.CylinderGeometry(0.55, 0.8, 1, 6).rotateX(Math.PI / 2).translate(0, 0, 0.5),
            canopy: new THREE.ConeGeometry(1, 1, 7).rotateX(Math.PI / 2).translate(0, 0, 0.5),
            cyl: new THREE.CylinderGeometry(1, 1, 1, 10).rotateX(Math.PI / 2).translate(0, 0, 0.5),
        };
        const extraGeos = [];
        const makeGeo = (verts) => {
            const g = new THREE.BufferGeometry();
            g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
            g.computeVertexNormals();
            extraGeos.push(g);
            return g;
        };
        const gableGeo = (w, d, h) => {
            const x0 = -w / 2, x1 = w / 2, y0 = -d / 2, y1 = d / 2;
            return makeGeo([
                x0, 0, h, x1, 0, h, x1, y1, 0, x0, 0, h, x1, y1, 0, x0, y1, 0,
                x0, y0, 0, x1, y0, 0, x1, 0, h, x0, y0, 0, x1, 0, h, x0, 0, h,
                x1, y0, 0, x1, y1, 0, x1, 0, h,
                x0, y1, 0, x0, y0, 0, x0, 0, h,
            ]);
        };
        const hipGeo = (w, d, h) => {
            const x0 = -w / 2, x1 = w / 2, y0 = -d / 2, y1 = d / 2;
            return makeGeo([
                x1, y1, 0, x0, y1, 0, 0, 0, h,
                x0, y0, 0, x1, y0, 0, 0, 0, h,
                x1, y0, 0, x1, y1, 0, 0, 0, h,
                x0, y1, 0, x0, y0, 0, 0, 0, h,
            ]);
        };
        const roofExtras = [];

        function roofObject(type, w, d, baseH, mat) {
            const group = new THREE.Group();
            const minSide = Math.min(w, d);
            if (type === 'none') return group;
            if (type === 'flat') {
                const slab = new THREE.Mesh(geos.flatSlab, mat);
                slab.scale.set(w + 3.2, d + 3.2, 2.4);
                slab.position.z = 1.2;
                slab.castShadow = true;
                slab.receiveShadow = true;
                group.add(slab);
                return group;
            }
            if (type === 'gable') {
                const h = Math.max(9, minSide * 0.34);
                const g = d > w ? gableGeo(d, w, h) : gableGeo(w, d, h);
                const m = new THREE.Mesh(g, mat);
                if (d > w) m.rotation.z = Math.PI / 2;
                m.castShadow = true;
                group.add(m);
                return group;
            }
            if (type === 'hip') {
                const h = Math.max(9, minSide * 0.44);
                const m = new THREE.Mesh(hipGeo(w + 4, d + 4, h), mat);
                m.castShadow = true;
                group.add(m);
                return group;
            }
            if (type === 'dome') {
                const m = new THREE.Mesh(geos.dome, mat);
                m.scale.set(w / 2, d / 2, Math.max(12, minSide * 0.42));
                m.castShadow = true;
                group.add(m);
                return group;
            }
            if (type === 'spire') {
                const drumH = 12 + baseH * 0.16;
                const drum = new THREE.Mesh(geos.box, mat);
                drum.scale.set(w * 0.42, d * 0.42, drumH);
                drum.position.z = drumH / 2;
                drum.castShadow = true;
                group.add(drum);
                const spine = new THREE.Mesh(geos.cone, mat);
                spine.scale.set(w * 0.29, d * 0.29, Math.max(22, minSide * 0.95));
                spine.position.z = drumH;
                spine.castShadow = true;
                group.add(spine);
                return group;
            }
            if (type === 'pagoda') {
                let z = 0;
                const tiers = 3;
                for (let i = 0; i < tiers; i += 1) {
                    const tw = (w + 14) * (1 - i * 0.2);
                    const td = (d + 14) * (1 - i * 0.2);
                    const th = Math.max(8, minSide * 0.26 * (1 - i * 0.15));
                    const tier = new THREE.Mesh(hipGeo(tw, td, th), mat);
                    tier.position.z = z;
                    tier.castShadow = true;
                    group.add(tier);
                    z += th + Math.max(9, minSide * 0.16);
                }
                return group;
            }
            if (type === 'sawtooth') {
                const count = Math.max(2, Math.round(w / 30));
                const seg = w / count;
                for (let i = 0; i < count; i += 1) {
                    const g = gableGeo(seg * 0.96, d * 0.92, Math.max(7, seg * 0.42));
                    const m = new THREE.Mesh(g, mat);
                    m.position.x = -w / 2 + seg * (i + 0.5);
                    m.castShadow = true;
                    group.add(m);
                }
                return group;
            }
            // unknown roof types fall back to a flat slab
            const slab = new THREE.Mesh(geos.flatSlab, mat);
            slab.scale.set(w + 1.4, d + 1.4, 1.1);
            slab.position.z = 0.55;
            group.add(slab);
            return group;
        }

        const root = new THREE.Group();
        const seedRnd = randFrom(data.seed || 7);

        /* tree spots are gathered while places are built */
        const treeSpots = [];
        const addTreesAround = (owner, x, y, radius, count) => {
            for (let i = 0; i < count; i += 1) {
                const a = rnd01('trea', owner.id, i) * Math.PI * 2;
                const d = radius + 4 + rnd01('tred', owner.id, i) * Math.max(14, radius * 0.75);
                treeSpots.push([x + Math.cos(a) * d, y + Math.sin(a) * d, 0.8 + rnd01('treh', owner.id, i) * 0.6]);
            }
        };

        /* terrain: organic island heightfield under a painted ground map */
        const segX = clampNum(Math.round(data.halfW / 12), 56, 150);
        const segY = clampNum(Math.round(data.halfH / 12), 52, 150);
        const terrainGeo = new THREE.PlaneGeometry(data.halfW * 2, data.halfH * 2, segX, segY);
        const pos = terrainGeo.attributes.position;
        const colors = new Float32Array(pos.count * 3);
        for (let i = 0; i < pos.count; i += 1) {
            const wx = data.cx + pos.getX(i);
            const wy = data.cy + pos.getY(i);
            const z = data.zAt(wx, wy);
            pos.setZ(i, z);
            let shade;
            if (z < WATER_Z) {
                shade = 0.64;
            } else {
                const h = clampNum((z - WATER_Z) / Math.max(24, data.amp), 0, 1);
                const n = fbm(wx / 88, wy / 88, data.seed + 71, 2);
                const wet = 1 - smoothstep(WATER_Z, WATER_Z + 4.5, z);
                shade = 1.0 + (n - 0.5) * 0.09 + smoothstep(0, 0.75, h) * 0.08 - wet * 0.2;
            }
            colors[i * 3] = shade;
            colors[i * 3 + 1] = shade;
            colors[i * 3 + 2] = shade;
        }
        terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        terrainGeo.computeVertexNormals();
        const groundTex = paintGroundTexture(data);
        const terrainMat = groundTex
            ? new THREE.MeshStandardMaterial({ map: groundTex, vertexColors: true, roughness: 0.95, metalness: 0 })
            : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
        const terrain = new THREE.Mesh(terrainGeo, terrainMat);
        terrain.receiveShadow = true;
        terrain.position.set(data.cx, data.cy, 0);
        root.add(terrain);

        /* the painted sea around the island */
        const waterTex = paintWaterTexture(data);
        const waterGeo = new THREE.PlaneGeometry(24000, 24000);
        const waterMat = new THREE.MeshStandardMaterial({
            color: waterTex ? 0xffffff : new THREE.Color(liftHexSrgb(world.palette.water, lumaHex(world.palette.water) < 0.45 ? 0.24 : 0)),
            map: waterTex || null,
            roughness: 0.22,
            metalness: 0.2,
        });
        const water = new THREE.Mesh(waterGeo, waterMat);
        water.position.set(data.cx, data.cy, WATER_Z);
        // the open sea does not take the land's shadow map (clamped map edges
        // would paint a rectangular band across the water)
        water.receiveShadow = false;
        root.add(water);

        /* windows gather here: one instanced mesh for every building */
        const windowMatrices = [];
        const dummy = new THREE.Object3D();
        const pushWindow = (x, y, z, sx, sy, sz) => {
            if (windowMatrices.length >= WINDOW_CAP) return;
            dummy.position.set(x, y, z);
            dummy.rotation.set(0, 0, 0);
            dummy.scale.set(sx, sy, sz);
            dummy.updateMatrix();
            windowMatrices.push(dummy.matrix.clone());
        };
        const addWindowGrid = (bx, by, zBase, w, d, floors, floorH = FLOOR_H) => {
            const rows = Math.min(floors, 11);
            const colsX = clampNum(Math.round(d / 16), 1, 5);
            const colsY = clampNum(Math.round(w / 16), 1, 5);
            for (let f = 0; f < rows; f += 1) {
                const wz = zBase + floorH * 0.5 + f * floorH;
                const rowH = floorH * 0.36;
                const ww = Math.max(2.4, Math.min(4.6, (w / colsY) * 0.42));
                const wd = Math.max(2.4, Math.min(4.6, (d / colsX) * 0.42));
                for (let c = 0; c < colsX; c += 1) {
                    const oy = ((c + 0.5) / colsX - 0.5) * d * 0.72;
                    pushWindow(bx + w / 2 + 0.2, by + oy, wz, 0.3, wd, rowH);
                    pushWindow(bx - w / 2 - 0.2, by + oy, wz, 0.3, wd, rowH);
                }
                for (let c = 0; c < colsY; c += 1) {
                    const ox = ((c + 0.5) / colsY - 0.5) * w * 0.72;
                    pushWindow(bx + ox, by + d / 2 + 0.2, wz, ww, 0.3, rowH);
                    pushWindow(bx + ox, by - d / 2 - 0.2, wz, ww, 0.3, rowH);
                }
            }
        };

        /* a box on a group in building-local coords; cast defaults off for small trim */
        const addBoxMesh = (parent, mat, sx, sy, sz, px, py, pz, { cast = false, receive = false, rotX = 0, rotY = 0, rotZ = 0, geo = geos.box } = {}) => {
            const mesh = new THREE.Mesh(geo, mat);
            mesh.position.set(px, py, pz);
            mesh.scale.set(sx, sy, sz);
            mesh.rotation.set(rotX, rotY, rotZ);
            mesh.castShadow = cast;
            mesh.receiveShadow = receive;
            parent.add(mesh);
            return mesh;
        };
        const addFacadeBody = (parent, w, d, h, z0, mat) => {
            const mesh = new THREE.Mesh(makeWallGeo(w, d, h), mat);
            mesh.position.set(0, 0, z0 + h / 2);
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            parent.add(mesh);
            return mesh;
        };
        // side: 0 = +Y, 1 = -Y, 2 = +X, 3 = -X; out = distance beyond the wall
        const addOnSide = (parent, mat, side, halfW, halfD, across, out, width, depth, height, zCenter, opts = {}) => {
            const alongX = side < 2;
            let x;
            let y;
            if (side === 0) { x = across; y = halfD + out; }
            else if (side === 1) { x = across; y = -halfD - out; }
            else if (side === 2) { x = halfW + out; y = across; }
            else { x = -halfW - out; y = across; }
            return addBoxMesh(parent, mat, alongX ? width : depth, alongX ? depth : width, height, x, y, zCenter, opts);
        };

        const addBuilding = (b) => {
            const group = new THREE.Group();
            group.position.set(b.x, b.y, GROUND_Z);
            const w = b.halfW * 2;
            const d = b.halfD * 2;
            const h = Math.max(4, b.height);
            const wallMat = wallFor(b.wall);
            const roofMat = roofFor(b.roofColor);
            const trimMat = trimFor(world.materials.trim);
            const accentMat = accentFor(b.accent || world.palette.accent);
            const kind = b.kind || 'other';
            const seedKey = b.seedKey || `${b.x}|${b.y}|${kind}`;
            const front = Math.floor(rnd01('front', seedKey, kind) * 4) % 4;
            const tall = h >= FLOOR_H * 5 || kind === 'tower' || kind === 'office';
            const outdoorKind = kind === 'park' || kind === 'garden' || kind === 'plaza' || kind === 'outdoor';
            if (outdoorKind) { root.add(group); return; }

            addBoxMesh(group, trimFor(shadeMat(world.materials.wall, 0.7)), w + 1.6, d + 1.6, 2.0, 0, 0, 0.8, { cast: false });

            const tiered = tall && kind !== 'school' && kind !== 'warehouse' && kind !== 'factory' && kind !== 'castle';
            let bodyH = h;
            let tier = null;
            if (tiered) {
                bodyH = h * 0.74;
                const upW = w * 0.68;
                const upD = d * 0.68;
                const upH = Math.max(FLOOR_H, h * 0.26 - 1);
                tier = { w: upW, d: upD, h: upH, z: bodyH };
                addFacadeBody(group, w, d, bodyH, 0, wallMat);
                addFacadeBody(group, upW, upD, upH, bodyH, wallMat);
                addBoxMesh(group, trimMat, w + 2.6, d + 2.6, 1.6, 0, 0, bodyH - 0.5, { cast: false });
                addBoxMesh(group, trimMat, upW + 2.2, upD + 2.2, 1.5, 0, 0, bodyH + upH - 0.5, { cast: false });
            } else {
                addFacadeBody(group, w, d, h, 0, wallMat);
                addBoxMesh(group, trimMat, w + 2.2, d + 2.2, 1.6, 0, 0, h - 0.6, { cast: false });
                if (h > FLOOR_H * 3.2) addBoxMesh(group, trimMat, w + 1.1, d + 1.1, 0.9, 0, 0, h * 0.52, { cast: false });
            }
            const topW = tier ? tier.w : w;
            const topD = tier ? tier.d : d;
            const topZ = tier ? tier.z + tier.h : h;
            const roof = roofObject(b.roof, topW, topD, topZ, roofMat);
            roof.position.z = topZ;
            group.add(roof);
            const roofH = roofHeightFor(b.roof, topW, topD, topZ);

            const fw = front < 2 ? w : d;   // wall length on the front side
            const entranceW = clampNum(fw * 0.16, 3.6, 6.6);

            /* front entrance, stoop and kind-specific ground floor */
            addOnSide(group, mats.dark, front, b.halfW, b.halfD, 0, 0.55, entranceW, 1.0, 4.6, 2.8, { cast: false });
            if (kind === 'shop') {
                addOnSide(group, mats.glass, front, b.halfW, b.halfD, 0, 0.45, fw * 0.66, 0.8, 5.6, 4.3, { cast: false });
                addOnSide(group, mats.dark, front, b.halfW, b.halfD, 0, 0.75, entranceW, 0.9, 4.8, 2.9, { cast: false });
                addOnSide(group, accentMat, front, b.halfW, b.halfD, 0, 2.3, fw * 0.8, 4.4, 0.8, 8.1, { cast: true });
                addOnSide(group, trimMat, front, b.halfW, b.halfD, 0, 0.75, fw * 0.34, 0.8, 2.1, 10.2, { cast: false });
            } else if (kind === 'office' || kind === 'tower') {
                addOnSide(group, mats.glass, front, b.halfW, b.halfD, 0, 0.45, fw * 0.56, 0.8, 5.8, 4.6, { cast: false });
                addOnSide(group, accentMat, front, b.halfW, b.halfD, 0, 1.7, fw * 0.62, 3.0, 0.7, 8.0, { cast: true });
            } else if (kind === 'warehouse' || kind === 'factory' || kind === 'hangar') {
                addOnSide(group, mats.dark, front, b.halfW, b.halfD, 0, 0.5, clampNum(fw * 0.3, 6, 14), 0.9, 8.2, 4.6, { cast: false });
            } else if (kind === 'house') {
                // stoop: three steps descending away from the door
                for (let i = 0; i < 3; i += 1) {
                    const stepH = 2.7 - i * 0.85;
                    addOnSide(group, trimMat, front, b.halfW, b.halfD, 0, 1.3 + i * 1.15, entranceW * 1.35, 1.35, stepH, stepH / 2, { cast: false });
                }
            } else if (kind === 'school') {
                const porticoW = clampNum(fw * 0.22, 10, 22);
                addOnSide(group, wallFor(shadeMat(world.materials.wall, 0.9)), front, b.halfW, b.halfD, 0, 1.8, porticoW, 4.2, 8.0, 4.0, { cast: true });
                addOnSide(group, trimMat, front, b.halfW, b.halfD, 0, 1.8, porticoW + 2.0, 4.8, 1.1, 8.5, { cast: false });
                addOnSide(group, trimMat, front, b.halfW, b.halfD, 0, 3.6, porticoW * 1.6, 5.0, 1.3, 0.65, { cast: false });
                // two portico columns
                for (const dir of [-1, 1]) {
                    const across = dir * porticoW * 0.38;
                    let cx; let cy;
                    if (front === 0) { cx = across; cy = b.halfD + 3.5; }
                    else if (front === 1) { cx = across; cy = -b.halfD - 3.5; }
                    else if (front === 2) { cx = b.halfW + 3.5; cy = across; }
                    else { cx = -b.halfW - 3.5; cy = across; }
                    addBoxMesh(group, trimMat, 1.5, 1.5, 7.6, cx, cy, 3.8, { geo: geos.cyl, cast: true });
                }
            } else if (kind === 'temple' || kind === 'shrine') {
                const cols = kind === 'temple' ? 5 : 3;
                for (let i = 0; i < cols; i += 1) {
                    const across = ((i + 0.5) / cols - 0.5) * fw * 0.62;
                    let cx; let cy;
                    if (front === 0) { cx = across; cy = b.halfD + 2.4; }
                    else if (front === 1) { cx = across; cy = -b.halfD - 2.4; }
                    else if (front === 2) { cx = b.halfW + 2.4; cy = across; }
                    else { cx = -b.halfW - 2.4; cy = across; }
                    addBoxMesh(group, trimMat, 1.25, 1.25, bodyH * 0.68, cx, cy, 0.5, { geo: geos.cyl, cast: true });
                }
                addOnSide(group, trimMat, front, b.halfW, b.halfD, 0, 2.4, fw * 0.78, 4.8, 1.5, 0.75, { cast: false });
            } else if (kind === 'castle') {
                for (const sx of [-1, 1]) {
                    for (const sy of [-1, 1]) {
                        const tx = sx * (b.halfW * 0.82 + 2);
                        const ty = sy * (b.halfD * 0.82 + 2);
                        const th = h * 1.16;
                        addBoxMesh(group, wallMat, 12, 12, th, tx, ty, th / 2, { cast: true });
                    }
                }
                for (let i = 0; i < 5; i += 1) {
                    const across = ((i + 0.5) / 5 - 0.5) * (front < 2 ? w : d) * 0.8;
                    addOnSide(group, roofMat, front, b.halfW, b.halfD, across, 0.4, 5.2, 2.4, 4.2, h + 1.8, { cast: false });
                }
            } else if (kind === 'apartment') {
                addOnSide(group, accentMat, front, b.halfW, b.halfD, 0, 1.6, entranceW * 1.5, 2.8, 0.8, 6.2, { cast: true });
            } else {
                addOnSide(group, trimMat, front, b.halfW, b.halfD, 0, 1.5, entranceW * 1.5, 2.6, 0.9, 0.45, { cast: false });
                addOnSide(group, trimMat, front, b.halfW, b.halfD, 0, 1.1, entranceW * 1.5, 2.0, 0.8, 5.6, { cast: false });
            }

            /* roof details by shape */
            if (b.roof === 'flat') {
                const detailSeed = `roof|${seedKey}`;
                const units = tall || b.landmark ? 3 : 1;
                for (let i = 0; i < units; i += 1) {
                    const ux = (rnd01(detailSeed, i, 'x') - 0.5) * topW * 0.55;
                    const uy = (rnd01(detailSeed, i, 'y') - 0.5) * topD * 0.55;
                    const uw = 2.2 + rnd01(detailSeed, i, 'w') * 3.4;
                    addBoxMesh(group, i % 2 ? trimMat : roofMat, uw, 2.2 + rnd01(detailSeed, i, 'd') * 2.4, 2.4 + rnd01(detailSeed, i, 'h') * 2.4, ux, uy, topZ + 2.6 + roofH * 0.5, { cast: false });
                }
                if (tall || b.landmark) {
                    addBoxMesh(group, accentMat, 1.1, 1.1, 8 + h * 0.12, 0, 0, topZ + roofH + 4 + h * 0.06, { cast: true });
                }
            } else if (b.roof === 'gable' || b.roof === 'hip') {
                const chW = clampNum(Math.min(topW, topD) * 0.13, 2.0, 4.2);
                const cx = topW * 0.22;
                const cy = topD * 0.12;
                addBoxMesh(group, roofMat, chW, chW, roofH * 0.9 + 4, cx, cy, topZ + roofH * 0.45, { cast: true });
                addBoxMesh(group, trimMat, chW + 1.0, chW + 1.0, 0.8, cx, cy, topZ + roofH * 0.9 + 4.2, { cast: false });
            } else if (b.roof === 'sawtooth' || b.roof === 'pagoda') {
                addBoxMesh(group, accentMat, clampNum(topW * 0.24, 4, 10), clampNum(topD * 0.24, 4, 8), 2.2, -topW * 0.2, topD * 0.12, topZ + roofH * 0.55, { cast: false });
            }
            if (kind === 'warehouse' || kind === 'factory') {
                for (const sx of [-1, 1]) {
                    addBoxMesh(group, mats.dark, 2.6, 2.6, 7, sx * topW * 0.26, -topD * 0.2, topZ + roofH * 0.45 + 2, { geo: geos.cyl, cast: false });
                }
            }
            if (b.landmark) {
                addBoxMesh(group, accentFor(b.accent || world.palette.accent), 2.8, 2.8, 11, 0, 0, topZ + roofH + 6, { cast: true });
            }

            root.add(group);

            /* windows: base facade + optional upper tier */
            if (b.windows !== false && b.floors >= 1) {
                const baseFloors = tiered ? Math.max(1, Math.round(b.floors * 0.74)) : b.floors;
                addWindowGrid(b.x, b.y, GROUND_Z, w, d, baseFloors, bodyH / Math.max(1, baseFloors));
                if (tier) {
                    const tierFloors = Math.max(1, b.floors - baseFloors);
                    addWindowGrid(b.x, b.y, GROUND_Z + bodyH, tier.w, tier.d, tierFloors, tier.h / tierFloors);
                }
            }
        };


        /* park / plaza / outdoor street furniture on top of the pads */
        const addParkDetails = (owner, x, y, halfW, halfD, kind) => {
            const seed = `park|${owner.id || owner.name}`;
            const r = k => rnd01(seed, k);
            const pathMat = trimFor(liftHexSrgb(roadBase, 0.28));
            if (kind === 'park' || kind === 'garden') {
                addBoxMesh(root, pathMat, halfW * 2.1, Math.max(2.2, halfD * 0.13), 0.3, x, y, GROUND_Z + 0.18, { receive: true });
                addBoxMesh(root, pathMat, Math.max(2.2, halfW * 0.13), halfD * 2.1, 0.3, x, y, GROUND_Z + 0.19, { receive: true });
                if (halfW > 24 && r('pond') > 0.35) {
                    const px = x + (r('px') - 0.5) * halfW * 0.8;
                    const py = y + (r('py') - 0.5) * halfD * 0.8;
                    const pr = Math.max(5, Math.min(halfW, halfD) * (0.2 + r('pr') * 0.16));
                    addBoxMesh(root, mats.pond, pr, pr, 0.42, px, py, GROUND_Z + 0.1, { geo: geos.cyl, receive: true });
                    addBoxMesh(root, trimFor(world.materials.trim), pr * 2.25, pr * 2.25, 0.3, px, py, GROUND_Z + 0.14, { geo: geos.cyl, receive: true }).renderOrder = -1;
                }
                for (let i = 0; i < 3; i += 1) {
                    const side = i % 2 ? 1 : -1;
                    const bx = x + side * halfW * 0.28 * (1 + i * 0.15);
                    const by = y + (i - 1) * halfD * 0.22;
                    addBoxMesh(root, pathMat, 4.8, 1.5, 1.1, bx, by, GROUND_Z + 0.85, { cast: false });
                }
            } else if (kind === 'plaza') {
                addBoxMesh(root, trimFor(world.materials.trim), 7.2, 7.2, 1.5, x, y, GROUND_Z + 0.75, { cast: true });
                if (r('fountain') > 0.45) {
                    addBoxMesh(root, mats.pond, 4.4, 4.4, 1.3, x, y, GROUND_Z + 1.5, { geo: geos.cyl });
                    addBoxMesh(root, trimFor(world.materials.trim), 0.9, 0.9, 5 + r('fh') * 4, x, y, GROUND_Z + 1.8, { geo: geos.cyl, cast: true });
                } else {
                    addBoxMesh(root, accentFor(world.palette.accent), 2.6, 2.6, 5 + r('ph') * 5, x, y, GROUND_Z + 1.5, { geo: geos.cyl, cast: true });
                }
                for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
                    addBoxMesh(root, pathMat, dx ? 2.6 : 6.4, dx ? 6.4 : 2.6, 1.4, x + dx * halfW * 0.62, y + dy * halfD * 0.62, GROUND_Z + 0.9, { cast: false });
                }
            } else if (kind === 'outdoor') {
                addBoxMesh(root, pathMat, 6.2, Math.max(2.4, halfD * 0.2), 1.4, x + halfW * 0.42, y, GROUND_Z + 0.85, { cast: true });
                addBoxMesh(root, accentFor(world.palette.accent), Math.max(2.4, halfW * 0.16), Math.max(2.4, halfD * 0.16), 3.2, x - halfW * 0.45, y - halfD * 0.18, GROUND_Z + 1.7, { geo: geos.cyl, cast: false });
            }
        };

        const addPadBorder = (x, y, padW, padD) => {
            addBoxMesh(root, mats.walk, padW + 11, padD + 11, 1.0, x, y, GROUND_Z - 0.85, { receive: true });
        };

        /* ground pads + buildings for story places */
        for (const p of data.places) {
            const wall = shadeMat(p.style.wall, p.tone);
            const roofColor = shadeMat(p.style.roofColor, p.tone);
            if (p.plan) {
                const outdoorKind = p.style.kind === 'park' || p.style.kind === 'garden' || p.style.kind === 'plaza' || p.style.outdoor;
                const roomFloor = FLOOR_H * 0.68;
                for (const r of p.plan.rooms) {
                    const hgt = outdoorKind ? 2.0 : clampNum(p.height + rnd01('roomh', p.id, r.key) * 8, 12, 36);
                    r.hgt = hgt;
                    r.outdoor = outdoorKind;
                    const slab = new THREE.Mesh(geos.flatSlab, mats.pad);
                    slab.position.set(r.x, r.y, GROUND_Z - 0.55);
                    slab.scale.set(r.w + 6, r.h + 6, 1.5);
                    slab.receiveShadow = true;
                    root.add(slab);
                }
                // the lot's overall pad
                let lx0 = Infinity, lx1 = -Infinity, ly0 = Infinity, ly1 = -Infinity;
                for (const r of p.plan.rooms) {
                    lx0 = Math.min(lx0, r.x - r.w / 2); lx1 = Math.max(lx1, r.x + r.w / 2);
                    ly0 = Math.min(ly0, r.y - r.h / 2); ly1 = Math.max(ly1, r.y + r.h / 2);
                }
                const lot = new THREE.Mesh(geos.flatSlab, mats.pad);
                lot.position.set((lx0 + lx1) / 2, (ly0 + ly1) / 2, GROUND_Z - 0.65);
                lot.scale.set(Math.max(20, lx1 - lx0 + 24), Math.max(20, ly1 - ly0 + 24), 1.6);
                lot.receiveShadow = true;
                root.add(lot);
                // plan rooms are in world coordinates, so they are drawn straight on the root
                for (const r of p.plan.rooms) {
                    const box = new THREE.Mesh(geos.box, r.outdoor ? roofFor(roofColor) : wallFor(wall));
                    box.position.set(r.x, r.y, GROUND_Z + r.hgt / 2);
                    box.scale.set(r.w, r.h, r.hgt);
                    box.castShadow = true;
                    box.receiveShadow = true;
                    root.add(box);
                    if (!r.outdoor && p.style.windows && r.hgt > 6) {
                        addWindowGrid(r.x, r.y, GROUND_Z, r.w, r.h, Math.max(1, Math.round(r.hgt / roomFloor)), roomFloor);
                    }
                    if (!r.outdoor && p.style.roof !== 'flat' && p.style.roof !== 'none') {
                        const roof = roofObject(p.style.roof, r.w, r.h, r.hgt, roofFor(roofColor));
                        roof.position.set(r.x, r.y, GROUND_Z + r.hgt);
                        root.add(roof);
                    }
                }
            } else if (p.style.kind === 'park' || p.style.kind === 'garden' || p.style.plaza || p.style.kind === 'outdoor') {
                const greenPad = p.style.kind === 'park' || p.style.kind === 'garden';
                const pad = new THREE.Mesh(geos.flatSlab, greenPad ? mats.park : mats.pad);
                pad.position.set(p.x, p.y, GROUND_Z - 0.6);
                pad.scale.set(p.halfW * 2 + 18, p.halfD * 2 + 18, 1.4);
                pad.receiveShadow = true;
                root.add(pad);
                addPadBorder(p.x, p.y, p.halfW * 2 + 18, p.halfD * 2 + 18);
                if (p.style.kind !== 'plaza') addTreesAround(p, p.x, p.y, Math.max(p.halfW, p.halfD) * 0.55, Math.max(4, p.style.trees || 5));
                addParkDetails(p, p.x, p.y, p.halfW, p.halfD, p.style.kind);
            } else {
                const pad = new THREE.Mesh(geos.flatSlab, mats.pad);
                pad.position.set(p.x, p.y, GROUND_Z - 0.65);
                pad.scale.set(p.halfW * 2 + 18, p.halfD * 2 + 18, 1.6);
                pad.receiveShadow = true;
                root.add(pad);
                addPadBorder(p.x, p.y, p.halfW * 2 + 18, p.halfD * 2 + 18);
                addBuilding({
                    x: p.x, y: p.y, halfW: p.halfW, halfD: p.halfD, height: p.height,
                    wall, roofColor, roof: p.style.roof, floors: p.style.floors,
                    windows: p.style.windows, landmark: p.style.landmark,
                    kind: p.style.kind, accent: p.style.accent, seedKey: p.seedKey,
                });
            }
            if (p.trees && !(p.style.kind === 'park' || p.style.kind === 'garden' || p.style.plaza || p.style.kind === 'outdoor')) {
                addTreesAround(p, p.x, p.y, Math.max(p.halfW, p.halfD) + 22, p.trees);
            }
        }

        /* context places: the agent's surroundings, travel-ready */
        for (const c of data.context) {
            const wall = shadeMat(c.wall, c.tone);
            const roofColor = shadeMat(c.roofColor, c.tone);
            const greenPad = c.kind === 'park' || c.kind === 'garden';
            const pad = new THREE.Mesh(geos.flatSlab, greenPad ? mats.park : mats.pad);
            pad.position.set(c.x, c.y, GROUND_Z - 0.65);
            pad.scale.set(c.halfW * 2 + 18, c.halfD * 2 + 18, 1.6);
            pad.receiveShadow = true;
            root.add(pad);
            addPadBorder(c.x, c.y, c.halfW * 2 + 18, c.halfD * 2 + 18);
            if (c.outdoor) {
                if (c.kind !== 'plaza') addTreesAround(c, c.x, c.y, Math.max(c.halfW, c.halfD) * 0.55, Math.max(3, c.trees));
                addParkDetails(c, c.x, c.y, c.halfW, c.halfD, c.kind);
            } else {
                addBuilding({
                    x: c.x, y: c.y, halfW: c.halfW, halfD: c.halfD, height: c.height,
                    wall, roofColor, roof: c.roof, floors: c.floors,
                    windows: c.windows, landmark: c.landmark,
                    kind: c.kind, accent: c.accent, seedKey: c.id,
                });
            }
            if (c.trees && !c.outdoor) addTreesAround(c, c.x, c.y, Math.max(c.halfW, c.halfD) + 20, c.trees);
        }

        /* the current map place: an accent ring on the ground around its pad */
        for (const p of data.places) {
            if (!p.isNow && data.nowPlace?.placeId !== p.id) continue;
            const inner = Math.max(28, Math.max(p.halfW, p.halfD) + 14);
            const ringGeo = new THREE.RingGeometry(inner, inner + 4.2, 64);
            const ringMat = new THREE.MeshBasicMaterial({
                color: new THREE.Color(world.palette.accent),
                transparent: true, opacity: 0.82, side: THREE.DoubleSide, depthWrite: false,
            });
            const ring = new THREE.Mesh(ringGeo, ringMat);
            ring.position.set(p.x, p.y, GROUND_Z + 0.3);
            ring.renderOrder = 2;
            root.add(ring);
        }

        /* far landmarks */
        for (const l of data.landmarks) {
            const color = l.color || world.palette.accent;
            const lm = new THREE.Group();
            const groundZ = data.zAt(l.x, l.y);
            lm.position.set(l.x, l.y, Math.max(WATER_Z + 0.2, groundZ));
            if (groundZ < WATER_Z - 1) {
                // a far landmark standing out in the water gets a small rocky islet
                const islet = new THREE.Mesh(geos.box, mats.ground);
                islet.position.set(l.x, l.y, WATER_Z - 4);
                islet.scale.set(48, 48, 9);
                islet.receiveShadow = true;
                root.add(islet);
            }
            const h = clampNum(l.height, 1, 18) * 26;
            const mat = makeMaterial(color, { rough: 0.72, metal: 0.08 });
            root.add(lm);
            const addBox = (sx, sy, sz, x, y, z, m = mat) => {
                const mesh = new THREE.Mesh(geos.box, m);
                mesh.position.set(x, y, z);
                mesh.scale.set(sx, sy, sz);
                mesh.castShadow = true;
                lm.add(mesh);
                return mesh;
            };
            if (l.kind === 'towerblock') {
                // a far skyline cluster instead of one slab
                const cols = 5;
                for (let i = 0; i < cols; i += 1) {
                    const bx = (i - (cols - 1) / 2) * 18;
                    const bh = h * (0.42 + rnd01('skyh', l.name, i) * 0.58);
                    const bw = 11 + rnd01('skyw', l.name, i) * 6;
                    const tint = rnd01('skyt', l.name, i);
                    const tone = tint > 0.66 ? liftHexSrgb(color, 0.14) : tint > 0.33 ? color : liftHexSrgb(color, -0.12);
                    const m = makeMaterial(tone, { rough: 0.72, metal: 0.1 });
                    addBox(bw, bw * (0.78 + rnd01('skyd', l.name, i) * 0.5), bh, bx, (rnd01('skyy', l.name, i) - 0.5) * 18, bh / 2, m);
                    if (i % 2 === 0) addBox(2.0, 2.0, bh * 0.16, bx, 0, bh + bh * 0.08, m);
                    if (tint > 0.55) addBox(bw * 0.55, bw * 0.5, bh * 0.14, bx, 0, bh + bh * 0.07, m);
                }
            } else if (l.kind === 'tower' || l.kind === 'spire') {
                addBox(30, 30, h * 0.68, 0, 0, h * 0.34);
                addBox(20, 20, h * 0.22, 0, 0, h * 0.68 + h * 0.11);
                if (l.kind === 'spire') {
                    const spire = new THREE.Mesh(geos.cone, mat);
                    spire.scale.set(10, 10, h * 0.55);
                    spire.position.z = h * 0.9;
                    spire.castShadow = true;
                    lm.add(spire);
                } else {
                    addBox(8, 8, h * 0.16, 0, 0, h * 0.9 + h * 0.08);
                }
            } else if (l.kind === 'dome') {
                addBox(48, 48, h * 0.5, 0, 0, h * 0.25);
                const dome = new THREE.Mesh(geos.dome, mat);
                dome.scale.set(30, 30, h * 0.6);
                dome.position.z = h * 0.5;
                dome.castShadow = true;
                lm.add(dome);
            } else if (l.kind === 'wall') {
                addBox(130, 12, h * 0.5, 0, 0, h * 0.25);
            } else if (l.kind === 'arch') {
                addBox(13, 13, h * 0.7, -30, 0, h * 0.35);
                addBox(13, 13, h * 0.7, 30, 0, h * 0.35);
                addBox(74, 13, 11, 0, 0, h * 0.7);
            } else if (l.kind === 'bridge') {
                addBox(170, 17, 8, 0, 0, h * 0.22);
                addBox(11, 26, h * 0.24, -56, 0, h * 0.1);
                addBox(11, 26, h * 0.24, 56, 0, h * 0.1);
            } else if (l.kind === 'statue') {
                addBox(17, 17, h * 0.35, 0, 0, h * 0.17);
                const fig = new THREE.Mesh(geos.cone, mat);
                fig.scale.set(9, 9, h * 0.65);
                fig.position.z = h * 0.35;
                fig.castShadow = true;
                lm.add(fig);
            } else if (l.kind === 'tree') {
                const canopy = new THREE.Mesh(geos.canopy, makeMaterial(shadeMat(world.terrain.pattern === 'snowy' ? '#dfe9ea' : world.materials.wall, 0.8), { rough: 0.95 }));
                canopy.scale.set(34, 34, h);
                canopy.position.z = 8;
                canopy.castShadow = true;
                lm.add(canopy);
            } else if (l.kind === 'rock') {
                const rock = new THREE.Mesh(geos.ico, mat);
                rock.scale.set(34, 25, Math.max(15, h * 0.5));
                rock.position.z = h * 0.2;
                rock.castShadow = true;
                lm.add(rock);
            } else if (l.kind === 'ruin') {
                for (let i = 0; i < 4; i += 1) addBox(11, 11, h * (0.4 + (i % 2) * 0.25), -34 + i * 22, 0, h * 0.22);
            } else if (l.kind === 'sign') {
                addBox(6, 6, h * 0.8, 0, 0, h * 0.4);
                addBox(42, 6, 22, 15, 0, h * 0.78);
            } else {
                addBox(34, 34, Math.max(11, h * 0.5), 0, 0, Math.max(11, h * 0.5) / 2);
            }
        }

        /* roads between neighbouring story places */
        const roadNodes = data.places.filter(p => !p.plan && p.style.kind !== 'outdoor' || p.plan).slice(0, 80);
        const roadEdges = [];
        const linked = new Set();
        for (const a of roadNodes) {
            let best = null;
            let bestD = Infinity;
            for (const b of roadNodes) {
                if (a === b) continue;
                const d = Math.hypot(a.x - b.x, a.y - b.y);
                if (d < 20 || d > 900) continue;
                const pair = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
                if (linked.has(pair)) continue;
                if (d < bestD) { bestD = d; best = b; }
            }
            if (best) {
                const pair = a.id < best.id ? `${a.id}|${best.id}` : `${best.id}|${a.id}`;
                if (!linked.has(pair)) {
                    linked.add(pair);
                    roadEdges.push([a, best, bestD]);
                }
            }
        }
        for (const [a, b, d] of roadEdges) {
            const w = clampNum(10 - d / 140, 4.5, 10);
            const road = new THREE.Mesh(geos.box, mats.road);
            road.position.set((a.x + b.x) / 2, (a.y + b.y) / 2, 0.42);
            road.rotation.z = Math.atan2(b.y - a.y, b.x - a.x);
            road.scale.set(d, w, 0.8);
            road.receiveShadow = true;
            root.add(road);
        }

        /* trees: instanced trunks plus two canopy shapes (conifer + round) */
        const existingSpots = treeSpots.length;
        const scatter = clampNum(Math.round(world.terrain.green * 170 + world.density * 36 + 12), 0, 240);
        const targetTrees = Math.min(430, existingSpots + scatter);
        for (let i = 0; i < scatter * 5 && treeSpots.length < targetTrees; i += 1) {
            const x = data.cx + (seedRnd() * 2 - 1) * (data.halfW - 40);
            const y = data.cy + (seedRnd() * 2 - 1) * (data.halfH - 40);
            let minD = Infinity;
            for (let k = 0; k < data.anchors.length; k += 1) {
                const d = Math.hypot(x - data.anchors[k][0], y - data.anchors[k][1]);
                if (d < minD) minD = d;
            }
            const z = data.zAt(x, y);
            if (minD < 96 || z < WATER_Z + 4 || z > data.amp * 0.82) continue;
            treeSpots.push([x, y, 0.8 + seedRnd() * 0.6]);
        }
        if (treeSpots.length) {
            const conifers = [];
            const rounds = [];
            treeSpots.forEach(spot => {
                if (rnd01('treekind', spot[0], spot[1]) < 0.54) conifers.push(spot);
                else rounds.push(spot);
            });
            const coniferHex = pattern === 'snowy' ? '#cdd9da' : pattern === 'sandy' ? '#8b9c5c' : pattern === 'alien' ? world.palette.accent : '#416f3c';
            const roundHex = mixHexSrgb(pattern === 'snowy' ? '#d7e1e2' : pattern === 'sandy' ? '#999a60' : pattern === 'alien' ? world.palette.accent : '#5b8548', world.palette.accent, 0.14);
            const trunkMesh = new THREE.InstancedMesh(geos.trunk, mats.trunk, treeSpots.length);
            const coniferMesh = conifers.length
                ? new THREE.InstancedMesh(geos.canopy, makeMaterial(coniferHex, { rough: 0.95 }), conifers.length)
                : null;
            const roundMesh = rounds.length
                ? new THREE.InstancedMesh(geos.ico, makeMaterial(roundHex, { rough: 0.95, flat: true }), rounds.length)
                : null;
            const cTint = new THREE.Color();
            let ti = 0;
            let ci = 0;
            let ri = 0;
            treeSpots.forEach(([x, y, s]) => {
                const z = data.zAt(x, y);
                dummy.position.set(x, y, z);
                dummy.rotation.set(0, 0, 0);
                dummy.scale.set(3.2 * s, 3.2 * s, 15 * s);
                dummy.updateMatrix();
                trunkMesh.setMatrixAt(ti, dummy.matrix);
                ti += 1;
                if (rnd01('treekind', x, y) < 0.54) {
                    dummy.position.set(x, y, z + 10 * s);
                    dummy.scale.set(14 * s, 14 * s, 33 * s);
                    dummy.updateMatrix();
                    coniferMesh.setMatrixAt(ci, dummy.matrix);
                    if (coniferMesh.setColorAt) {
                        cTint.setRGB(0.86 + rnd01('treec', x, y) * 0.24, 0.9 + rnd01('treed', x, y) * 0.16, 0.82 + rnd01('treee', x, y) * 0.22);
                        coniferMesh.setColorAt(ci, cTint);
                    }
                    ci += 1;
                } else {
                    dummy.position.set(x, y, z + 16.5 * s);
                    dummy.scale.set(12.5 * s, 12.5 * s, 15 * s);
                    dummy.updateMatrix();
                    roundMesh.setMatrixAt(ri, dummy.matrix);
                    if (roundMesh.setColorAt) {
                        const warm = rnd01('treec', x, y);
                        cTint.setRGB(0.86 + warm * 0.28, 0.88 + rnd01('treed', x, y) * 0.18, 0.78 + warm * 0.16);
                        roundMesh.setColorAt(ri, cTint);
                    }
                    ri += 1;
                }
            });
            trunkMesh.instanceMatrix.needsUpdate = true;
            for (const mesh of [trunkMesh, coniferMesh, roundMesh]) {
                if (!mesh) continue;
                mesh.instanceMatrix.needsUpdate = true;
                if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
                mesh.castShadow = true;
                mesh.receiveShadow = mesh !== trunkMesh;
                mesh.frustumCulled = false;
                root.add(mesh);
            }
        }

        /* street lamps around places and context buildings (lit at night / dusk) */
        const lampSpots = [];
        const addLampSpot = (x, y) => {
            if (lampSpots.length >= 56 || !Number.isFinite(x) || !Number.isFinite(y)) return;
            const gz = data.zAt(x, y);
            if (gz < WATER_Z + 1) return;
            lampSpots.push({ x, y, z: Math.max(0, gz) + 0.2 });
        };
        for (const p of data.places) {
            const hw = p.halfW || 30;
            const hd = p.halfD || 30;
            addLampSpot(p.x - hw * 0.9, p.y + hd * 1.12);
            if (hw + hd > 70) addLampSpot(p.x + hw * 0.9, p.y - hd * 1.12);
        }
        for (const c of data.context.slice(0, 30)) {
            if (c.outdoor) continue;
            addLampSpot(c.x + c.halfW * 1.15, c.y + c.halfD * 0.42);
        }
        let lamps = null;
        if (lampSpots.length) {
            const lampGroup = new THREE.Group();
            const poleMat = makeMaterial(liftHexSrgb(world.materials.trim, -0.72), { rough: 0.72, metal: 0.25 });
            const headMat = makeMaterial('#ffe2ad', { rough: 0.32 });
            headMat.emissive = new THREE.Color('#ffcf7a');
            headMat.emissiveIntensity = 0;
            const poles = new THREE.InstancedMesh(geos.box, poleMat, lampSpots.length);
            const heads = new THREE.InstancedMesh(geos.ico, headMat, lampSpots.length);
            let glowMat = null;
            const glowCanvas = document.createElement('canvas');
            glowCanvas.width = 64;
            glowCanvas.height = 64;
            const gctx = glowCanvas.getContext('2d');
            if (gctx) {
                const grd = gctx.createRadialGradient(32, 32, 0, 32, 32, 32);
                grd.addColorStop(0, 'rgba(255,236,190,0.95)');
                grd.addColorStop(0.35, 'rgba(255,207,122,0.55)');
                grd.addColorStop(1, 'rgba(255,190,90,0)');
                gctx.fillStyle = grd;
                gctx.fillRect(0, 0, 64, 64);
                const glowTex = new THREE.CanvasTexture(glowCanvas);
                glowTex.colorSpace = THREE.SRGBColorSpace;
                glowMat = new THREE.SpriteMaterial({ map: glowTex, color: 0xffffff, transparent: true, opacity: 0.7, depthWrite: false, blending: THREE.AdditiveBlending });
            }
            lampSpots.forEach((spot, i) => {
                dummy.position.set(spot.x, spot.y, spot.z + 8);
                dummy.rotation.set(0, 0, 0);
                dummy.scale.set(1.2, 1.2, 16);
                dummy.updateMatrix();
                poles.setMatrixAt(i, dummy.matrix);
                dummy.position.set(spot.x, spot.y, spot.z + 16.6);
                dummy.scale.set(2.1, 2.1, 2.5);
                dummy.updateMatrix();
                heads.setMatrixAt(i, dummy.matrix);
                if (glowMat) {
                    const sprite = new THREE.Sprite(glowMat);
                    sprite.position.set(spot.x, spot.y, spot.z + 16.6);
                    sprite.scale.set(24, 24, 1);
                    lampGroup.add(sprite);
                }
            });
            poles.instanceMatrix.needsUpdate = true;
            heads.instanceMatrix.needsUpdate = true;
            poles.castShadow = false;
            heads.castShadow = false;
            poles.frustumCulled = false;
            heads.frustumCulled = false;
            lampGroup.add(poles, heads);
            lampGroup.visible = false;
            root.add(lampGroup);
            lamps = { group: lampGroup, headMat, glowMat };
        }

        /* windows instanced mesh */
        let windowsMesh = null;
        if (windowMatrices.length) {
            windowsMesh = new THREE.InstancedMesh(geos.box, mats.glass, windowMatrices.length);
            windowMatrices.forEach((matrix, i) => windowsMesh.setMatrixAt(i, matrix));
            windowsMesh.instanceMatrix.needsUpdate = true;
            windowsMesh.frustumCulled = false;
            root.add(windowsMesh);
        }

        return {
            root, mats: allMats(), extraGeos: [...extraGeos, ...roofExtras], geos: Object.values(geos),
            terrainGeo, terrainMat, water, waterMat, windowsMesh, glassMat: mats.glass, lamps,
        };
    }

    function roofHeightFor(type, w, d, baseH = 0) {
        const minSide = Math.min(w, d);
        if (type === 'flat') return 2.4;
        if (type === 'gable') return Math.max(9, minSide * 0.34);
        if (type === 'hip') return Math.max(9, minSide * 0.44);
        if (type === 'dome') return Math.max(12, minSide * 0.42);
        if (type === 'spire') return 12 + baseH * 0.16 + Math.max(22, minSide * 0.95);
        if (type === 'pagoda') return Math.max(30, minSide * 0.95);
        if (type === 'sawtooth') return 12;
        return 0;
    }

    /* ---------- lighting, sky and atmosphere ---------- */

    function applyAtmosphere(sceneCtx) {
        const { world, data } = sceneCtx;
        const time = world.atmosphere.time;
        const weather = world.atmosphere.weather;
        const { root, lights, glassMat, water, fx } = sceneCtx;
        void root;
        const sunDir = DIR_VEC[world.atmosphere.sun] || DIR_VEC.se;
        const timeConf = {
            dawn: { sun: '#ffd2a6', sunI: 1.45, hemiSky: '#dbe6f2', hemiGround: '#7a6b60', hemiI: 0.82, ambI: 0.3, glow: 0.5, skyMul: 0.92, fillI: 0.24 },
            day: { sun: '#fff3de', sunI: 2.0, hemiSky: '#dfeeff', hemiGround: '#8a8272', hemiI: 1.05, ambI: 0.32, glow: 0.03, skyMul: 1.0, fillI: 0.3 },
            dusk: { sun: '#ffae74', sunI: 1.5, hemiSky: '#f2c7a8', hemiGround: '#6c5a52', hemiI: 0.76, ambI: 0.28, glow: 0.9, skyMul: 0.84, fillI: 0.26 },
            night: { sun: '#9fb6e0', sunI: 0.72, hemiSky: '#6e80ad', hemiGround: '#333a4d', hemiI: 0.48, ambI: 0.22, glow: 1.35, skyMul: 0.42, fillI: 0.16 },
        }[time] || {};
        const weatherMul = weather === 'storm' ? { sun: 0.74, hemi: 0.84, fill: 0.92 }
            : weather === 'overcast' ? { sun: 0.9, hemi: 0.98, fill: 1.05 }
                : weather === 'rain' ? { sun: 0.86, hemi: 0.93, fill: 1.0 }
                    : weather === 'snow' ? { sun: 0.92, hemi: 0.98, fill: 1.0 }
                        : weather === 'fog' ? { sun: 0.82, hemi: 0.92, fill: 1.05 }
                            : { sun: 1, hemi: 1, fill: 1 };
        // a dark palette must not turn into a flat grey lump: lift the lights
        // and exposure when ground, walls and roads are all low-value
        const avgLum = (lumaHex(world.palette.ground) + lumaHex(world.materials.wall) + lumaHex(world.materials.road)) / 3;
        const darkness = clampNum((0.48 - avgLum) / 0.36, 0, 1);
        const paletteLift = 1 + darkness * 0.5;
        const glow = clampNum(timeConf.glow + (weather === 'storm' || weather === 'overcast' || weather === 'rain' ? 0.25 : weather === 'fog' ? 0.15 : 0), 0, 1.6);
        glassMat.emissiveIntensity = glow;
        lights.ambient.intensity = (timeConf.ambI + (weather === 'overcast' || weather === 'storm' || weather === 'rain' ? 0.06 : 0)) * paletteLift;
        lights.hemi.intensity = timeConf.hemiI * weatherMul.hemi * paletteLift;
        lights.hemi.color.set(timeConf.hemiSky);
        lights.hemi.groundColor.set(timeConf.hemiGround);
        lights.sun.intensity = timeConf.sunI * weatherMul.sun * paletteLift;
        lights.sun.color.set(timeConf.sun);
        if (lights.fill) {
            lights.fill.intensity = timeConf.fillI * weatherMul.fill * paletteLift;
            lights.fill.color.set(weather === 'clear' || weather === 'wind' ? '#c7d6ea' : '#d7dee8');
        }
        if (renderer) renderer.toneMappingExposure = 1.14 + darkness * 0.16;
        const L = Math.max(data.halfW, data.halfH) * 0.85;
        // the scene root mirrors Z, so world +Z_map is Three -Z here
        lights.sun.position.set(data.cx + sunDir[0] * L, data.cy + sunDir[1] * L, -Math.max(220, data.amp * 9 + 160));
        lights.sun.target.position.set(data.cx, data.cy, 0);
        lights.sun.target.updateMatrixWorld();
        if (lights.fill) {
            lights.fill.position.set(data.cx - sunDir[0] * L * 0.8, data.cy - sunDir[1] * L * 0.8, -Math.max(190, data.amp * 5 + 135));
            lights.fill.target.position.set(data.cx, data.cy, 0);
            lights.fill.target.updateMatrixWorld();
        }

        // shadow camera covers the whole terrain rectangle (including its corners)
        const sc = lights.sun.shadow.camera;
        const r = Math.max(data.halfW, data.halfH) * 1.05;
        const rShadow = Math.min(r * 1.5, Math.hypot(data.halfW, data.halfH) * 0.92);
        sc.left = -rShadow; sc.right = rShadow; sc.top = rShadow; sc.bottom = -rShadow;
        sc.near = 1; sc.far = L * 2 + 900;
        sc.updateProjectionMatrix();
        lights.sun.shadow.bias = -0.0006;
        lights.sun.shadow.normalBias = 0.6;
        lights.sun.shadow.needsUpdate = true;

        // fog + atmospheric wash
        const fogTint = time === 'night' ? 0.42 : time === 'dusk' ? 0.82 : time === 'dawn' ? 0.93 : 1;
        const fogRgbRaw = rgbOf(world.palette.fog);
        const fogRgb = fogTint === 1 ? fogRgbRaw : liftRgb(fogRgbRaw, -(1 - fogTint) * 0.7);
        const fogColor = new THREE.Color(hexOfRgb(fogRgb));
        const fogAmt = clampNum(world.atmosphere.fog + (weather === 'fog' ? 0.35 : weather === 'rain' || weather === 'snow' || weather === 'storm' ? 0.12 : 0), 0, 1);
        // the orthographic camera sits CAM_D back along its view axis, so fog
        // distances are measured from there - centre the Fog range on CAM_D
        // (a far range near 3000 would fog the whole miniature solid)
        scene.fog = new THREE.Fog(
            fogColor,
            CAM_D - r * 0.05,
            CAM_D + r * (1.15 + fogAmt * 1.25),
        );
        scene.background = null;

        // CSS sky behind the transparent canvas: horizon glow + layered gradient
        const skyRaw = rgbOf(world.palette.sky);
        const skyLifted = liftRgb(skyRaw, clampNum((0.46 - lumaRgb(skyRaw)) * 0.9, 0, 0.3));
        const skyMul = timeConf.skyMul ?? 1;
        const skyTop = skyMul < 1 ? liftRgb(skyLifted, -(1 - skyMul) * 0.6) : skyLifted;
        const horizonRgb = mixRgb(skyTop, liftRgb(fogRgb, 0.14), 0.6);
        const deepRgb = liftRgb(skyTop, -0.12);
        const sunRgb = rgbOf(timeConf.sun);
        const clearSky = weather === 'clear' || weather === 'wind';
        const glowAlpha = time === 'night' ? 0.16 : clearSky ? 0.42 : weather === 'overcast' ? 0.12 : weather === 'storm' ? 0.06 : 0.24;
        const glowCss = cssRgba(sunRgb, glowAlpha);
        const gdx = sunDir[0] || 0;
        const gdy = sunDir[1] || 0;
        if (rootEl) {
            rootEl.style.setProperty('--w3d-sky-top', hexOfRgb(skyTop));
            rootEl.style.setProperty('--w3d-sky-horizon', hexOfRgb(horizonRgb));
            rootEl.style.setProperty('--w3d-sky-deep', hexOfRgb(deepRgb));
            rootEl.style.setProperty('--w3d-fog', hexOfRgb(fogRgb));
            rootEl.style.setProperty('--w3d-glow', glowCss);
            rootEl.style.setProperty('--w3d-sun-x', `${Math.round(50 + gdx * 27)}%`);
            rootEl.style.setProperty('--w3d-sun-y', `${Math.round(23 + gdy * 15)}%`);
            rootEl.style.setProperty('--w3d-accent', world.palette.accent);
            rootEl.dataset.w3dTime = time;
            rootEl.dataset.w3dWeather = weather;
        }
        sceneCtx.glowCss = glowCss;
        sceneCtx.baseLights = {
            ambient: lights.ambient.intensity,
            hemi: lights.hemi.intensity,
            sun: lights.sun.intensity,
        };

        // wet ground + lit street lamps / windows at night and dusk
        const wet = weather === 'rain' || weather === 'storm';
        if (sceneCtx.terrainMat) {
            sceneCtx.terrainMat.roughness = wet ? 0.56 : 0.95;
            sceneCtx.terrainMat.metalness = wet ? 0.08 : 0;
        }
        if (sceneCtx.waterMat) {
            sceneCtx.waterMat.roughness = wet ? 0.12 : 0.22;
            sceneCtx.waterMat.metalness = wet ? 0.3 : 0.2;
        }
        if (sceneCtx.lamps) {
            const lamps = sceneCtx.lamps;
            const level = time === 'night' ? 1
                : time === 'dusk' ? 0.62
                    : time === 'dawn' ? 0.36
                        : weather === 'storm' ? 0.42
                            : weather === 'fog' ? 0.26 : 0;
            lamps.group.visible = level > 0.02;
            if (lamps.group.visible) {
                lamps.headMat.emissiveIntensity = 0.9 + level * 2.0;
                if (lamps.glowMat) lamps.glowMat.opacity = 0.22 + level * 0.66;
            }
        }

        // weather particles (children of the mirrored root: particle z is map height)
        fx.rain = null;
        fx.snow = null;
        fx.storm = weather === 'storm';
        fx.stormSeed = data.seed || 0;
        if (weather === 'rain' || weather === 'storm' || weather === 'snow') {
            const seedRnd = randFrom(data.seed || 7);
            const isSnow = weather === 'snow';
            const count = isSnow ? 640 : weather === 'storm' ? 960 : 780;
            const positions = new Float32Array(count * (isSnow ? 3 : 6));
            const seeds = new Float32Array(count);
            for (let i = 0; i < count; i += 1) {
                seeds[i] = seedRnd();
                const x = data.cx + (seedRnd() * 2 - 1) * data.halfW * 0.8;
                const y = data.cy + (seedRnd() * 2 - 1) * data.halfH * 0.8;
                const z = 12 + seedRnd() * 150;
                if (isSnow) {
                    positions[i * 3] = x; positions[i * 3 + 1] = y; positions[i * 3 + 2] = z;
                } else {
                    positions[i * 6] = x; positions[i * 6 + 1] = y; positions[i * 6 + 2] = z;
                    positions[i * 6 + 3] = x + 1.5; positions[i * 6 + 4] = y - 1.5; positions[i * 6 + 5] = z - 10;
                }
            }
            const geo = new THREE.BufferGeometry();
            geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
            if (isSnow) {
                const mat = new THREE.PointsMaterial({ color: 0xffffff, size: 2.3, sizeAttenuation: true, transparent: true, opacity: 0.85, depthWrite: false });
                fx.snow = new THREE.Points(geo, mat);
                fx.snow.userData = { base: positions.slice(), seeds, count, cx: data.cx, cy: data.cy, halfW: data.halfW, halfH: data.halfH };
                fx.snow.frustumCulled = false;
                root.add(fx.snow);
            } else {
                const mat = new THREE.LineBasicMaterial({ color: 0xbcd6ea, transparent: true, opacity: 0.42 });
                fx.rain = new THREE.LineSegments(geo, mat);
                fx.rain.userData = { base: positions.slice(), seeds, count, cx: data.cx, cy: data.cy, halfW: data.halfW, halfH: data.halfH };
                fx.rain.frustumCulled = false;
                root.add(fx.rain);
            }
        }
        fx.water = water;
        fx.waterBaseZ = WATER_Z;
    }

    function disposeObject(obj) {
        if (!obj) return;
        if (obj.geometry) obj.geometry.dispose?.();
        const mats = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
        for (const m of mats) m.dispose?.();
    }

    function disposeScene() {
        if (!scene) return;
        const geos = new Set();
        const mats = new Set();
        scene.traverse(obj => {
            if (obj.geometry) geos.add(obj.geometry);
            const list = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
            for (const m of list) if (m) mats.add(m);
        });
        for (const g of geos) g.dispose?.();
        for (const m of mats) {
            for (const key of ['map', 'bumpMap', 'roughnessMap', 'emissiveMap']) {
                if (m[key] && typeof m[key].dispose === 'function') m[key].dispose();
            }
            m.dispose?.();
        }
        scene = null;
    }

    /* ---------- build / rebuild the Three scene ---------- */

    function computeSceneKey() {
        const record = worldStore();
        let worldSig = '';
        if (record) {
            try {
                const json = JSON.stringify(record);
                worldSig = `${json.length}:${hashStr(json)}`;
            } catch { worldSig = String(record.updatedAt || ''); }
        }
        return [
            host.lastSignature?.() || '',
            host.layoutDepth?.() ?? '',
            host.layoutPlans?.() ? 1 : 0,
            host.layoutLots?.() || '',
            worldSig,
            host.trails?.() ? 1 : 0,
        ].join('|');
    }

    let activeScene = null;

    function ensureScene() {
        const t0 = perfNow();
        const key = computeSceneKey();
        if (scene && sceneKey === key && model && !modelDirty) return;
        sceneKey = key;
        modelDirty = false;

        const data = buildModel();
        if (cardFor) hideCard();
        model = data;
        disposeScene();
        activeScene = null;
        scene = new THREE.Scene();
        const built = buildSceneData(data);
        scene.add(built.root);

        const ambient = new THREE.AmbientLight(0xffffff, 0.25);
        const hemi = new THREE.HemisphereLight(0xdfeeff, 0x8a8272, 0.85);
        const sun = new THREE.DirectionalLight(0xfff3de, 1.5);
        sun.castShadow = true;
        sun.shadow.mapSize.set(IS_COARSE ? 1024 : 2048, IS_COARSE ? 1024 : 2048);
        const fill = new THREE.DirectionalLight(0xc7d6ea, 0.25);
        scene.add(ambient, hemi, sun, sun.target, fill, fill.target);
        const lights = { ambient, hemi, sun, fill };
        const fx = { rain: null, snow: null, water: built.water };
        // map coordinates are Z-up / Y-down (left-handed for Three): the scene
        // root mirrors local Z (z_three = -z_map) so the Three camera can look
        // down on a normal right-handed world with the same screen projection
        built.root.scale.z = -1;
        const sceneCtx = {
            scene, root: built.root, data, world: data.world, lights, glassMat: built.glassMat,
            water: built.water, waterMat: built.waterMat, terrainMat: built.terrainMat, lamps: built.lamps,
            fx, mats: built.mats,
        };
        applyAtmosphere(sceneCtx);
        sceneCtx.fx = fx;
        activeScene = sceneCtx;

        // renderer shadow map refresh once per build
        if (renderer) {
            renderer.shadowMap.needsUpdate = true;
            renderer.shadowMap.autoUpdate = false;
        }
        buildOverlay(data);
        showLoading(false);
        if (PERF) console.debug(`${LOG} scene built in ${(perfNow() - t0).toFixed(1)}ms`, { places: data.places.length, context: data.context.length, rootParts: built.root.children.length });
    }

    /* ---------- overlay: labels, territory names, HUD ---------- */

    const territoryTint = (world, level) => (level === 0 ? liftHexSrgb(world.palette.sky, 0.32)
        : level === 1 ? liftHexSrgb(world.materials.trim, 0.1)
            : level === 2 ? liftHexSrgb(world.materials.trim, 0.22)
                : liftHexSrgb(world.palette.accent, 0.34));

    function buildOverlay(data) {
        if (!labelsEl) return;
        placeLabels = [];
        contextLabels = [];
        territoryLabels = [];
        labelNodes = [];
        trailShapes = [];
        territoryShapes = [];
        const atlas = host.atlas();
        const world = data.world;
        const frag = document.createDocumentFragment();

        // story places: photo medallion + name; prioritise now, selected and visited
        const story = data.places.concat(data.attachments).sort((a, b) => (b.isNow ? 1e6 : 0) + (b.isSelected ? 5e5 : 0) + b.visits * 10 + b.stops * 25 - ((a.isNow ? 1e6 : 0) + (a.isSelected ? 5e5 : 0) + a.visits * 10 + a.stops * 25));
        for (const p of story) {
            const el = document.createElement('button');
            el.type = 'button';
            el.className = `mz-w3d-label is-place${p.isNow ? ' is-now' : ''}${p.isSelected ? ' is-sel' : ''}${p.style.landmark ? ' is-landmark' : ''}`;
            el.dataset.w3dNode = p.key;
            el.dataset.w3dId = p.id;
            const nameEl = document.createElement('span');
            nameEl.className = 'mz-w3d-name';
            nameEl.textContent = p.name;
            const pin = document.createElement('span');
            pin.className = 'mz-w3d-pin';
            pin.setAttribute('aria-hidden', 'true');
            const initial = (p.name || '?').trim().charAt(0).toUpperCase() || '?';
            const node = atlas?.nodes?.[p.id] || null;
            const thumb = node && typeof host.thumbOf === 'function' ? host.thumbOf(node) : '';
            if (thumb) {
                const img = document.createElement('img');
                img.alt = '';
                img.loading = 'lazy';
                img.src = thumb;
                img.addEventListener('error', () => {
                    img.remove();
                    pin.classList.add('is-glyph');
                    pin.textContent = initial;
                });
                pin.append(img);
            } else {
                pin.classList.add('is-glyph');
                pin.textContent = initial;
            }
            el.append(nameEl, pin);
            el.title = p.style.note ? `${p.name} \u2014 ${p.style.note}` : p.name;
            frag.append(el);
            const zTop = GROUND_Z + (p.attachment ? 8 : p.plan ? p.height + 7 : p.height + roofHeightFor(p.style.roof, p.halfW * 2, p.halfD * 2, p.height) + 3);
            const lbl = {
                el, x: p.x, y: p.y, z: zTop, key: p.key, id: p.id, kind: 'place', isNow: p.isNow, isSelected: p.isSelected,
                baseBudget: 400 + Math.min(200, p.visits * 4 + p.stops * 3) + (p.style.landmark ? 40 : 0),
                boxW: Math.max(56, Math.min(200, p.name.length * 6.6 + 26)), boxH: 52,
            };
            placeLabels.push(lbl);
            labelNodes.push(lbl);
        }

        // context places: nearer to the story first
        const ctx = data.context.slice().sort((a, b) => a.dist - b.dist);
        for (const c of ctx) {
            const el = document.createElement('button');
            el.type = 'button';
            el.className = 'mz-w3d-label is-context';
            el.dataset.w3dContext = c.id;
            const dot = document.createElement('i');
            dot.setAttribute('aria-hidden', 'true');
            const span = document.createElement('span');
            span.textContent = c.name;
            el.append(dot, span);
            el.title = c.description || c.name;
            frag.append(el);
            const lbl = {
                el, x: c.x, y: c.y, z: GROUND_Z + c.height + roofHeightFor(c.roof, c.halfW * 2, c.halfD * 2, c.height) + 3,
                id: c.id, kind: 'context',
                baseBudget: 330 - c.dist * 9,
                boxW: Math.max(48, Math.min(180, c.name.length * 6.2 + 26)), boxH: 21,
            };
            contextLabels.push(lbl);
            labelNodes.push(lbl);
        }

        // hierarchy labels: region, city, area/neighbourhood with a ground-anchor ring
        for (const t of data.territories || []) {
            const level = Math.min(3, t.level ?? 0);
            const el = document.createElement('div');
            el.className = `mz-w3d-terr is-level-${level}`;
            el.dataset.w3dTerr = t.id;
            el.style.color = territoryTint(world, level);
            const nameEl = document.createElement('span');
            nameEl.className = 'mz-w3d-terr-name';
            nameEl.textContent = t.name;
            const ring = document.createElement('span');
            ring.className = 'mz-w3d-terr-ring';
            ring.setAttribute('aria-hidden', 'true');
            el.append(nameEl, ring);
            frag.append(el);
            const lbl = {
                el, x: t.x, y: t.y, z: 8, key: t.id, id: t.id, kind: 'terr', level,
                baseBudget: 360 + (level === 0 ? 30 : level === 1 ? 20 : level === 2 ? 10 : 0),
                boxW: Math.max(46, Math.min(260, t.name.length * (level === 0 ? 9.5 : level === 1 ? 7.8 : 7) + 26)),
                boxH: level === 0 ? 30 : 24,
            };
            territoryLabels.push(lbl);
            labelNodes.push(lbl);
        }

        labelsEl.replaceChildren(frag);

        /* territory boundary loops + journey trails on the SVG layer */
        if (mapmarksEl) {
            mapmarksEl.replaceChildren();
            const SVGNS = 'http://www.w3.org/2000/svg';
            const atlasNodes = atlas?.nodes || {};
            for (const t of data.territories || []) {
                if ((t.level ?? 0) < 2) continue;
                const corners = [];
                for (const p of data.places) {
                    let at = atlasNodes[p.id];
                    let under = false;
                    while (at) {
                        if (at.id === t.id) { under = true; break; }
                        at = at.parentId ? atlasNodes[at.parentId] : null;
                    }
                    if (!under) continue;
                    const pad = Math.max(48, Math.min(125, (p.halfW || 36) + 36));
                    corners.push([p.x - pad, p.y - pad * 0.82], [p.x + pad, p.y - pad * 0.82], [p.x + pad, p.y + pad * 0.82], [p.x - pad, p.y + pad * 0.82]);
                }
                if (corners.length < 8) continue;
                const hull = convexHull(corners);
                if (hull.length < 3) continue;
                const path = document.createElementNS(SVGNS, 'path');
                path.setAttribute('class', `w3d-terr-loop is-level-${Math.min(3, t.level ?? 0)}`);
                path.style.stroke = territoryTint(world, Math.min(3, t.level ?? 0));
                mapmarksEl.appendChild(path);
                territoryShapes.push({ el: path, pts: hull, level: t.level ?? 0 });
            }
            const derived = host.derived?.() || null;
            if (derived) {
                const placePos = new Map(data.places.map(p => [p.id, p]));
                const placeOf = data.structure?.placeOf || {};
                const seen = new Set();
                let count = 0;
                for (const leg of derived.legs || []) {
                    if (count >= 48) break;
                    const aId = placeOf[leg.a] || leg.a;
                    const bId = placeOf[leg.b] || leg.b;
                    const A = placePos.get(aId);
                    const B = placePos.get(bId);
                    if (!A || !B || A === B) continue;
                    const key = aId < bId ? `${aId}|${bId}` : `${bId}|${aId}`;
                    if (seen.has(key)) continue;
                    seen.add(key);
                    const dx = B.x - A.x;
                    const dy = B.y - A.y;
                    const len = Math.hypot(dx, dy);
                    if (len < 20) continue;
                    const hash = hashStr(key);
                    const bow = (hash % 2 ? 1 : -1) * len * (0.1 + (hash % 8) * 0.012);
                    const mx = (A.x + B.x) / 2 + (-dy / len) * bow;
                    const my = (A.y + B.y) / 2 + (dx / len) * bow;
                    const pts = [];
                    for (let i = 0; i <= 16; i += 1) {
                        const u = i / 16;
                        const x = (1 - u) ** 2 * A.x + 2 * (1 - u) * u * mx + u ** 2 * B.x;
                        const y = (1 - u) ** 2 * A.y + 2 * (1 - u) * u * my + u ** 2 * B.y;
                        pts.push({ x, y, z: Math.max(0, data.zAt(x, y)) + 1.6 });
                    }
                    const path = document.createElementNS(SVGNS, 'path');
                    path.setAttribute('class', 'w3d-trail');
                    mapmarksEl.appendChild(path);
                    trailShapes.push({ el: path, pts });
                    count += 1;
                }
            }
        }

        worldMeta = {
            name: world.name,
            genre: world.genre,
            era: world.era,
            summary: world.summary,
            time: world.atmosphere.time,
            weather: world.atmosphere.weather,
            places: data.places.length,
            context: data.context.length,
        };
        if (hudEl) {
            hudEl.dataset.world = worldMeta.name;
            hudEl.title = worldMeta.summary || '';
        }
        refreshStatus();
    }

    /* ---------- camera, rendering and the frame loop ---------- */

    function updateThreeCamera(w, h) {
        const cam = ensureCam();
        const c = cameraAt(cam, w, h);
        const s = Math.max(0.0001, c.s);
        camera.left = -w / (2 * s);
        camera.right = w / (2 * s);
        camera.top = h / (2 * s);
        camera.bottom = -h / (2 * s);
        camera.updateProjectionMatrix();
        // view basis: right=(ca,-sa,0), up=(-sy*sa,-sy*ca,vz), back=(-vz*sa,-vz*ca,-sy).
        // The camera sits D back along its own +Z axis from the focus point so
        // every world point (sea below, land and towers above) is in front of
        // it with a normal near/far range - a negative near would invert the
        // depth test and let the ground cover everything above it.
        const D = CAM_D;
        camera.near = 1;
        camera.far = D * 2 + 4000;
        camera.updateProjectionMatrix();
        // The scene root mirrors Z (z_three = -z_map), so the camera looks down
        // from above in a right-handed world while keeping mapiso.project's
        // exact screen mapping: right=(ca,-sa,0), up=(-sy*sa,-sy*ca,-vz),
        // back=(vz*sa, vz*ca, -sy).
        const right = new THREE.Vector3(c.ca, -c.sa, 0);
        const up = new THREE.Vector3(-c.sy * c.sa, -c.sy * c.ca, -c.vz);
        const back = new THREE.Vector3(c.vz * c.sa, c.vz * c.ca, -c.sy);
        basis.makeBasis(right, up, back);
        camera.quaternion.setFromRotationMatrix(basis);
        camera.position.set(c.fx + back.x * D, c.fy + back.y * D, back.z * D);
        camera.updateMatrixWorld();
        return c;
    }

    function positionOf(lbl, c) {
        return project(c, lbl.x, lbl.y, lbl.z);
    }

    function updateLabels(c, w, h) {
        const tagsOn = settings().mapDioTags !== false;
        const selKey = host.selectedKey?.() || '';
        for (const lbl of placeLabels) {
            const sel = !!selKey && lbl.key === selKey;
            if (sel !== !!lbl.isSelected) {
                lbl.isSelected = sel;
                lbl.el.classList.toggle('is-sel', sel);
            }
        }
        const active = [];
        for (const lbl of labelNodes) {
            const [sx, sy] = positionOf(lbl, c);
            const off = sx < -140 || sx > w + 140 || sy < -90 || sy > h + 130;
            let hide = off;
            if (lbl.kind === 'terr') hide = off || c.s < 0.05 || !tagsOn;
            else if (lbl.kind === 'place') hide = off || (!tagsOn && !lbl.isNow && !lbl.isSelected) || (c.s < 0.07 && !lbl.isNow && !lbl.isSelected);
            else if (lbl.kind === 'context') hide = off || c.s < 0.09 || !tagsOn;
            if (hide) {
                if (lbl.shown !== false) { lbl.el.style.display = 'none'; lbl.shown = false; }
                continue;
            }
            const bx0 = sx - lbl.boxW / 2;
            const by1 = lbl.kind === 'terr' ? sy : sy - 2;
            const by0 = by1 - lbl.boxH;
            let budget = lbl.isNow ? 1000 : lbl.isSelected ? 940 : (lbl.baseBudget || 0);
            if (lbl.kind === 'context' && cardFor && lbl.id === cardFor.id && !cardFor.known) budget = 5000;
            active.push({ lbl, sx, sy, x0: bx0, x1: bx0 + lbl.boxW, y0: by0, y1: by1, budget });
        }
        // declutter: higher-budget labels keep their spot, the rest fold away
        active.sort((a, b) => b.budget - a.budget);
        const placed = [];
        // Small geographic hierarchies may share one point. Reserve the HUD
        // before shifting their names so a label cannot slide behind it.
        if (hudEl && !hudEl.hidden) {
            placed.push({ x0: hudEl.offsetLeft, x1: hudEl.offsetLeft + hudEl.offsetWidth,
                y0: hudEl.offsetTop, y1: hudEl.offsetTop + hudEl.offsetHeight });
        }
        for (const item of active) {
            let collide = false;
            for (let i = 0; i < placed.length; i += 1) {
                const b = placed[i];
                if (item.x0 < b.x1 + 5 && item.x1 > b.x0 - 5 && item.y0 < b.y1 + 3 && item.y1 > b.y0 - 3) { collide = true; break; }
            }
            const lbl = item.lbl;
            let dy = 0;
            if (collide && lbl.kind === 'terr') {
                // region / area names slide upward or downward to avoid the pins
                for (const step of [-1, 1, -2, 2, -3, 3, -4, 4, -5, 5, -6, 6]) {
                    const shift = step * (lbl.boxH + 5);
                    const ny0 = item.y0 + shift;
                    const ny1 = item.y1 + shift;
                    if (ny0 < 6 || ny1 > h - 6) continue;
                    if (!placed.some(b => item.x0 < b.x1 + 5 && item.x1 > b.x0 - 5 && ny0 < b.y1 + 3 && ny1 > b.y0 - 3)) {
                        collide = false;
                        dy = shift;
                        break;
                    }
                }
            }
            if (collide) {
                if (lbl.shown !== false) { lbl.el.style.display = 'none'; lbl.shown = false; }
                continue;
            }
            placed.push({ ...item, y0: item.y0 + dy, y1: item.y1 + dy });
            if (lbl.shown !== true) { lbl.el.style.display = ''; lbl.shown = true; }
            lbl.el.style.transform = `translate(${Math.round(item.sx)}px, ${Math.round(item.sy + dy)}px) translate(-50%, -100%)`;
        }
    }

    function updateSvgOverlay(c, w, h) {
        if (!mapmarksEl) return;
        const tagsOn = settings().mapDioTags !== false;
        const loopsOn = tagsOn && c.s >= 0.15;
        for (const shape of territoryShapes) {
            if (!loopsOn) {
                if (shape.el.style.display !== 'none') shape.el.style.display = 'none';
                continue;
            }
            const q = shape.pts.map(([x, y]) => project(c, x, y, 1.0));
            let minX = Infinity; let maxX = -Infinity; let minY = Infinity; let maxY = -Infinity;
            for (const [sx, sy] of q) {
                if (sx < minX) minX = sx; if (sx > maxX) maxX = sx;
                if (sy < minY) minY = sy; if (sy > maxY) maxY = sy;
            }
            if (maxX < -40 || minX > w + 40 || maxY < -40 || minY > h + 40) {
                if (shape.el.style.display !== 'none') shape.el.style.display = 'none';
                continue;
            }
            shape.el.style.display = '';
            shape.el.setAttribute('d', smoothClosedPath(q));
        }
        const trailsOn = typeof host.trails === 'function' ? host.trails() !== false : true;
        for (const trail of trailShapes) {
            if (!trailsOn || !trail.pts.length) {
                if (trail.el.style.display !== 'none') trail.el.style.display = 'none';
                continue;
            }
            const q = trail.pts.map(p => project(c, p.x, p.y, p.z));
            trail.el.style.display = '';
            trail.el.setAttribute('d', openPath(q));
        }
    }

    function animateFx(dt, nowSec) {
        if (!activeScene) return;
        const { fx, data } = activeScene;
        const rain = fx.rain;
        if (rain) {
            const pos = rain.geometry.attributes.position;
            const arr = pos.array;
            const base = rain.userData.base;
            const speed = 170;
            for (let i = 0; i < rain.userData.count; i += 1) {
                const b = i * 6;
                const z0 = base[b + 2];
                const fall = (nowSec * speed + rain.userData.seeds[i] * 200) % 160;
                const z = 160 - fall + 8;
                arr[b] = base[b]; arr[b + 1] = base[b + 1]; arr[b + 2] = z;
                arr[b + 3] = base[b] + 1.8; arr[b + 4] = base[b + 1] - 1.8; arr[b + 5] = z - 11;
            }
            pos.needsUpdate = true;
        }
        const snow = fx.snow;
        if (snow) {
            const pos = snow.geometry.attributes.position;
            const arr = pos.array;
            const baseArr = snow.userData.base;
            for (let i = 0; i < snow.userData.count; i += 1) {
                const b = i * 3;
                const fall = (nowSec * 22 + snow.userData.seeds[i] * 150) % 150;
                arr[b] = baseArr[b] + Math.sin(nowSec * 0.7 + i) * 5;
                arr[b + 1] = baseArr[b + 1] + Math.cos(nowSec * 0.5 + i * 1.7) * 4;
                arr[b + 2] = 158 - fall;
            }
            pos.needsUpdate = true;
        }
        if (fx.water) {
            fx.water.position.z = fx.waterBaseZ + Math.sin(nowSec * 0.8) * 0.09;
        }
        void dt; void data;
    }

    function renderFrame(nowMs) {
        if (!isReady() || !world3dActive() || !host.win() || host.win().hidden) return;
        reattachRoot();
        const dims = stageSize();
        const w = dims.w;
        const h = dims.h;
        ensureScene();
        if (!activeScene) return;
        const dpr = Math.min(IS_COARSE ? 1.5 : 2, Math.max(1, window.devicePixelRatio || 1));
        if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
            renderer.setPixelRatio(dpr);
            renderer.setSize(w, h, false);
            if (canvas) {
                canvas.style.width = '100%';
                canvas.style.height = '100%';
            }
        }
        const c = updateThreeCamera(w, h);
        const nowSec = (typeof nowMs === 'number' ? nowMs : perfNow()) / 1000;
        if (activeScene.fx.rain || activeScene.fx.snow || activeScene.fx.water) animateFx(0.033, nowSec);
        const base = activeScene.baseLights;
        if (base) {
            const flash = activeScene.fx.storm ? stormFlash(nowSec, activeScene.fx.stormSeed || 0) : 0;
            activeScene.lights.ambient.intensity = base.ambient * (1 + flash * 2.0);
            activeScene.lights.hemi.intensity = base.hemi * (1 + flash * 2.4);
            activeScene.lights.sun.intensity = base.sun * (1 + flash * 1.2);
            if (rootEl && activeScene.glowCss) {
                rootEl.style.setProperty('--w3d-glow', flash > 0.02 ? cssRgba([236, 240, 255], 0.16 + flash * 0.5) : activeScene.glowCss);
            }
        }
        renderer.render(scene, camera);
        updateLabels(c, w, h);
        updateSvgOverlay(c, w, h);
        syncValues();
    }

    function renderOne() {
        renderFrame(perfNow());
        ensureMotion();
    }

    function requestFrame() {
        if (raf || !world3dActive() || failed || loadState !== 'ready') return;
        if (!host.win() || host.win().hidden) return;
        raf = requestAnimationFrame(() => {
            raf = 0;
            if (world3dActive() && !failed && loadState === 'ready' && host.win() && !host.win().hidden) {
                renderFrame(performance.now());
                ensureMotion();
            }
        });
    }

    function motionWanted() {
        return isReady() && world3dActive() && !!host.win() && !host.win().hidden && document.visibilityState !== 'hidden' && !!activeScene
            && !!settings().mapTerrainAnim && !settings().reducedMotion
            && !!(activeScene.fx.rain || activeScene.fx.snow || activeScene.fx.water);
    }

    function ensureMotion() {
        if (!motionWanted()) {
            if (motionRaf) cancelAnimationFrame(motionRaf);
            motionRaf = 0;
            return;
        }
        if (motionRaf) return;
        motionLast = 0;
        const step = now => {
            motionRaf = 0;
            if (!motionWanted()) return;
            if (!motionLast || now - motionLast >= 33) {
                motionLast = now;
                renderFrame(now);
            }
            if (motionWanted()) motionRaf = requestAnimationFrame(step);
        };
        motionRaf = requestAnimationFrame(step);
    }

    /* ---------- camera controls (mirroring the diorama's) ---------- */

    function syncValues() {
        const win = host.win();
        if (!win) return;
        const cam = camState || { ang: ANG_DEFAULT, elev: TILT_DEFAULT };
        const elevIn = win.querySelector('[data-mz-dio="elev"]');
        if (elevIn && document.activeElement !== elevIn && elevIn.value !== String(Math.round(cam.elev))) elevIn.value = String(Math.round(cam.elev));
        const dial = elsDial();
        if (dial) {
            const deg = Math.round(cam.ang) % 360;
            if (dial.ring) dial.ring.style.transform = `rotate(${(-(cam.ang || 0)).toFixed(1)}deg)`;
            if (dial.deg) dial.deg.textContent = String(deg);
            dial.el.setAttribute('aria-valuenow', String(deg));
            dial.el.setAttribute('aria-valuetext', `${deg} degrees`);
        }
        const needle = elsCompass();
        if (needle) needle.setAttribute('transform', `rotate(${(-(cam.ang || 0)).toFixed(1)} 24 24)`);
    }

    const elsDial = () => {
        const e = host.els();
        return e.dial ? { el: e.dial, ring: e.dialRing, deg: e.dialDeg } : null;
    };
    const elsCompass = () => host.els().compassNeedle || null;

    function cancelGlide() {
        if (glideRaf) cancelAnimationFrame(glideRaf);
        glideRaf = 0;
    }

    function cancelTurn() {
        if (turnRaf) cancelAnimationFrame(turnRaf);
        turnRaf = 0;
    }

    function cancelAnim() {
        cancelGlide();
        cancelTurn();
    }

    function glideTo(target = {}, ms = 420) {
        if (!world3dActive()) return;
        cancelAnim();
        const cam = ensureCam();
        const dims = stageSize();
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
            syncValues();
            requestFrame();
            return;
        }
        if (!Number.isFinite(to.s) || to.s <= 0) to.s = from.s;
        const t0 = performance.now();
        const step = now => {
            if (!world3dActive() || !host.win() || host.win().hidden) {
                glideRaf = 0;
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
            syncValues();
            renderOne();
            if (k < 1) glideRaf = requestAnimationFrame(step);
            else glideRaf = 0;
        };
        glideRaf = requestAnimationFrame(step);
        void dims;
    }

    function turnBy(delta) {
        if (!world3dActive() || !delta) return;
        cancelAnim();
        const cam = ensureCam();
        const from = cam.ang || 0;
        if (settings().reducedMotion) {
            cam.ang = (((from + delta) % 360) + 360) % 360;
            syncValues();
            requestFrame();
            return;
        }
        const t0 = performance.now();
        const ms = 350;
        const step = now => {
            if (!world3dActive() || !host.win() || host.win().hidden) {
                turnRaf = 0;
                return;
            }
            const k = Math.min(1, (now - t0) / ms);
            const e = 1 - (1 - k) ** 3;
            cam.ang = (((from + delta * e) % 360) + 360) % 360;
            syncValues();
            renderOne();
            if (k < 1) turnRaf = requestAnimationFrame(step);
            else turnRaf = 0;
        };
        turnRaf = requestAnimationFrame(step);
    }

    function panBy(dx, dy) {
        const cam = ensureCam();
        const prev = { fx: cam.fx, fy: cam.fy };
        const dims = stageSize();
        const c = cameraAt(cam, dims.w, dims.h);
        const a = unproject(c, 0, 0);
        const b = unproject(c, -dx, -dy);
        cam.fx += b[0] - a[0];
        cam.fy += b[1] - a[1];
        cam.placed = true;
        clampFocus(cam, host.viewBounds(), prev);
    }

    function zoomAt(cx, cy, factor) {
        const cam = ensureCam();
        const prev = { fx: cam.fx, fy: cam.fy };
        const dims = stageSize();
        const fitS = fitCamera(host.viewBounds(), cam, dims.w, dims.h).s;
        const next = clampNum(cam.s * factor, zoomFloor(fitS), ZOOM_MAX);
        if (!Number.isFinite(next) || next === cam.s) return;
        const c = cameraAt(cam, dims.w, dims.h);
        const g = unproject(c, cx, cy, cam.s);
        cam.s = next;
        const c2 = cameraAt(cam, dims.w, dims.h);
        const h = unproject(c2, cx, cy, next);
        cam.fx += g[0] - h[0];
        cam.fy += g[1] - h[1];
        cam.placed = true;
        clampFocus(cam, host.viewBounds(), prev);
    }

    function eventPoint(event) {
        const r = host.els().chart.getBoundingClientRect();
        const dims = stageSize();
        const w = dims.w;
        const h = dims.h;
        return {
            x: (event.clientX - r.left) * (w / Math.max(1, r.width)),
            y: (event.clientY - r.top) * (h / Math.max(1, r.height)),
            sx: w / Math.max(1, r.width),
            sy: h / Math.max(1, r.height),
        };
    }

    /* ---------- pointer / gesture handling ---------- */

    function isUiTarget(target) {
        return !!(target && target.closest && target.closest('button, .mz-w3d-card, .mz-w3d-hud, .mz-w3d-json'));
    }

    function pickAt(clientX, clientY) {
        if (!model) return null;
        const dims = stageSize();
        const cam = cameraAt(ensureCam(), dims.w, dims.h);
        const rect = host.els().chart.getBoundingClientRect();
        const sx = (clientX - rect.left) * (dims.w / Math.max(1, rect.width));
        const sy = (clientY - rect.top) * (dims.h / Math.max(1, rect.height));
        let best = null;
        let bestD = Infinity;
        let bestKind = 'place';
        for (const p of model.places) {
            const z = GROUND_Z + (p.plan ? p.height * 0.6 : p.height * 0.55);
            const q = project(cam, p.x, p.y, z);
            const rad = Math.max(12, 18 * cam.s * (p.plan ? 1.6 : 1));
            const d = Math.hypot(sx - q[0], sy - q[1]);
            if (d <= rad && d < bestD) { bestD = d; best = p; bestKind = 'place'; }
        }
        for (const c of model.context) {
            const q = project(cam, c.x, c.y, GROUND_Z + c.height * 0.55);
            const rad = Math.max(11, 16 * cam.s);
            const d = Math.hypot(sx - q[0], sy - q[1]);
            if (d <= rad && d < bestD) { bestD = d; best = c; bestKind = 'context'; }
        }
        if (!best) return null;
        return bestKind === 'place' ? { kind: 'place', key: best.key } : { kind: 'context', id: best.id };
    }

    function startPinch() {
        const ids = [...pointers.keys()].slice(0, 2);
        const a = pointers.get(ids[0]);
        const b = pointers.get(ids[1]);
        if (!a || !b) return null;
        const rect = host.els().chart.getBoundingClientRect();
        const dims = stageSize();
        const sxScale = dims.w / Math.max(1, rect.width);
        const syScale = dims.h / Math.max(1, rect.height);
        const ax = (a.clientX - rect.left) * sxScale;
        const ay = (a.clientY - rect.top) * syScale;
        const bx = (b.clientX - rect.left) * sxScale;
        const by = (b.clientY - rect.top) * syScale;
        return {
            mode: 'pinch', ids,
            prevDist: Math.hypot(bx - ax, by - ay) || 1,
            prevAngle: Math.atan2(by - ay, bx - ax) * 180 / Math.PI,
            prevMid: { x: (ax + bx) / 2, y: (ay + by) / 2 },
        };
    }

    function pinchMove() {
        const g = gesture;
        if (!g || g.mode !== 'pinch') return;
        const a = pointers.get(g.ids[0]);
        const b = pointers.get(g.ids[1]);
        if (!a || !b) return;
        const rect = host.els().chart.getBoundingClientRect();
        const dims = stageSize();
        const w = dims.w; const h = dims.h;
        const sxScale = w / Math.max(1, rect.width);
        const syScale = h / Math.max(1, rect.height);
        const ax = (a.clientX - rect.left) * sxScale;
        const ay = (a.clientY - rect.top) * syScale;
        const bx = (b.clientX - rect.left) * sxScale;
        const by = (b.clientY - rect.top) * syScale;
        const dist = Math.hypot(bx - ax, by - ay) || 1;
        const angDeg = Math.atan2(by - ay, bx - ax) * 180 / Math.PI;
        const mid = { x: (ax + bx) / 2, y: (ay + by) / 2 };
        const cam = ensureCam();
        const prevFocus = { fx: cam.fx, fy: cam.fy };
        const camBefore = cameraAt(cam, w, h);
        const fitS = fitCamera(host.viewBounds(), cam, w, h).s;
        const g0 = unproject(camBefore, g.prevMid.x, g.prevMid.y, cam.s);
        let dAng = angDeg - g.prevAngle;
        while (dAng > 180) dAng -= 360;
        while (dAng < -180) dAng += 360;
        cam.ang = (((cam.ang + dAng) % 360) + 360) % 360;
        cam.s = clampNum(cam.s * (dist / g.prevDist), zoomFloor(fitS), ZOOM_MAX);
        const camAfter = cameraAt(cam, w, h);
        const g1 = unproject(camAfter, g.prevMid.x, g.prevMid.y, cam.s);
        cam.fx += g0[0] - g1[0];
        cam.fy += g0[1] - g1[1];
        const dmsx = mid.x - g.prevMid.x;
        const dmsy = mid.y - g.prevMid.y;
        if (dmsx || dmsy) {
            const camNow = cameraAt(cam, w, h);
            const p0 = unproject(camNow, 0, 0);
            const p1 = unproject(camNow, -dmsx, -dmsy);
            cam.fx += p1[0] - p0[0];
            cam.fy += p1[1] - p0[1];
        }
        cam.placed = true;
        clampFocus(cam, host.viewBounds(), prevFocus);
        g.prevDist = dist;
        g.prevAngle = angDeg;
        g.prevMid = mid;
    }

    function onPointerDown(event) {
        if (!world3dActive() || !isReady() || !activeScene) return;
        if (isUiTarget(event.target)) return;
        cancelAnim();
        try { rootEl.setPointerCapture(event.pointerId); } catch { /* gone */ }
        pointers.set(event.pointerId, { clientX: event.clientX, clientY: event.clientY });
        if (event.pointerType === 'touch' && pointers.size >= 2) {
            gesture = startPinch();
            suppressClick = performance.now() + 400;
            return;
        }
        let mode = 'pan';
        if (event.pointerType !== 'touch') {
            if (event.button === 2 || event.altKey) mode = 'rotate';
            else if (event.button === 1) mode = 'tilt';
        }
        const selectable = event.pointerType === 'touch' || (event.button === 0 && !event.altKey);
        gesture = {
            mode, pointerId: event.pointerId, lastX: event.clientX, lastY: event.clientY,
            moved: 0, button: event.button, touch: event.pointerType === 'touch', selectable,
        };
        if (mode !== 'pan' || event.button === 1) event.preventDefault();
    }

    function onPointerMove(event) {
        if (!world3dActive() || !isReady()) return;
        const prev = pointers.get(event.pointerId);
        if (prev) {
            prev.clientX = event.clientX;
            prev.clientY = event.clientY;
        }
        const g = gesture;
        if (!g) return;
        if (g.mode === 'pinch') { pinchMove(); renderOne(); return; }
        if (g.pointerId !== event.pointerId) return;
        const dx0 = event.clientX - g.lastX;
        const dy0 = event.clientY - g.lastY;
        g.lastX = event.clientX;
        g.lastY = event.clientY;
        g.moved += Math.abs(dx0) + Math.abs(dy0);
        const pt = eventPoint(event);
        const dx = dx0 * pt.sx;
        const dy = dy0 * pt.sy;
        const cam = ensureCam();
        if (g.mode === 'rotate') cam.ang = (((cam.ang + dx * 0.4) % 360) + 360) % 360;
        else if (g.mode === 'tilt') cam.elev = clampNum(cam.elev - dy * 0.25, TILT_MIN, TILT_MAX);
        else panBy(dx, dy);
        syncValues();
        renderOne();
    }

    function onPointerUp(event) {
        const wasDown = pointers.has(event.pointerId);
        pointers.delete(event.pointerId);
        const g = gesture;
        if (!wasDown) return;
        if (g && g.mode === 'pinch') {
            if (pointers.size < 2) {
                if (pointers.size === 1) {
                    const [id, p] = [...pointers.entries()][0];
                    gesture = { mode: 'pan', pointerId: id, lastX: p.clientX, lastY: p.clientY, moved: 99, button: 0, touch: true, selectable: false };
                } else gesture = null;
            }
            return;
        }
        if (!g || g.pointerId !== event.pointerId) {
            if (!pointers.size) gesture = null;
            return;
        }
        gesture = null;
        if (!g.selectable) return;
        if (g.moved >= (g.touch ? 8 : 4)) return;
        if (g.touch && performance.now() < suppressClick) return;
        if (event.type === 'pointercancel') return;
        // a tap on the 3D stage picks what is under it
        const picked = pickAt(event.clientX, event.clientY);
        if (picked?.kind === 'context') {
            openCard(picked.id);
            return;
        }
        if (picked?.kind === 'place') {
            host.select(picked.key, false);
            openCard(model?.structure.destinations.find(d => d.key === picked.key)?.id, true);
            return;
        }
        // empty ground: close the travel card and deselect the story place
        hideCard();
        if (host.selectedKey()) host.select(null, false);
    }

    function onWheel(event) {
        if (event.target.closest?.('.mz-w3d-card')) return;
        if (!world3dActive() || !isReady() || !activeScene) return;
        event.preventDefault();
        cancelAnim();
        const pt = eventPoint(event);
        const factor = Math.exp(-event.deltaY * 0.0012);
        zoomAt(pt.x, pt.y, factor);
        syncValues();
        renderOne();
    }

    function onClick(event) {
        const target = event.target;
        if (!target || !target.closest) return;
        const btn = target.closest('button');
        if (btn) {
            const nodeKey = btn.dataset.w3dNode;
            if (nodeKey) {
                host.select(nodeKey, false);
                openCard(btn.dataset.w3dId, true);
                return;
            }
            const ctxId = btn.dataset.w3dContext;
            if (ctxId) {
                if (cardFor?.id === ctxId && !cardFor.known && cardEl && !cardEl.hidden) hideCard();
                else openCard(ctxId);
                return;
            }
            const act = btn.dataset.mzW3d;
            if (act === 'rebuild') {
                window.dispatchEvent(new CustomEvent('meziverse-map-agent', { detail: { action: 'rebuild' } }));
                return;
            }
            if (act === 'json') {
                showJson(jsonEl ? jsonEl.hidden : false);
                return;
            }
            if (act === 'jsonclose') { showJson(false); return; }
            if (act === 'cardclose') { hideCard(); return; }
            if (act === 'nearby' && cardFor?.known && !btn.disabled) {
                window.dispatchEvent(new CustomEvent('meziverse-map-agent', {
                    detail: { action: 'nearby', offer: cardFor },
                }));
                return;
            }
            if (act === 'travel' || act === 'draft') {
                if (!cardFor || btn.disabled) return;
                const report = error => {
                    cardEl.querySelector('.mz-w3d-card-hint').textContent = error;
                };
                window.dispatchEvent(new CustomEvent('meziverse-map-agent', {
                    detail: { action: 'travel', offer: cardFor, edit: act === 'draft', report },
                }));
                return;
            }
        }
    }

    /* ---------- the public stage API (mirrors createDiorama) ---------- */

    function reset() {
        cancelAnim();
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
        if (motionRaf) cancelAnimationFrame(motionRaf);
        motionRaf = 0;
        camState = null;
        sceneKey = '';
        model = null;
        modelDirty = true;
        activeScene = null;
        cardFor = null;
        pointers.clear();
        gesture = null;
        disposeScene();
        hideCard();
        if (jsonEl) jsonEl.hidden = true;
        trailShapes = [];
        territoryShapes = [];
        if (mapmarksEl) mapmarksEl.replaceChildren();
    }

    function syncValuesWhenVisible() {
        const cam = camState;
        const win = host.win();
        if (!win || !cam) return;
        const elevIn = win.querySelector('[data-mz-dio="elev"]');
        if (elevIn && document.activeElement !== elevIn && elevIn.value !== String(Math.round(cam.elev))) elevIn.value = String(Math.round(cam.elev));
        const dial = elsDial();
        if (dial) {
            const deg = Math.round(cam.ang) % 360;
            if (dial.ring) dial.ring.style.transform = `rotate(${(-(cam.ang || 0)).toFixed(1)}deg)`;
            if (dial.deg) dial.deg.textContent = String(deg);
            dial.el.setAttribute('aria-valuenow', String(deg));
            dial.el.setAttribute('aria-valuetext', `${deg} degrees`);
        }
        const needle = elsCompass();
        if (needle) needle.setAttribute('transform', `rotate(${(-(cam.ang || 0)).toFixed(1)} 24 24)`);
    }

    function drawChart() {
        if (!world3dActive()) return;
        if (failed) return;
        const root = ensureRoot();
        if (!root) return;
        if (loadState === 'idle') {
            startLoad();
            return;
        }
        if (loadState === 'loading') {
            showLoading(true);
            return;
        }
        if (loadState !== 'ready') return;
        if (!host.atlas() || !host.layout()) return;
        showLoading(false);
        const dims = stageSize();
        const cam = ensureCam();
        if (!host.view().placed || !cam.placed) {
            const f = fitCamera(storyBounds(host.layout()), cam, dims.w, dims.h, 28);
            cam.s = f.s;
            cam.fx = f.fx;
            cam.fy = f.fy;
            cam.placed = true;
            host.view().placed = true;
        }
        ensureScene();
        requestFrame();
    }

    /* react to agent / world events: keep the HUD, JSON and card in step */
    if (typeof window !== 'undefined') {
        window.addEventListener('meziverse-world', event => {
            const type = event.detail?.type;
            if (type === 'status') refreshStatus();
            if (type === 'updated') {
                refreshStatus();
                if (jsonEl && !jsonEl.hidden) updateJsonPanel();
                const key = event.detail.focusKey;
                hideCard();
                if (key) requestAnimationFrame(() => {
                    if (!world3dActive() || host.win()?.hidden || host.selectedKey() !== key) return;
                    const site = model?.places.find(p => p.key === key);
                    if (!site) return;
                    const reach = Math.max(220, ...model.context.filter(c => c.at === site.id)
                        .map(c => Math.hypot(c.x - site.x, c.y - site.y) + c.height));
                    const { w, h } = stageSize();
                    glideTo({ fx: site.x, fy: site.y, s: clampNum(Math.min(w, h) * 0.39 / reach, 0.2, 1.4) });
                });
            }
            if (type === '3d-ready' || type === '3d-fallback') requestFrame();
        });
    }

    return {
        active: world3dActive,
        ready: () => loadState === 'ready',
        fallback: () => failed,
        stageSize,
        ensureCam,
        reset,
        requestFrame,
        cancelAnim,
        cancelTurn,
        cancelWork() {
            if (raf) cancelAnimationFrame(raf);
            raf = 0;
            if (motionRaf) cancelAnimationFrame(motionRaf);
            motionRaf = 0;
            pointers.clear();
            gesture = null;
            cancelAnim();
        },
        invalidateTerrain() {
            modelDirty = true;
            sceneKey = '';
        },
        syncValues: syncValuesWhenVisible,
        glideTo,
        turnBy,
        zoomBy(direction) {
            const cam = ensureCam();
            const dims = stageSize();
            const fitS = fitCamera(host.viewBounds(), cam, dims.w, dims.h).s;
            const next = clampNum(cam.s * (direction > 0 ? 1.35 : 1 / 1.35), zoomFloor(fitS), ZOOM_MAX);
            glideTo({ s: next });
        },
        travelAnchor(id) {
            const target = model?.structure.destinationOf[id];
            const pin = model?.attachments.find(p => p.id === target) || model?.places.find(p => p.id === target);
            return pin ? { ax: pin.x, ay: pin.y, pin: true } : null;
        },
        panToItem(item) {
            const cam = ensureCam();
            glideTo({ fx: item.ax, fy: item.ay, s: Math.max(cam.s, item.pin ? 1.4 : 0.9) });
        },
        panToNow(item) {
            const cam = ensureCam();
            glideTo({ fx: item.ax, fy: item.ay, s: Math.max(cam.s, 1.3) });
        },
        fit() {
            const cam = ensureCam();
            const dims = stageSize();
            glideTo(fitCamera(storyBounds(host.layout()), cam, dims.w, dims.h, 28));
        },
        setTilt(value) {
            const cam = ensureCam();
            cancelAnim();
            cam.elev = clampNum(value, TILT_MIN, TILT_MAX);
            requestFrame();
        },
        drawChart,
        debugInfo: () => (renderer ? {
            calls: renderer.info.render.calls,
            triangles: renderer.info.render.triangles,
            geometries: renderer.info.memory.geometries,
            textures: renderer.info.memory.textures,
        } : null),
    };
}
