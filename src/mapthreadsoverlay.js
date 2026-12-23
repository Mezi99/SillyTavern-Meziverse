/**
 * Threads / Last seen drawing layer.
 *
 * Two surfaces, one visual language:
 *  - ground geometry (thread lines, stop rings, Last seen rings) is inserted
 *    into the chart's world group (Node / Floorplan) or the Diorama's flat
 *    layer, so it transforms / tilts with the map and sits under floors,
 *    walls and pins;
 *  - upright marks (ordinal chips, the latest initial badge, Last seen name
 *    pills) live in a stage-sized screen-space SVG overlay, so they keep
 *    their size at every zoom and tilt.
 *
 * It also applies the quieting classes to the map's own pins, room pictures
 * and labels. Nothing in mapdata.js is changed.
 */

import {
    cameraAt,
    flattenWorld,
    project as dioProject,
    roomGeometry,
    zoomWalls,
} from './mapiso.js';
import { ordinalLabel, threadSegments } from './mapthreads.js';
import { castImages, imageSource } from './st.js';
import { onLibraryChange, resolvePosterPortrait } from './library.js';

const esc = value => String(value ?? '').replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
const SVG_NS = 'http://www.w3.org/2000/svg';
const f1 = v => Math.round(Number(v) * 10) / 10;
const PILL_H = 22;
const PILL_GAP = 3;

let measureCtx = null;
function textWidth(text, size = 10.5, weight = 650) {
    if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
    measureCtx.font = `${weight} ${size}px Inter, system-ui, sans-serif`;
    return measureCtx.measureText(String(text ?? '')).width;
}

function paintSvg(el, markup) {
    if (!el || el.__mzPaint === markup) return false;
    el.__mzPaint = markup;
    el.innerHTML = markup;
    return true;
}

function boxHit(a, b) {
    return a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
}

/** A stable geometry snapshot for every stop node id in a layout. */
function makeAnchors(layout) {
    const flat = flattenWorld(layout);
    const map = new Map();
    for (const room of flat.rooms) {
        map.set(room.nodeId, {
            kind: 'room',
            nodeId: room.nodeId,
            key: room.key,
            name: room.name,
            cx: room.x + room.w / 2,
            cy: room.y + room.h / 2,
            x: room.x,
            y: room.y,
            w: room.w,
            h: room.h,
            roomKey: room.key,
            height: roomGeometry({ name: room.name, cls: room.cls }).height,
        });
    }
    for (const pin of flat.pins) {
        if (!map.has(pin.nodeId)) {
            map.set(pin.nodeId, {
                kind: 'pin',
                nodeId: pin.nodeId,
                key: pin.key,
                name: pin.name,
                cx: pin.x,
                cy: pin.y,
                x: pin.x,
                y: pin.y,
                w: 0,
                h: 0,
                r: Math.max(12, Number(pin.r) || 17),
            });
        }
    }
    for (const plate of flat.plates) {
        if (!map.has(plate.id)) {
            map.set(plate.id, {
                kind: 'pin',
                nodeId: plate.id,
                key: plate.key,
                name: plate.name,
                cx: plate.ax,
                cy: plate.ay,
                x: plate.ax,
                y: plate.ay,
                w: 0,
                h: 0,
                r: Math.max(24, Number(plate.box?.w) * 0.2 || 28),
            });
        }
    }
    const items = layout?.items || {};
    for (const [id, item] of Object.entries(items)) {
        if (map.has(id) || item.room) continue;
        const node = item.n || {};
        map.set(id, {
            kind: 'pin',
            nodeId: id,
            key: node.key || '',
            name: node.name || '',
            cx: item.ax,
            cy: item.ay,
            x: item.ax,
            y: item.ay,
            w: 0,
            h: 0,
            r: Math.max(14, Number(item.r) || 17),
        });
    }
    return { flat, anchors: map };
}

/* Screen geometry of one anchor in the 2D chart or the Diorama. */
function screenOf(anchor, ctx) {
    const mode = ctx.kind;
    if (mode === 'chart') {
        const v = ctx.view;
        const s = v.s;
        if (!anchor) return null;
        if (anchor.kind === 'room') {
            const x0 = v.tx + anchor.x * s;
            const y0 = v.ty + anchor.y * s;
            const x1 = v.tx + (anchor.x + anchor.w) * s;
            const y1 = v.ty + (anchor.y + anchor.h) * s;
            const pad = 7 * s;
            return {
                cx: (x0 + x1) / 2,
                cy: (y0 + y1) / 2,
                chip: [x0 - pad, y0 - pad],
                top: [(x0 + x1) / 2, y0 - pad],
                ring: { x: x0 - pad, y: y0 - pad, w: (x1 - x0) + pad * 2, h: (y1 - y0) + pad * 2, r: 7 * s },
            };
        }
        const cx = v.tx + anchor.cx * s;
        const cy = v.ty + anchor.cy * s;
        const rad = Math.max(10 * s, anchor.r * s * 0.9);
        const rr = Math.max(rad + 10 * s, 14 * s);
        return {
            cx,
            cy,
            chip: [cx - rr * 0.72, cy - rr * 0.72],
            top: [cx, cy - rr],
            ring: { cx, cy, r: rr },
        };
    }
    // Diorama
    const cam = ctx.cam;
    if (!anchor) return null;
    if (anchor.kind === 'room') {
        const z = anchor.height * ctx.zw;
        const ringPts = [
            [anchor.x - 7, anchor.y - 7], [anchor.x + anchor.w + 7, anchor.y - 7],
            [anchor.x + anchor.w + 7, anchor.y + anchor.h + 7], [anchor.x - 7, anchor.y + anchor.h + 7],
        ].map(([x, y]) => dioProject(cam, x, y, 0));
        const minX = Math.min(...ringPts.map(p => p[0]));
        const minY = Math.min(...ringPts.map(p => p[1]));
        const topPts = [
            [anchor.x, anchor.y], [anchor.x + anchor.w, anchor.y],
            [anchor.x + anchor.w, anchor.y + anchor.h], [anchor.x, anchor.y + anchor.h],
        ].map(([x, y]) => dioProject(cam, x, y, z));
        const topMinY = Math.min(...topPts.map(p => p[1]));
        const topC = dioProject(cam, anchor.cx, anchor.cy, z);
        return {
            cx: topC[0],
            cy: topC[1],
            chip: [minX - 1, minY - 3],
            top: [topC[0], Math.min(topMinY, topC[1])],
            ring: null,
        };
    }
    const q = dioProject(cam, anchor.cx, anchor.cy, 0);
    const rad = Math.max(10, anchor.r * cam.s * 0.9);
    return {
        cx: q[0],
        cy: q[1],
        chip: [q[0] - rad * 0.95, q[1] - rad * 2.15],
        top: [q[0], q[1] - rad * 2.15],
        ring: null,
    };
}

function ringMarkup(anchor, cls, last) {
    if (anchor.kind === 'room') {
        return `<rect class="${cls}${last ? ' is-last' : ''}" x="${f1(anchor.x - 7)}" y="${f1(anchor.y - 7)}" width="${f1(anchor.w + 14)}" height="${f1(anchor.h + 14)}" rx="7"/>`;
    }
    const r = Math.max(1, (anchor.r || 17) + 10);
    return `<circle class="${cls}${last ? ' is-last' : ''}" cx="${f1(anchor.cx)}" cy="${f1(anchor.cy)}" r="${f1(r)}"/>`;
}

function buildThreadGround(person, anchors, zoom) {
    const stops = person?.stops || [];
    if (!stops.length) return '';
    let rings = '';
    let segs = '';
    const unique = new Set(stops);
    for (const nodeId of unique) {
        const a = anchors.get(nodeId);
        if (!a) continue;
        rings += ringMarkup(a, 'mz-tg-ring', stops[stops.length - 1] === nodeId);
    }
    const segsList = threadSegments(person);
    const oldBefore = stops.length > 12 ? stops.length - 1 - 8 : -1;
    for (const seg of segsList) {
        const a = anchors.get(seg.from);
        const b = anchors.get(seg.to);
        if (!a || !b) continue;
        const dx = b.cx - a.cx;
        const dy = b.cy - a.cy;
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len;
        const ny = dx / len;
        const bow = Math.max(16, len * 0.17);
        const mx = (a.cx + b.cx) / 2 + nx * bow;
        const my = (a.cy + b.cy) / 2 + ny * bow;
        const d = `M${f1(a.cx)} ${f1(a.cy)} Q${f1(mx)} ${f1(my)} ${f1(b.cx)} ${f1(b.cy)}`;
        const old = seg.index < oldBefore;
        segs += `<path class="mz-tg-casing${old ? ' is-old' : ''}" d="${d}"/><path class="mz-tg-core${old ? ' is-old' : ''}" d="${d}"/>`;
        // chevron at the quadratic midpoint, scaled to keep a screen size
        const px = 0.25 * a.cx + 0.5 * mx + 0.25 * b.cx;
        const py = 0.25 * a.cy + 0.5 * my + 0.25 * b.cy;
        const ang = (Math.atan2(dy, dx) * 180) / Math.PI;
        const k = 8.5 / Math.max(0.2, zoom);
        segs += `<g class="mz-tg-chev${old ? ' is-old' : ''}" transform="translate(${f1(px)} ${f1(py)}) rotate(${f1(ang)}) scale(${f1(k)})"><path class="mz-tg-chev-casing" d="M-0.5 -0.62 L0.55 0 L-0.5 0.62"/><path class="mz-tg-chev-core" d="M-0.5 -0.62 L0.55 0 L-0.5 0.62"/></g>`;
    }
    return `${rings}${segs}`;
}

function buildLastGround(last, anchors) {
    if (!last?.groups?.length) return '';
    let rings = '';
    for (const group of last.groups) {
        const a = anchors.get(group.nodeId);
        if (!a) continue;
        rings += ringMarkup(a, 'mz-tg-lsring', false);
    }
    return rings;
}

function drawOrdinalChip(sx, sy, text) {
    const w = 11 + String(text).length * 5.4;
    return `<g class="mz-thread-ochip"><rect x="${f1(sx - w / 2)}" y="${f1(sy - 7)}" width="${f1(w)}" height="14" rx="7"/><text x="${f1(sx)}" y="${f1(sy + 3.2)}" text-anchor="middle">${esc(text)}</text></g>`;
}

function drawLatestBadge(top, initial) {
    const [tx, ty] = top;
    const bx = tx + 18;
    const by = ty - 22;
    return `<g class="mz-thread-badge"><line x1="${f1(bx)}" y1="${f1(by + 8)}" x2="${f1(tx)}" y2="${f1(ty)}"/><circle class="mz-thread-badge-dot" cx="${f1(tx)}" cy="${f1(ty)}" r="2"/><circle class="mz-thread-badge-disc" cx="${f1(bx)}" cy="${f1(by)}" r="10.5"/><text x="${f1(bx)}" y="${f1(by + 3.8)}" text-anchor="middle">${esc(initial || '?')}</text></g>`;
}

function buildThreadMarks(person, anchors, ctx) {
    if (!person?.stops?.length) return { svg: '', none: true };
    let svg = '';
    for (const nodeId of new Set(person.stops)) {
        const a = anchors.get(nodeId);
        const scr = screenOf(a, ctx);
        if (!scr) continue;
        if (scr.chip[0] < -40 || scr.chip[0] > ctx.w + 40 || scr.chip[1] < -40 || scr.chip[1] > ctx.h + 40) continue;
        svg += drawOrdinalChip(scr.chip[0], scr.chip[1], ordinalLabel(person, nodeId));
    }
    const lastId = person.stops[person.stops.length - 1];
    const lastA = anchors.get(lastId);
    const lastScr = screenOf(lastA, ctx);
    if (lastScr && lastScr.top[0] > -40 && lastScr.top[0] < ctx.w + 40 && lastScr.top[1] > -40 && lastScr.top[1] < ctx.h + 80) {
        svg += drawLatestBadge(lastScr.top, person.initial);
    }
    return { svg, none: false };
}

function avatarMapFor(groups) {
    const images = castImages();
    const map = new Map();
    for (const group of groups || []) {
        for (const person of group.people) {
            const raw = resolvePosterPortrait(person.name, images);
            map.set(person.key, raw ? imageSource(raw) : '');
        }
    }
    return map;
}

function collectObstacles(stage) {
    const stageRect = stage.getBoundingClientRect();
    const out = [];
    const nodes = stage.querySelectorAll('.mzc-lot-name, .mzc-roomlabel, .mzc-pin-label, .dio-tag, .mz-map-top, .mz-thread-hud, .mz-map-dock, .mz-map-key');
    let n = 0;
    for (const el of nodes) {
        if (n >= 240) break;
        const r = el.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) continue;
        if (r.right < stageRect.left || r.left > stageRect.right || r.bottom < stageRect.top || r.top > stageRect.bottom) continue;
        out.push({ x0: r.left - stageRect.left - 2, x1: r.right - stageRect.left + 2, y0: r.top - stageRect.top - 2, y1: r.bottom - stageRect.top + 2 });
        n += 1;
    }
    return out;
}

function buildLastMarks(last, anchors, ctx, stage) {
    const groups = last?.groups || [];
    if (!groups.length) return { svg: '', list: '' };
    const avatars = avatarMapFor(groups);
    const obstacles = collectObstacles(stage);
    const placed = [];
    let svg = '';
    const list = [];
    const W = ctx.w;
    const H = ctx.h;

    for (const group of groups) {
        const a = anchors.get(group.nodeId);
        const scr = screenOf(a, ctx);
        if (!scr) continue;
        if (scr.top[0] < -80 || scr.top[0] > W + 80 || scr.top[1] < -60 || scr.top[1] > H + 100) continue;
        const shown = group.people.slice(0, 4);
        const more = group.people.length - shown.length;
        const items = [...shown, ...(more > 0 ? [{ more: true, name: `+${more} more` }] : [])];
        const widths = items.map(item => {
            const label = item.more ? item.name : (item.name.length > 22 ? `${item.name.slice(0, 21)}\u2026` : item.name);
            item._label = label;
            return item.more ? textWidth(label) + 18 : textWidth(label) + PILL_H + 12;
        });
        const wMax = Math.max(1, ...widths);
        const totalH = items.length * PILL_H + (items.length - 1) * PILL_GAP;
        let yb = scr.top[1] - 24;
        let dx = 0;
        const boxAt = () => ({ x0: scr.top[0] + dx - wMax / 2 - 2, x1: scr.top[0] + dx + wMax / 2 + 2, y0: yb - totalH - 2, y1: yb + 2 });
        const candidates = [];
        for (let k = 0; k < 6; k += 1) {
            candidates.push([0, k]);
            for (const f of [0.55, 1.05]) for (const m of [1, -1]) candidates.push([m * (wMax * f + 8), k]);
        }
        for (let k = 6; k < 14; k += 1) candidates.push([0, k]);
        let done = false;
        for (const [cx, k] of candidates) {
            dx = cx;
            yb = scr.top[1] - 24 - k * (PILL_H + PILL_GAP);
            const box = boxAt();
            if (!obstacles.some(b => boxHit(box, b)) && !placed.some(b => boxHit(box, b))) {
                done = true;
                break;
            }
        }
        if (!done) {
            dx = 0;
            yb = scr.top[1] - 24;
        }
        dx = Math.max(8 + wMax / 2 - scr.top[0], Math.min(W - 8 - wMax / 2 - scr.top[0], dx));
        placed.push(boxAt());

        let g = `<line x1="${f1(scr.top[0] + dx)}" y1="${f1(yb)}" x2="${f1(scr.top[0])}" y2="${f1(scr.top[1])}"/><circle class="mz-thread-ls-dot" cx="${f1(scr.top[0])}" cy="${f1(scr.top[1])}" r="2.2"/>`;
        items.forEach((item, i) => {
            const y0 = yb - totalH + i * (PILL_H + PILL_GAP);
            const w = widths[i];
            const x0 = scr.top[0] + dx - wMax / 2 + (wMax - w) / 2;
            g += `<g><title>${esc(item.more ? item.name : `${item.name}${item.date ? ` \u2014 ${item.date}` : ''}`)}</title><rect class="mz-thread-pill" x="${f1(x0)}" y="${f1(y0)}" width="${f1(w)}" height="${PILL_H}" rx="${PILL_H / 2}"/>`;
            if (item.more) {
                g += `<text class="mz-thread-pillmore" x="${f1(x0 + w / 2)}" y="${f1(y0 + PILL_H / 2 + 3.7)}" text-anchor="middle">${esc(item._label)}</text>`;
            } else {
                const cx = x0 + PILL_H / 2;
                const cy = y0 + PILL_H / 2;
                const src = avatars.get(item.key) || '';
                if (src) {
                    g += `<image href="${esc(src)}" x="${f1(cx - 9)}" y="${f1(cy - 9)}" width="18" height="18" preserveAspectRatio="xMidYMid slice" clip-path="url(#mz-thread-avclip)"/><circle class="mz-thread-pillring" cx="${f1(cx)}" cy="${f1(cy)}" r="9"/>`;
                } else {
                    g += `<circle class="mz-thread-pilldisc" cx="${f1(cx)}" cy="${f1(cy)}" r="9"/><text class="mz-thread-pillinit" x="${f1(cx)}" y="${f1(cy + 3.7)}" text-anchor="middle">${esc(item.initial || '?')}</text>`;
                }
                g += `<text class="mz-thread-pillname" x="${f1(x0 + PILL_H + 1)}" y="${f1(y0 + PILL_H / 2 + 3.7)}">${esc(item._label)}</text>`;
            }
            g += '</g>';
        });
        svg += `<g>${g}</g>`;
    }

    // text equivalent for screen readers
    for (const group of groups) {
        const place = ctx.atlas?.nodes?.[group.nodeId]?.name || 'Unknown place';
        for (const p of group.people) {
            const date = p.date ? `, ${p.date}` : '';
            list.push(`<li><b>${esc(p.name)}</b> \u2014 ${esc(place)}${esc(date)}</li>`);
        }
    }
    return { svg, list: list.join('') };
}

function makeSvgRoot(overlay) {
    let svg = overlay.querySelector('svg.mz-thread-marks');
    if (!svg) {
        svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('class', 'mz-thread-marks');
        svg.setAttribute('aria-hidden', 'true');
        overlay.appendChild(svg);
    }
    return svg;
}

/**
 * @param {object} options
 * @param {HTMLElement} options.stage
 * @param {() => void} [options.onRefresh] called when library portraits change
 */
export function createThreadsOverlay({ stage, onRefresh = () => {} }) {
    const overlay = document.createElement('div');
    overlay.className = 'mz-thread-overlay';
    overlay.setAttribute('aria-hidden', 'true');
    stage.appendChild(overlay);
    const marksSvg = makeSvgRoot(overlay);
    const srList = document.createElement('ul');
    srList.className = 'mz-thread-srlist mz-sr-only';
    srList.setAttribute('aria-label', 'Where characters were last seen');
    stage.appendChild(srList);

    let lastData = null;
    let lastAnchors = null;
    let lastAnchorsLayout = null;
    let lastAux = null;

    try {
        onLibraryChange(() => onRefresh());
    } catch {
        /* library is optional; the overlay still works with initials */
    }

    function getAux(layout) {
        if (lastAux && lastAnchorsLayout === layout) return lastAux;
        lastAnchorsLayout = layout;
        lastAnchors = layout ? makeAnchors(layout).anchors : new Map();
        lastAux = { anchors: lastAnchors };
        return lastAux;
    }

    function clearQuiet(root) {
        root.querySelectorAll('.is-thread-quiet').forEach(el => el.classList.remove('is-thread-quiet'));
        root.querySelectorAll('.is-thread-active').forEach(el => el.classList.remove('is-thread-active'));
    }

    function quietChart(chart, anchors, activeIds) {
        if (!chart) return;
        // activeIds is a Set of atlas node IDs, or null for no character view.
        clearQuiet(chart);
        if (!activeIds) return;
        const activeKeys = new Set();
        const activeRoomKeys = new Set();
        for (const id of activeIds) {
            const a = anchors.get(id);
            if (!a) continue;
            if (a.key) activeKeys.add(a.key);
            if (a.kind === 'room' && a.roomKey) activeRoomKeys.add(a.roomKey);
        }
        chart.querySelectorAll('.mzc-pin[data-node]').forEach(el => {
            const key = el.dataset.node || '';
            const on = activeKeys.has(key);
            el.classList.toggle('is-thread-active', on);
            el.classList.toggle('is-thread-quiet', !on);
        });
        chart.querySelectorAll('.mzc-roomimg[data-room]').forEach(el => {
            const on = activeRoomKeys.has(el.dataset.room);
            el.classList.toggle('is-thread-quiet', !on);
            el.classList.toggle('is-thread-active', on);
        });
    }

    function quietDiorama(root, anchors, activeIds) {
        if (!root) return;
        clearQuiet(root);
        if (!activeIds) return;
        const activeKeys = new Set();
        const activeRoomKeys = new Set();
        for (const id of activeIds) {
            const a = anchors.get(id);
            if (!a) continue;
            if (a.key) activeKeys.add(a.key);
            if (a.kind === 'room' && a.roomKey) activeRoomKeys.add(a.roomKey);
        }
        root.querySelectorAll('.mzc-dio .mzc-pin[data-node]').forEach(el => {
            const on = activeKeys.has(el.dataset.node || '');
            el.classList.toggle('is-thread-active', on);
            el.classList.toggle('is-thread-quiet', !on);
        });
        root.querySelectorAll('.mzc-dio .mzc-roomimg[data-room]').forEach(el => {
            const on = activeRoomKeys.has(el.dataset.room || '');
            el.classList.toggle('is-thread-quiet', !on);
            el.classList.toggle('is-thread-active', on);
        });
        root.querySelectorAll('.mzc-dio [data-thread-room]').forEach(el => {
            const on = activeRoomKeys.has(el.dataset.threadRoom || '');
            el.classList.toggle('is-thread-quiet', !on);
        });
        root.querySelectorAll('.mzc-dio [data-thread-node]').forEach(el => {
            const on = activeKeys.has(el.dataset.threadNode || '');
            el.classList.toggle('is-thread-quiet', !on);
        });
    }

    function threadSet(thread) {
        return thread ? new Set(thread.stops) : null;
    }
    function lastSet(last) {
        if (!last?.groups?.length) return null;
        return new Set(last.groups.map(g => g.nodeId));
    }

    function paintMarks(markup) {
        const w = Math.max(1, stage.clientWidth || 1);
        const h = Math.max(1, stage.clientHeight || 1);
        marksSvg.setAttribute('viewBox', `0 0 ${w} ${h}`);
        marksSvg.setAttribute('width', String(w));
        marksSvg.setAttribute('height', String(h));
        paintSvg(marksSvg, `<defs><clipPath id="mz-thread-avclip" clipPathUnits="objectBoundingBox"><circle cx=".5" cy=".5" r=".5"/></clipPath></defs>${markup}`);
    }

    function clearMarks() {
        paintMarks('');
        srList.innerHTML = '';
    }

    /**
     * 2D chart (Node / Floorplan). Called after the chart is (re)painted and
     * on every pan/zoom frame so upright marks follow the world transform.
     */
    function syncChart({ atlas, layout, view, thread = null, last = null, inside = false, activeLayout = null }) {
        const chart = stage.querySelector('[data-mz-map-chart] .mzc:not(.mzc-dio)');
        if (!chart || inside || !layout || !atlas) {
            clearMarks();
            if (chart) clearQuiet(chart);
            return;
        }
        const { anchors } = getAux(layout);
        const w = Math.max(1, stage.clientWidth || 1);
        const h = Math.max(1, stage.clientHeight || 1);
        const ctx = { kind: 'chart', view, w, h, atlas };

        // ground group below floors/pins
        const world = chart.querySelector('.mzc-world');
        if (world) {
            let ground = world.querySelector('.mz-thread-ground');
            if (!ground) {
                ground = document.createElementNS(SVG_NS, 'g');
                ground.setAttribute('class', 'mz-thread-ground');
                const before = world.querySelector('.mzc-plans') || world.querySelector('.mzc-pins') || null;
                world.insertBefore(ground, before);
            }
            const groundMarkup = thread
                ? buildThreadGround(thread, anchors, view.s)
                : (last ? buildLastGround(last, anchors) : '');
            paintSvg(ground, groundMarkup);
        }

        // upright marks
        let marks = '';
        let list = '';
        if (thread) {
            marks = buildThreadMarks(thread, anchors, ctx).svg;
        } else if (last) {
            const built = buildLastMarks(last, anchors, ctx, stage);
            marks = built.svg;
            list = built.list;
        }
        paintMarks(marks);
        if (srList.__mzHtml !== list) {
            srList.__mzHtml = list;
            srList.innerHTML = list;
        }

        quietChart(chart, anchors, thread ? threadSet(thread) : lastSet(last));
    }

    /**
     * Diorama. Called at the end of every camera frame: ground group lives in
     * the flat layer, upright marks are screen-space.
     */
    function syncDiorama({ atlas, layout, scene, cam, thread = null, last = null, inside = false }) {
        const root = stage.querySelector('.mzc.mzc-dio');
        if (!root || !layout || !atlas || !scene || !cam || inside) {
            clearMarks();
            if (root) clearQuiet(root);
            return;
        }
        const { anchors } = getAux(layout);
        const w = Math.max(1, scene.w || stage.clientWidth || 1);
        const h = Math.max(1, scene.h || stage.clientHeight || 1);
        const zw = zoomWalls(cam.s);
        const ctx = { kind: 'dio', cam, zw, w, h, atlas };

        const flat = root.querySelector('.dio-flat');
        if (flat) {
            let ground = flat.querySelector('.mz-thread-ground');
            if (!ground) {
                ground = document.createElementNS(SVG_NS, 'g');
                ground.setAttribute('class', 'mz-thread-ground');
                const before = flat.querySelector('.dio-night') || null;
                flat.insertBefore(ground, before);
            }
            const groundMarkup = thread
                ? buildThreadGround(thread, anchors, cam.s)
                : (last ? buildLastGround(last, anchors) : '');
            paintSvg(ground, groundMarkup);
        }

        let marks = '';
        let list = '';
        if (thread) {
            marks = buildThreadMarks(thread, anchors, ctx).svg;
        } else if (last) {
            const built = buildLastMarks(last, anchors, ctx, stage);
            marks = built.svg;
            list = built.list;
        }
        paintMarks(marks);
        if (srList.__mzHtml !== list) {
            srList.__mzHtml = list;
            srList.innerHTML = list;
        }

        quietDiorama(root, anchors, thread ? threadSet(thread) : lastSet(last));
    }

    function clear() {
        clearMarks();
        srList.innerHTML = '';
        srList.__mzHtml = '';
        stage.querySelectorAll('.mz-thread-ground').forEach(el => { el.__mzPaint = ''; el.innerHTML = ''; });
        const chart = stage.querySelector('[data-mz-map-chart] .mzc:not(.mzc-dio)');
        if (chart) clearQuiet(chart);
        const dio = stage.querySelector('.mzc.mzc-dio');
        if (dio) clearQuiet(dio);
    }

    void cameraAt;
    return { syncChart, syncDiorama, clear, overlay, marksSvg, srList };
}
