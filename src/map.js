/**
 * The map on screen: the minimap window and the full atlas window, both
 * drawing the same chart.
 *
 * The atlas is mapdata.js (pure); this file is its stage and its renderer.
 * The chart is generated from the atlas - territories as soft land, places as
 * picture pins, journeys as dotted legs with a mode glyph - and drawn as one
 * SVG string per surface. The minimap is a crop of that chart around the
 * story's place; the full window pans and zooms the same world and pairs it
 * with a text index and a place card. Nothing is stored but the window's
 * spot and the settings; selection speaks in stable keys, so a rebuild never
 * forgets or swaps a place.
 */

import {
    PIN_R,
    activeStamp,
    buildAtlas,
    deriveLegs,
    extractObservations,
    extractStampObservations,
    hashFold,
    layoutAtlas,
    travelMode,
    trailWalks,
    worldMatrix,
    stoodPlaces,
} from './mapdata.js';
import { recordSrc } from './backgrounds.js';
import { createThreadsUi } from './mapthreadsui.js';
import { createThreadsOverlay } from './mapthreadsoverlay.js';
import { classifyPlaces, resolveLots } from './maplots.js';   // LAB-FLOORPLAN
import { fitLabel, placeLotName } from './mapplan.js';         // LAB-FLOORPLAN
import { faHtml } from './icons.js';
import { locationTagValue, skyBody, skyStateOf } from './scene.js';
import {
    DIAL_RESET,
    HINT_MAX,
    angleStep,
    cartCountLine,
    dialTurn,
    hintShouldShow,
    hudClock,
    layerCount,
    normAngle,
    pointerAngle,
} from './maphud.js';
import { bgStore, chatMessages, currentChatId, lotOverrides, mapVerdicts, on, personaName, saveTerrainRecord, terrainStore } from './st.js';
import { MAP_GROUNDS, addMapDioHint, mapDioHintsSeen, mapGroundChoice, mapGroundSize, mapMiniOn, mapMode, mapOn, saveSettings, settings, skyBodiesOn } from './settings.js';
import { TERRAIN_QUALITY, createTerrain, deriveTerrainRecord, inkTint, mapInk, skyFor, validateTerrainRecord } from './terrain.js';
// LAB-DIORAMA: the pure camera / flattened-world / wall / sky core
import {
    ANG_DEFAULT,
    EDGE_NORMALS,
    GROUND_KINDS,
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
    groundLabel,
    groundTileFor,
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

const LOG = '[Meziverse map]';

const NARROW = 760;
const EDGE = 10;
const MINI_W = 224;
const MINI_H = 150;

let uiIsOpen = () => false;
let frameEl = null;
let gotoTurn = null;
let widget = null;
let win = null;
let els = {};
let drag = null;
let miniSizing = false;
let winDrag = null;
let winSizing = false;
let resizeQueued = false;
let queued = false;

/* Derived state: the atlas and its legs are cached by a chat signature, the
   layout by (atlas, depth). Everything is thrown away and rebuilt - cheap,
   and never stale. */
let atlas = null;
let derived = null;
let layout = null;
let layoutDepth = null;
let layoutPlans = null;   // LAB-FLOORPLAN: the plan toggle is part of the layout's identity
let layoutLots = null;    // LAB-FLOORPLAN: ...and so is the user's lot hand
let lotClasses = null;    // LAB-FLOORPLAN: per-place indoor/outdoor verdicts
let lotInfo = null;       // LAB-FLOORPLAN: the resolved lots ({ ids, why, rejected })
let labelLots = null;     // the resolved lots for NAME classification (both Node and Floorplan)

let lastSignature = null;
let lastChatId = null;
let selectedKey = null;
let visitsExpanded = false;
let trails = true;
let flagsShown = false;
let keyOpen = false;    // the legend's fold - closed until asked for
let view = { tx: 0, ty: 0, s: 1, placed: false };
let lastFocus = null;

/* The menu (v2.18.1): the open popover, the dial drag in flight and the
   diorama hint's state - all session-only. */
let openPopover = null;     // the Layers / Style button whose popover is open
let dialDrag = null;        // { pointerId, x, y, last, ang } while dragging the dial
let hintTimer = 0;          // hide timer for the gesture hint
let hintShownThisOpen = false; // one hint per map-window opening

/* Map addons: Threads / Last seen HUD + stage overlay. */
let threadsUi = null;
let threadsOverlay = null;
let keyHasFlags = false;

/* The deck: one vehicle's rooms, seen from inside. The world map shows the
   ship's icon and trail instead; entering the ship swaps the chart. */
let insideKey = null;
let deckLayout = null;
let insideBaseS = 1;
let lastSize = null;

/* LAB-DIORAMA (APPROVED v2.18.0 - the map's Diorama mode): begin the
   diorama's state - camera, static scene cache, wall tween state, animation
   loops. All session-only: view state resets on chat change; the look chips /
   ground live in settings. */
let dioCam = null;              // { ang, elev, s, fx, fy, placed }
let dioScene = null;            // the current flattened world + DOM refs + sky
let dioSceneKey = null;         // identity of the static layer on screen
let dioRootEl = null;           // the .mzc.mzc-dio svg element currently bound
let dioBoundRoot = null;        // root the diorama input listeners are on
let dioWall = new Map();        // 'roomKey:edge' -> tweened height factor
let dioRaf = 0;                 // coalesced frame paint
let dioGlideRaf = 0;            // Fit / Now / select glide
let dioTurnRaf = 0;             // the 45 degree / Q-E eased turn
let dioHotKey = null;           // the hovered room's node key
let dioPointers = new Map();    // active pointers: id -> {x, y}
let dioGesture = null;          // pan / rotate / tilt / pinch state
let dioDims = null;             // the stage size last seen
let dioTilesBase = null;        // the tile image folder URL (import.meta.url)
/* LAB-DIORAMA: end state */

/* The land under the chart: a shader canvas behind the SVG, decoration
   only - every hit-test stays on the map above it. The Flat look is
   today's chart, and the flat chart is also where the map lives whenever
   the land cannot draw (no WebGL, a lost context, the deck). */
let terrain = null;
let terrainCanvas = null;
let terrainPending = false;
let terrainIdle = 0;
let terrainIdleKind = '';
let terrainQueuedAt = 0;
let terrainStory = null;
let terrainRaf = 0;
let terrainQuality = -1;
let chartWalks = null;
/* The chart and the minimap are painted from a string; the last string each
   was painted with. The drawing is deterministic, so when the story sits
   still the next string comes out byte-identical - and the write (with its
   parsing and its layout) is skipped whole. */
const painted = new WeakMap();
function paint(el, markup) {
    if (!el || painted.get(el) === markup) return false;
    painted.set(el, markup);
    el.innerHTML = markup;
    return true;
}
function say(el, text) {
    if (!el || el.textContent === text) return;
    el.textContent = text;
}
let terrainT0 = performance.now();
let terrainDirty = true;
let terrainLastDraw = 0;
let lastViewChange = 0;
let idleTimer = 0;

/* The terrain record: the map's land as one small JSON per chat - derived
   by code from the watcher's own pictures and words, kept in the chat's
   metadata, free for the user to edit. A derived record follows the story
   as it grows; the moment a hand edits it (or Reseed), it is the user's
   until they ask for a fresh derivation. */
let terrainRecordPending = false;
let terrainDerivedSig = null;

/** The layout the chart is drawing right now: the deck when inside a ship. */
function activeLayout() {
    return insideKey && deckLayout ? deckLayout : layout;
}

/** The land is under the chart: true only where the shader draws. */
function terrainOn() {
    // LAB-DIORAMA: the diorama's tile ground replaces the shader whole
    if (mapMode() === 'diorama') return false;
    return !!terrain && !!terrainCanvas && settings().mapTerrain !== 'flat' && !insideKey;
}

/** The canvas draws for the land - and, over the flat chart, for the fog
    veil alone. */
function terrainLayerOn() {
    if (mapMode() === 'diorama') return false;
    if (!terrain || !terrainCanvas || insideKey) return false;
    return settings().mapTerrain !== 'flat' || !!settings().mapTerrainFog;
}

const svg = name => `<svg class="ico" aria-hidden="true"><use href="#mz-i-${name}"/></svg>`;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

/* the alignment guard: ?mzmapdebug=1 draws red outlines over the land */
const ALIGN_DEBUG = new URLSearchParams(location.search).has('mzmapdebug');
/* perf probe: ?mzmapperf=1 logs timing to console (no behavior change) */
const PERF_DEBUG = new URLSearchParams(location.search).has('mzmapperf');
const perfNow = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
const perfLog = (label, ms, extra = '') => {
    if (!PERF_DEBUG) return;
    const tail = extra ? ` ${extra}` : '';
    console.debug(`[Meziverse map][perf] ${label}: ${ms.toFixed(1)}ms${tail}`);
};
const esc = value => String(value ?? '').replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
const trunc = (value, max) => {
    const text = String(value ?? '');
    return text.length > max ? `${text.slice(0, max - 1).trimEnd()}\u2026` : text;
};
const f1 = value => Math.round(value * 10) / 10;

/** Long names fold into two lines at the space nearest the middle, so labels
    stop colliding on a busy chart. */
function labelLines(name, max = 16) {
    const text = String(name ?? '');
    if (text.length <= max) return [text];
    const words = text.split(' ');
    if (words.length < 2) return [trunc(text, max)];
    let best = null;
    let bestDiff = Infinity;
    for (let i = 1; i < words.length; i += 1) {
        const a = words.slice(0, i).join(' ');
        const b = words.slice(i).join(' ');
        const diff = Math.abs(a.length - b.length);
        if (Math.max(a.length, b.length) <= max + 6 && diff < bestDiff) {
            best = [a, b];
            bestDiff = diff;
        }
    }
    return best || [trunc(text, max)];
}

const labelSvg = (name, y, max = 16) => labelLines(name, max)
    .map((line, i) => `<text class="mzc-pin-label" y="${f1(y + i * 11)}" text-anchor="middle">${esc(line)}</text>`)
    .join('');

/** A trail spot's label, above or below the mark so neighbours never collide. */
const spotLabel = (name, above) => labelLines(name, 14)
    .map((line, i, lines) => `<text class="mzc-pin-label" y="${f1(above ? -(11 + (lines.length - i) * 11) : 11 + i * 11)}" text-anchor="middle">${esc(line)}</text>`)
    .join('');

/** The depth the chart shows: 2, 3 or 4 levels, or 99 for everything. */
function depthValue() {
    const depth = Number(settings().mapDepth);
    return [2, 3, 4, 99].includes(depth) ? depth : 4;
}

function depthLabel() {
    return depthValue() === 99 ? 'All' : String(depthValue());
}

/* ---------- the widget and the window shells ---------- */

const WIDGET_HTML = `
<div class="mz-map-head" data-mz-map-head>
    <button class="mz-map-art" type="button" title="Open the map" aria-label="Open the map" data-mz-map-open>${svg('map')}</button>
    <button class="mz-map-title" type="button" data-mz-map-open>
        <b data-mz-map-title>Map</b>
        <small data-mz-map-sub></small>
    </button>
    <button class="mz-ibtn mz-map-collapse" type="button" title="Minimap on/off" aria-label="Minimap on/off" data-mz-action="map-mini">${svg('collapse')}</button>
</div>
<div class="mz-map-mini" data-mz-map-mini>
    <div data-mz-map-minisvg style="position:absolute;inset:0"></div>
    <div class="mz-map-mini-zoom">
        <button type="button" title="Zoom in" aria-label="Zoom in" data-mz-mini-zoom="1">+</button>
        <button type="button" title="Zoom out" aria-label="Zoom out" data-mz-mini-zoom="-1">\u2212</button>
    </div>
    <span class="mz-map-mini-n" aria-hidden="true">N</span>
    <button class="mz-map-mini-open" type="button" title="Open the map" aria-label="Open the map" data-mz-map-open>${svg('expand')}</button>
    <div class="mz-map-mini-grip" data-mz-map-grip aria-hidden="true"></div>
</div>`;

/** The dial's compass ring: ticks every 5 degrees, letters at the quarters. */
function dialRingSvg() {
    let ticks = '';
    for (let i = 0; i < 72; i += 1) {
        const a = (i * 5 * Math.PI) / 180;
        const big = i % 6 === 0;
        const r1 = big ? 39 : 42;
        const r2 = 46;
        ticks += `<line class="mz-map-dial-tick${big ? ' is-big' : ''}" x1="${f1(49 + Math.sin(a) * r1)}" y1="${f1(49 - Math.cos(a) * r1)}" x2="${f1(49 + Math.sin(a) * r2)}" y2="${f1(49 - Math.cos(a) * r2)}"/>`;
    }
    const dirs = ['N', 'E', 'S', 'W'].map((letter, i) => {
        const a = (i * Math.PI) / 2;
        return `<text class="mz-map-dial-dir${i === 0 ? ' is-n' : ''}" x="${f1(49 + Math.sin(a) * 30)}" y="${f1(49 - Math.cos(a) * 30 + 3.5)}" text-anchor="middle">${letter}</text>`;
    }).join('');
    return `<svg viewBox="0 0 98 98" aria-hidden="true">${ticks}${dirs}</svg>`;
}

const WIN_HTML = `
<header class="mz-mapwin-head">
    <span class="mz-mapwin-mark">${svg('map')}</span>
    <h2>Map</h2>
    <span class="mz-mapwin-sum" data-mz-map-sum></span>
    <div class="mz-mapwin-tools">
        <label class="mz-mapwin-search">${svg('search')}<input type="text" data-mz-map-find placeholder="Find a place" aria-label="Find a place"></label>
        <span class="mz-mapwin-lab">Detail</span>
        <div class="mz-step" role="group" aria-label="Map detail">
            <button type="button" data-mz-map-depth="-1" aria-label="Show fewer levels">\u2212</button>
            <span data-mz-map-depthv>All</span>
            <button type="button" data-mz-map-depth="1" aria-label="Show more levels">+</button>
        </div>
        <button class="mz-ibtn" type="button" title="Close map" aria-label="Close map" data-mz-map-close>${svg('close')}</button>
    </div>
</header>
<div class="mz-mapwin-body" data-mz-map-body>
    <nav class="mz-map-index" data-mz-map-index aria-label="Places"></nav>
    <div class="mz-map-stage" data-mz-map-stage>
        <div data-mz-map-chart style="position:absolute;inset:0"></div>
        <div class="mz-map-terrain-status" data-mz-map-terrain-status role="status" aria-live="polite" hidden><span class="mz-map-terrain-dot" aria-hidden="true"></span><span>Drawing terrain…</span></div>
        <div class="mz-map-cart" data-mz-map-cart hidden>
            <div class="mz-map-cart-line" data-mz-map-ctitle></div>
            <small data-mz-map-csub></small>
        </div>
        <!-- the menu (v2.18.1): Layers and Style popovers beside the mode tabs -->
        <div class="mz-map-top">
            <div class="mz-map-tools">
                <div class="mz-map-tool">
                    <button type="button" class="mz-map-tbtn" data-mz-map-pop="layers" aria-expanded="false" aria-controls="mz-map-pop-layers" aria-label="Layers" title="Layers: what is shown on the map">
                        ${svg('layers')}<span>Layers</span><span class="mz-map-badge" data-mz-map-lcount hidden>0</span>
                    </button>
                    <div class="mz-map-pop" id="mz-map-pop-layers" data-mz-map-pop-panel="layers" role="group" aria-label="Layers" hidden>
                        <h4>On the map</h4>
                        <button type="button" class="mz-map-row" data-mz-map-layer="trails" aria-pressed="true">
                            <span class="mz-map-keyico is-trails" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 18c4-1 3-7 8-8s5-4 8-5"/></svg></span>
                            <span class="mz-map-rowtext">Journeys<small>Where the story has travelled</small></span>
                            <span class="mz-map-switch" aria-hidden="true"></span>
                        </button>
                        <button type="button" class="mz-map-row" data-mz-map-layer="flags" aria-pressed="false">
                            <span class="mz-map-keyico" aria-hidden="true"><span class="mz-map-keydot"></span></span>
                            <span class="mz-map-rowtext">Flags<small>Places you marked</small></span>
                            <span class="mz-map-switch" aria-hidden="true"></span>
                        </button>
                        <button type="button" class="mz-map-row" data-mz-map-layer="fog" aria-pressed="false">
                            <span class="mz-map-keyico" aria-hidden="true">${svg('cloud')}</span>
                            <span class="mz-map-rowtext">Fog of war<small>Hides places not yet visited</small></span>
                            <span class="mz-map-switch" aria-hidden="true"></span>
                        </button>
                    </div>
                </div>
                <div class="mz-map-tool">
                    <button type="button" class="mz-map-tbtn" data-mz-map-pop="style" aria-expanded="false" aria-controls="mz-map-pop-style" aria-label="Style" title="Style: ground, walls and look">
                        ${svg('palette')}<span>Style</span>
                    </button>
                    <div class="mz-map-pop" id="mz-map-pop-style" data-mz-map-pop-panel="style" role="group" aria-label="Style" hidden>
                        <section data-mz-style-sec="ground">
                            <h4>Ground</h4>
                            <div class="mz-map-grid3" role="group" aria-label="Diorama ground" data-mz-dio="ground">
                                <button type="button" class="mz-map-card" data-mz-ground="auto" aria-pressed="false" title="Auto follows the scene's weatherTag">
                                    <span class="mz-map-swatch" data-mz-ground-swatch="auto"></span><span data-mz-ground-label>Auto</span>
                                </button>${GROUND_KINDS.map(kind => `
                                <button type="button" class="mz-map-card" data-mz-ground="${kind}" aria-pressed="false">
                                    <span class="mz-map-swatch"></span>${groundLabel(kind)}
                                </button>`).join('')}
                            </div>
                        </section>
                        <section data-mz-style-sec="walls">
                            <h4>Walls</h4>
                            <div class="mz-map-grid3" role="group" aria-label="Walls">
                                <button type="button" class="mz-map-card" data-mz-dio-walls="up" aria-pressed="false">
                                    <svg class="mz-map-wallsico" viewBox="0 0 34 28" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true"><path d="M5 12 17 6l12 6v10l-12 5-12-5z"/><path d="M5 12l12 6 12-6M17 18v9"/></svg>Up
                                </button>
                                <button type="button" class="mz-map-card" data-mz-dio-walls="cutaway" aria-pressed="false">
                                    <svg class="mz-map-wallsico" viewBox="0 0 34 28" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true"><path d="M5 12 17 6l12 6v6l-12 5-12-5z"/><path d="M5 18l12 5 12-5M5 12l12 6 12-6" opacity=".55"/><path d="M5 18v4l12 5 12-5v-4"/></svg>Cutaway
                                </button>
                                <button type="button" class="mz-map-card" data-mz-dio-walls="down" aria-pressed="false">
                                    <svg class="mz-map-wallsico" viewBox="0 0 34 28" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true"><path d="M4 17l13-6 13 6-13 6z"/><path d="M4 17v2l13 6 13-6v-2"/></svg>Down
                                </button>
                            </div>
                        </section>
                        <section data-mz-style-sec="look">
                            <h4>Look</h4>
                            <button type="button" class="mz-map-row" data-mz-dio-toggle="wallpaper" aria-pressed="true">
                                <span class="mz-map-rowtext">Wallpaper<small>Room pictures on the walls</small></span>
                                <span class="mz-map-switch" aria-hidden="true"></span>
                            </button>
                            <button type="button" class="mz-map-row" data-mz-dio-toggle="tags" aria-pressed="true">
                                <span class="mz-map-rowtext">Name tags<small>Floating place names</small></span>
                                <span class="mz-map-switch" aria-hidden="true"></span>
                            </button>
                        </section>
                        <section data-mz-style-sec="land">
                            <h4>Land</h4>
                            <div class="mz-map-lseg" role="group" aria-label="Map look" data-mz-map-lookseg>
                                <button type="button" aria-pressed="true" data-mz-map-look="ink">Terrain</button>
                                <button type="button" aria-pressed="false" data-mz-map-look="flat">Flat</button>
                            </div>
                            <button type="button" class="mz-map-row" data-mz-map-anim aria-pressed="true">
                                <span class="mz-map-rowtext">Water &amp; fog motion<small>Shimmer and drifting clouds</small></span>
                                <span class="mz-map-switch" aria-hidden="true"></span>
                            </button>
                            <p class="mz-map-note">The diorama draws its own ground. Terrain, Flat and motion apply to Node and Floorplan.</p>
                        </section>
                    </div>
                </div>
            </div>
            <!-- LAB-DIORAMA: the map mode tabs - Node, Floorplan or Diorama;
                 same setting as the Map mode chips in the settings window -->
            <div class="mz-map-tabs" role="tablist" aria-label="Map mode" data-mz-map-tabs>
                <span class="mz-map-tabthumb" aria-hidden="true"></span>
                <button type="button" role="tab" data-mz-map-mode="node" aria-selected="false" tabindex="0" title="Node: the classic map" aria-label="Node: the classic map">${svg('nodes')}<span>Node</span></button>
                <button type="button" role="tab" data-mz-map-mode="floorplan" aria-selected="false" tabindex="-1" title="Floorplan: places as rooms" aria-label="Floorplan: places as rooms">${svg('plan')}<span>Floorplan</span></button>
                <button type="button" role="tab" data-mz-map-mode="diorama" aria-selected="false" tabindex="-1" title="Diorama: a tabletop you can turn" aria-label="Diorama: a tabletop you can turn">${svg('cube')}<span>Diorama</span></button>
            </div>
        </div>
        <div class="mz-map-hint" data-mz-map-hint hidden>
            <span class="mz-map-hint-mouse"><span><b>Drag</b> to move</span><span><b>Right-drag</b> to turn</span><span><b>Scroll</b> to zoom</span><span><kbd>Q</kbd> <kbd>E</kbd> turn</span></span>
            <span class="mz-map-hint-touch"><b>Drag</b> to move, two fingers to turn and zoom</span>
        </div>
        <!-- the camera dock: zoom always, tilt + dial in Diorama only -->
        <div class="mz-map-dock">
            <div class="mz-map-camera" data-mz-map-dio hidden>
                <div class="mz-map-tilt" title="Tilt: slide up to look straight down, down to look at the horizon">
                    ${svg('plane-top')}<input type="range" min="10" max="70" step="1" value="32" data-mz-dio="elev" aria-label="Tilt the diorama">${svg('horizon')}
                </div>
                <div class="mz-map-dialwrap">
                    <button type="button" class="mz-map-rbtn" data-mz-dio-turn="-45" title="Turn 45 degrees left (Q turns 15)" aria-label="Turn 45 degrees left">${svg('turn-left')}</button>
                    <div class="mz-map-dial" role="slider" tabindex="0" aria-label="Rotate the diorama" aria-valuemin="0" aria-valuemax="359" aria-valuenow="32" aria-valuetext="32 degrees" title="Drag to turn the world. Double-click to reset the angle." data-mz-dio="ang">
                        <div class="mz-map-dial-ring" data-mz-dio-ring aria-hidden="true">${dialRingSvg()}</div>
                        <div class="mz-map-dial-deg" aria-hidden="true"><span><span data-mz-dio-deg>32</span>&deg;<small>Turn</small></span></div>
                    </div>
                    <button type="button" class="mz-map-rbtn" data-mz-dio-turn="45" title="Turn 45 degrees right (E turns 15)" aria-label="Turn 45 degrees right">${svg('turn-right')}</button>
                </div>
            </div>
            <div class="mz-map-zoomcol">
                <button type="button" class="mz-map-zbtn" title="Zoom in" aria-label="Zoom in" data-mz-map-zoom="1">${svg('plus')}</button>
                <button type="button" class="mz-map-zbtn" title="Zoom out" aria-label="Zoom out" data-mz-map-zoom="-1">${svg('minus')}</button>
                <span class="mz-map-zsep" aria-hidden="true"></span>
                <button type="button" class="mz-map-zbtn" title="Fit everything" aria-label="Fit everything" data-mz-map-fit>${svg('expand')}</button>
                <button type="button" class="mz-map-zbtn" title="Where the story is" aria-label="Go to where the story is" data-mz-map-now>${svg('m-target')}</button>
            </div>
        </div>
        <div class="mz-map-key" data-mz-map-key></div>
        <svg class="mz-map-compass" viewBox="0 0 48 48" aria-hidden="true"><g data-mz-map-needle><circle cx="24" cy="24" r="20" fill="none" stroke="currentColor" stroke-opacity=".35"/><path d="M24 6l4.2 18L24 42l-4.2-18z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/><path d="M24 6l4.2 18H19.8z" fill="currentColor"/><text x="24" y="4.6" text-anchor="middle" font-size="7" font-weight="700" fill="currentColor" font-family="Inter,sans-serif">N</text></g></svg>
    </div>
    <aside class="mz-map-detail" data-mz-map-detail hidden></aside>
</div>
<div class="mz-mapwin-grip" data-mz-mapwin-grip aria-hidden="true"></div>`;

/* ---------- lifecycle ---------- */

/**
 * Wires the map to the story: every chat change and every settled reply
 * rebuilds the atlas. The master switch gates it all - with the scene
 * closed nothing is derived or drawn.
 *
 * @param {{isOpen?:() => boolean}} [parts] the scene's open-state gate
 */
export function initMap({ isOpen } = {}) {
    if (typeof isOpen === 'function') uiIsOpen = isOpen;

    const rebuild = () => {
        if (!uiIsOpen()) return;
        if (queued) return;
        queued = true;
        requestAnimationFrame(() => {
            queued = false;
            refreshMap();
        });
    };

    on('CHAT_CHANGED', rebuild);
    on('CHAT_CREATED', rebuild);
    on('MESSAGE_EDITED', rebuild);
    on('MESSAGE_SWIPED', rebuild);
    on('MESSAGE_DELETED', rebuild);
    on('MORE_MESSAGES_LOADED', rebuild);
    on('GENERATION_ENDED', rebuild);
    on('GENERATION_STOPPED', rebuild);
    on('GROUP_WRAPPER_FINISHED', rebuild);

    window.addEventListener('resize', () => {
        if (uiIsOpen()) render();
    });
    /* a background tab keeps no map loop alive; coming back paints once */
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
            stopMapWork();
            return;
        }
        if (win && !win.hidden) {
            terrainDirty = true;
            scheduleTerrain();
            if (dioramaActive()) dioRequestFrame();
        }
    });
}

/**
 * Builds the map where the scene keeps it: the floating minimap window and
 * the full map window, both children of the frame.
 *
 * @param {{frame:Element, goto?:(index:number) => void}} parts
 */
export function mountMap({ frame, goto = null } = {}) {
    if (widget || !frame) return;

    frameEl = frame;
    gotoTurn = goto;

    widget = document.createElement('aside');
    widget.className = 'mz-map';
    widget.setAttribute('aria-label', 'Map');
    widget.hidden = true;
    widget.innerHTML = WIDGET_HTML;

    win = document.createElement('section');
    win.className = 'mz-mapwin';
    win.setAttribute('role', 'dialog');
    win.setAttribute('aria-modal', 'true');
    win.setAttribute('aria-label', 'Map');
    win.setAttribute('aria-hidden', 'true');
    win.hidden = true;
    win.innerHTML = WIN_HTML;

    frame.append(widget, win);

    els = {
        head: widget.querySelector('[data-mz-map-head]'),
        mini: widget.querySelector('[data-mz-map-mini]'),
        miniSvg: widget.querySelector('[data-mz-map-minisvg]'),
        miniGrip: widget.querySelector('[data-mz-map-grip]'),
        title: widget.querySelector('[data-mz-map-title]'),
        collapse: widget.querySelector('.mz-map-collapse'),
        sub: widget.querySelector('[data-mz-map-sub]'),
        summary: win.querySelector('[data-mz-map-sum]'),
        find: win.querySelector('[data-mz-map-find]'),
        depthv: win.querySelector('[data-mz-map-depthv]'),
        body: win.querySelector('[data-mz-map-body]'),
        index: win.querySelector('[data-mz-map-index]'),
        stage: win.querySelector('[data-mz-map-stage]'),
        chart: win.querySelector('[data-mz-map-chart]'),
        terrainStatus: win.querySelector('[data-mz-map-terrain-status]'),
        dio: win.querySelector('[data-mz-map-dio]'),
        compass: win.querySelector('.mz-map-compass'),
        compassNeedle: win.querySelector('[data-mz-map-needle]'),
        cart: win.querySelector('[data-mz-map-cart]'),
        cartTitle: win.querySelector('[data-mz-map-ctitle]'),
        cartSub: win.querySelector('[data-mz-map-csub]'),
        tabs: win.querySelector('[data-mz-map-tabs]'),
        lcount: win.querySelector('[data-mz-map-lcount]'),
        hint: win.querySelector('[data-mz-map-hint]'),
        dial: win.querySelector('.mz-map-dial'),
        dialRing: win.querySelector('[data-mz-dio-ring]'),
        dialDeg: win.querySelector('[data-mz-dio-deg]'),
        key: win.querySelector('[data-mz-map-key]'),
        detail: win.querySelector('[data-mz-map-detail]'),
        winHead: win.querySelector('.mz-mapwin-head'),
        winGrip: win.querySelector('[data-mz-mapwin-grip]'),
    };

    wireWidget();
    wireWin();
    wireHud();
    wireMiniResize();
    wireWinDrag();
    threadsOverlay = createThreadsOverlay({
        stage: els.stage,
        onRefresh: () => { if (win && !win.hidden) refreshThreads(); },
    });
    threadsUi = createThreadsUi({
        winEl: win,
        stage: els.stage,
        els,
        closeLayers: () => closePopover(false),
        onPanTo: key => select(key, true),
        onChange: () => refreshThreads(),
    });
    render();
}

/** The scene opened: the map catches the chat up and shows itself. */
export function mapUiOpened() {
    refreshMap();
}

/** The scene closed: the map window goes away whole. */
export function mapUiClosed() {
    closeMapWin();
    if (widget) widget.hidden = true;
}

/** Re-reads the settings the map shows - called when a switch flips. */
export function refreshMap() {
    const t0 = perfNow();
    ensure();
    render();
    if (PERF_DEBUG) perfLog('refreshMap.total', perfNow() - t0);
}

/** Whether the full map window is on screen. */
export function isMapWinOpen() {
    return !!win && !win.hidden;
}

/**
 * Opens the full map, optionally at one place.
 *
 * @param {string|null} [nodeKey] the place's stable key
 */
export function openMapWin(nodeKey = null) {
    if (!win || !mapOn() || !uiIsOpen()) return;
    const t0 = perfNow();
    ensure();
    if (nodeKey && findByKey(nodeKey)) selectedKey = nodeKey;

    lastFocus = document.activeElement;
    win.hidden = false;
    win.setAttribute('aria-hidden', 'false');
    frameEl?.classList.add('is-mapwin-open');
    terrainT0 = performance.now();
    view.placed = false;
    hintShownThisOpen = false;
    renderWin();
    if (selectedKey) {
        const item = anchorOf(selectedKey);
        if (item) {
            if (dioramaActive()) {
                // LAB-DIORAMA: the camera focuses the selected place at once
                const cam = ensureDioCam();
                cam.fx = item.ax;
                cam.fy = item.ay;
                cam.s = Math.max(cam.s, 1.3);
                cam.placed = true;
                view.placed = true;
                applyTransform();
            } else {
                centerOn(item.ax, item.ay, Math.max(view.s, 1.3));
                applyTransform();
            }
        }
    }
    els.find?.focus();
    if (PERF_DEBUG) perfLog('openMapWin.total', perfNow() - t0, `(nodeKey=${nodeKey ? 'yes' : 'no'})`);
}

/** Closes the full map window and returns focus where it came from. */
export function closeMapWin() {
    if (!win) return;
    stopMapWork();
    if (win.hidden) return;
    closePopover(false);
    hideHint();
    dialDrag = null;
    els?.dial?.classList.remove('is-drag');
    hintShownThisOpen = false;
    win.hidden = true;
    win.setAttribute('aria-hidden', 'true');
    frameEl?.classList.remove('is-mapwin-open');
    if (lastFocus && typeof lastFocus.focus === 'function') lastFocus.focus();
    lastFocus = null;
    threadsUi?.closePanel(false);
}

/* ---------- map addons: Threads / Last seen hooks ---------- */

/** Hand the current derived world to the character views. */
function syncThreadsData() {
    if (!threadsUi) return;
    threadsUi.setData({
        atlas,
        layout,
        activeLayout: activeLayout(),
        derived,
        inside: !!insideKey,
    });
}

/** Keep the 2D chart's character overlay and stage marks in step. */
function syncThreadsChart() {
    threadsOverlay?.syncChart({
        atlas,
        layout,
        view,
        thread: threadsUi?.activeThread() || null,
        last: threadsUi?.activeLast() || null,
        inside: !!insideKey,
    });
}

/** A character-view state changed: redraw only what depends on it. */
function refreshThreads() {
    if (!win || win.hidden) return;
    threadsUi?.sync();
    syncLookChips();
    renderKey(keyHasFlags);
    renderDetail();
    if (!atlas) {
        threadsOverlay?.clear();
        return;
    }
    if (dioramaActive()) dioRequestFrame();
    else drawChart();
}

/* ---------- the derived state ---------- */

/* The per-message hash, kept on the message itself. The reuse's check reads
   the very three fields the hash was made from (text, swipe, swipe count),
   so an edit or a new swipe re-hashes at once - and every message is still
   walked on every call: the map keeps faith with the whole history, even the
   messages SillyTavern hides or folds into a summary. */
const sigParts = new WeakMap();
function sigPart(message) {
    const swipes = Array.isArray(message.swipes) ? message.swipes.length : 0;
    const swipeId = Number(message.swipe_id ?? 0);
    const text = typeof message.mes === 'string' ? message.mes : '';
    const keep = message && typeof message === 'object';
    const cached = keep ? sigParts.get(message) : null;
    if (cached && cached.text === text && cached.swipeId === swipeId && cached.swipes === swipes) return cached.part;
    const part = `${swipes}:${swipeId}:${hashFold(text)}`;
    if (keep) sigParts.set(message, { part, text, swipeId, swipes });
    return part;
}

function chatSignature() {
    const t0 = perfNow();
    const messages = chatMessages();
    let signature = `${currentChatId() || ''}|${messages.length}`;
    for (const message of messages) {
        signature += `|${sigPart(message)}`;
    }
    const verdicts = mapVerdicts();
    signature += `|u:${verdicts.unique.join(',')}|s:${verdicts.same.map(pair => pair.join('~')).join(',')}`;
    if (PERF_DEBUG) perfLog('chatSignature', perfNow() - t0, `(messages=${messages.length} chars=${signature.length})`);
    return signature;
}

/** The nodes a journey can land on - the layout gives each a real pin (a
    hub) so trails never end on an unmarked blob centre. */
function landingsFrom(derived) {
    const ids = new Set();
    for (const leg of (derived && derived.legs) || []) {
        if (leg.a) ids.add(leg.a);
        if (leg.b) ids.add(leg.b);
        for (const id of leg.dir || []) ids.add(id);
    }
    return ids;
}

function ensure() {
    const tEnsure = perfNow();
    const chatId = currentChatId();
    if (chatId !== lastChatId) {
        lastChatId = chatId;
        lastSignature = null;
        selectedKey = null;
        insideKey = null;
        deckLayout = null;
        view = { tx: 0, ty: 0, s: 1, placed: false };
        // LAB-DIORAMA: a new chat starts the diorama camera fresh
        dioReset();
        threadsUi?.reset();
        threadsOverlay?.clear();
    }

    const signature = chatSignature();
    let rebuilt = false;
    let builtLayout = false;
    let builtDeck = false;
    if (signature !== lastSignature || !atlas) {
        rebuilt = true;
        lastSignature = signature;

        const messages = chatMessages();
        let t0 = perfNow();
        let obs = extractObservations(messages, { persona: personaName() });
        const tExtract = perfNow() - t0;
        // No tags in the story: the drawn backgrounds still name their places.
        let tStamp = 0;
        if (!obs.length) {
            t0 = perfNow();
            obs = extractStampObservations(messages, bgStore().records);
            tStamp = perfNow() - t0;
        }
        t0 = perfNow();
        atlas = obs.length ? buildAtlas(obs, { verdicts: mapVerdicts() }) : null;
        const tAtlas = perfNow() - t0;
        t0 = perfNow();
        derived = atlas ? deriveLegs(atlas) : null;
        const tLegs = perfNow() - t0;
        layout = null;
        layoutDepth = null;
        layoutPlans = null;

        if (selectedKey && !findByKey(selectedKey)) selectedKey = null;
        if (!atlas) console.debug(`${LOG} no places to map`);
        if (PERF_DEBUG) perfLog('ensure.rebuild', tExtract + tStamp + tAtlas + tLegs, `(messages=${messages.length} obs=${obs.length} nodes=${atlas ? Object.keys(atlas.nodes).length : 0} extract=${tExtract.toFixed(1)}ms stamps=${tStamp.toFixed(1)}ms atlas=${tAtlas.toFixed(1)}ms legs=${tLegs.toFixed(1)}ms)`);
    }

    const depth = depthValue();
    // LAB-DIORAMA: Floorplan and Diorama share the plan layout (one cache key)
    const planOn = mapMode() !== 'node';
    // LAB-FLOORPLAN: lots resolve beside the layout, and the user's hand
    // (the override store) is part of the layout's identity.
    const overrides = lotOverrides();
    const overrideSig = [...overrides].map(([key, flag]) => `${key}=${flag}`).sort().join('|');
    if (atlas && (layoutDepth !== depth || layoutPlans !== planOn || layoutLots !== overrideSig || !layout)) {
        builtLayout = true;
        layoutDepth = depth;
        layoutPlans = planOn;
        layoutLots = overrideSig;
        // The resolved lots are needed for NAME classification in BOTH modes
        // (a theme-color name is one that is not a lot and not inside one), so
        // they are computed always - but only Floorplan builds lot plates, so
        // `lotInfo`/`lotClasses` stay gated to planOn and Node renders as ever.
        const t0 = perfNow();
        const allClasses = classifyPlaces(atlas);
        labelLots = resolveLots(atlas, allClasses, overrides);
        lotClasses = planOn ? allClasses : null;
        lotInfo = planOn ? labelLots : null;
        const tLots = perfNow() - t0;
        const t1 = perfNow();
        layout = layoutAtlas(atlas, {
            depth,
            landings: landingsFrom(derived),
            // LAB-FLOORPLAN: the resolved lots draw as plates with plans.
            lots: planOn && lotInfo ? lotInfo.ids : undefined,
            classes: planOn && lotClasses ? lotClasses : undefined,
        });
        const tLayout = perfNow() - t1;
        if (PERF_DEBUG) perfLog('ensure.layout', tLots + tLayout, `(lots=${tLots.toFixed(1)}ms layout=${tLayout.toFixed(1)}ms depth=${depth} plan=${planOn} nodes=${Object.keys(atlas.nodes).length})`);
    }

    if (atlas && insideKey) {
        const ship = findByKey(insideKey);
        const t0 = perfNow();
        deckLayout = ship ? layoutAtlas(atlas, { depth: 99, inside: ship.id, landings: landingsFrom(derived) }) : null;
        builtDeck = true;
        if (PERF_DEBUG) perfLog('ensure.deckLayout', perfNow() - t0, `(inside=${insideKey})`);
        if (!deckLayout || !deckLayout.order.length) {
            insideKey = null;
            deckLayout = null;
        }
    } else {
        deckLayout = null;
    }
    syncThreadsData();
    if (PERF_DEBUG) perfLog('ensure.total', perfNow() - tEnsure, `(rebuilt=${rebuilt} layout=${builtLayout} deck=${builtDeck})`);
}

function findByKey(key) {
    return atlas ? Object.values(atlas.nodes).find(node => node.key === key) || null : null;
}

function anchorOf(key) {
    const node = findByKey(key);
    const lay = activeLayout();
    return node && lay ? lay.anchor(node.id) : null;
}

/**
 * The world-chart spot for "where the story is". A room aboard a ship lives
 * on the deck, not the world - so the world answers with the ship's berth or
 * last known position instead.
 */
function nowAnchor() {
    let node = derived?.nowId && atlas ? atlas.nodes[derived.nowId] : null;
    const own = node && layout ? layout.anchor(node.id) : null;
    if (own) return own;
    while (node && node.kind !== 'mobile') node = node.parentId ? atlas.nodes[node.parentId] : null;
    const stop = node ? (node.trajectory || []).slice(-1)[0] : null;
    return stop && stop.positionId && layout ? layout.anchor(stop.positionId) : null;
}

/** The node the story is at now, if it is at one. */
function nowNode() {
    return derived && derived.nowId ? atlas.nodes[derived.nowId] || null : null;
}

function pathOf(node) {
    const names = [];
    for (let at = node; at; at = at.parentId ? atlas.nodes[at.parentId] : null) {
        if (at.kind !== 'transient') names.unshift(at.name);
    }
    return names;
}

/* ---------- pictures from the background store ---------- */

/**
 * The background record one observation's reply carries, or null. A reply
 * holds ONE picture pointer: the bg watcher counts only its LAST scene tag
 * (where narration stopped, waiting for the user) and draws for that place
 * alone - so only the scene the reply stopped at may claim the pointer. A
 * mid-reply scene shares the response but never its picture: that is how
 * the bedroom's painting used to leak onto the kitchen it passed through.
 */
function recordFor(obsIndex) {
    const obs = atlas.observations[obsIndex];
    if (!obs?.last) return null;
    const message = chatMessages()[obs?.at?.msgIndex ?? -1];
    const id = message ? activeStamp(message) : null;
    return id ? bgStore().records?.[id] || null : null;
}

/**
 * The place's latest drawn picture, or '' (the map glyph stands in). Only
 * scenes that ENDED at this place speak for its picture - a scene merely
 * passing through (the region above, the container around) drew the dot at
 * the end of the chain, not the chain's earlier links - and only the scene
 * its response stopped at owns that response's picture (`recordFor`). That
 * is also the details rule: images belong to last locations in the chain,
 * never to a region or territory.
 */
function thumbOf(node) {
    for (let i = node.visits.length - 1; i >= 0; i -= 1) {
        const obsIndex = node.visits[i];
        if (atlas.observations[obsIndex]?.nodeId !== node.id) continue;
        const src = recordSrc(recordFor(obsIndex));
        if (src) return src;
    }
    return '';
}

function isOutdoor(node) {
    const own = atlas.observations.find(obs => obs.nodeId === node.id && obs.locationTag);
    const kinded = own || atlas.observations.find(obs => {
        const found = atlas.nodes[obs.nodeId];
        return found && found.parentId === node.id && obs.locationTag;
    });
    return !!kinded && locationTagValue(kinded.locationTag) === 'outdoor';
}

/* LAB-FLOORPLAN: begin the feature's seam - lots on the chart (see the
   matching seams in mapdata.js and src/mapplan.js). APPROVED v2.17.5 and
   shipped as the map's Floorplan mode; the seam marks the feature's
   boundary: delete this block, the marked spots in renderChart and the css
   block to return the chart to Node mode only. */

/* The plan's thin-line marks: the mock's doorway and site marks; the door
   swings and dotted trails draw with them. Never a house icon - stories
   include space stations, caves and fantasy sites. */
const LOT_GLYPHS = `<symbol id="mz-lotdoor" viewBox="-1.35 -1.2 2.7 2.4"><path d="M-.8 1V-.15A.8 .8 0 0 1 .8 -.15V1M-1.25 1H1.25"/></symbol>
<symbol id="mz-lotsite" viewBox="-1.15 -1.15 2.3 2.3"><circle r=".72"/><circle r=".14"/><path d="M0 -1.05V-.8M0 .8V1.05M-1.05 0H-.8M.8 0H1.05"/></symbol>`;

/* The lot ground's tiles (7.2): vector Voronoi stones - crisp at every zoom
   (the bitmap tiles stair-stepped into big square pixels once the world
   scaled up) and cheap (a few hundred path segments, not 60M hypot calls).
   Pure: same inputs, same tile. */
const tileRnd = (...key) => hashFold(key.map(String).join('|')) / 4294967296;

/* keep the points with p.n <= c: clip a polygon against one half-plane */
function clipHalf(poly, nx, ny, c) {
    const out = [];
    for (let i = 0; i < poly.length; i += 1) {
        const a = poly[i];
        const b = poly[(i + 1) % poly.length];
        const da = a[0] * nx + a[1] * ny - c;
        const db = b[0] * nx + b[1] * ny - c;
        if (da <= 0) out.push(a);
        if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
            const t = da / (da - db);
            out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
        }
    }
    return out;
}

/**
 * A tileable vector Voronoi pattern: a jittered grid whose stones are the
 * exact Voronoi cells of their seeds (a square clipped by the neighbours'
 * bisector half-planes), pulled in by half the mortar so the gap is the
 * mortar and a round-joined stroke of the stone's own colour rounds the
 * corners. The seeds AND the tones hash the WRAPPED indices and the loop
 * runs -1..n - skip either and the tile has seams or does not repeat.
 *
 * @param {string} id pattern id; the class is `vp-${id}`
 * @param {{ size: number, cell: number, seed: string, mortar: number, round: number, tones?: number }} spec
 */
function voronoiPattern(id, { size, cell, seed, mortar, round, tones = 5 }) {
    const n = Math.max(2, Math.round(size / cell));
    const c = size / n;
    const wrap = k => ((k % n) + n) % n;
    const seedAt = (i, j) => [
        (i + 0.15 + tileRnd(seed, 'x', wrap(i), wrap(j)) * 0.7) * c,
        (j + 0.15 + tileRnd(seed, 'y', wrap(i), wrap(j)) * 0.7) * c,
    ];
    let paths = '';
    // i, j run from -1 to n: the stones that stick over the tile's edge are
    // drawn too, or the tile has a mortar band along every seam
    for (let i = -1; i <= n; i += 1) {
        for (let j = -1; j <= n; j += 1) {
            const s = seedAt(i, j);
            let poly = [[-2 * c, -2 * c], [2 * c, -2 * c], [2 * c, 2 * c], [-2 * c, 2 * c]];   // seed-relative
            for (let di = -2; di <= 2 && poly.length; di += 1) {
                for (let dj = -2; dj <= 2; dj += 1) {
                    if (!di && !dj) continue;
                    const o = seedAt(i + di, j + dj);
                    const dx = o[0] - s[0];
                    const dy = o[1] - s[1];
                    const d = Math.hypot(dx, dy);
                    poly = clipHalf(poly, dx / d, dy / d, d / 2 - (mortar + round) / 2);
                }
            }
            if (poly.length < 3) continue;
            const k = Math.floor(tileRnd(seed, 't', wrap(i), wrap(j)) * tones);
            paths += `<path class="t${k}" stroke-width="${round}" stroke-linejoin="round" d="M${poly.map(p => `${f1(p[0] + s[0])} ${f1(p[1] + s[1])}`).join('L')}Z"/>`;
        }
    }
    return `<pattern id="${id}" class="vp-${id}" width="${size}" height="${size}" patternUnits="userSpaceOnUse"><rect class="m" width="${size}" height="${size}"/>${paths}</pattern>`;
}

/** The open ground's dirt: a base speckled with two tones of grit. */
function dirtPattern() {
    const S = 160;
    let dots = '';
    for (let i = 0; i < 120; i += 1) {
        const r = 0.6 + tileRnd('dr', i) * 1.2;
        dots += `<circle class="s${tileRnd('dt', i) < 0.5 ? 0 : 1}" cx="${f1(tileRnd('dx', i) * S)}" cy="${f1(tileRnd('dy', i) * S)}" r="${f1(r)}"/>`;
    }
    return `<pattern id="mz-dirt" class="vp-mz-dirt" width="${S}" height="${S}" patternUnits="userSpaceOnUse"><rect class="m" width="${S}" height="${S}"/>${dots}</pattern>`;
}

let lotTilesCache = '';
const LOT_TILES = () => {
    if (!lotTilesCache) {
        lotTilesCache = voronoiPattern('mz-g-site', { size: 200, cell: 20, seed: 'site', mortar: 1.6, round: 2.4 })
            + voronoiPattern('mz-g-bld', { size: 160, cell: 24, seed: 'bld', mortar: 1.4, round: 2.2 })
            + voronoiPattern('mz-f-warm', { size: 96, cell: 12, seed: 'fwarm', mortar: 0.9, round: 1.4 })
            + voronoiPattern('mz-f-cool', { size: 96, cell: 12, seed: 'fcool', mortar: 0.9, round: 1.4 })
            + voronoiPattern('mz-f-stone', { size: 96, cell: 16, seed: 'fstone', mortar: 1, round: 1.6 })
            + dirtPattern()
            + `<filter id="mz-lotmask" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="7"/></filter><filter id="mz-lotglow" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="11"/></filter>`;
    }
    return lotTilesCache;
};

/**
 * Every lot (and wing) on the chart: ONE group per lot - its plate, the
 * plan's mid/near layers (drawn whole on every surface, the node map's
 * way) and its name.
 */
function lotGroupsSvg(lay, ctx) {
    const { mini, sel, nowItem, flagged, clipR } = ctx;

    /* one plan's furniture, in the owning item's own frame */
    const planParts = item => {
        const { rooms, doors, trails } = item.plan;
        const unit = rooms.length ? rooms[0].w / rooms[0].gw : 1;
        const offX = rooms.length ? rooms[0].x - rooms[0].gx * unit : 0;
        const offY = rooms.length ? rooms[0].y - rooms[0].gy * unit : 0;

        const floors = [];
        const fills = [];
        for (const room of rooms) {
            // a translucent dark floor under the finished one: the picture,
            // or the code-drawn stone (the same language a passed-through
            // room speaks until a response stops there)
            floors.push(`<rect class="mzc-roomfloor" x="${f1(room.x)}" y="${f1(room.y)}" width="${f1(room.w)}" height="${f1(room.h)}"/>`);
            const roomItem = lay.items[room.id] || null;
            const node = roomItem ? roomItem.n : null;
            const img = node && node.stops > 0 ? thumbOf(node) : '';
            const tone = `tone-${room.tone || 'warm'}`;
            if (img) {
                // the picture fills the room's floor edge to edge - the ONE
                // picture path per room (the later diorama wraps the same
                // thumbnail onto the room's walls). Muted at rest, full
                // colour for the story's room and the selected room (the
                // exact tests the room's pin uses - they can never disagree)
                const id = `mz-r${room.id}`;
                const live = nowItem === roomItem || sel === node.id;
                fills.push(`<clipPath id="${id}"><rect x="${f1(room.x)}" y="${f1(room.y)}" width="${f1(room.w)}" height="${f1(room.h)}"/></clipPath><image class="mzc-roomimg${live ? ' is-full' : ''}" data-room="${esc(node.key)}" href="${esc(img)}" x="${f1(room.x)}" y="${f1(room.y)}" width="${f1(room.w)}" height="${f1(room.h)}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${id})" draggable="false"/>`);
            } else {
                // a room with no picture (or only passed through) draws the
                // code-drawn floor in the room's own tone
                fills.push(`<rect class="mzc-roomfloor is-plain ${tone}" x="${f1(room.x)}" y="${f1(room.y)}" width="${f1(room.w)}" height="${f1(room.h)}"/>`);
            }
        }

        /* one wall path over all perimeters - shared walls once - with the
           door gaps cut out (7.5: hairlines at one weight) */
        const segs = new Map();
        for (const room of rooms) {
            for (let i = 0; i < room.gw; i += 1) {
                segs.set(`h,${room.gx + i},${room.gy}`, 1);
                segs.set(`h,${room.gx + i},${room.gy + room.gh}`, 1);
            }
            for (let j = 0; j < room.gh; j += 1) {
                segs.set(`v,${room.gx},${room.gy + j}`, 1);
                segs.set(`v,${room.gx + room.gw},${room.gy + j}`, 1);
            }
        }
        for (const door of doors) {
            for (let i = 0; i < door.g.width; i += 1) {
                segs.delete(door.vertical ? `v,${door.g.at},${door.g.start + i}` : `h,${door.g.start + i},${door.g.at}`);
            }
        }
        let wallD = '';
        segs.forEach((_, key) => {
            const [kind, x, y] = key.split(',');
            const gx = Number(x) * unit + offX;
            const gy = Number(y) * unit + offY;
            wallD += kind === 'h'
                ? `M${f1(gx)} ${f1(gy)}L${f1(gx + unit)} ${f1(gy)}`
                : `M${f1(gx)} ${f1(gy)}L${f1(gx)} ${f1(gy + unit)}`;
        });

        /* doors (lod 2): a quarter-arc swing into the smaller room, a dark
           under-stroke and a light stroke so they read on photos AND floors */
        const swings = [];
        for (const door of doors) {
            const into = rooms.find(room => room.id === door.into) || rooms[0];
            const hx = door.vertical ? door.at : door.start;
            const hy = door.vertical ? door.start : door.at;
            const t = door.vertical ? [0, 1] : [1, 0];
            const n = door.vertical
                ? [into.x + into.w / 2 > door.at ? 1 : -1, 0]
                : [0, into.y + into.h / 2 > door.at ? 1 : -1];
            const len = door.width;
            const ex = hx + t[0] * len;
            const ey = hy + t[1] * len;
            const tx = hx + n[0] * len;
            const ty = hy + n[1] * len;
            const cross = n[0] * t[1] - n[1] * t[0];
            const d = `M${f1(hx)} ${f1(hy)}L${f1(tx)} ${f1(ty)}M${f1(tx)} ${f1(ty)}A${f1(len)} ${f1(len)} 0 0 ${cross > 0 ? 1 : 0} ${f1(ex)} ${f1(ey)}`;
            swings.push(`<path class="mzc-door-under" d="${d}"/><path class="mzc-door-over" d="${d}"/>`);
        }

        const trailSvg = trails.map(([a, b]) => {
            const ax = a.x + a.w / 2;
            const ay = a.y + a.h / 2;
            const bx = b.x + b.w / 2;
            const by = b.y + b.h / 2;
            return `<path class="mzc-plantrail" d="M${f1(ax)} ${f1(ay)}Q${f1((ax + bx) / 2 + 14)} ${f1((ay + by) / 2 - 14)} ${f1(bx)} ${f1(by)}"/>`;
        });

        return {
            floors: `<g class="mzc-planfloors" transform="translate(${f1(item.ax)} ${f1(item.ay)})">${floors.join('')}</g>`,
            fills: `<g class="mzc-planfills" transform="translate(${f1(item.ax)} ${f1(item.ay)})">${fills.join('')}</g>`,
            walls: `<g class="mzc-planwalls" transform="translate(${f1(item.ax)} ${f1(item.ay)})"><path class="mzc-wall" d="${wallD}"/></g>`,
            doors: `<g class="mzc-plandoors" transform="translate(${f1(item.ax)} ${f1(item.ay)})">${swings.join('')}${trailSvg.join('')}</g>`,
        };
    };

    /* the room's label (4.2): a FITTED halo text on the picture or the
       floor - no pill, no spotlight: the current room reads like every
       other room in text, and its picture's full colour marks it. One line
       at 8px, else smaller, else two lines, else an ellipsis (the full name
       lives in the room's title and detail card). */
    const roomLabel = (room, node, picture) => {
        if (!node) return '';
        const hy = room.h / 2;
        const fit = fitLabel(node.name, room.w, room.h);
        const size = fit.size;
        const cls = picture ? ' is-pic' : '';
        // a picture room puts the label at the bottom edge, growing upward
        // for two lines; a bare floor centres it
        const dy = size * 1.15;
        const first = picture
            ? hy - 3 - (fit.lines.length - 1) * dy
            : -(fit.lines.length - 1) * dy / 2 + size * 0.35;
        return `<text class="mzc-roomlabel${cls}" y="${f1(first)}" text-anchor="middle" font-size="${f1(size)}" stroke-width="${f1(size * 0.34)}">${fit.lines.map((line, i) => `<tspan x="0"${i ? ` dy="${f1(dy)}"` : ''}>${esc(line)}</tspan>`).join('')}</text>`;
    };

    /* the room's live furniture (7.5): hit area, now-ring, badges, and the
       small flat dot a passed-through place keeps */
    const roomMark = item => {
        const node = item.n;
        const room = item.room;
        const isNow = nowItem === item;
        const isSel = sel === node.id;
        const stopped = node.stops > 0;
        const img = stopped ? thumbOf(node) : '';
        const flag = flagged.has(node.id);
        const age = atlas.observations.length ? (atlas.observations.length - 1 - node.lastSeen) / atlas.observations.length : 0;
        const half = { x: room.w / 2, y: room.h / 2 };
        return `<g class="mzc-pin is-room lv${Math.min(node.level ?? 3, 3)}${!stopped ? ' is-passed' : ''}${isNow ? ' is-now' : ''}${isSel ? ' is-sel' : ''}${flag ? ' is-flag' : ''}" data-node="${esc(node.key)}" transform="translate(${f1(item.ax)} ${f1(item.ay)})" style="--age:${f1(Math.max(0, Math.min(1, age)))}" tabindex="${mini ? -1 : 0}" role="button" aria-label="${esc(node.name)}">
        <rect class="mzc-roomhit" x="${f1(-half.x)}" y="${f1(-half.y)}" width="${f1(room.w)}" height="${f1(room.h)}" fill="transparent"/>
        ${isNow ? `<rect class="mzc-roomnow" x="${f1(-half.x + 2)}" y="${f1(-half.y + 2)}" width="${f1(room.w - 4)}" height="${f1(room.h - 4)}"/>` : ''}
        ${isNow && !img ? `<circle class="mzc-ping" r="14"/><circle class="mzc-ping p2" r="14"/>` : ''}
        ${!stopped ? `<circle class="mzc-roomdot" r="10"/>` : ''}
        ${flag && !mini ? `<g class="mzc-flagdot" transform="translate(${f1(-half.x + 10)} ${f1(-half.y + 10)})"><circle r="6.5"/><text y="3.2" text-anchor="middle">!</text></g>` : ''}
        ${!mini || isNow ? roomLabel(room, node, !!img) : ''}
        <title>${esc(node.name)}</title></g>`;
    };

    /* one plate's wrap: the cobble ground feathered at its own outline, a
       warm glow behind, the fine dotted edge on the same path (7.2). Self-
       positioned in world coordinates - every piece of a lot's group is.
       An inner plate gets a light wash and a firmer edge so buildings read
       on the grounds. */
    const plateWrapSvg = (plate, isInner) => {
        const outline = plate.outline;
        const box = outline.box;
        const maskId = `mz-lotmask-${plate.n.id}`;
        return `<g transform="translate(${f1(plate.ax)} ${f1(plate.ay)})"><defs><mask id="${maskId}" maskUnits="userSpaceOnUse" x="${f1(box.x - 40)}" y="${f1(box.y - 40)}" width="${f1(box.w + 80)}" height="${f1(box.h + 80)}"><path d="${outline.d}" fill="#fff" filter="url(#mz-lotmask)"/></mask></defs>
        <g class="mzc-lot-platewrap${isInner ? ' is-inner' : ''}"><path class="mzc-lot-glow" d="${outline.d}" filter="url(#mz-lotglow)"/><path class="mzc-lot-plate" d="${outline.d}" fill="url(#${isInner ? 'mz-g-bld' : 'mz-g-site'})" mask="url(#${maskId})"/><path class="mzc-lot-edge" d="${outline.d}"/></g></g>`;
    };

    /* the lot-name placer (4.3): one small deterministic pass over the
       world's obstacles - every room, every pin and its label - and the
       names already placed (site first, then inner), so no lot name ever
       lands on a room, a pin or another name. */
    const nameObstacles = [];
    for (const item of lay.order) {
        if (item.lot || item.wing) continue;
        if (item.room) {
            nameObstacles.push({ x: item.ax - item.room.w / 2, y: item.ay - item.room.h / 2, w: item.room.w, h: item.room.h });
        } else {
            const r = Math.max(item.r || 0, PIN_R);
            nameObstacles.push({ x: item.ax - r, y: item.ay - r, w: 2 * r, h: 2 * r });
            nameObstacles.push({ x: item.ax - 32, y: item.ay + r + 1, w: 64, h: 13 });
        }
    }
    const nameSpots = new Map();
    const namePlates = [];
    const collectNamePlates = (plate, isInner) => {
        namePlates.push({ plate, isInner });
        for (const kid of plate.kids || []) if (kid.wing) collectNamePlates(kid, true);
    };
    for (const item of lay.order) if (item.lot) collectNamePlates(item, false);
    for (const wantInner of [false, true]) {
        for (const { plate, isInner } of namePlates) {
            if (isInner !== wantInner) continue;
            const block = plate.block;
            const size = isInner ? 8.2 : 12.5;
            const spot = placeLotName({
                name: isInner ? plate.n.name.toUpperCase() : plate.n.name,
                size,
                ls: size * (isInner ? 0.16 : 0.05),
                cx: plate.ax + block.x0 + (block.x1 - block.x0) / 2,
                block: { x0: plate.ax + block.x0, y0: plate.ay + block.y0, x1: plate.ax + block.x1, y1: plate.ay + block.y1 },
                inner: isInner,
            }, nameObstacles);
            nameObstacles.push(spot);
            nameSpots.set(plate.n.id, { ...spot, isInner, name: plate.n.name });
        }
    }

    /* a plate's name (4.1): the site as the chain writes it, the inner plate
       small-caps in the accent - world-scaled, placed by the placer above */
    const plateNameSvg = plate => {
        const spot = nameSpots.get(plate.n.id);
        if (!spot) return '';
        return `<text class="mzc-lot-name ${spot.isInner ? 'is-inner' : 'is-site'}" x="${f1(spot.x + spot.w / 2)}" y="${f1(spot.baseline)}" text-anchor="middle">${esc(spot.isInner ? spot.name.toUpperCase() : spot.name)}</text>`;
    };

    /* Inner head locations (cities/areas with no scenes of their own) name
       themselves ON their blob's top line in renderChart's names block - a
       natural, collision-free anchor (the blob line is empty space). They
       are NOT run through the lot-name placer here. */

    const groups = [];
    for (const item of lay.order) {
        if (!item.lot) continue;

        // the plate and its fine dotted outline: shared by every level -
        // the content-hugging abstract shape (7.2), cobble ground feathered
        // at the edge, a warm glow behind
        const plateSvg = plateWrapSvg(item, false);

        const mid = [];
        const near = [];
        const names = [];

        // every plate of the lot - itself and its inner plates, recursively
        // (a palace's wings, a house's rooms-within-rooms, a galaxy's systems)
        const collectPlates = (plate, isTop) => {
            const planItems = [];
            const roomItems = [];
            const attachItems = [];
            let hubItem = null;
            (plate.kids || []).forEach(kid => {
                if (kid.wing) {
                    collectPlates(kid, false);
                    return;
                }
                if (kid.room) roomItems.push(kid);
                else if (kid.attach) attachItems.push(kid);
                else if (kid.hub) hubItem = kid;
            });
            if (plate.plan) planItems.push(plate);
            // an inner plate carries its own shape and name (the top lot's
            // wrap rides every lod, and its name has the far copy)
            if (!isTop && plate.outline) {
                mid.push(plateWrapSvg(plate, true));
                names.push(plateNameSvg(plate));
            }

            planItems.forEach(planItem => {
                const parts = planParts(planItem);
                mid.push(parts.floors, parts.walls);
                near.push(parts.fills, parts.doors);
            });
            for (const sub of attachItems) {
                // the sub-lot: a dotted shape hugging its own node and its
                // children's nodes - both draw, every story place shows -
                // and every node keeps today's pin logic
                const hug = sub.hug || { x: 0, y: 0, r: sub.drawR || Math.max(sub.r + 10, 22) };
                mid.push(`<path class="mzc-attach" d="${blob(sub.ax + hug.x, sub.ay + hug.y, hug.r, hashFold(`${plate.n.id}${sub.n.name}`), 0.1)}"/>`);
                const node = sub.n;
                const stopped = node.stops > 0;
                const img = stopped ? thumbOf(node) : '';
                const pr = stopped ? PIN_R : 10;
                const clip = `mzc-c${pr}`;
                if (img) clipR.add(pr);
                const kids = (sub.kids || []).length;
                const isNow = nowItem === sub || !!(nowItem && nowItem.hub && nowItem.n.id === node.id);
                mid.push(`<g class="mzc-pin is-attach lv${Math.min(node.level ?? 3, 3)}${stopped ? '' : ' is-passed'}${sel === node.id ? ' is-sel' : ''}" data-node="${esc(node.key)}" transform="translate(${f1(sub.ax)} ${f1(sub.ay)})" tabindex="${mini ? -1 : 0}" role="button" aria-label="${esc(node.name)}">
                    ${isNow ? `<circle class="mzc-ping" r="${f1(pr + 4)}"/><circle class="mzc-ping p2" r="${f1(pr + 4)}"/>` : ''}
                    <circle class="mzc-pin-disc" r="${f1(pr)}"/>
                    ${stopped ? icon('map', 0, 0, pr * 0.9) : ''}
                    ${img ? `<image href="${esc(img)}" x="${f1(-pr)}" y="${f1(-pr)}" width="${f1(pr * 2)}" height="${f1(pr * 2)}" clip-path="url(#${clip})" preserveAspectRatio="xMidYMid slice" draggable="false"/>` : ''}
                    <circle class="mzc-pin-ring" r="${f1(pr)}"/>
                    ${!mini || isNow ? labelSvg(node.name, kids ? -(pr + 10) : pr + 14, 15) : ''}
                    <title>${esc(node.name)}</title></g>`);
            }
            // walks between separate structures stay honest dotted links
            for (const [a, b] of plate.links || []) {
                if (!a || !b) continue;
                near.push(`<path class="mzc-plantrail" d="M${f1(a.ax)} ${f1(a.ay)}Q${f1((a.ax + b.ax) / 2 + 14)} ${f1((a.ay + b.ay) / 2 - 14)} ${f1(b.ax)} ${f1(b.ay)}"/>`);
            }
            roomItems.forEach(room => near.push(roomMark(room)));
            if (hubItem) {
                const node = hubItem.n;
                const img = thumbOf(node);
                const clip = `mzc-c${hubItem.r}`;
                if (img) clipR.add(hubItem.r);
                near.push(`<g class="mzc-pin is-hubpin" data-node="${esc(node.key)}" transform="translate(${f1(hubItem.ax)} ${f1(hubItem.ay)})" tabindex="${mini ? -1 : 0}" role="button" aria-label="${esc(node.name)}">
                    <circle class="mzc-pin-disc" r="${f1(hubItem.r)}"/>
                    ${icon('map', 0, 0, hubItem.r * 0.9)}
                    ${img ? `<image href="${esc(img)}" x="${f1(-hubItem.r)}" y="${f1(-hubItem.r)}" width="${f1(hubItem.r * 2)}" height="${f1(hubItem.r * 2)}" clip-path="url(#${clip})" preserveAspectRatio="xMidYMid slice" draggable="false"/>` : ''}
                    <circle class="mzc-pin-ring" r="${f1(hubItem.r)}"/>
                    <title>${esc(node.name)}</title></g>`);
            }
        };
        collectPlates(item, true);

        // every piece above self-positions in world coordinates - the group
        // carries no translate of its own (one frame, no doubling). The plan
        // draws whole at every zoom and on every surface: it just gets
        // smaller, like a node map's pins.
        groups.push(`<g class="mzc-lot${sel === item.n.id ? ' is-sel' : ''}" data-node="${esc(item.n.key)}">${plateSvg}<g class="mzc-lot-mid">${mid.join('')}</g><g class="mzc-lot-near">${near.join('')}</g>${names.join('')}${plateNameSvg(item)}</g>`);
    }
    return groups.length ? `<g class="mzc-plans"><defs>${LOT_GLYPHS}</defs>${groups.join('')}</g>` : '';
}
/* LAB-FLOORPLAN: end lab seam */

/* ---------- the chart renderer (SVG string, no DOM) ---------- */

function randomFrom(seed) {
    let s = seed >>> 0 || 1;
    return () => {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        return s / 4294967296;
    };
}

/** A soft land outline: 18 name-seeded points, smoothed closed. */
/* The blob's outline points: a wobbled ring, vertically squashed to 0.9,
   fully determined by its seed. The path and a label's anchor both read
   these, so a name can sit on the exact pixel the outline draws - the real
   top is lower than the bounding circle (the 0.9 squash), so anchoring to
   it is what keeps a nested head's name off the blob above it. */
function blobPoints(cx, cy, r, seed, amp) {
    const rand = randomFrom(seed);
    const phase = [rand() * 6, rand() * 6, rand() * 6];
    const count = 18;
    const pts = [];
    for (let i = 0; i < count; i += 1) {
        const t = i / count * 6.2832;
        const k = 1 + amp * (Math.sin(2 * t + phase[0]) * 0.42 + Math.sin(3 * t + phase[1]) * 0.26 + Math.sin(5 * t + phase[2]) * 0.16 + Math.sin(7 * t + phase[0] + phase[1]) * 0.10 + Math.sin(11 * t + phase[2] - phase[0]) * 0.06);
        pts.push([cx + Math.cos(t) * r * k, cy + Math.sin(t) * r * k * 0.9]);
    }
    return pts;
}

/** The topmost pixel of a blob's outline - where a head's name is anchored. */
function blobTop(cx, cy, r, seed, amp) {
    const pts = blobPoints(cx, cy, r, seed, amp);
    let top = pts[0];
    for (const p of pts) if (p[1] < top[1]) top = p;
    return { x: top[0], y: top[1] };
}

function blob(cx, cy, r, seed, amp) {
    const pts = blobPoints(cx, cy, r, seed, amp);
    const count = pts.length;
    let d = `M${f1(pts[0][0])} ${f1(pts[0][1])}`;
    for (let i = 0; i < count; i += 1) {
        const p0 = pts[(i - 1 + count) % count];
        const p1 = pts[i];
        const p2 = pts[(i + 1) % count];
        const p3 = pts[(i + 2) % count];
        d += `C${f1(p1[0] + (p2[0] - p0[0]) / 6)} ${f1(p1[1] + (p2[1] - p0[1]) / 6)} ${f1(p2[0] - (p3[0] - p1[0]) / 6)} ${f1(p2[1] - (p3[1] - p1[1]) / 6)} ${f1(p2[0])} ${f1(p2[1])}`;
    }
    return `${d}Z`;
}

const icon = (name, x, y, size) => `<use href="#mz-i-${name}" x="${f1(x - size / 2)}" y="${f1(y - size / 2)}" width="${size}" height="${size}"/>`;

function descend(node) {
    const out = [];
    const walk = parent => parent.children.forEach(id => {
        out.push(atlas.nodes[id]);
        walk(atlas.nodes[id]);
    });
    walk(node);
    return out;
}

function renderChart(mode) {
    const t0 = perfNow();
    const mini = mode === 'mini';
    const deck = mode === 'deck';
    const lay = deck ? (deckLayout || layout) : layout;
    const nodes = atlas.nodes;
    const selNode = selectedKey ? findByKey(selectedKey) : null;
    const sel = selNode ? selNode.id : null;

    /* which pins carry a flag of their own (or below them) */
    const flagged = new Set();
    const sameFlags = flagsShown ? atlas.flags.same.filter(([a, b]) => lay.items[a] || lay.items[b]) : [];
    if (flagsShown) {
        sameFlags.forEach(([a, b]) => {
            flagged.add(a);
            flagged.add(b);
        });
        Object.values(nodes).forEach(node => {
            if (node.resolved) return;
            if (atlas.flags.ambiguous.includes(node.fold) || atlas.flags.mobilePending.includes(node.fold)) flagged.add(node.id);
        });
    }

    const nowItem = derived.nowId ? lay.anchor(derived.nowId) : null;

    /* The ship the story is aboard, if any: the "now" ring follows it. */
    let nowAboard = derived.nowId ? nodes[derived.nowId] : null;
    while (nowAboard && nowAboard.kind !== 'mobile') nowAboard = nowAboard.parentId ? nodes[nowAboard.parentId] : null;

    /* The ships' trails: where each vehicle sits in the blob hierarchy on
       its way through - one point per crossed level, placed inside that
       level's blob and outside the deeper ones (the open area the ship
       sails). The journey legs route through these points, so the trail
       climbs out of inner blobs and into new ones as the story moves. */
    const clipR = new Set();
    const wayPoints = new Map();
    const markers = ALIGN_DEBUG ? [] : null;
    const ships = [];
    const marks = [];
    const shipDrawn = new Set();

    /* The land's voice: a land node (pin or hub) draws where a scene tag
       stood. A place the story only ever crossed in a vehicle has no land
       node - the vehicle marks carry those spots on the trail - and the
       marks name the place wherever no land node already does. */
    const stood = stoodPlaces(atlas);
    const drawsLand = item => (item.hub
        ? stood.has(item.n.id)
        : stood.has(item.n.id) || descend(item.n).some(child => stood.has(child.id)));
    const landItems = lay.order.filter(item => item.pin && drawsLand(item));
    const landNamed = new Set(landItems.map(item => item.n.id));

    if (!deck) {
        /* Pass one: settle every vehicle's crossed positions ONCE - the
           trail, the stop marks and the ship icons must all read the same
           points or the lines leave from spots where nothing is drawn.
           First writer wins; a place's own pin or hub wins outright. */
        for (const node of Object.values(nodes)) {
            if (node.kind !== 'mobile') continue;
            const seq = [];
            for (const stop of node.trajectory || []) {
                if (stop.positionId && seq[seq.length - 1] !== stop.positionId) seq.push(stop.positionId);
            }
            seq.forEach((id, i) => {
                if (wayPoints.has(id)) return;
                const home = lay.items[`hub:${id}`] || lay.items[id];
                if (!home) return;
                if (home.pin) {
                    wayPoints.set(id, { n: nodes[id], ax: home.ax, ay: home.ay, r: 12, pin: true });
                    return;
                }
                const item = home;
                const prevItem = i > 0 ? lay.items[seq[i - 1]] : null;
                const nextItem = i < seq.length - 1 ? lay.items[seq[i + 1]] : null;
                let dx = 1;
                let dy = 0;
                if (nextItem && prevItem) { dx = nextItem.ax - prevItem.ax; dy = nextItem.ay - prevItem.ay; }
                else if (nextItem) { dx = nextItem.ax - item.ax; dy = nextItem.ay - item.ay; }
                else if (prevItem) { dx = item.ax - prevItem.ax; dy = item.ay - prevItem.ay; }
                const len = Math.hypot(dx, dy) || 1;
                dx /= len;
                dy /= len;
                let p = null;
                for (let t = item.r * 0.72; t >= 0; t -= 6) {
                    const x = item.ax + dx * t;
                    const y = item.ay + dy * t;
                    if ((item.kids || []).every(k => Math.hypot(x - k.ax, y - k.ay) > k.r + 8)) {
                        p = { ax: x, ay: y };
                        break;
                    }
                }
                wayPoints.set(id, { n: nodes[id], ...(p || { ax: item.ax + dx * item.r * 0.5, ay: item.ay + dy * item.r * 0.5 }), r: 12, pin: true });
            });
        }

        /* Pass two: the icons and the stop marks, drawn from the settled map.
           Where a land node or another mark already stands, a mark steps
           aside - the invisible ones never block the trail. */
        const taken = landItems.map(item => [item.ax, item.ay]);
        for (const node of Object.values(nodes)) {
            if (node.kind !== 'mobile') continue;

            /* the icon: at the trail's head while moving, beside its berth
               when parked - and nowhere at all for a vehicle the story only
               ever names on the road (the stub glyph carries those). Rich
               when the vehicle has rooms aboard (its picture, the room
               count, look inside), a plain glyph disc when it has not. */
            const stops = node.trajectory || [];
            const lastStop = stops[stops.length - 1];
            // The ship sits where its journey ended: the trail's head while
            // under way, the berth its arrival leg closed on when parked -
            // the icon follows the trail to the last scene tag.
            const endLeg = [...derived.legs].reverse().find(leg => leg.vehicle === node.id);
            const endId = endLeg ? endLeg.dir[1] : (lastStop ? lastStop.positionId : null);
            const head = endId ? (wayPoints.get(endId) || lay.items[endId] || null) : null;
            if (!head) continue;
            shipDrawn.add(node.id);
            const aboard = !!(lastStop && lastStop.moving && endId === lastStop.positionId);
            const x = head.ax + (aboard ? 0 : 22);
            const y = head.ay + (aboard ? 0 : -22);
            const r = 15;
            const kids = node.children.filter(id => nodes[id].kind !== 'mobile' && nodes[id].kind !== 'transient').length;
            const isNow = !!nowAboard && nowAboard.id === node.id;
            const glyph = `m-${travelMode(node.medium).glyph}`;
            const spot = nodes[endId] || null;
            /* the map names no vehicles: the icon carries the PLACE it sits
               at (a scene in a car at Residential Street) - and only where
               no land node already names the spot */
            const label = !mini && spot && !landNamed.has(endId) ? labelSvg(spot.name, r + 14, 16) : '';
            if (markers) markers.push([x, y]);
            taken.push([x, y]);
            ships.push(`<g class="mzc-ship is-plain${isNow ? ' is-now' : ''}${sel === node.id ? ' is-sel' : ''}" data-node="${esc(node.key)}" transform="translate(${f1(x)} ${f1(y)})" tabindex="${mini ? -1 : 0}" role="button" aria-label="${esc(node.name)} at ${esc(spot ? spot.name : '')}">
            ${isNow ? `<circle class="mzc-ping" r="${r + 5}"/><circle class="mzc-ping p2" r="${r + 5}"/>` : ''}
            <circle class="mzc-pin-disc" r="${r}"/>
            ${icon(glyph, 0, 0, r * 1.15)}
            <circle class="mzc-pin-ring" r="${r}"/>
            ${kids && !mini ? `<g class="mzc-count mzc-innercount" data-mz-deckenter transform="translate(${f1(r * 0.82)} ${f1(r * 0.82)})"><circle r="7.5"/><text y="3" text-anchor="middle">${kids}</text></g>` : ''}
            ${label}
            <title>${esc(node.name)}${spot ? ` \u00b7 ${esc(spot.name)}` : ''}</title></g>`);

            /* Every scene tag on the road leaves its mark on the trail: the
               response's last tag is where the vehicle WAS (a full vehicle
               mark - the live one's little sibling), the tags it passed
               through before that are small spots, the road's twin of the
               land's empty nodes. Any of them opens the vehicle and its
               turns. History never shouts. */
            if (!mini) {
                const role = new Map();
                for (const stop of stops) {
                    if (!stop.positionId || !stop.moving) continue;
                    const entry = atlas.observations[stop.obs];
                    const rank = entry && entry.last ? 2 : 1;
                    if ((role.get(stop.positionId) || 0) < rank) role.set(stop.positionId, rank);
                }
                let spotIndex = 0;
                for (const [id, rank] of role) {
                    if (id === endId) continue;
                    const placeNode = nodes[id];
                    const p = wayPoints.get(id) || lay.anchor(id);
                    if (!p || !placeNode) continue;
                    const mr = rank === 2 ? 12 : 7;
                    /* a mark stands on the trail; it steps aside only around
                       a real land node or another mark - never stacked */
                    let mx = p.ax;
                    let my = p.ay;
                    if (taken.some(([tx, ty]) => Math.hypot(tx - mx, ty - my) < 26)) {
                        for (const [ox, oy] of [[22, -16], [-22, -16], [22, 16], [-22, 16], [0, -30]]) {
                            if (!taken.some(([tx, ty]) => Math.hypot(tx - (p.ax + ox), ty - (p.ay + oy)) < 26)) {
                                mx = p.ax + ox;
                                my = p.ay + oy;
                                break;
                            }
                        }
                    }
                    taken.push([mx, my]);
                    if (markers) markers.push([mx, my]);
                    /* the interior count only rides the full marks - a spot
                       is just a spot - and opens the vehicle's inner map */
                    const inner = rank === 2
                        ? node.children.filter(kid => nodes[kid].kind !== 'mobile' && nodes[kid].kind !== 'transient').length
                        : 0;
                    const name = landNamed.has(id)
                        ? ''
                        : (rank === 2 ? labelSvg(placeNode.name, mr + 11, 14) : spotLabel(placeNode.name, spotIndex % 2 === 1));
                    if (rank === 1) spotIndex += 1;
                    marks.push(`<g class="mzc-stopmark${rank === 2 ? '' : ' is-spot'}${sel === node.id ? ' is-sel' : ''}" data-node="${esc(node.key)}" transform="translate(${f1(mx)} ${f1(my)})" tabindex="0" role="button" aria-label="${esc(node.name)} at ${esc(placeNode.name)}">
                    <circle class="mzc-pin-disc" r="${mr}"/>
                    ${icon(glyph, 0, 0, mr * 1.15)}
                    <circle class="mzc-pin-ring" r="${mr}"/>
                    ${inner ? `<g class="mzc-count mzc-innercount" data-mz-deckenter transform="translate(${f1(mr * 0.82)} ${f1(mr * 0.82)})"><circle r="6.5"/><text y="2.6" text-anchor="middle" font-size="8.5">${inner}</text></g>` : ''}
                    ${name}
                    <title>${esc(node.name)} \u00b7 ${esc(placeNode.name)}${rank === 2 ? '' : ' \u00b7 passed through'}</title></g>`);
                }
            }
        }
    }
    const pointFor = id => wayPoints.get(id) || lay.anchor(id);

    const parts = [];

    /* ground and the contour rings that make land look like land */
    const rec = terrainStore() || {};
    const rootFoldOf = id => {
        let node = nodes[id];
        while (node && node.parentId) node = nodes[node.parentId];
        return node ? node.fold : '';
    };
    const containers = lay.order.filter(item => !item.pin);
    // LAB-FLOORPLAN: an open outdoor container (no indoor place below) keeps
    // its blob on dirt, never town ground
    const hasIndoorBelow = node => !!lotClasses && (node.children || []).some(id => {
        const kid = nodes[id];
        return kid && (lotClasses.get(id) === 'indoor' || hasIndoorBelow(kid));
    });
    const rings = [];
    containers.filter(item => item.n.level === 0).forEach(item => {
        for (let k = 3; k >= 1; k -= 1) {
            rings.push(`<path class="mzc-ring r${k}" style="--mzc-tint:${inkTint(rec, item.n.fold)}" d="${blob(item.ax, item.ay, item.r + k * 15, hashFold(item.n.fold) + k, 0.11)}"/>`);
        }
    });
    parts.push(`<g class="mzc-rings">${rings.join('')}</g>`);

    /* territories: region, city, plot - biggest first so smaller sit on top */
    const terr = [];
    const align = [];
    containers.slice().sort((a, b) => b.r - a.r).forEach(item => {
        const level = item.n.level;
        const cls = item.n.kind === 'mobile' ? 'mobile' : level === 0 ? 'region' : level === 1 ? 'city' : 'plot';
        const amp = level === 0 ? 0.32 : level === 1 ? 0.26 : 0.21;
        const d = blob(item.ax, item.ay, item.r, hashFold(item.n.fold), amp);
        // LAB-FLOORPLAN: a lot's plate IS its territory (and an inner
        // plate's or a sub-lot's shape is its own) - the old blob is not
        // drawn for any of them - and an open outdoor container keeps its
        // blob on dirt instead of town ground.
        if (item.lot || item.wing || item.attach) return;
        const dirt = lotInfo && (Number.isFinite(item.n.level) ? item.n.level : 3) >= 2 && !hasIndoorBelow(item.n);
        terr.push(`<path class="mzc-terr mzc-${cls}${dirt ? ' is-dirt' : ''}${sel === item.n.id ? ' is-sel' : ''}" data-node="${esc(item.n.key)}" style="--mzc-tint:${inkTint(rec, rootFoldOf(item.n.id))}" d="${d}"/>`);
        if (ALIGN_DEBUG) align.push(`<path d="${d}"/>`);
    });
    parts.push(`<g class="mzc-lands">${terr.join('')}</g>`);

    /* Names. The outermost land (the world/continent - USA, a future Japan)
       names itself BIG and FADED on the sea OUTSIDE its blob, like a real
       map's continent name (never hidden behind the land). A city/area head
       names itself on the top pixel of its own blob outline - the blob is a
       wobbled, 0.9-squashed ellipse, so its real top sits lower than the
       bounding circle and a nested head's name stays off the blob above it.
       Theme colour is for a PURE CONTAINER (no messages, not a lot, not inside
       one). In Node mode lot/scene places keep the inner head style (same
       class as a pure container) but their original case; Floorplan is
       unchanged (lots/rooms return early and name themselves on their plan). */
    const names = [];
    const lotSet = labelLots ? labelLots.ids : null;
    const isLotNode = node => !!lotSet && lotSet.has(node.id);
    const inLotNode = node => {
        for (let up = node.parentId ? nodes[node.parentId] : null; up; up = up.parentId ? nodes[up.parentId] : null) {
            if (lotSet && lotSet.has(up.id)) return true;
        }
        return false;
    };
    containers.forEach(item => {
        // LAB-FLOORPLAN: a lot, an inner plate or a room names itself where
        // its plan draws; an attachment names itself on its pin (the lab seam)
        if (item.lot || item.wing || item.attach || item.room) return;
        const node = item.n;
        const text = node.name.toUpperCase();
        const level = Number.isFinite(node.level) ? node.level : 3;
        if (level === 0) {
            // a continent / master head: big + faded, out on the sea (not over the land)
            const ra = item.r + 26;
            const arc = `mzc-arc-${item.n.id}`;
            names.push(`<path id="${arc}" d="M${f1(item.ax - ra)} ${f1(item.ay + 6)} A${f1(ra)} ${f1(ra)} 0 0 1 ${f1(item.ax + ra)} ${f1(item.ay + 6)}" fill="none"/><text class="mzc-name mzc-name-region"><textPath href="#${arc}" startOffset="50%" text-anchor="middle">${esc(text)}</textPath></text>`);
            return;
        }
        // Node-mode names use the SAME two styles as a Floorplan plate: a
        // site lot is is-site (white/bigger, original case); an inner plate /
        // wing inside a lot, and a pure container, are is-inner (theme colour,
        // small caps). Floorplan lots/wings/rooms returned early above, so
        // this only shapes Node - and both modes now read alike.
        const pure = !node.stops && !isLotNode(node) && !inLotNode(node);
        const wing = !isLotNode(node) && inLotNode(node);
        const inner = pure || wing;
        const size = inner ? 8.2 : 12.5;
        const amp = level === 1 ? 0.26 : 0.21;
        const top = blobTop(item.ax, item.ay, item.r, hashFold(node.fold), amp);
        const label = inner ? text : node.name;
        names.push(`<text class="mzc-lot-name ${inner ? 'is-inner' : 'is-site'}" x="${f1(top.x)}" y="${f1(top.y + size * 0.3)}" text-anchor="middle">${esc(label)}</text>`);
    });
    parts.push(`<g class="mzc-names">${names.join('')}</g>`);

    // LAB-FLOORPLAN: the lots - plates, glyph marks and plans, over the
    // territory and under the journeys (7.1-7.5). The minimap draws the
    // far layer only (a plan is not readable at that size).
    const lotsSvg = lotGroupsSvg(lay, { mini, sel, nowItem, flagged, clipR });
    if (lotsSvg) parts.push(lotsSvg);

    /* journeys: dotted legs, thicker the more travelled, the latest flowing.
       The walks are shared with the terrain's roads and fog corridors - one
       journey, one line everywhere it appears on the map. */
    const legSvg = [];
    const recent = derived.legs.slice().sort((a, b) => b.order - a.order);
    const lastKey = recent[0] && recent[0].key;
    const shown = new Set(mini ? recent.slice(0, 4).map(leg => leg.key) : derived.legs.map(leg => leg.key));
    const walks = trailWalks(derived.legs, pointFor);
    if (!deck) chartWalks = { sig: `${lastSignature}|${layoutDepth}`, walks };
    walks.forEach(({ leg, d }) => {
        if (deck || !trails || !shown.has(leg.key)) return;
        const width = Math.min(2.2, 1.2 + leg.count * 0.25);
        const isLast = leg.key === lastKey;
        const ride = !!(leg.vehicle || leg.mode);

        legSvg.push(`<path class="mzc-leg${ride ? '' : ' is-land'}${isLast ? ' is-last' : ''}${sel && (leg.a === sel || leg.b === sel) ? ' is-sel' : ''}" d="${d}" style="stroke-width:${f1(width)}px"/>`);
    });
    parts.push(`<g class="mzc-legs">${legSvg.join('')}</g>`);

    /* possible duplicates: a dotted tie, display only */
    if (flagsShown && !mini && !deck) {
        const ties = sameFlags.map(([a, b]) => {
            const p = lay.anchor(a);
            const q = lay.anchor(b);
            if (!p || !q || p === q) return '';
            return `<g class="mzc-same"><path d="M${f1(p.ax)} ${f1(p.ay)}L${f1(q.ax)} ${f1(q.ay)}"/><g transform="translate(${f1((p.ax + q.ax) / 2)} ${f1((p.ay + q.ay) / 2)})"><circle r="7"/><text y="3.2" text-anchor="middle">?</text></g></g>`;
        });
        parts.push(`<g class="mzc-ties">${ties.join('')}</g>`);
    }

    /* pins: each place is a small picture on the chart - and only the places
       a scene tag stood at: the road crossed spots carry no land node */
    const pins = [];
    const recentIds = new Set();
    recent.slice(0, 3).forEach(leg => {
        recentIds.add(leg.dir[0]);
        recentIds.add(leg.dir[1]);
    });

    landItems.forEach(item => {
        // LAB-FLOORPLAN: rooms and hubs draw inside their lot's layers, and
        // a sub-lot draws its own node on its shape - their children draw
        // as ordinary pins (every story place shows).
        if (item.room || item.attach
            || (item.hub && lay.items[item.n.id]
                && (lay.items[item.n.id].lot || lay.items[item.n.id].wing || lay.items[item.n.id].attach))) return;
        const node = item.n;
        const isNow = nowItem === item;
        const isSel = sel === node.id;
        /* A stop draws as a picture pin - the places narration ended at. A
           place only passed through (no response ever stopped there) is a
           smaller flat dot, and promotes on its own the moment a response
           does stop there. */
        const stopped = node.stops > 0 || descend(node).some(child => child.stops > 0);
        const r = !stopped ? 10 : node.level >= 2 || (node.level === 1 && node.kind === 'spot') ? PIN_R : PIN_R + 2;
        const total = atlas.observations.length;
        const age = total ? (total - 1 - node.lastSeen) / total : 0;
        const img = stopped ? thumbOf(node) : '';
        const clip = `mzc-c${r}`;
        if (img) clipR.add(r);

        const flag = flagged.has(node.id) || (node.children.length && descend(node).some(child => flagged.has(child.id)));
        const parked = Object.values(nodes).find(vehicle => vehicle.kind === 'mobile'
            && !shipDrawn.has(vehicle.id)
            && vehicle.trajectory.length
            && lay.anchor(vehicle.trajectory[vehicle.trajectory.length - 1].positionId || '') === item);
        const label = mini ? (isNow || recentIds.has(node.id)) : true;
        const hiddenKids = node.children.filter(id => nodes[id].kind !== 'mobile' && nodes[id].kind !== 'transient').length;

        if (markers) markers.push([item.ax, item.ay]);
        pins.push(`<g class="mzc-pin lv${Math.min(node.level ?? 3, 3)}${!stopped ? ' is-passed' : ''}${isNow ? ' is-now' : ''}${isSel ? ' is-sel' : ''}${flag ? ' is-flag' : ''}${mini && !label ? ' is-quiet' : ''}" data-node="${esc(node.key)}" transform="translate(${f1(item.ax)} ${f1(item.ay)})" style="--age:${f1(Math.max(0, Math.min(1, age)))}" tabindex="${mini ? -1 : 0}" role="button" aria-label="${esc(node.name)}">
        ${isNow ? `<circle class="mzc-ping" r="${r + 4}"/><circle class="mzc-ping p2" r="${r + 4}"/>` : ''}
        <circle class="mzc-pin-disc" r="${r}"/>
        ${stopped ? icon('map', 0, 0, r * 0.9) : ''}
        ${img ? `<image href="${esc(img)}" x="${-r}" y="${-r}" width="${2 * r}" height="${2 * r}" clip-path="url(#${clip})" preserveAspectRatio="xMidYMid slice" draggable="false"/>` : ''}
        <circle class="mzc-pin-ring" r="${r}"/>
        ${hiddenKids && !mini ? `<g class="mzc-count" transform="translate(${f1(r * 0.78)} ${f1(r * 0.78)})"><circle r="7.5"/><text y="3" text-anchor="middle">${hiddenKids}</text></g>` : ''}
        ${flag && !mini ? `<g class="mzc-flagdot" transform="translate(${f1(-r * 0.78)} ${f1(-r * 0.78)})"><circle r="6.5"/><text y="3.2" text-anchor="middle">!</text></g>` : ''}
        ${parked && !mini ? `<g class="mzc-parked" transform="translate(${f1(r * 0.8)} ${f1(-r * 0.8)})"><circle r="8"/>${icon(`m-${travelMode(parked.medium).glyph}`, 0, 0, 10)}</g>` : ''}
        ${label && !item.hub ? labelSvg(node.name, r + 14, mini ? 16 : 18) : ''}
        <title>${esc(node.name)}</title></g>`);
    });
    parts.push(`<g class="mzc-pins">${pins.join('')}</g>`);
    if (marks.length && trails) parts.push(`<g class="mzc-stopmarks">${marks.join('')}</g>`);
    if (ships.length) parts.push(`<g class="mzc-ships">${ships.join('')}</g>`);

    /* an unfinished journey: the story is still on the road */
    if (!deck && derived.inTransit && derived.fromId) {
        const from = pointFor(derived.fromId);
        if (from) {
            const angle = Math.atan2(from.ay - (layout.bounds.y0 + layout.bounds.y1) / 2, from.ax - (layout.bounds.x0 + layout.bounds.x1) / 2);
            const length = 70;
            const ex = from.ax + Math.cos(angle) * length;
            const ey = from.ay + Math.sin(angle) * length;
            const mode = derived.transitMode || travelMode('');
            // the ship's icon marks the head; the stub's glyph is only for
            // vehicles no icon can be placed for
            const tip = shipDrawn.size
                ? ''
                : `<g class="mzc-mode is-last" transform="translate(${f1(ex)} ${f1(ey)})"><circle r="13"/>${icon(`m-${mode.glyph}`, 0, 0, 18)}</g>`;
            parts.push(`<g class="mzc-open"><path class="mzc-leg is-last" d="M${f1(from.ax)} ${f1(from.ay)}L${f1(ex)} ${f1(ey)}"/>${tip}</g>`);
        }
    }

    const defs = `<defs>${[...clipR].map(r => `<clipPath id="mzc-c${r}"><circle r="${r}"/></clipPath>`).join('')}${lotInfo ? LOT_TILES() : ''}</defs>`;
    /* the alignment guard (?mzmapdebug=1): the territories again, in red,
       riding over the land - if a red outline ever leaves its coast at any
       zoom, the chart and the terrain disagree about where things are -
       and a red ring wherever a trail ends on nothing drawn */
    if (ALIGN_DEBUG) {
        parts.push(`<g class="mzc-align">${align.join('')}</g>`);
        // LAB-FLOORPLAN: the lot inspector - every resolved lot in red with
        // its id and why; the junk counts go to the console.
        if (lotInfo && !deck) {
            const outlines = [];
            for (const id of lotInfo.ids) {
                const item = lay.items[id];
                if (!item) continue;
                const why = lotInfo.why.get(id) || '';
                const shape = item.outline
                    ? `<rect x="${f1(item.ax + item.outline.box.x)}" y="${f1(item.ay + item.outline.box.y)}" width="${f1(item.outline.box.w)}" height="${f1(item.outline.box.h)}" rx="26"/>`
                    : `<circle cx="${f1(item.ax)}" cy="${f1(item.ay)}" r="${f1(item.r)}"/>`;
                outlines.push(`${shape}<text x="${f1(item.ax)}" y="${f1(item.ay)}" text-anchor="middle">${esc(id)} \u00b7 ${why}</text>`);
            }
            if (outlines.length) parts.push(`<g class="mzc-alignlots">${outlines.join('')}</g>`);
            console.debug(`${LOG} lots`, {
                resolved: lotInfo.ids.size,
                unmatched: atlas.flags.lotUnmatched || 0,
                rejected: lotInfo.rejected,
            });
        }
        if (!deck) {
            const orphan = [];
            for (const { from, to } of walks) {
                for (const pt of [from, to]) {
                    if ((markers || []).some(([mx, my]) => Math.hypot(mx - pt.ax, my - pt.ay) < 14)) continue;
                    orphan.push(`<circle cx="${f1(pt.ax)}" cy="${f1(pt.ay)}" r="16"/>`);
                }
            }
            if (orphan.length) parts.push(`<g class="mzc-orphan">${orphan.join('')}</g>`);
        }
    }
    const result = { defs, body: parts.join('') };
    if (PERF_DEBUG) perfLog(`renderChart(${mode})`, perfNow() - t0, `(items=${layout?.order?.length || 0} walks=${(typeof walks !== 'undefined' && walks) ? walks.length : 0})`);
    return result;
}

/* ---------- the two crops of one chart ---------- */

function fullSvg(width, height, mode = 'full') {
    const t0 = perfNow();
    const out = renderChart(mode);
    const tier = view.s < 0.5 ? 0 : view.s < 1.1 ? 1 : 2;
    const svg = `<svg class="mzc${terrainOn() ? ' has-terrain' : terrainLayerOn() ? ' has-veil' : ''}" data-style="contour" data-zoom="${tier}" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Map of the story's places" style="--mzc-tint:${mapInk(terrainStore() || {})}">${out.defs}<g class="mzc-world" style="transform-origin:0 0;transform:${worldMatrix(view)}"><rect class="mzc-ground" x="-6000" y="-6000" width="12000" height="12000"/>${out.body}</g></svg>`;
    if (PERF_DEBUG) perfLog(`fullSvg(${mode})`, perfNow() - t0, `(svg=${svg.length} chars)`);
    return svg;
}

function miniSvg() {
    const t0 = perfNow();
    const ratio = MINI_W / MINI_H;
    const out = renderChart('mini');
    const now = nowAnchor();
    let box = layout.bounds;

    if (now) {
        let around = now;
        for (let at = atlas.nodes[now.n.id]; at; at = at.parentId ? atlas.nodes[at.parentId] : null) {
            const item = layout.items[at.id];
            if (item && !item.pin) {
                around = item;
                break;
            }
        }
        const k = 1.9;
        box = {
            x0: around.ax - around.r * k,
            x1: around.ax + around.r * k,
            y0: around.ay - around.r * k,
            y1: around.ay + around.r * k,
        };
        const prev = derived.fromId && derived.fromId !== derived.nowId ? layout.anchor(derived.fromId) : null;
        if (prev && Math.hypot(prev.ax - now.ax, prev.ay - now.ay) < (box.x1 - box.x0) * 1.1) {
            box = {
                x0: Math.min(box.x0, prev.ax - 50),
                x1: Math.max(box.x1, prev.ax + 50),
                y0: Math.min(box.y0, prev.ay - 50),
                y1: Math.max(box.y1, prev.ay + 50),
            };
        }
    }

    let width = Math.max(box.x1 - box.x0, 230);
    let height = Math.max(box.y1 - box.y0, 230 / ratio);
    if (width / height > ratio) height = width / ratio;
    else width = height * ratio;

    /* The user's zoom: the same crop, seen closer (zoom in shows less). */
    const zoom = clamp(Number(settings().mapMiniZoom) || 1, 0.6, 2.2);
    width /= zoom;
    height /= zoom;

    let cx = (box.x0 + box.x1) / 2;
    let cy = (box.y0 + box.y1) / 2;
    if (now) {
        cx = clamp(cx, now.ax - width * 0.3, now.ax + width * 0.3);
        cy = clamp(cy, now.ay - height * 0.3, now.ay + height * 0.3);
    }

    const svg = `<svg class="mzc" data-style="contour" data-zoom="2" viewBox="${f1(cx - width / 2)} ${f1(cy - height / 2)} ${f1(width)} ${f1(height)}" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Map around the story's current place">${out.defs}<rect class="mzc-ground" x="-6000" y="-6000" width="12000" height="12000"/>${out.body}</svg>`;
    if (PERF_DEBUG) perfLog('miniSvg', perfNow() - t0, `(svg=${svg.length} chars)`);
    return svg;
}

/* ---------- render ---------- */

function render() {
    if (!widget || !win) return;

    const on = mapOn() && uiIsOpen();
    widget.hidden = !on;
    if (!on) {
        closeMapWin();
        return;
    }

    const t0 = perfNow();
    ensure();
    renderWidget();
    if (!win.hidden) renderWin();
    if (PERF_DEBUG) perfLog('render.total', perfNow() - t0, `(winOpen=${!win.hidden})`);
}

/* The minimap's one door to the DOM: same trick as the chart - the drawing
   is deterministic, so an identical string is never re-parsed (nor laid out
   again behind it). A hidden minimap is left as it lies. */
function paintMini() {
    if (!els.miniSvg || els.mini.hidden) return;
    paint(els.miniSvg, atlas ? miniSvg() : '');
}

function renderWidget() {
    const t0 = perfNow();
    const now = nowNode();
    const inTransit = derived && derived.inTransit;

    say(els.title, inTransit
        ? (derived.transitMode && derived.transitMode.glyph !== 'route' ? 'On the road' : 'En route')
        : (now ? now.name : 'Map'));

    if (inTransit) {
        const from = derived.fromId ? atlas.nodes[derived.fromId] : null;
        const mode = derived.transitMode || travelMode('');
        say(els.sub, `${mode.label}${from ? ` \u00b7 from ${from.name}` : ''}`);
    } else if (now) {
        say(els.sub, pathOf(now).slice(0, -1).reverse().join(' \u00b7 '));
    } else {
        say(els.sub, currentChatId() ? 'No places yet' : 'No chat open');
    }

    const narrow = window.innerWidth < NARROW;
    const compact = !mapMiniOn() || narrow;
    widget.classList.toggle('is-compact', compact);
    els.mini.hidden = compact;
    const tMini = perfNow();
    paintMini();
    const tMiniMs = perfNow() - tMini;

    /* The size the user chose for this window - not while their hand is on
       the grip, which would snap mid-resize. */
    if (!miniSizing) {
        const size = settings().mapMiniSize;
        const sized = !!size && Number.isFinite(size.w) && Number.isFinite(size.h);
        widget.style.width = compact ? '' : (sized ? `${clamp(size.w, 180, 420)}px` : '');
        els.mini.style.height = sized ? `${clamp(size.h, 110, 380)}px` : '';
    }

    /* The pill's way back to the minimap: the toggle stays on it - hidden
       only where the minimap cannot show at all - and names what it does. */
    if (els.collapse) {
        els.collapse.hidden = narrow;
        paint(els.collapse, svg(mapMiniOn() ? 'collapse' : 'expand'));
        const say = mapMiniOn() ? 'Hide minimap' : 'Show minimap';
        els.collapse.title = say;
        els.collapse.setAttribute('aria-label', say);
    }

    const tPos = perfNow();
    positionWidget();
    if (PERF_DEBUG) perfLog('renderWidget.total', perfNow() - t0, `(miniDom=${tMiniMs.toFixed(1)}ms position=${(perfNow() - tPos).toFixed(1)}ms compact=${compact})`);
}

/** The menu controls say what the settings, layers and camera hold. */
function syncLookChips() {
    if (!win) return;
    const look = settings().mapTerrain === 'flat' ? 'flat' : 'ink';
    const flat = look === 'flat';
    const mode = mapMode();
    const isDio = mode === 'diorama';
    win.querySelectorAll('[data-mz-map-look]').forEach(button => {
        button.setAttribute('aria-pressed', String(button.dataset.mzMapLook === look));
    });
    win.querySelectorAll('[data-mz-map-anim]').forEach(button => {
        button.setAttribute('aria-pressed', String(!!settings().mapTerrainAnim));
    });
    // LAB-DIORAMA: the three mode tabs; the highlight slides and focus roves
    const modeIds = ['node', 'floorplan', 'diorama'];
    win.querySelectorAll('[data-mz-map-mode]').forEach(button => {
        const on = button.dataset.mzMapMode === mode;
        button.setAttribute('aria-selected', String(on));
        button.tabIndex = on ? 0 : -1;
    });
    if (els.tabs) els.tabs.style.setProperty('--tab-i', String(Math.max(0, modeIds.indexOf(mode))));
    // the Land control belongs to Node / Floorplan; Diorama has its own ground
    const lookSeg = win.querySelector('[data-mz-map-lookseg]');
    if (lookSeg) lookSeg.hidden = isDio;
    win.querySelectorAll('[data-mz-style-sec]').forEach(section => {
        section.hidden = section.dataset.mzStyleSec === 'land' ? isDio : !isDio;
    });
    // the dial is the compass in Diorama; the rose stays for the other modes
    if (els.compass) els.compass.hidden = isDio;
    if (els.compassNeedle && !isDio) els.compassNeedle.setAttribute('transform', 'rotate(0 24 24)');
    /* there is no fog in Flat - the veil needs the land to ride over - and
       Fog steps aside in Diorama's tile ground, as before */
    win.querySelectorAll('[data-mz-map-layer="fog"]').forEach(button => {
        const on = !flat && !isDio && !!settings().mapTerrainFog;
        button.setAttribute('aria-pressed', String(on));
        button.disabled = flat || isDio;
        button.setAttribute('aria-disabled', String(flat || isDio));
        button.hidden = isDio;
    });
    win.querySelectorAll('[data-mz-map-layer]').forEach(button => {
        const layer = button.dataset.mzMapLayer;
        if (layer === 'trails') button.setAttribute('aria-pressed', String(!!trails));
        else if (layer === 'flags') button.setAttribute('aria-pressed', String(!!flagsShown));
    });
    const fogOn = !flat && !isDio && !!settings().mapTerrainFog;
    if (els.lcount) {
        const count = layerCount({
            trails: !!trails,
            flags: !!flagsShown,
            fog: fogOn,
            threads: !!threadsUi?.isThreadsOn(),
            last: !!threadsUi?.isLastOn(),
        });
        els.lcount.textContent = String(count);
        els.lcount.hidden = count === 0;
        threadsUi?.setLayerCount(count);
    }
    // LAB-DIORAMA: the camera cluster and its pressed cards
    if (els.dio) {
        els.dio.hidden = !isDio || !!insideKey;
        const walls = ['up', 'cutaway', 'down'].includes(settings().mapDioWalls) ? settings().mapDioWalls : 'cutaway';
        win.querySelectorAll('[data-mz-dio-walls]').forEach(button => {
            button.setAttribute('aria-pressed', String(button.dataset.mzDioWalls === walls));
        });
        win.querySelectorAll('[data-mz-dio-toggle]').forEach(button => {
            const on = button.dataset.mzDioToggle === 'wallpaper'
                ? settings().mapDioWallpaper !== false
                : settings().mapDioTags !== false;
            button.setAttribute('aria-pressed', String(on));
        });
        // the ground swatches; Auto names the tile the scene's weatherTag resolved to
        const choice = mapGroundChoice();
        const resolved = dioAutoGroundKind();
        win.querySelectorAll('[data-mz-ground]').forEach(card => {
            const kind = card.dataset.mzGround;
            card.setAttribute('aria-pressed', String(kind === choice));
            const swatch = card.querySelector('.mz-map-swatch');
            if (swatch) swatch.style.backgroundImage = `url("${dioTileUrl(kind === 'auto' ? resolved : kind)}")`;
            if (kind === 'auto') {
                const label = card.querySelector('[data-mz-ground-label]');
                if (label) label.textContent = `Auto (${groundLabel(resolved)})`;
            }
        });
        syncDioValues();
    }
    threadsUi?.sync();
}

/* The legend: a fold that opens on its little head. It takes too much
   space standing open, so it is closed until asked for. */
function renderKey(hasFlags = false) {
    if (!els.key) return;
    keyHasFlags = !!hasFlags;
    const rows = `<div><i class="k-now"></i>Where the story is</div><div><i class="k-pin"></i>Stopped here, as last drawn</div><div><i class="k-pass"></i>Passed through</div><div><i class="k-ride"></i>The vehicle, where a scene was narrated</div><div><i class="k-road"></i>Passed through on the road</div><div><i></i>A journey, with how it went</div>${flagsShown && hasFlags ? '<div><i class="k-flag"></i>Needs a look</div>' : ''}`;
    paint(els.key, `<button type="button" class="mz-map-keyhead" data-mz-map-keytoggle aria-expanded="${keyOpen}">Legend<span class="k-caret" aria-hidden="true"></span></button>${keyOpen ? rows : ''}`);
    threadsUi?.decorateLegend();
}

function renderWin() {
    if (!win || win.hidden) return;
    if (!terrainWanted()) stopTerrainWork();
    const t0 = perfNow();

    applyWinPlace();
    syncLookChips();
    updateHintToast();
    say(els.depthv, depthLabel());

    if (!atlas) {
        say(els.summary, currentChatId() ? '' : 'No chat open');
        paint(els.cartTitle, '');
        say(els.cartSub, '');
        if (els.cart) els.cart.hidden = true;
        paint(els.key, '');
        paint(els.index, '');
        paint(els.chart, '');
        els.detail.hidden = true;
        els.body.classList.remove('has-card');
        threadsOverlay?.clear();
        if (PERF_DEBUG) perfLog('renderWin.empty', perfNow() - t0);
        return;
    }

    const places = Object.values(atlas.nodes).filter(node => node.kind !== 'mobile' && node.kind !== 'transient').length;
    const scenes = atlas.observations.length;
    say(els.summary, `${places} places \u00b7 ${scenes} scenes \u00b7 ${derived.legs.length} journeys`);
    // the cartouche: the scene's date and clock on the first line (whatever
    // is missing hides), the place/scene count under it; the whole box hides
    // when neither line has anything to say
    const clock = hudClock(scenes ? atlas.observations[scenes - 1] : null);
    const clockLine = [
        clock.date ? `<span class="mz-map-cart-date">${esc(clock.date)}</span>` : '',
        clock.time
            ? `<span class="mz-map-cart-clock${clock.night ? ' is-night' : ''}">${svg(clock.night ? 'moon' : 'sun')}<span class="mz-map-cart-time">${esc(clock.time)}</span>${clock.phase ? `<span class="mz-map-cart-phase">${esc(clock.phase)}</span>` : ''}</span>`
            : '',
    ].filter(Boolean).join('<span class="mz-map-cart-dot" aria-hidden="true">\u00b7</span>');
    const countLine = cartCountLine(places, scenes);
    paint(els.cartTitle, clockLine);
    say(els.cartSub, countLine);
    if (els.cart) els.cart.hidden = !clockLine && !countLine;

    const hasFlags = atlas.flags.same.length || atlas.flags.ambiguous.length || atlas.flags.mobilePending.length;
    renderKey(hasFlags);

    const t1 = perfNow();
    renderIndex();
    const tIndex = perfNow() - t1;
    const t2 = perfNow();
    renderDetail();
    const tDetail = perfNow() - t2;
    const t3 = perfNow();
    drawChart();
    const tDraw = perfNow() - t3;
    if (PERF_DEBUG) perfLog('renderWin.total', perfNow() - t0, `(index=${tIndex.toFixed(1)}ms detail=${tDetail.toFixed(1)}ms drawChart=${tDraw.toFixed(1)}ms places=${places})`);
}

/* The index tree: a long story's places stay folded until asked for. Only
   the branch the story is IN stands open by default (plus the one being
   read); the user's own twists win over that, always. */
const twistState = new Map();

function branchOf(key, out) {
    for (let at = key ? findByKey(key) : null; at; at = at.parentId ? atlas.nodes[at.parentId] : null) {
        out.add(at.key);
    }
    return out;
}

function renderIndex() {
    if (!atlas) {
        paint(els.index, '');
        return;
    }
    const query = (els.find?.value || '').trim().toLowerCase();

    const auto = new Set();
    if (query) {
        // while searching, every match's path stands open so it can be found
        Object.values(atlas.nodes).forEach(node => {
            if (node.kind === 'mobile' || node.kind === 'transient') return;
            const text = `${node.name} ${pathOf(node).join(' ')}`.toLowerCase();
            if (text.includes(query)) branchOf(node.key, auto);
        });
    } else {
        branchOf(nowNode()?.key, auto);
        branchOf(selectedKey, auto);
    }

    const isOpen = node => (twistState.has(node.key) ? twistState.get(node.key) : auto.has(node.key));
    const rows = [];

    const walk = (node, depth, out = rows) => {
        if (node.kind === 'mobile' || node.kind === 'transient') return;
        if (query && !auto.has(node.key)) return;

        const kids = node.children
            .map(id => atlas.nodes[id])
            .filter(kid => kid && kid.kind !== 'mobile' && kid.kind !== 'transient');
        const open = isOpen(node);
        const twist = kids.length
            ? `<button class="mz-map-twist${open ? ' is-open' : ''}" type="button" data-mz-map-twist="${esc(node.key)}" aria-expanded="${open}" aria-label="${open ? 'Collapse' : 'Expand'} ${esc(node.name)}">${svg('chevdown')}</button>`
            : '<span class="mz-map-twist"></span>';

        out.push(`<div class="mz-map-row d${Math.min(depth, 3)}${selectedKey === node.key ? ' is-sel' : ''}${derived.nowId === node.id ? ' is-now' : ''}">${twist}<button class="mz-map-pick" type="button" data-mz-map-pick="${esc(node.key)}"><span>${esc(node.name)}</span></button></div>`);
        if (open) kids.forEach(kid => walk(kid, depth + 1, out));
    };
    atlas.roots.forEach(id => walk(atlas.nodes[id], 0));

    /* Vehicles sit apart from places - and a vehicle with named spaces aboard
       unfolds into them: the ship first, then its rooms. */
    const vehicles = Object.values(atlas.nodes).filter(node => node.kind === 'mobile');
    const vehicleRows = vehicles.map(node => {
        const kids = node.children
            .map(id => atlas.nodes[id])
            .filter(kid => kid && kid.kind !== 'mobile' && kid.kind !== 'transient');
        const open = isOpen(node);
        const twist = kids.length
            ? `<button class="mz-map-twist${open ? ' is-open' : ''}" type="button" data-mz-map-twist="${esc(node.key)}" aria-expanded="${open}" aria-label="${open ? 'Collapse' : 'Expand'} ${esc(node.name)}">${svg('chevdown')}</button>`
            : '<span class="mz-map-twist"></span>';
        const rowsFor = [`<div class="mz-map-row d0${selectedKey === node.key ? ' is-sel' : ''}${derived.nowId === node.id ? ' is-now' : ''}">${twist}<button class="mz-map-pick" type="button" data-mz-map-pick="${esc(node.key)}">${svg(`m-${travelMode(node.medium).glyph}`)}<span>${esc(node.name)}</span></button></div>`];
        if (open) kids.forEach(kid => walk(kid, 1, rowsFor));
        return rowsFor.join('');
    });
    paint(els.index, `<h4>Places</h4>${rows.join('')}${vehicleRows.length ? `<h4>Vehicles</h4>${vehicleRows.join('')}` : ''}`);
}

/* The Seen block: when the place sat on the story's timeline, and the visits
   themselves as one-line rows with their Turn buttons. One section, not two -
   they told the same fact twice, and the rail should not need to scroll. */
function seenHtml(node) {
    const total = atlas.observations.length;
    const ticks = node.visits.map((visit, k) => `<rect class="${k === node.visits.length - 1 ? 'is-last' : ''}" x="${(visit / Math.max(1, total - 1) * 96 + 1).toFixed(1)}%" y="5" width="2.6" height="12" rx="1.3"/>`).join('');
    const first = atlas.observations[node.visits[0]];
    const last = atlas.observations[node.visits[node.visits.length - 1]];

    const shown = (visitsExpanded ? node.visits.slice().reverse() : node.visits.slice(-3).reverse());
    const rows = shown.map(index => {
        const obs = atlas.observations[index];
        const when = [obs.date, obs.time].filter(Boolean).join(' \u00b7 ') || 'undated';
        const who = obs.present?.length ? `<span class="who">${esc(obs.present.join(', '))}</span>` : '';
        return `<li><span class="lines"><span class="when">${esc(when)}</span>${who}</span><button class="mz-btn-ghost mz-map-edit" type="button" title="Edit this scene" aria-label="Edit this scene" data-mz-map-edit="${obs.at?.msgIndex ?? ''}">${faHtml('fa-solid fa-pencil')}</button><button class="mz-btn-ghost mz-map-goto" type="button" data-mz-map-goto="${obs.at?.msgIndex ?? ''}">Turn ${(obs.at?.msgIndex ?? -1) + 1}</button></li>`;
    }).join('');

    const more = node.visits.length > 3
        ? `<button class="mz-btn-ghost mz-map-more" type="button" data-mz-map-more>${visitsExpanded ? 'Show less' : `Show all ${node.visits.length}`}</button>`
        : '';

    return `<div class="mz-map-sect"><h4>Seen <i>${node.visits.length} scenes</i></h4><svg class="mz-map-seen" aria-hidden="true"><line x1="0" x2="100%" y1="11" y2="11"/>${ticks}</svg><div class="mz-map-span"><span>${esc(first?.date || '')}</span><span>${esc(last?.date || '')}</span></div><ul class="mz-map-visits">${rows}</ul>${more}</div>`;
}

function whoHtml(nodeId) {
    const counts = derived.present[nodeId] || {};
    const top = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 4);
    if (!top.length) return '';
    return `<div class="mz-map-sect"><h4>Who has been here</h4><div class="mz-map-who">${top.map(([name, count]) => `<span><b>${esc(name[0])}</b>${esc(name)}<i>${count}</i></span>`).join('')}</div></div>`;
}

function legsHtml(node) {
    const all = derived.legs
        .filter(leg => leg.a === node.id || leg.b === node.id)
        .sort((a, b) => b.order - a.order);
    if (!all.length) return '';
    const rows = all.slice(0, 4).map(leg => {
        const other = atlas.nodes[leg.a === node.id ? leg.b : leg.a];
        const dir = leg.dir[0] === node.id ? '\u2192' : '\u2190';
        const mode = leg.mode || travelMode('');
        return `<li>${svg(`m-${mode.glyph}`)}<span>${dir} ${esc(other.name)}</span><em>${esc(mode.label)}${leg.count > 1 ? ` \u00b7 ${leg.count}\u00d7` : ''}</em></li>`;
    });
    return `<div class="mz-map-sect"><h4>Journeys <i>${all.length}</i></h4><ul class="mz-map-legs">${rows.join('')}</ul></div>`;
}

function flagsFor(node) {
    const out = [];
    for (const [a, b] of atlas.flags.same) {
        const other = a === node.id ? b : b === node.id ? a : null;
        if (other) out.push(`May be the same as \u201c${atlas.nodes[other].name}\u201d.`);
    }
    if (atlas.flags.ambiguous.includes(node.fold)) out.push('This name appears in more than one place.');
    if (atlas.flags.mobilePending.includes(node.fold)) out.push('May be a moving place.');
    return out;
}

function renderDetail() {
    const node = selectedKey ? findByKey(selectedKey) : null;
    els.body.classList.toggle('has-card', !!node);
    els.detail.hidden = !node;
    if (!node) return;

    const mobile = node.kind === 'mobile';
    const path = pathOf(node);
    const stoppedHere = node.stops > 0;
    // the pill speaks the tag's transportMedium ("On foot", "By train") -
    // never a guess from the vehicle's name; old chats without the field
    // keep the plain 'moves'
    const mode = travelMode(node.medium);
    const modeLabel = node.medium ? `${mode.label[0].toUpperCase()}${mode.label.slice(1)}` : 'moves';
    const chips = [`<span class="mz-map-chip${mobile ? ' is-accent' : ''}">${mobile ? svg(`m-${mode.glyph}`) : ''}${mobile ? modeLabel : node.kind}</span>`];
    if (!mobile && !stoppedHere) chips.push('<span class="mz-map-chip">Passed through</span>');
    if (!mobile) {
        // the map's own indoor/outdoor verdicts (the classifier's majority),
        // never the first tagged scene - the rail and the layout agree
        const verdict = (lotClasses || classifyPlaces(atlas)).get(node.id) || '';
        const outdoor = verdict ? verdict === 'outdoor' : isOutdoor(node);
        chips.push(`<span class="mz-map-chip">${outdoor ? 'Outdoor' : 'Indoor'}</span>`);
    }
    if (derived.nowId === node.id) chips.push('<span class="mz-map-chip is-accent">Now</span>');

    const flags = flagsShown ? flagsFor(node) : [];
    const thumb = thumbOf(node);
    const rooms = node.children
        .map(id => atlas.nodes[id])
        .filter(kid => kid && kid.kind !== 'mobile' && kid.kind !== 'transient').length;

    // LAB-FLOORPLAN: which site this place belongs to - VIEW ONLY (the
    // decision is corrected in the scenes, never on the map). The innermost
    // plate that holds the place names itself.
    let owner = null;
    let walk = node;
    while (walk && !owner) {
        const it = layout ? layout.items[walk.id] : null;
        if (it && (it.lot || it.wing)) owner = walk;
        walk = walk.parentId ? atlas.nodes[walk.parentId] : null;
    }
    const lotWhy = lotInfo && owner ? lotInfo.why.get(owner.id) : '';
    const reason = lotWhy === 'declared' ? 'declared by the story'
        : lotWhy === 'structural' ? 'guessed from structure'
            : lotWhy === 'override' ? 'set by hand' : '';

    paint(els.detail, `
        ${thumb ? `<div class="mz-map-hero"><img alt="" src="${esc(thumb)}"></div>` : ''}
        <div class="mz-map-card">
            <div><h3>${esc(node.name)}</h3><p class="mz-map-crumb">${esc(path.slice(0, -1).join(' \u203a ') || 'Top level')}</p></div>
            <div class="mz-map-chips">${chips.join('')}</div>
            ${mobile && rooms ? `<button class="mz-btn-ghost mz-map-lookinside" type="button" data-mz-map-inside="${esc(node.key)}">Look inside \u00b7 ${rooms} ${rooms === 1 ? 'room' : 'rooms'}</button>` : ''}
            ${owner ? `<div class="mz-map-lotrow"><span class="mz-map-lotlabel">${owner.id === node.id ? `Site${reason ? ` <i>${esc(reason)}</i>` : ''}` : `Part of: ${esc(owner.name)}`}</span></div>` : ''}
            ${flags.length ? `<ul class="mz-map-flags">${flags.map(text => `<li>${esc(text)}</li>`).join('')}</ul>` : ''}
            ${seenHtml(node)}
            ${whoHtml(node.id)}
            ${legsHtml(node)}
        </div>`);
    threadsUi?.decorateDetail(node.id);
}

/* ---------- the chart on screen: pan and zoom ---------- */

/* ---------- the terrain record ---------- */

/** The world's top-level places - the record's region keys. */
function terrainRegions() {
    return (layout?.roots || []).map(root => ({ fold: root.n.fold, name: root.n.name }));
}

/* What the watcher's pictures were painted from, one bucket per region:
   every place's name, and the stored background words of the scenes that
   ended there. */
function terrainTexts() {
    const texts = {};
    for (const item of layout.order) {
        const node = item.n;
        let top = node;
        while (top.parentId) top = atlas.nodes[top.parentId];
        const bucket = texts[top.fold] || (texts[top.fold] = []);
        bucket.push(node.name);
        for (let i = node.visits.length - 1; i >= 0; i -= 1) {
            const obsIndex = node.visits[i];
            if (atlas.observations[obsIndex]?.nodeId !== node.id) continue;
            const prompt = recordFor(obsIndex)?.prompt;
            if (prompt) {
                bucket.push(String(prompt));
                break;
            }
        }
    }
    return texts;
}

/* Sampled pixels per picture, kept forever: deriving twice must not
   re-read every image. */
const terrainPixels = new Map();

function samplePicture(src) {
    if (!src) return Promise.resolve([]);
    if (terrainPixels.has(src)) return terrainPixels.get(src);
    const promise = new Promise(resolve => {
        const image = new Image();
        image.onload = () => {
            try {
                const canvas = document.createElement('canvas');
                canvas.width = 16;
                canvas.height = 16;
                const ctx = canvas.getContext('2d', { willReadFrequently: true });
                ctx.drawImage(image, 0, 0, 16, 16);
                const data = ctx.getImageData(0, 0, 16, 16).data;
                const out = [];
                for (let i = 0; i < data.length; i += 16) out.push([data[i], data[i + 1], data[i + 2]]);
                resolve(out);
            } catch {
                resolve([]); // a tainted canvas: the seeded palette stands in
            }
        };
        image.onerror = () => resolve([]);
        image.src = src;
    });
    terrainPixels.set(src, promise);
    return promise;
}

/* A couple of pictures per region is plenty to read a palette from - and
   the watcher may have painted many. */
async function terrainSamples() {
    const t0 = perfNow();
    const samples = {};
    const jobs = [];
    let requested = 0;
    let cached = 0;
    for (const root of layout.roots) {
        const bucket = samples[root.n.fold] = [];
        let taken = 0;
        for (const node of [root.n, ...descend(root.n)]) {
            if (taken >= 2) break;
            let src = '';
            for (let i = node.visits.length - 1; i >= 0; i -= 1) {
                const obsIndex = node.visits[i];
                if (atlas.observations[obsIndex]?.nodeId !== node.id) continue;
                src = recordSrc(recordFor(obsIndex));
                if (src) break;
            }
            if (!src) continue;
            taken += 1;
            requested += 1;
            if (terrainPixels.has(src)) cached += 1;
            jobs.push(samplePicture(src).then(pixels => bucket.push(...pixels)));
        }
    }
    await Promise.all(jobs);
    if (PERF_DEBUG) perfLog('terrainSamples', perfNow() - t0, `(regions=${layout.roots.length} images=${requested} cached=${cached})`);
    return samples;
}

/** The record this chat's land deserves, derived whole by code. */
async function deriveRecordForChat() {
    const t0 = perfNow();
    const record = {
        ...deriveTerrainRecord({
            regions: terrainRegions(),
            textsByRegion: terrainTexts(),
            samplesByRegion: await terrainSamples(),
            observations: atlas.observations || [],
        }),
        auto: true,
    };
    if (PERF_DEBUG) perfLog('deriveRecordForChat', perfNow() - t0, `(regions=${terrainRegions().length} obs=${(atlas.observations || []).length})`);
    return record;
}

/* The record to draw with: the user's if they have taken the pen, the
   derived one while it follows the story, and a fresh derivation asked for
   in the background the moment the story grows past its record. */
function terrainRecordForDraw(signature) {
    const stored = terrainStore();
    if (stored && stored.auto === false) {
        if (PERF_DEBUG) perfLog('terrainRecordForDraw', 0, '(manual record)');
        return stored;
    }
    if (stored && terrainDerivedSig === signature) {
        if (PERF_DEBUG) perfLog('terrainRecordForDraw', 0, '(reused derived sig)');
        return stored;
    }
    if (!terrainRecordPending) {
        terrainRecordPending = true;
        const chatSig = lastSignature;
        if (PERF_DEBUG) perfLog('terrainRecordForDraw', 0, `(derive scheduled stored=${!!stored} derivedSig=${terrainDerivedSig ? 'set' : 'null'})`);
        deriveRecordForChat().then(record => {
            terrainRecordPending = false;
            if (!record || lastSignature !== chatSig) return;
            if (terrainStore()?.auto === false) return; // the user took the pen
            const tCmp = perfNow();
            const same = terrainStore() && JSON.stringify(terrainStore()) === JSON.stringify(record);
            const cmpMs = perfNow() - tCmp;
            terrainDerivedSig = signature;
            if (!same) {
                saveTerrainRecord(record);
                terrainStory = null; // the land re-reads the record next frame
                scheduleTerrain();
                if (PERF_DEBUG) perfLog('terrainRecordForDraw.saved', cmpMs, '(record changed -> saved+rescheduled)');
            } else if (PERF_DEBUG) {
                perfLog('terrainRecordForDraw.noop', cmpMs, '(record identical, no save)');
            }
        }).catch(error => {
            terrainRecordPending = false;
            console.warn('[Meziverse map] terrain record:', error);
        });
    } else if (PERF_DEBUG) {
        perfLog('terrainRecordForDraw', 0, '(derive already pending)');
    }
    return stored || null;
}

/** The terrain record for the open chat, or null before one exists. */
export function terrainRecordView() {
    return terrainStore() || null;
}

/**
 * Saves a hand-edited terrain record. The map follows at once.
 *
 * @param {string|object} input JSON text or a parsed record
 * @returns {{ok:true, record:object}|{ok:false, error:string}}
 */
export function writeTerrainRecord(input) {
    const result = validateTerrainRecord(input);
    if (!result.ok) return result;
    const record = { ...result.record, auto: false };
    saveTerrainRecord(record);
    terrainStory = null;
    scheduleTerrain();
    return { ok: true, record };
}

/** Reseed the noise behind the land - same story, new shores. */
export function reseedTerrainRecord() {
    const current = terrainStore();
    if (!current) return rederiveTerrainRecord();
    const record = { ...current, seed: (Number(current.seed) || 0) + 1, auto: false };
    saveTerrainRecord(record);
    terrainStory = null;
    scheduleTerrain();
    return { ok: true, record };
}

/** Throw the record away and derive a fresh one from the story as it is. */
export async function rederiveTerrainRecord() {
    if (!atlas || !layout) return null;
    const signature = `${lastSignature}|${layoutDepth}`;
    terrainDerivedSig = null;
    try {
        const record = await deriveRecordForChat();
        if (!record) return null;
        terrainDerivedSig = signature;
        saveTerrainRecord(record);
        terrainStory = null;
        scheduleTerrain();
        return record;
    } catch (error) {
        console.warn('[Meziverse map] terrain record:', error);
        return null;
    }
}

/* ---------- the land under the chart ---------- */

function cancelTerrainBuild() {
    if (terrainIdle) {
        if (terrainIdleKind === 'idle') {
            if (typeof cancelIdleCallback === 'function') cancelIdleCallback(terrainIdle);
        } else if (terrainIdleKind === 'raf') cancelAnimationFrame(terrainIdle);
        else clearTimeout(terrainIdle);
    }
    terrainIdle = 0;
    terrainIdleKind = '';
    terrainPending = false;
    if (els?.terrainStatus) els.terrainStatus.hidden = true;
}

/** No terrain frames, sharpening timer or queued build may outlive the open map. */
function stopTerrainWork() {
    if (terrainRaf) cancelAnimationFrame(terrainRaf);
    terrainRaf = 0;
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = 0;
    cancelTerrainBuild();
    if (terrainCanvas) terrainCanvas.hidden = true;
}

/** Close, hide, or a background tab: every map render loop goes quiet. */
function stopMapWork() {
    stopTerrainWork();
    if (dioRaf) cancelAnimationFrame(dioRaf);
    dioRaf = 0;
    dioCancelAnim();
    glideCancel();
    pan = null;
}

/** Whether the current mode/look has any use for the shader canvas. */
function terrainWanted() {
    if (mapMode() === 'diorama' || insideKey) return false;
    /* Flat, and no fog veil over it: the canvas would never draw. No WebGL
       at all then - and when a setting brings the land (or the veil) back,
       the next draw makes it here. */
    return settings().mapTerrain !== 'flat' || !!settings().mapTerrainFog;
}

function ensureTerrain() {
    // LAB-DIORAMA: the diorama draws its own tile ground - no shader while it is shown
    if (!terrainWanted()) return;
    if (terrain || terrainCanvas || terrainPending || !els.stage) return;
    /* The land is the heaviest thing the map owns: a WebGL context and two
       shaders, and on a cold driver that compile has taken seconds. So it
       is made off the open's path - the chart appears at once and the land
       joins it when the GPU is ready (as it already does after a context
       restore). */
    terrainPending = true;
    terrainQueuedAt = perfNow();
    const runBuild = () => {
        terrainIdle = 0;
        terrainIdleKind = '';
        if (!terrainPending) return;
        terrainPending = false;
        if (terrain || terrainCanvas || !els.stage) {
            if (els.terrainStatus) els.terrainStatus.hidden = true;
            return;
        }
        if (!win || win.hidden || document.visibilityState === 'hidden' || !terrainWanted()) {
            if (els.terrainStatus) els.terrainStatus.hidden = true;
            return;
        }
        const waitMs = perfNow() - terrainQueuedAt;
        const canvas = document.createElement('canvas');
        canvas.className = 'mz-terrain';
        canvas.setAttribute('aria-hidden', 'true');
        canvas.hidden = true;
        els.stage.prepend(canvas);
        const make = () => {
            const tCreate = perfNow();
            terrain = createTerrain(canvas, { quality: matchMedia('(pointer:coarse)').matches ? 1 : 2 });
            if (PERF_DEBUG) perfLog('terrain.create', perfNow() - tCreate, `(compile+GL setup; waited=${waitMs.toFixed(1)}ms)`);
            if (terrain) terrainStory = null;
        };
        make();
        if (!terrain) {
            canvas.remove();
            cancelTerrainBuild();
            return;
        }
        terrainCanvas = canvas;
        /* a GPU reset is not the map's problem: the land goes away whole and
           comes back when the browser is ready, and the chart never notices */
        canvas.addEventListener('webglcontextlost', event => {
            event.preventDefault();
            terrain = null;
            terrainStory = null;
        });
        canvas.addEventListener('webglcontextrestored', () => {
            /* the land is asleep in Diorama / a deck - wait for a real return */
            if (!terrainWanted()) return;
            make();
            renderWin();
        });
        /* The chart dresses for the land (has-terrain / has-veil) only once
           the canvas exists - the same repaint the context-restore path
           takes. */
        renderWin();
        scheduleTerrain();
    };
    /* show "Drawing terrain…" and let a frame paint before the shader
       compile takes the main thread - the wait must never look frozen */
    const queueBuild = () => {
        terrainIdle = 0;
        terrainIdleKind = '';
        if (!terrainPending) return;
        if (typeof requestIdleCallback === 'function') {
            terrainIdleKind = 'idle';
            terrainIdle = requestIdleCallback(runBuild, { timeout: 500 });
        } else {
            terrainIdleKind = 'timeout';
            terrainIdle = setTimeout(runBuild, 0);
        }
    };
    if (els.terrainStatus) els.terrainStatus.hidden = false;
    terrainIdleKind = 'raf';
    terrainIdle = requestAnimationFrame(() => {
        terrainIdle = 0;
        terrainIdleKind = '';
        if (!terrainPending) return;
        terrainIdleKind = 'raf';
        terrainIdle = requestAnimationFrame(queueBuild);
    });
}

function scheduleTerrain() {
    if (!terrainWanted() || !win || win.hidden || document.visibilityState === 'hidden') return;
    if (!terrainRaf) {
        terrainRaf = requestAnimationFrame(() => {
            terrainRaf = 0;
            drawTerrain();
        });
    }
}

function drawTerrain() {
    /* Diorama has its own ground; a deck and Flat-without-fog have no land
       either. Anything still queued from the old mode stops here whole. */
    if (!terrainWanted()) {
        stopTerrainWork();
        return;
    }
    const t0 = perfNow();
    ensureTerrain();
    if (!terrain || !terrainCanvas) return;
    const on = terrainLayerOn() && !win.hidden && document.visibilityState !== 'hidden' && atlas && layout;
    terrainCanvas.hidden = !on;
    if (!on) {
        if (els.terrainStatus) els.terrainStatus.hidden = true;
        return;
    }
    /* the story texture is baked per (chat, depth, mode, lot hand) - rare,
       and never stale. The mode and lot hand are part of it: a Node/Floorplan
       switch re-lays the chart at new positions, so the land must re-bake to
       follow it (it used to keep the old positions and drift). */
    const signature = `${lastSignature}|${layoutDepth}|${layoutPlans}|${layoutLots}`;
    let tUpdate = 0;
    if (terrainStory !== signature) {
        terrainStory = signature;
        const fresh = chartWalks && chartWalks.sig === signature ? chartWalks.walks : null;
        const t1 = perfNow();
        terrain.updateScene({ layout, atlas, derived, walks: fresh, record: terrainRecordForDraw(signature) });
        tUpdate = perfNow() - t1;
        if (PERF_DEBUG) perfLog('terrain.updateScene', tUpdate, `(signatureChanged=1)`);
    }
    /* quality: the settings row speaks, a slow frame steps down and is
       remembered - one land, whatever the GPU can carry */
    const wantQuality = Math.max(0, Math.min(TERRAIN_QUALITY.length - 1, Number(settings().mapTerrainQ) || 0));
    if (wantQuality !== terrainQuality) {
        terrainQuality = wantQuality;
        terrain.setQuality(wantQuality);
    }
    const animate = settings().mapTerrainAnim && !settings().reducedMotion;
    const nowMs = performance.now();
    /* the drift breathes at about 30fps - but a fresh view (or scene) draws
       at once: only the idle animation is ever paced */
    if (animate && !terrainDirty && nowMs - terrainLastDraw < 32) {
        scheduleTerrain();
        return;
    }
    terrainDirty = false;
    terrainLastDraw = nowMs;
    /* the sky over the land: the scene's own hour - dawn light, day, dusk,
       night tint - or a plain day when the story has said nothing. The flat
       chart stays itself. */
    const scene = atlas.observations?.[atlas.observations.length - 1] || null;
    const skyOn = !!settings().mapTerrainSky && settings().mapTerrain !== 'flat';
    const tDraw = perfNow();
    terrain.draw({
        width: els.stage.clientWidth,
        height: els.stage.clientHeight,
        dpr: window.devicePixelRatio || 1,
        tx: view.tx,
        ty: view.ty,
        s: view.s,
        interact: performance.now() - lastViewChange < 140,
        time: animate ? (performance.now() - terrainT0) / 1000 : 0,
        fog: !!settings().mapTerrainFog && settings().mapTerrain !== 'flat',
        fogOnly: settings().mapTerrain === 'flat',
        sky: skyOn && scene ? skyFor(scene.hour) : null,
        acc: mapInk(terrainStore() || {}),
    });
    const drawMs = perfNow() - tDraw;
    if (els.terrainStatus) els.terrainStatus.hidden = true;
    // how many frames the land has drawn - the quiet proof it is alive
    terrainCanvas.dataset.draws = String((Number(terrainCanvas.dataset.draws) || 0) + 1);
    if (ALIGN_DEBUG) {
        const badge = els.chart.querySelector('[data-mz-align-badge]');
        if (badge) badge.textContent = `${terrainCanvas.width}\u00d7${terrainCanvas.height} \u00b7 ${TERRAIN_QUALITY[terrain.quality].name}`;
    }
    if (PERF_DEBUG) perfLog('drawTerrain.frame', perfNow() - t0, `(update=${tUpdate.toFixed(1)}ms draw=${drawMs.toFixed(1)}ms animate=${animate})`);
    if (animate) scheduleTerrain();
}

/* LAB-DIORAMA: begin - the Diorama mode (APPROVED v2.18.0).
   The Floorplan world seen as a tilted, rotatable tabletop model: a pure
   core (src/mapiso.js) plus this stage - static flat/sky markup built once
   per scene, and the per-frame stand-up stack, labels and floating tags.
   The whole feature stays tagged LAB-DIORAMA so its boundary remains visible
   (Node, Floorplan and the vehicle deck never enter this path). */

const DIO_TILE_EXT = { wind: '.jpeg' };   // the 1024px ground textures ship as JPG, except wind
const DIO_TILE_FALLBACK = {
    sunny: '#6b7448',
    rain: '#4a5a60',
    storm: '#333b46',
    snow: '#cdd4de',
    fog: '#8c9494',
    overcast: '#6b7274',
    wind: '#7c806b',
    hot: '#a08053',
    scorching: '#b88a53',
    freezing: '#a8b8c4',
    frigid: '#d0d9e2',
};
const DIO_WALL_RGB = { cool: [44, 57, 60], stone: [53, 51, 46], warm: [58, 48, 41] };
const DIO_EDGE_NAMES = ['N', 'E', 'S', 'W'];
const DIO_EMPTY_WALLS = { N: '', E: '', S: '', W: '' };

function dioTileUrl(kind) {
    if (!dioTilesBase) dioTilesBase = new URL('../assets/diorama/tiles/', import.meta.url).href;
    return `${dioTilesBase}${kind}${DIO_TILE_EXT[kind] || '.jpg'}`;
}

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

/** The diorama is active only on the world map - a vehicle deck keeps its 2D view. */
function dioramaActive() {
    return mapMode() === 'diorama' && !insideKey;
}

/* ---------- camera, animation and the settings row ---------- */

function ensureDioCam() {
    if (!dioCam) dioCam = { ang: ANG_DEFAULT, elev: TILT_DEFAULT, s: 1, fx: 0, fy: 0, placed: false };
    return dioCam;
}

function dioStageSize() {
    return {
        w: Math.max(1, els.stage?.clientWidth || 1),
        h: Math.max(1, els.stage?.clientHeight || 1),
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
    dialDrag = null;
    els?.dial?.classList.remove('is-drag');
}

function dioRequestFrame() {
    if (dioRaf || !dioramaActive() || !win || win.hidden) return;
    dioRaf = requestAnimationFrame(() => {
        dioRaf = 0;
        if (dioramaActive() && win && !win.hidden) dioFrame();
    });
}

/** Keeps the tilt slider, the turn dial and the compass in step with the camera. */
function syncDioValues() {
    if (!win) return;
    const cam = dioCam || { ang: ANG_DEFAULT, elev: TILT_DEFAULT };
    const elevIn = win.querySelector('[data-mz-dio="elev"]');
    if (elevIn && document.activeElement !== elevIn && elevIn.value !== String(Math.round(cam.elev))) elevIn.value = String(Math.round(cam.elev));
    if (els.dial) {
        const deg = Math.round(cam.ang) % 360;
        if (els.dialRing) els.dialRing.style.transform = `rotate(${(-(cam.ang || 0)).toFixed(1)}deg)`;
        if (els.dialDeg) els.dialDeg.textContent = String(deg);
        els.dial.setAttribute('aria-valuenow', String(deg));
        els.dial.setAttribute('aria-valuetext', `${deg} degrees`);
    }
    if (els.compassNeedle) els.compassNeedle.setAttribute('transform', `rotate(${(-(cam.ang || 0)).toFixed(1)} 24 24)`);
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
        clampFocus(cam, viewBounds(), prev);
        syncDioValues();
        dioRequestFrame();
        return;
    }
    if (!Number.isFinite(to.s) || to.s <= 0) to.s = from.s;
    const t0 = performance.now();
    const step = now => {
        if (!dioramaActive() || !win || win.hidden) {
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
        clampFocus(cam, viewBounds(), prev);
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
        if (!dioramaActive() || !win || win.hidden) {
            dioTurnRaf = 0;
            return;
        }
        const k = Math.min(1, (now - t0) / ms);
        const e = 1 - (1 - k) ** 3;
        cam.ang = (((from + delta * e) % 360) + 360) % 360;
        syncDioValues();
        dioFrame();
        if (k < 1) dioTurnRaf = requestAnimationFrame(step);
        else dioTurnRaf = 0;
    };
    dioTurnRaf = requestAnimationFrame(step);
}

/* ---------- ground, sky, scene assembly ---------- */

/** The latest observation's weatherTag; missing reads as clear/sunny. */
function dioWeatherTag() {
    const observations = atlas?.observations || [];
    return observations[observations.length - 1]?.weatherTag || '';
}

/** What Auto would pick from the scene's weatherTag (independent of a manual pick). */
function dioAutoGroundKind() {
    return groundTileFor(dioWeatherTag(), 'auto');
}

function dioGroundKind() {
    return groundTileFor(dioWeatherTag(), mapGroundChoice());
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
        lastSignature || '',
        layoutDepth ?? '',
        layoutPlans ? 1 : 0,
        layoutLots || '',
        `${w}x${h}`,
        dioGroundKind(),
        mapGroundSize(),
        skyOn,
        bodies,
        trails ? 1 : 0,
        recKey,
    ].join('|');
}

/** The hour's light from the scene's own clock (latest observation) and the settings. */
function dioSkyState() {
    const obs = atlas?.observations?.[atlas.observations.length - 1] || null;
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
    return { obs, skyOn, hour, hasClock, sf, tint, night, warm, palette, body };
}

/**
 * The watcher seam for wall pictures: today all four walls of a room share
 * its thumbnail; the future watcher supplies a second picture for the
 * opposite walls. Shape: { N, E, S, W } image URLs.
 */
function wallPictures(node) {
    const url = node && node.stops > 0 ? thumbOf(node) : '';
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
    const flat = flattenWorld(layout);
    const sky = dioSkyState();
    const rec = terrainStore() || {};
    const nowItem = derived && derived.nowId ? layout.anchor(derived.nowId) : null;
    const nowKey = nowItem && nowItem.n ? nowItem.n.key : '';

    const rooms = flat.rooms.map((room, idx) => {
        const node = atlas.nodes[room.id] || null;
        const stopped = !!(node && node.stops > 0);
        // floors are always the Voronoi tone pattern (the mock's rule); the
        // room's picture lives on the walls only
        const walls = stopped ? wallPictures(node) : DIO_EMPTY_WALLS;
        const geo = roomGeometry(room);
        const roomKey = room.key || (node && node.key) || `room-${idx}`;
        return { ...room, idx, key: roomKey, node, stopped, walls, height: geo.height, now: roomKey === nowKey };
    });

    const pins = flat.pins.map((pin, idx) => {
        const node = atlas.nodes[pin.id] || null;
        const stopped = !!(node && node.stops > 0);
        const img = stopped ? thumbOf(node) : '';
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

    // the non-lot territories (regions / cities / outdoor containers) stay on
    // the ground as blobs with their names, upright in screen space
    const rootFoldOf = id => {
        let node = atlas.nodes[id];
        while (node && node.parentId) node = atlas.nodes[node.parentId];
        return node ? node.fold : '';
    };
    const containers = layout.order.filter(item => !item.pin && !item.lot && !item.wing && !item.attach);
    const labelLotsSet = labelLots ? labelLots.ids : null;
    const isLotNode = node => !!labelLotsSet && labelLotsSet.has(node.id);
    const inLotNode = node => {
        for (let up = node.parentId ? atlas.nodes[node.parentId] : null; up; up = up.parentId ? atlas.nodes[up.parentId] : null) {
            if (labelLotsSet && labelLotsSet.has(up.id)) return true;
        }
        return false;
    };
    const hasIndoorBelow = node => !!lotClasses && (node.children || []).some(id => {
        const kid = atlas.nodes[id];
        return kid && (lotClasses.get(id) === 'indoor' || hasIndoorBelow(kid));
    });
    const territories = containers.map(item => {
        const node = item.n;
        const level = Number.isFinite(node.level) ? node.level : 3;
        const cls = node.kind === 'mobile' ? 'mobile' : level === 0 ? 'region' : level === 1 ? 'city' : 'plot';
        const amp = level === 0 ? 0.32 : level === 1 ? 0.26 : 0.21;
        const pure = !node.stops && !isLotNode(node) && !inLotNode(node);
        const wing = !isLotNode(node) && inLotNode(node);
        const inner = pure || wing;
        const dirt = !!(lotInfo && level >= 2 && !hasIndoorBelow(node));
        const seed = hashFold(node.fold);
        return {
            id: node.id,
            key: node.key,
            name: node.name,
            node,
            level,
            cls,
            dirt,
            inner,
            label: inner ? node.name.toUpperCase() : node.name,
            ax: item.ax,
            ay: item.ay,
            r: item.r,
            tint: inkTint(rec, rootFoldOf(node.id)),
            d: blob(item.ax, item.ay, item.r, seed, amp),
            top: blobTop(item.ax, item.ay, item.r, seed, amp),
            amp,
        };
    });

    // journeys: the same dotted legs the 2D chart draws, laid flat on the ground
    const pointFor = id => layout.anchor(id);
    const walks = trailWalks(derived.legs, pointFor);
    const recent = derived.legs.slice().sort((a, b) => b.order - a.order);
    const lastLegKey = recent[0] && recent[0].key;
    const legs = walks.map(({ leg, d }) => ({
        leg,
        d,
        width: Math.min(2.2, 1.2 + leg.count * 0.25),
        last: leg.key === lastLegKey,
        ride: !!(leg.vehicle || leg.mode),
    }));
    // an unfinished journey: the story is still on the road
    if (derived.inTransit && derived.fromId) {
        const from = pointFor(derived.fromId);
        const b = viewBounds();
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
        legs,
        nowKey,
        sky,
        groundKind: dioGroundKind(),
        groundSize: mapGroundSize(),
        roomByKey: new Map(rooms.map(r => [r.key, r])),
        pinByKey: new Map(pins.map(p => [p.key, p])),
        refs: null,
    };
    const camState = ensureDioCam();
    scene.svg = dioSvgMarkup(scene, camState);
    return scene;
}

function dioDefsMarkup(scene) {
    const ts = scene.groundSize;
    const kind = scene.groundKind;
    const tileUrl = dioTileUrl(kind);
    const fallback = DIO_TILE_FALLBACK[kind] || DIO_TILE_FALLBACK.sunny;
    return `${LOT_TILES()}<pattern id="dio-gnd" width="${ts}" height="${ts}" patternUnits="userSpaceOnUse"><rect width="${ts}" height="${ts}" fill="${fallback}"/><image href="${esc(tileUrl)}" width="${ts}" height="${ts}" preserveAspectRatio="none"/></pattern><clipPath id="dio-gclip"><rect id="dio-gclip-rect" x="0" y="0" width="${scene.w}" height="${scene.h}"/></clipPath>`;
}

function dioFlatMarkup(scene) {
    const tint = scene.sky.tint;
    const tintColor = `rgb(${tint.map(v => Math.round(Math.min(1, v) * 255)).join(',')})`;
    const night = scene.sky.night || 0;

    const terrRings = [];
    const terrBlobs = [];
    for (const t of scene.territories) {
        if (t.level === 0) {
            for (let k = 3; k >= 1; k -= 1) {
                terrRings.push(`<path class="mzc-ring r${k}" style="--mzc-tint:${t.tint}" d="${blob(t.ax, t.ay, t.r + k * 15, hashFold(t.node.fold) + k, 0.11)}"/>`);
            }
        }
        terrBlobs.push(`<path class="mzc-terr mzc-${t.cls}${t.dirt ? ' is-dirt' : ''}" data-node="${esc(t.key)}" data-dio-terr="${esc(t.key)}" style="--mzc-tint:${t.tint}" d="${t.d}"/>`);
    }

    const trailEls = [];
    if (trails) {
        for (const t of scene.flat.trails) {
            trailEls.push(`<path class="mzc-plantrail" d="M${f1(t.ax)} ${f1(t.ay)}Q${f1((t.ax + t.bx) / 2 + 14)} ${f1((t.ay + t.by) / 2 - 14)} ${f1(t.bx)} ${f1(t.by)}"/>`);
        }
        for (const t of scene.flat.links) {
            trailEls.push(`<path class="mzc-plantrail" d="M${f1(t.ax)} ${f1(t.ay)}Q${f1((t.ax + t.bx) / 2 + 14)} ${f1((t.ay + t.by) / 2 - 14)} ${f1(t.bx)} ${f1(t.by)}"/>`);
        }
        for (const leg of scene.legs) {
            trailEls.push(`<path class="mzc-leg${leg.ride ? '' : ' is-land'}${leg.last ? ' is-last' : ''}" d="${leg.d}" style="stroke-width:${f1(leg.width)}px"/>`);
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

    return `<rect id="dio-ground" class="dio-ground" x="0" y="0" width="10" height="10" fill="url(#dio-gnd)"/>
<g class="dio-terrs">${terrRings.join('')}${terrBlobs.join('')}</g>
<g class="dio-trails">${trailEls.join('')}</g>
<g class="dio-under">${underGroups.join('')}${freeRings}</g>
<rect class="dio-tint" x="0" y="0" width="10" height="10" fill="${tintColor}" style="mix-blend-mode:multiply"/>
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

function dioSkySvg(cam, sky, hy0, w, h, ang) {
    const pal = sky.palette;
    const zen = cssRgb(pal.zen);
    const hor = cssRgb(pal.hor);
    const night = sky.night || 0;
    const hy = Math.max(1, hy0);
    let o = `<defs><linearGradient id="dio-skg" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="${f1(hy)}"><stop offset="0" stop-color="${zen}"/><stop offset="1" stop-color="${hor}"/></linearGradient><linearGradient id="dio-fogv" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${hor}" stop-opacity=".97"/><stop offset=".5" stop-color="${hor}" stop-opacity=".55"/><stop offset="1" stop-color="${hor}" stop-opacity="0"/></linearGradient><radialGradient id="dio-sunk"><stop offset="0" stop-color="#fff2c0" stop-opacity=".9"/><stop offset=".25" stop-color="#ffd98a" stop-opacity=".45"/><stop offset="1" stop-color="#ffd98a" stop-opacity="0"/></radialGradient><radialGradient id="dio-moonk"><stop offset="0" stop-color="#cfdcff" stop-opacity=".5"/><stop offset="1" stop-color="#cfdcff" stop-opacity="0"/></radialGradient></defs>`;
    o += `<rect width="${f1(w)}" height="${f1(h)}" fill="${hor}"/>`;
    if (hy > 8) {
        o += `<rect width="${f1(w)}" height="${f1(Math.min(h, hy))}" fill="url(#dio-skg)"/>`;
        // The mock's own seeded stars and watcher's mountain ridge (same keys,
        // same dice): stars and a ridge that scrolls with the angle.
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
        const rc = pal.hor.map(v => Math.round(v * (0.55 + 0.25 * (1 - night))));
        let pts = `0,${f1(hy + 2)}`;
        for (let x = 0; x <= w + 30; x += 30) {
            const shifted = x + (ang || 0) * 14;
            const n = dioRnd('ridge', 'a', Math.floor(shifted / 30), 0);
            const m = dioRnd('ridge', 'b', Math.floor(shifted / 90), 0);
            pts += ` ${x},${(hy - 4 - (10 + 22 * m) * (0.4 + 0.6 * n)).toFixed(1)}`;
        }
        pts += ` ${w},${hy + 2}`;
        o += `<polygon points="${pts}" fill="${cssRgb(rc)}"/>`;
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
    if (pin.img) {
        // unique per rendered pin, never per node id: two entries can share a node
        const cid = `dio-pc-${pin.idx}`;
        o += `<clipPath id="${cid}"><circle cx="${f1(q[0])}" cy="${f1(cy)}" r="${f1(rad)}"/></clipPath><image href="${esc(pin.img)}" x="${f1(q[0] - rad)}" y="${f1(cy - rad)}" width="${f1(rad * 2)}" height="${f1(rad * 2)}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${cid})" draggable="false"/>`;
    } else {
        o += `<circle cx="${f1(q[0])}" cy="${f1(cy)}" r="${f1(rad)}" fill="var(--mz-surface-2)"/>${icon('map', q[0], cy, rad * 0.9)}`;
    }
    o += `<circle cx="${f1(q[0])}" cy="${f1(cy)}" r="${f1(rad)}" fill="none" stroke="rgba(240,232,214,.6)" stroke-width="1.5"/>`;
    if (ctx.flagged && ctx.flagged.has(pin.id)) {
        o += `<g class="mzc-flagdot" transform="translate(${f1(q[0] - rad * 0.7)} ${f1(cy - rad * 0.7)})"><circle r="6.5"/><text y="3.2" text-anchor="middle">!</text></g>`;
    }
    o += '</g>';
    return o;
}

function dioFlaggedKeys() {
    if (!flagsShown || !atlas) return null;
    const flagged = new Set();
    const sameFlags = atlas.flags.same.filter(([a, b]) => layout.items[a] || layout.items[b]);
    for (const [a, b] of sameFlags) {
        flagged.add(a);
        flagged.add(b);
    }
    Object.values(atlas.nodes).forEach(node => {
        if (node.resolved) return;
        if (atlas.flags.ambiguous.includes(node.fold) || atlas.flags.mobilePending.includes(node.fold)) flagged.add(node.id);
    });
    return flagged;
}

/** One frame: sky, flat-layer transform/cull, the stand-up stack and the marks. */
function dioFrame() {
    if (!dioScene || !win || win.hidden || !atlas || !dioramaActive()) return;
    const t0 = perfNow();
    const scene = dioScene;
    const refs = scene.refs;
    const root = refs && refs.root;
    if (!root || !root.isConnected) return;
    const w = scene.w;
    const h = scene.h;
    const camState = ensureDioCam();
    if (!camState.placed) {
        const f = fitCamera(viewBounds(), camState, w, h);
        camState.s = f.s;
        camState.fx = f.fx;
        camState.fy = f.fy;
        camState.placed = true;
    }
    const cam = cameraAt(camState, w, h);
    const zw = zoomWalls(cam.s);
    const sz = cam.s * cam.vz;
    const selKey = selectedKey || '';
    const nowKey = scene.nowKey;
    const wallsMode = ['up', 'cutaway', 'down'].includes(settings().mapDioWalls) ? settings().mapDioWalls : 'cutaway';
    const wallpaperOn = settings().mapDioWallpaper !== false;
    const tagsOn = settings().mapDioTags !== false;
    const reduced = !!settings().reducedMotion;

    // 1. sky + horizon
    const hy0 = horizonY(cam);
    paint(refs.sky, dioSkySvg(cam, scene.sky, hy0, w, h, camState.ang));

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
    // the mock's horizon fog: drawn over the flat layer's seam, under the stack
    if (refs.haze) {
        paint(refs.haze, hy0 > -150
            ? `<rect x="0" y="${f1(hy0)}" width="${f1(w)}" height="150" fill="url(#dio-fogv)"/>`
            : '');
    }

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

    // 4. selected territory outlines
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
    const flagged = flagsShown ? dioFlaggedKeys() : null;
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
    paint(refs.stack, stack);

    // 7. floor hit polygons (data only; clicks resolve geometrically)
    let hit = '';
    for (const r of scene.rooms) {
        if (!roomVis.get(r)) continue;
        const q = [[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]].map(([x, y]) => dioProject(cam, x, y, 0));
        hit += `<polygon data-room="${esc(r.key)}" data-node="${esc(r.key)}" points="${q.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ')}" fill="transparent"/>`;
    }
    paint(refs.hit, hit);

    // 8. marks: territory names, tag leaders, room labels, pin labels, tag texts
    let terrNames = '';
    for (const t of scene.territories) {
        const q = dioProject(cam, t.top.x, t.top.y, 0);
        if (q[0] < -220 || q[0] > w + 220 || q[1] < -80 || q[1] > h + 80) continue;
        // container names ride the zoom like the 2D chart's (tiny at a far look)
        if (t.level === 0) {
            const size = clampNum(42 * cam.s, 6, 64);
            if (size < 7) continue;
            terrNames += `<text class="dio-terr-name is-region" x="${f1(q[0])}" y="${f1(q[1])}" text-anchor="middle" font-size="${f1(size)}" stroke-width="${f1(size * 0.06)}">${esc(t.name.toUpperCase())}</text>`;
        } else {
            const size = (t.inner ? 8.2 : 12.5) * cam.s;
            if (size < 6) continue;
            terrNames += `<text class="dio-terr-name ${t.inner ? 'is-inner' : 'is-site'}" x="${f1(q[0])}" y="${f1(q[1])}" text-anchor="middle" font-size="${f1(size)}" stroke-width="${f1(size * 0.32)}">${esc(t.label)}</text>`;
        }
    }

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
    if (tagsOn) {
        const tagOrder = scene.tags.slice().sort((a, b) => (a.kind === 'site' ? 0 : 1) - (b.kind === 'site' ? 0 : 1));
        const placed = [];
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
    paint(refs.marks, `${terrNames}${leaders}${roomLabels}${pinLabels}${tagTexts}`);
    threadsOverlay?.syncDiorama({
        atlas,
        layout,
        scene,
        cam,
        thread: threadsUi?.activeThread() || null,
        last: threadsUi?.activeLast() || null,
        inside: !!insideKey,
    });

    // 9. compass, slider readouts, and keep animating while walls settle
    syncDioValues();
    if (ctx.animating) dioRequestFrame();
    if (PERF_DEBUG && perfNow() - t0 > 24) perfLog('diorama.frame', perfNow() - t0, `(rooms=${scene.rooms.length} pins=${scene.pins.length})`);
}

/* ---------- the diorama's input ---------- */

function dioEventPoint(event) {
    const r = els.chart.getBoundingClientRect();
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
    clampFocus(cam, viewBounds(), prev);
}

function dioZoomAt(cx, cy, factor) {
    const cam = ensureDioCam();
    const prev = { fx: cam.fx, fy: cam.fy };
    const dims = dioScene ? { w: dioScene.w, h: dioScene.h } : dioStageSize();
    const fitS = fitCamera(viewBounds(), cam, dims.w, dims.h).s;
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
    clampFocus(cam, viewBounds(), prev);
}

/** What is under a screen point: a pin (upright disc or its shadow), a room floor, or a territory. */
function dioPickAt(clientX, clientY) {
    if (!dioScene) return null;
    const rect = els.chart.getBoundingClientRect();
    const sx = (clientX - rect.left) * (dioScene.w / Math.max(1, rect.width));
    const sy = (clientY - rect.top) * (dioScene.h / Math.max(1, rect.height));
    const camState = ensureDioCam();
    const cam = cameraAt(camState, dioScene.w, dioScene.h);
    let best = null;
    let bestD = Infinity;
    for (const pin of dioScene.pins) {
        const q = dioProject(cam, pin.x, pin.y, 0);
        const rad = Math.max(10, pin.r * cam.s * 0.9);
        const cy = q[1] - rad * 1.1;
        const d = Math.hypot(sx - q[0], sy - cy);
        if (d <= rad * 1.05 && d < bestD) {
            bestD = d;
            best = pin.key;
        }
    }
    if (best) return { kind: 'pin', key: best };
    const [gx, gy] = dioUnproject(cam, sx, sy);
    for (const r of dioScene.rooms) {
        if (gx >= r.x && gx <= r.x + r.w && gy >= r.y && gy <= r.y + r.h) return { kind: 'room', key: r.key };
    }
    const el = document.elementFromPoint(clientX, clientY);
    const nodeEl = el && el.closest ? el.closest('[data-node]') : null;
    if (nodeEl && nodeEl.dataset && nodeEl.dataset.node) return { kind: 'territory', key: nodeEl.dataset.node };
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
    const rect = els.chart.getBoundingClientRect();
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
    const rect = els.chart.getBoundingClientRect();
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
    const fitS = fitCamera(viewBounds(), cam, w, h).s;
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
    clampFocus(cam, viewBounds(), prevFocus);
    g.prevDist = dist;
    g.prevAngle = angDeg;
    g.prevMid = mid;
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
    select(pick && pick.key ? pick.key : null, false);
}

function onDioWheel(event) {
    if (!dioramaActive() || !dioScene) return;
    event.preventDefault();
    dioCancelAnim();
    const pt = dioEventPoint(event);
    const factor = Math.exp(-event.deltaY * 0.0012);
    dioZoomAt(pt.x, pt.y, factor);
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
    if (win.hidden || !atlas || !layout) return;
    const t0 = perfNow();
    const dims = dioStageSize();
    const width = els.stage.clientWidth || dims.w;
    const height = els.stage.clientHeight || dims.h;
    const cam = ensureDioCam();
    if (!view.placed || !cam.placed) {
        const f = fitCamera(viewBounds(), cam, width, height);
        cam.s = f.s;
        cam.fx = f.fx;
        cam.fy = f.fy;
        cam.placed = true;
        view.placed = true;
    }
    const key = dioMakeSceneKey(width, height);
    const existing = els.chart.querySelector('.mzc.mzc-dio');
    if (!existing || existing !== dioRootEl || dioSceneKey !== key || !dioScene) {
        const tBuild = perfNow();
        const scene = dioBuildScene(width, height, key);
        const wrote = paint(els.chart, scene.svg);
        dioRootEl = els.chart.querySelector('.mzc.mzc-dio');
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

/* LAB-DIORAMA: end diorama block */

function drawChart() {
    if (win.hidden || !atlas) return;
    // LAB-DIORAMA: the diorama is its own renderer; Node/Floorplan and the
    // vehicle deck keep the chart path untouched
    if (dioramaActive()) {
        drawDioramaChart();
        return;
    }
    const t0 = perfNow();
    ensureTerrain();
    const tTerrainEnsure = perfNow() - t0;
    const width = els.stage.clientWidth;
    const height = els.stage.clientHeight;
    if (lastSize && (lastSize.w !== width || lastSize.h !== height)) {
        // the stage resized under us (the window, the rails): keep the view's
        // center rather than letting the content slide off the chart
        view.tx += (width - lastSize.w) / 2;
        view.ty += (height - lastSize.h) / 2;
    }
    lastSize = { w: width, h: height };
    if (!view.placed) {
        fit();
        view.placed = true;
        if (insideKey) insideBaseS = view.s;
    }
    const t1 = perfNow();
    const svg = fullSvg(width, height, insideKey ? 'deck' : 'full');
    const tSvg = perfNow() - t1;
    const markup = (ALIGN_DEBUG ? '<div class="mz-align-badge" data-mz-align-badge></div>' : '')
        + (insideKey ? deckBar() : '') + svg;
    const t2 = perfNow();
    /* The chart is deterministic: while the story sits still (and no scene
       nudges a pin's fade) the markup comes out byte-identical, and the
       write - the parsing and the layout behind it - would change nothing
       on screen. So the write happens only when the text really differs;
       an untouched chart keeps its own, still-bound, elements. */
    const repaint = paint(els.chart, markup);
    const tDom = perfNow() - t2;
    const t3 = perfNow();
    if (repaint) bindChart();
    const tBind = perfNow() - t3;
    syncThreadsChart();
    terrainDirty = true;
    scheduleTerrain();
    if (PERF_DEBUG) perfLog('drawChart.total', perfNow() - t0, `(ensureTerrain=${tTerrainEnsure.toFixed(1)}ms svg=${tSvg.toFixed(1)}ms dom=${tDom.toFixed(1)}ms bind=${tBind.toFixed(1)}ms wrote=${repaint ? 1 : 0} mode=${insideKey ? 'deck' : 'full'})`);
}

/** The deck's exit bar: the ship's name, and the way back to the world. */
function deckBar() {
    const ship = insideKey ? findByKey(insideKey) : null;
    return `<div class="mzc-deckbar"><button type="button" data-mz-map-deckexit title="Back to the world map" aria-label="Back to the world map">\u2190</button><b>${esc(ship ? ship.name : '')}</b><span>inside</span><button type="button" class="mz-btn-ghost" data-mz-map-deckexit>World map</button></div>`;
}

function applyTransform() {
    // LAB-DIORAMA: the diorama's frame paints the world from the camera
    if (dioramaActive()) {
        dioRequestFrame();
        return;
    }
    const chart = els.chart.querySelector('.mzc');
    if (!chart) return;
    const world = chart.querySelector('.mzc-world');
    if (world) world.style.transform = worldMatrix(view);
    chart.dataset.zoom = view.s < 0.5 ? 0 : view.s < 1.1 ? 1 : 2;
    terrainDirty = true;
    lastViewChange = performance.now();
    /* the land draws soft while the hand moves, then once more sharp */
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
        terrainDirty = true;
        scheduleTerrain();
    }, 150);
    scheduleTerrain();
    syncThreadsChart();
}

/** The chart's world extents - finite always. A NaN bounds would flow into
    fitScale (Math.max(0.02, NaN) is NaN), then into the view, and freeze the
    map at translate(NaN NaN). */
function viewBounds() {
    const bounds = activeLayout().bounds;
    if (bounds && [bounds.x0, bounds.x1, bounds.y0, bounds.y1].every(Number.isFinite)) return bounds;
    return { x0: 0, x1: 1, y0: 0, y1: 1 };
}

/** The scale fit() would pick. The zoom floor lives just below it, so every
    map can always zoom back out to its own fitted world - a house and a
    travel world keep their own floors. */
function fitScale() {
    const width = els.stage.clientWidth;
    const height = els.stage.clientHeight;
    const bounds = viewBounds();
    const margin = 70;
    return Math.max(0.02, Math.min(1.25,
        Math.min((width - margin * 2) / Math.max(1, bounds.x1 - bounds.x0),
            (height - margin * 2) / Math.max(1, bounds.y1 - bounds.y0))));
}

const zoomMin = () => Math.min(0.35, fitScale() * 0.85);

/** Where fit() would put the view - the target a glide can fly to. */
function fitTarget() {
    const width = els.stage.clientWidth;
    const height = els.stage.clientHeight;
    const bounds = viewBounds();
    const spanX = bounds.x1 - bounds.x0;
    const spanY = bounds.y1 - bounds.y0;
    const s = fitScale();
    return {
        s,
        tx: width / 2 - (bounds.x0 + spanX / 2) * s,
        ty: height / 2 - (bounds.y0 + spanY / 2) * s + 16,
    };
}

function fit() {
    Object.assign(view, fitTarget());
}

/** Where centerOn() would put the view - the target a glide can fly to. */
function centerTarget(x, y, scale) {
    const width = els.stage.clientWidth;
    const height = els.stage.clientHeight;
    return { s: scale, tx: width / 2 - x * scale, ty: height / 2 - y * scale };
}

function centerOn(x, y, scale) {
    Object.assign(view, centerTarget(x, y, scale));
}

/* The view glides in JS so the land and the chart share every frame. A CSS
   transition here would move the SVG alone while the terrain jumps to the
   final view - the two drifting apart is exactly what "the land is a
   separate picture" feels like. */
let glideRaf = 0;

function glideCancel() {
    if (glideRaf) cancelAnimationFrame(glideRaf);
    glideRaf = 0;
}

function glideTo(target, ms = 420) {
    glideCancel();
    if (settings().reducedMotion) {
        Object.assign(view, target);
        applyTransform();
        return;
    }
    /* a broken view (s = 0, or a NaN from some earlier failure) would make
       the interpolation NaN too - the map freezes at translate(NaN NaN) */
    const from = {
        tx: Number.isFinite(view.tx) ? view.tx : target.tx,
        ty: Number.isFinite(view.ty) ? view.ty : target.ty,
        s: Number.isFinite(view.s) && view.s > 0 ? view.s : target.s,
    };
    const t0 = performance.now();
    const step = now => {
        const k = Math.min(1, (now - t0) / ms);
        const e = 1 - (1 - k) ** 3;
        view.s = from.s * (target.s / from.s) ** e;
        view.tx = from.tx + (target.tx - from.tx) * e;
        view.ty = from.ty + (target.ty - from.ty) * e;
        applyTransform();
        if (k < 1) glideRaf = requestAnimationFrame(step);
        else glideRaf = 0;
    };
    glideRaf = requestAnimationFrame(step);
}

function zoomBy(direction) {
    // LAB-DIORAMA: the diorama's zoom buttons glide the camera's scale
    if (dioramaActive()) {
        const cam = ensureDioCam();
        const dims = dioStageSize();
        const fitS = fitCamera(viewBounds(), cam, dims.w, dims.h).s;
        const next = clampNum(cam.s * (direction > 0 ? 1.35 : 1 / 1.35), zoomFloor(fitS), ZOOM_MAX);
        dioGlideTo({ s: next });
        return;
    }
    const width = els.stage.clientWidth / 2;
    const height = els.stage.clientHeight / 2;
    const next = clamp(view.s * (direction > 0 ? 1.35 : 1 / 1.35), zoomMin(), 6);
    if (insideKey && next < insideBaseS * 0.82) {
        // zooming out of a ship's deck lands back on the world map
        exitInside();
        return;
    }
    glideTo({
        s: next,
        tx: width - (width - view.tx) * (next / view.s),
        ty: height - (height - view.ty) * (next / view.s),
    });
}

/**
 * Enters a vehicle's deck: the chart shows only its rooms - the ship as its
 * own little world. The exit is the bar, Esc, or zooming out past the fit.
 *
 * @param {string} key the vehicle's stable key
 */
function enterInside(key) {
    const node = key && findByKey(key);
    if (!node || node.kind !== 'mobile' || !node.children.length) return;
    insideKey = node.key;
    ensure();
    view.placed = false;
    renderWin();
}

/** Back out to the world map. */
function exitInside() {
    if (!insideKey) return;
    insideKey = null;
    deckLayout = null;
    view.placed = false;
    syncThreadsData();
    renderWin();
}

let pan = null;
let lastClick = { key: null, at: 0 };

function bindChart() {
    const chart = els.chart.querySelector('.mzc');
    if (!chart) return;

    /* a picture that never arrives falls back to the glyph beneath it -
       never a broken-image icon */
    chart.querySelectorAll('image').forEach(image => {
        image.addEventListener('error', () => image.remove());
    });

    /* LAB-FLOORPLAN: hovering a room's pin brings its picture to full
       colour (2.3) - one delegated class toggle, no re-render. The fills
       layer is pointer-events none, so the pin above the picture names it.
       Touch screens have no hover: now and selected carry there. */
    if (!matchMedia('(hover: none)').matches) {
        let hot = null;
        const setHot = key => {
            if (hot === key) return;
            if (hot) chart.querySelector(`.mzc-roomimg[data-room="${CSS.escape(hot)}"]`)?.classList.remove('is-hot');
            hot = key;
            if (hot) chart.querySelector(`.mzc-roomimg[data-room="${CSS.escape(hot)}"]`)?.classList.add('is-hot');
        };
        chart.addEventListener('pointerover', event => {
            const pin = event.target.closest ? event.target.closest('.mzc-pin.is-room') : null;
            setHot(pin ? pin.dataset.node : null);
        });
        chart.addEventListener('pointerleave', () => setHot(null));
    }

    chart.addEventListener('pointerdown', event => {
        if (event.button > 0) return;
        glideCancel();
        pan = { x: event.clientX, y: event.clientY, tx: view.tx, ty: view.ty, moved: false };
        try { chart.setPointerCapture(event.pointerId); } catch { /* the pointer went away mid-gesture */ }
    });
    chart.addEventListener('pointermove', event => {
        if (!pan) return;
        const dx = event.clientX - pan.x;
        const dy = event.clientY - pan.y;
        if (!pan.moved && Math.hypot(dx, dy) < 4) return;
        pan.moved = true;
        chart.classList.add('is-panning');
        view.tx = pan.tx + dx;
        view.ty = pan.ty + dy;
        applyTransform();
    });
    const endPan = event => {
        if (!pan) return;
        const moved = pan.moved;
        pan = null;
        chart.classList.remove('is-panning');
        if (moved) return;
        // Pointer capture retargets pointerup at the canvas - the swallowed
        // target would never name the pin under the cursor. Hit-test at the
        // click's coordinates instead.
        const under = document.elementFromPoint(event.clientX, event.clientY);
        // the interior count badge is its own door: straight into the deck
        const deckTap = under && under.closest ? under.closest('[data-mz-deckenter]') : null;
        if (deckTap) {
            const owner = deckTap.closest('[data-node]');
            const vehicle = owner ? findByKey(owner.dataset.node) : null;
            if (vehicle && vehicle.kind === 'mobile') {
                enterInside(vehicle.key);
                return;
            }
        }
        const hit = under && under.closest ? under.closest('[data-node]') : null;
        const key = hit ? hit.dataset.node : null;
        // A second click on one ship steps inside it - a real dblclick event
        // can never fire here, the first click's re-render replaces the node.
        const pair = key && key === lastClick.key && Date.now() - lastClick.at < 450;
        lastClick = pair ? { key: null, at: 0 } : { key, at: Date.now() };
        const node = pair ? findByKey(key) : null;
        if (node && node.kind === 'mobile') {
            enterInside(node.key);
            return;
        }
        select(key, false);
    };
    chart.addEventListener('pointerup', endPan);
    chart.addEventListener('pointercancel', () => {
        pan = null;
        chart.classList.remove('is-panning');
    });
    chart.addEventListener('wheel', event => {
        event.preventDefault();
        glideCancel();
        const rect = chart.getBoundingClientRect();
        const px = event.clientX - rect.left;
        const py = event.clientY - rect.top;
        const factor = Math.exp(-event.deltaY * 0.0016);
        const next = clamp(view.s * factor, zoomMin(), 6);
        if (insideKey && next < insideBaseS * 0.82) {
            exitInside();
            return;
        }
        view.tx = px - (px - view.tx) * (next / view.s);
        view.ty = py - (py - view.ty) * (next / view.s);
        view.s = next;
        applyTransform();
    }, { passive: false });

    chart.querySelectorAll('.mzc-pin, .mzc-ship, .mzc-stopmark').forEach(pin => {
        pin.addEventListener('keydown', event => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                select(pin.dataset.node, true);
            }
        });
    });
}

function select(key, panThere) {
    const node = key ? findByKey(key) : null;
    selectedKey = node ? key : null;
    visitsExpanded = false;

    // The chart follows the selection: a room (or a stop on a trail) steps
    // into its ship's deck, another ship swaps the deck, a place on the
    // ground steps back out to the world. Picking the ship itself just
    // opens its card - the second click steps inside.
    if (node && atlas) {
        let at = node;
        while (at && at.kind !== 'mobile') at = at.parentId ? atlas.nodes[at.parentId] : null;
        const ship = at && at.children.length ? at : null;
        // enter on a room of another ship, or on a ship while already below
        // decks (shuffling vehicles swaps the deck); on the world the ship's
        // first click stays a card
        if (ship && insideKey !== ship.key && (ship !== node || insideKey)) {
            enterInside(ship.key);
            return;
        }
        if (!ship && insideKey) exitInside();
    }

    if (panThere && selectedKey) {
        const item = anchorOf(selectedKey);
        if (item) {
            if (dioramaActive()) {
                // LAB-DIORAMA: a rail/card pick glides the camera to the place
                const cam = ensureDioCam();
                dioGlideTo({ fx: item.ax, fy: item.ay, s: Math.max(cam.s, item.pin ? 1.4 : 0.9) });
            } else {
                glideTo(centerTarget(item.ax, item.ay, Math.max(view.s, item.pin ? 1.4 : 0.9)));
            }
        }
    }
    renderIndex();
    renderDetail();
    drawChart();
    requestAnimationFrame(applyTransform);
}

/* ---------- wiring ---------- */

function wireWidget() {
    widget.addEventListener('click', event => {
        if (drag && drag.moved) return;
        const zoom = event.target.closest('[data-mz-mini-zoom]');
        if (zoom) {
            stepMiniZoom(Number(zoom.dataset.mzMiniZoom));
            return;
        }
        if (event.target.closest('[data-mz-map-open]')) openMapWin();
    });
    els.mini?.addEventListener('wheel', event => {
        if (els.mini.hidden) return;
        event.preventDefault();
        stepMiniZoom(event.deltaY < 0 ? 1 : -1);
    }, { passive: false });
    wireDrag();
}

/** The minimap's crop zoom: one step closer or further out, remembered. */
function stepMiniZoom(direction) {
    const next = clamp((Number(settings().mapMiniZoom) || 1) * (direction > 0 ? 1.25 : 0.8), 0.6, 2.2);
    settings().mapMiniZoom = Math.round(next * 100) / 100;
    saveSettings();
    paintMini();
}

/* The minimap's corner grip: the window grows to whatever the user wants
   and remembers it. Its own capture, and no bubbling to the window's drag. */
function wireMiniResize() {
    els.miniGrip?.addEventListener('pointerdown', event => {
        if (event.button > 0) return;
        event.preventDefault();
        event.stopPropagation();
        miniSizing = true;
        const start = {
            x: event.clientX,
            y: event.clientY,
            w: widget.offsetWidth,
            h: els.mini.offsetHeight,
        };
        els.miniGrip.setPointerCapture(event.pointerId);
        const move = event => {
            widget.style.width = `${clamp(start.w + event.clientX - start.x, 180, 420)}px`;
            els.mini.style.height = `${clamp(start.h + event.clientY - start.y, 110, 380)}px`;
        };
        const up = () => {
            els.miniGrip.removeEventListener('pointermove', move);
            els.miniGrip.removeEventListener('pointerup', up);
            miniSizing = false;
            settings().mapMiniSize = {
                w: parseFloat(widget.style.width) || 0,
                h: parseFloat(els.mini.style.height) || 0,
            };
            saveSettings();
            positionWidget();
        };
        els.miniGrip.addEventListener('pointermove', move);
        els.miniGrip.addEventListener('pointerup', up);
    });
}

/* The minimap window drags by ANY spot on it - the 4px threshold separates
   a drag from a click, and the widget's click handler drops clicks after
   one. What used to eat the pointer was the NATIVE image drag: a pin's
   picture is draggable like any image, and grabbing one cancelled the
   pointer mid-press. A dragstart here is never a drag there. */
function wireDrag() {
    widget.addEventListener('dragstart', event => event.preventDefault());
    widget.addEventListener('pointerdown', event => {
        if (event.button > 0) return;
        const rect = widget.getBoundingClientRect();
        const frameRect = frameEl.getBoundingClientRect();
        drag = {
            pointerId: event.pointerId,
            dx: event.clientX - rect.left,
            dy: event.clientY - rect.top,
            x0: event.clientX,
            y0: event.clientY,
            moved: false,
            fx: frameRect.left,
            fy: frameRect.top,
        };
    });
    widget.addEventListener('pointermove', event => {
        if (!drag) return;
        if (!drag.moved && Math.hypot(event.clientX - drag.x0, event.clientY - drag.y0) < 4) return;
        if (!drag.moved) {
            drag.moved = true;
            /* Capture only once this IS a drag. Capturing on pointerdown
               would retarget the click at the widget and every button on it
               would go dead. */
            try { widget.setPointerCapture(drag.pointerId); } catch { /* the pointer went away mid-gesture */ }
        }
        widget.classList.add('is-dragging');
        const x = clamp(event.clientX - drag.fx - drag.dx, EDGE, frameEl.clientWidth - widget.offsetWidth - EDGE);
        const y = clamp(event.clientY - drag.fy - drag.dy, EDGE, frameEl.clientHeight - widget.offsetHeight - EDGE);
        widget.style.left = `${x}px`;
        widget.style.top = `${y}px`;
    });
    const endDrag = () => {
        if (!drag) return;
        const moved = drag.moved;
        widget.classList.remove('is-dragging');
        if (moved) {
            settings().mapPos = {
                x: parseFloat(widget.style.left) || 0,
                y: parseFloat(widget.style.top) || 0,
            };
            saveSettings();
        }
        setTimeout(() => { drag = null; }, 0);
    };
    widget.addEventListener('pointerup', endDrag);
    widget.addEventListener('pointercancel', endDrag);
}

/** The window's spot: the saved one, else the bottom-left corner. */
function positionWidget() {
    if (!widget || widget.hidden || drag) return;

    const frameW = frameEl?.clientWidth || window.innerWidth;
    const frameH = frameEl?.clientHeight || window.innerHeight;
    const pos = settings().mapPos;
    const saved = pos && Number.isFinite(pos.x) && Number.isFinite(pos.y);

    const x = clamp(saved ? pos.x : EDGE, EDGE, Math.max(EDGE, frameW - widget.offsetWidth - EDGE));
    const y = clamp(saved ? pos.y : frameH - widget.offsetHeight - EDGE, EDGE, Math.max(EDGE, frameH - widget.offsetHeight - EDGE));

    widget.style.left = `${x}px`;
    widget.style.top = `${y}px`;
}

/* ---------- the full window: move, resize, remember ---------- */

/**
 * Pins the window to an explicit box (left/top/width/height inline) - the
 * state a drag or resize leaves it in, versus the CSS default of centred.
 */
function placeWinExplicit() {
    if (win.classList.contains('is-placed')) return;
    const rect = win.getBoundingClientRect();
    const frameRect = frameEl.getBoundingClientRect();
    win.classList.add('is-placed');
    win.style.left = `${rect.left - frameRect.left}px`;
    win.style.top = `${rect.top - frameRect.top}px`;
    win.style.width = `${rect.width}px`;
    win.style.height = `${rect.height}px`;
}

function resetWinPlace() {
    win.classList.remove('is-placed');
    win.style.left = win.style.top = win.style.width = win.style.height = '';
}

function saveWinPlace() {
    if (!win.classList.contains('is-placed')) return;
    settings().mapWinPos = {
        x: parseFloat(win.style.left) || 0,
        y: parseFloat(win.style.top) || 0,
    };
    settings().mapWinSize = {
        w: parseFloat(win.style.width) || 0,
        h: parseFloat(win.style.height) || 0,
    };
    saveSettings();
}

/** The window's remembered box, kept inside the frame - or the centred default. */
function applyWinPlace() {
    if (!win || win.hidden || winDrag || winSizing) return;

    if (window.innerWidth <= NARROW) {
        resetWinPlace();
        return;
    }

    const pos = settings().mapWinPos;
    const size = settings().mapWinSize;
    const hasPlace = !!pos && Number.isFinite(pos.x) && Number.isFinite(pos.y);
    const hasSize = !!size && Number.isFinite(size.w) && Number.isFinite(size.h);
    if (!hasPlace && !hasSize) return;

    placeWinExplicit();
    if (hasSize) {
        win.style.width = `${clamp(size.w, 680, Math.max(680, frameEl.clientWidth - 2 * EDGE))}px`;
        win.style.height = `${clamp(size.h, 440, Math.max(440, frameEl.clientHeight - 2 * EDGE))}px`;
    }
    if (hasPlace) {
        win.style.left = `${clamp(pos.x, EDGE, Math.max(EDGE, frameEl.clientWidth - win.offsetWidth - EDGE))}px`;
        win.style.top = `${clamp(pos.y, EDGE, Math.max(EDGE, frameEl.clientHeight - win.offsetHeight - EDGE))}px`;
    }
}

/* The full map window moves by its header and resizes by its corner. The
   header's own controls still click - the threshold separates the two. */
function wireWinDrag() {
    win.addEventListener('dragstart', event => event.preventDefault());

    els.winHead?.addEventListener('pointerdown', event => {
        if (event.button > 0 || event.target.closest('input, textarea')) return;
        winDrag = {
            pointerId: event.pointerId,
            dx: event.clientX - win.getBoundingClientRect().left,
            dy: event.clientY - win.getBoundingClientRect().top,
            x0: event.clientX,
            y0: event.clientY,
            moved: false,
        };
    });
    els.winHead?.addEventListener('pointermove', event => {
        if (!winDrag) return;
        if (!winDrag.moved && Math.hypot(event.clientX - winDrag.x0, event.clientY - winDrag.y0) < 4) return;
        if (!winDrag.moved) {
            winDrag.moved = true;
            /* Capture only once this IS a drag: a capture on pointerdown
               would retarget the click and kill the header's own buttons
               (close, detail depth). */
            placeWinExplicit();
            try { els.winHead.setPointerCapture(winDrag.pointerId); } catch { /* the pointer went away mid-gesture */ }
        }
        win.classList.add('is-moving');
        const frameRect = frameEl.getBoundingClientRect();
        const x = clamp(event.clientX - frameRect.left - winDrag.dx, EDGE, frameEl.clientWidth - win.offsetWidth - EDGE);
        const y = clamp(event.clientY - frameRect.top - winDrag.dy, EDGE, frameEl.clientHeight - win.offsetHeight - EDGE);
        win.style.left = `${x}px`;
        win.style.top = `${y}px`;
    });
    const endMove = () => {
        if (!winDrag) return;
        const moved = winDrag.moved;
        win.classList.remove('is-moving');
        if (moved) saveWinPlace();
        setTimeout(() => { winDrag = null; }, 0);
    };
    els.winHead?.addEventListener('pointerup', endMove);
    els.winHead?.addEventListener('pointercancel', endMove);

    /* A double-click on the header puts the window back to centre. */
    els.winHead?.addEventListener('dblclick', event => {
        if (event.target.closest('button, input, textarea')) return;
        settings().mapWinPos = null;
        settings().mapWinSize = null;
        saveSettings();
        resetWinPlace();
    });

    els.winGrip?.addEventListener('pointerdown', event => {
        if (event.button > 0) return;
        event.preventDefault();
        event.stopPropagation();
        placeWinExplicit();
        winSizing = true;
        const start = { x: event.clientX, y: event.clientY, w: win.offsetWidth, h: win.offsetHeight };
        els.winGrip.setPointerCapture(event.pointerId);
        const move = event => {
            const frameRect = frameEl.getBoundingClientRect();
            const rect = win.getBoundingClientRect();
            win.style.width = `${clamp(start.w + event.clientX - start.x, 680, Math.max(680, frameRect.right - rect.left - EDGE))}px`;
            win.style.height = `${clamp(start.h + event.clientY - start.y, 440, Math.max(440, frameRect.bottom - rect.top - EDGE))}px`;
            /* the chart and the land re-render at the new size as it grows -
               CSS-stretching would scale the blobs but leave the terrain at
               its old pixels */
            if (!resizeQueued) {
                resizeQueued = true;
                requestAnimationFrame(() => {
                    resizeQueued = false;
                    drawChart();
                });
            }
        };
        const up = () => {
            els.winGrip.removeEventListener('pointermove', move);
            els.winGrip.removeEventListener('pointerup', up);
            winSizing = false;
            drawChart();
            saveWinPlace();
        };
        els.winGrip.addEventListener('pointermove', move);
        els.winGrip.addEventListener('pointerup', up);
    });
}

/* ---------- the map menu (v2.18.1): popovers, the turn dial, the hint ---------- */

/** The popover panel a Layers / Style button controls. */
function popoverPanel(button) {
    if (!win || !button) return null;
    const name = button.dataset.mzMapPop;
    return win.querySelector(`[data-mz-map-pop-panel="${name}"]`);
}

/** Closes the open popover; with returnFocus, focus goes back to its button. */
function closePopover(returnFocus = false) {
    if (!openPopover) return false;
    const button = openPopover;
    openPopover = null;
    const panel = popoverPanel(button);
    if (panel) panel.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    if (returnFocus) button.focus?.();
    return true;
}

/** Opens one popover (closing the other); a second press closes it again. */
function togglePopover(button) {
    const opening = openPopover !== button;
    closePopover(false);
    if (!opening) return;
    const panel = popoverPanel(button);
    if (!panel) return;
    panel.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    openPopover = button;
    const first = [...panel.querySelectorAll('button')].find(item => !item.disabled && !item.hidden && !item.closest('[hidden]'));
    first?.focus?.();
}

function hideHint() {
    if (hintTimer) clearTimeout(hintTimer);
    hintTimer = 0;
    if (els?.hint) {
        els.hint.hidden = true;
        els.hint.classList.remove('is-off');
    }
}

/** The gesture hint: the first three diorama entries only, fading after 9 s. */
function updateHintToast() {
    if (!els?.hint) return;
    const showable = mapMode() === 'diorama' && !insideKey && !!win && !win.hidden;
    if (!showable) {
        hideHint();
        return;
    }
    if (hintShownThisOpen) return;
    if (!hintShouldShow(mapDioHintsSeen(), HINT_MAX)) return;
    hintShownThisOpen = true;
    addMapDioHint();
    els.hint.hidden = false;
    els.hint.classList.remove('is-off');
    if (hintTimer) clearTimeout(hintTimer);
    hintTimer = setTimeout(() => {
        hintTimer = 0;
        els?.hint?.classList.add('is-off');
    }, 9000);
}

/** Wires the popovers, the mode tabs' keyboard moves and the turn dial. */
function wireHud() {
    if (!win) return;

    // The overlay's Escape handler runs in the document capture phase (it
    // closes floats, the map window, the scene...): catch Escape one level
    // up so an open popover closes first and the window stays.
    window.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || !win || win.hidden || !openPopover) return;
        event.preventDefault();
        event.stopPropagation();
        closePopover(true);
    }, true);

    // a click outside either tool closes the open popover
    document.addEventListener('click', event => {
        if (!openPopover || !win || win.hidden) return;
        const target = event.target;
        if (target && target.closest && target.closest('.mz-map-tool') && win.contains(target)) return;
        closePopover(false);
    });

    // tabs: arrows move focus (roving tabindex); Enter / Space select natively
    els.tabs?.addEventListener('keydown', event => {
        const items = [...els.tabs.querySelectorAll('[role="tab"]')];
        const at = items.indexOf(document.activeElement);
        if (at < 0) return;
        let next = null;
        if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (at + 1) % items.length;
        else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (at - 1 + items.length) % items.length;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = items.length - 1;
        else return;
        event.preventDefault();
        items.forEach((tab, i) => { tab.tabIndex = i === next ? 0 : -1; });
        items[next].focus();
    });

    wireDial();
}

/** The turn dial: drag anywhere on it to turn, double-click resets, arrows step. */
function wireDial() {
    const dial = els.dial;
    if (!dial) return;

    const applyAngle = angle => {
        const cam = ensureDioCam();
        cam.ang = normAngle(angle);
        syncDioValues();
        dioRequestFrame();
    };

    dial.addEventListener('pointerdown', event => {
        if (event.button > 0 || !dioramaActive()) return;
        event.stopPropagation();
        dioCancelTurn();
        const rect = dial.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        dialDrag = {
            pointerId: event.pointerId,
            x: cx,
            y: cy,
            last: pointerAngle(cx, cy, event.clientX, event.clientY),
            ang: (dioCam || ensureDioCam()).ang,
        };
        dial.classList.add('is-drag');
        try { dial.setPointerCapture(event.pointerId); } catch { /* the pointer went away */ }
    });

    dial.addEventListener('pointermove', event => {
        if (!dialDrag || event.pointerId !== dialDrag.pointerId) return;
        const angle = pointerAngle(dialDrag.x, dialDrag.y, event.clientX, event.clientY);
        dialDrag.ang = dialTurn(dialDrag.ang, angleStep(dialDrag.last, angle));
        dialDrag.last = angle;
        applyAngle(dialDrag.ang);
    });

    const endDrag = event => {
        if (!dialDrag || event.pointerId !== dialDrag.pointerId) return;
        dialDrag = null;
        dial.classList.remove('is-drag');
        try { dial.releasePointerCapture(event.pointerId); } catch { /* already released */ }
    };
    dial.addEventListener('pointerup', endDrag);
    dial.addEventListener('pointercancel', endDrag);
    dial.addEventListener('lostpointercapture', endDrag);

    dial.addEventListener('dblclick', event => {
        if (!dioramaActive()) return;
        event.preventDefault();
        dioCancelTurn();
        applyAngle(DIAL_RESET);
    });

    dial.addEventListener('keydown', event => {
        if (!dioramaActive()) return;
        let step = 0;
        if (event.key === 'ArrowRight' || event.key === 'ArrowUp') step = 5;
        else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') step = -5;
        else return;
        event.preventDefault();
        event.stopPropagation();
        if (event.shiftKey) step *= 3;
        dioCancelTurn();
        const cam = ensureDioCam();
        applyAngle(cam.ang + step);
    });
}

function wireWin() {
    win.addEventListener('click', event => {
        const button = event.target.closest('button');
        if (!button) return;

        if (button.dataset.mzMapPop !== undefined) {
            togglePopover(button);
        } else if (button.hasAttribute('data-mz-map-close')) {
            closeMapWin();
        } else if (button.hasAttribute('data-mz-map-deckexit')) {
            exitInside();
        } else if (button.dataset.mzMapInside !== undefined) {
            enterInside(button.dataset.mzMapInside);
        } else if (button.dataset.mzMapTwist !== undefined) {
            twistState.set(button.dataset.mzMapTwist, button.getAttribute('aria-expanded') !== 'true');
            renderIndex();
        } else if (button.hasAttribute('data-mz-map-more')) {
            visitsExpanded = !visitsExpanded;
            renderDetail();
        } else if (button.hasAttribute('data-mz-map-pick') || button.dataset.mzMapPick !== undefined) {
            select(button.dataset.mzMapPick, true);
        } else if (button.dataset.mzMapDepth) {
            const order = [2, 3, 4, 99];
            const at = order.indexOf(depthValue());
            settings().mapDepth = order[clamp(at + Number(button.dataset.mzMapDepth), 0, 3)];
            saveSettings();
            ensure();
            view.placed = false;
            renderWin();
        } else if (button.dataset.mzMapMode !== undefined) {
            // LAB-DIORAMA: the three mode tabs; Floorplan and Diorama share
            // one layout (the cache key stays plan-on), so ensure() keeps it.
            const next = button.dataset.mzMapMode;
            if (['node', 'floorplan', 'diorama'].includes(next)) {
                closePopover(false);
                if (next !== 'diorama') dioCancelAnim();
                settings().mapMode = next;
                saveSettings();
                ensure();
                renderWin();
            }
        } else if (button.dataset.mzMapLook) {
            settings().mapTerrain = button.dataset.mzMapLook;
            saveSettings();
            renderWin();
        } else if (button.hasAttribute('data-mz-map-anim')) {
            settings().mapTerrainAnim = !settings().mapTerrainAnim;
            saveSettings();
            syncLookChips();
            terrainDirty = true;
            scheduleTerrain();
        } else if (button.dataset.mzMapLayer) {
            const layer = button.dataset.mzMapLayer;
            if (layer === 'trails') trails = !trails;
            else if (layer === 'flags') flagsShown = !flagsShown;
            else if (layer === 'fog' && settings().mapTerrain !== 'flat') {
                settings().mapTerrainFog = !settings().mapTerrainFog;
                saveSettings();
            }
            button.setAttribute('aria-pressed', String(
                layer === 'trails' ? trails : layer === 'flags' ? flagsShown : !!settings().mapTerrainFog));
            renderWin();
        } else if (button.dataset.mzMapZoom) {
            zoomBy(Number(button.dataset.mzMapZoom));
        } else if (button.hasAttribute('data-mz-map-fit')) {
            if (dioramaActive()) {
                // LAB-DIORAMA: Fit frames the projected world, keeping angle and tilt
                const cam = ensureDioCam();
                const dims = dioStageSize();
                dioGlideTo(fitCamera(viewBounds(), cam, dims.w, dims.h));
            } else {
                glideTo(fitTarget());
            }
        } else if (button.hasAttribute('data-mz-map-now')) {
            const item = (insideKey ? activeLayout().anchor(derived?.nowId || '') : nowAnchor()) || null;
            if (item) {
                if (dioramaActive()) {
                    const cam = ensureDioCam();
                    dioGlideTo({ fx: item.ax, fy: item.ay, s: Math.max(cam.s, 1.3) });
                } else {
                    glideTo(centerTarget(item.ax, item.ay, Math.max(view.s, 1.3)));
                }
            }
        } else if (button.dataset.mzDioTurn !== undefined) {
            // LAB-DIORAMA: the eased 45 degree turn
            dioTurnBy(Number(button.dataset.mzDioTurn) || 0);
        } else if (button.dataset.mzGround !== undefined) {
            // the Style popover's ground swatches: same values as the select
            if (MAP_GROUNDS.includes(button.dataset.mzGround)) {
                settings().mapGround = button.dataset.mzGround;
                saveSettings();
                renderWin();
            }
        } else if (button.dataset.mzDioWalls !== undefined) {
            if (['up', 'cutaway', 'down'].includes(button.dataset.mzDioWalls)) {
                settings().mapDioWalls = button.dataset.mzDioWalls;
                saveSettings();
                syncLookChips();
                dioRequestFrame();
            }
        } else if (button.dataset.mzDioToggle !== undefined) {
            if (button.dataset.mzDioToggle === 'wallpaper') settings().mapDioWallpaper = settings().mapDioWallpaper === false;
            else if (button.dataset.mzDioToggle === 'tags') settings().mapDioTags = settings().mapDioTags === false;
            saveSettings();
            syncLookChips();
            dioRequestFrame();
        }
    });

    win.addEventListener('click', event => {
        const keyToggle = event.target.closest('[data-mz-map-keytoggle]');
        if (keyToggle) {
            keyOpen = !keyOpen;
            renderKey();
            return;
        }
        const edit = event.target.closest('[data-mz-map-edit]');
        if (edit) {
            // the pencil: the narration pane's own scene editor - jump to
            // the turn, then press its pencil (the scene is corrected there)
            const index = Number(edit.dataset.mzMapEdit);
            if (Number.isInteger(index) && index >= 0) {
                closeMapWin();
                gotoTurn?.(index);
                document.querySelector(`[data-mz-action="scene-edit"][data-mz-scene-at="${index}"]`)?.click();
            }
            return;
        }
        const goto = event.target.closest('[data-mz-map-goto]');
        if (!goto) return;
        const index = Number(goto.dataset.mzMapGoto);
        if (Number.isInteger(index) && index >= 0) {
            closeMapWin();
            gotoTurn?.(index);
        }
    });

    els.find?.addEventListener('input', renderIndex);
    els.find?.addEventListener('keydown', event => {
        if (event.key === 'Enter') {
            const first = els.index.querySelector('[data-mz-map-pick]');
            if (first) select(first.dataset.mzMapPick, true);
        }
    });

    win.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        if (closePopover(true)) {
            event.stopPropagation();
            return;
        }
        if (insideKey) exitInside();
        else closeMapWin();
    });

    // LAB-DIORAMA: the camera dock's tilt slider drives the camera live
    els.dio?.addEventListener('input', event => {
        const input = event.target.closest('[data-mz-dio="elev"]');
        if (!input) return;
        const cam = ensureDioCam();
        dioCancelAnim();
        cam.elev = clampNum(Number(input.value), TILT_MIN, TILT_MAX);
        dioRequestFrame();
    });

    // LAB-DIORAMA: Q / E turn 15 degrees while the map is open and not typing
    window.addEventListener('keydown', event => {
        if (!win || win.hidden || mapMode() !== 'diorama' || insideKey) return;
        if (event.metaKey || event.ctrlKey || event.altKey) return;
        const target = event.target;
        if (target && target.closest && target.closest('input, textarea, select, [contenteditable="true"]')) return;
        if (event.key === 'q' || event.key === 'Q') {
            event.preventDefault();
            dioTurnBy(-15);
        } else if (event.key === 'e' || event.key === 'E') {
            event.preventDefault();
            dioTurnBy(15);
        }
    });
}
