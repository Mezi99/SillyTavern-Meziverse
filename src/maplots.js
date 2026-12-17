/**
 * The floor-plan lab's lot resolution (LAB-FLOORPLAN - APPROVED v2.17.5,
 * shipped as the map's Floorplan mode): which places are indoor rooms, and
 * which nodes are LOTS - the sites (house, school, castle, compound) that
 * draw as plates with plans inside and their own outdoor attachments around
 * them.
 *
 * Pure like mapdata.js and mapplan.js: an atlas in, classifications and lot
 * ids out. Nothing here stores, draws or fetches. The rules:
 *
 *   - A place's indoor/outdoor status comes from the `locationTag` of the
 *     scenes that STOOD THERE, never from its container.
 *   - A lot is declared by the LLM (`lot` votes on the atlas), validated by
 *     code, overridable by the user (beats everything), and guessed from
 *     structure when nobody declared one. Declarations are evidence, never
 *     truth.
 *   - A lot never contains another lot (the highest wins), a region or city
 *     is never a lot, and one node is a lot at most once.
 */

import { locationTagValue } from './scene.js';

/** Names that read as a floor or wing of a bigger site, never the site. */
const FLOORISH = /floor|level|storey|story|basement|attic|cellar|wing|annex/i;

/**
 * FNV-1a over a string - the same hash `hashFold` runs in mapdata.js, kept
 * local so the lab module stands alone (and dies alone, if the lab does).
 */
function hash(s) {
    let h = 2166136261;
    for (const c of String(s)) {
        h ^= c.charCodeAt(0);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

/* ---------- the content-hugging plate outline ---------- */

/** Smooth value noise on a square lattice - the plate's organic margin. */
function vnoise(seed, x, y, scale) {
    const gx = x / scale;
    const gy = y / scale;
    const i = Math.floor(gx);
    const j = Math.floor(gy);
    const fx = gx - i;
    const fy = gy - j;
    const u = fx * fx * (3 - 2 * fx);
    const v = fy * fy * (3 - 2 * fy);
    const h = (a, b) => hash(`${seed}|${a}|${b}`) / 4294967296;
    return (h(i, j) * (1 - u) + h(i + 1, j) * u) * (1 - v)
        + (h(i, j + 1) * (1 - u) + h(i + 1, j + 1) * u) * v;
}

/** Signed distance to a rectangle (negative inside). */
function sdRect(px, py, r) {
    const dx = Math.max(r.x - px, 0, px - (r.x + r.w));
    const dy = Math.max(r.y - py, 0, py - (r.y + r.h));
    if (dx || dy) return Math.hypot(dx, dy);
    return -Math.min(px - r.x, r.x + r.w - px, py - r.y, r.y + r.h - py);
}

/**
 * The lot's plate outline: the offset of its content (room rectangles and
 * attachment circles) by a noisy pad, traced with marching squares and
 * smoothed - so every lot gets its own organic shape (an L-shaped building
 * an L-ish plate, a yard on one side a bulge on that side) and the same
 * atlas always draws the same shape. Lifted from the approved mock's
 * `hugOutline`; cases 5 and 10 of the march resolve at the cell centre.
 *
 * @param {Array<{x:number,y:number,w:number,h:number}>} rects room rectangles, lot-local px
 * @param {Array<{x:number,y:number,r:number}>} circles attachment circles, lot-local px
 * @param {string|number} seed the lot's hashFold
 * @param {number} [pad] the margin around the content (30 in the mock)
 * @returns {{ d: string, box: { x: number, y: number, w: number, h: number } }}
 */
export function lotOutline(rects, circles, seed, pad = 30) {
    let x0 = 1e9;
    let y0 = 1e9;
    let x1 = -1e9;
    let y1 = -1e9;
    for (const r of rects) {
        x0 = Math.min(x0, r.x);
        y0 = Math.min(y0, r.y);
        x1 = Math.max(x1, r.x + r.w);
        y1 = Math.max(y1, r.y + r.h);
    }
    for (const c of circles) {
        x0 = Math.min(x0, c.x - c.r);
        y0 = Math.min(y0, c.y - c.r);
        x1 = Math.max(x1, c.x + c.r);
        y1 = Math.max(y1, c.y + c.r);
    }
    if (x0 > x1) { x0 = -1; y0 = -1; x1 = 1; y1 = 1; }

    const margin = pad + 34;
    const cell = 7;
    x0 -= margin;
    y0 -= margin;
    x1 += margin;
    y1 += margin;
    const nx = Math.ceil((x1 - x0) / cell) + 1;
    const ny = Math.ceil((y1 - y0) / cell) + 1;

    // the field: distance to the content minus the noisy pad
    const F = [];
    for (let j = 0; j < ny; j += 1) {
        const row = [];
        for (let i = 0; i < nx; i += 1) {
            const x = x0 + i * cell;
            const y = y0 + j * cell;
            let d = 1e9;
            for (const r of rects) d = Math.min(d, sdRect(x, y, r));
            for (const c of circles) d = Math.min(d, Math.hypot(x - c.x, y - c.y) - c.r);
            const wob = pad
                + (vnoise(seed, x, y, 110) - 0.5) * 34
                + (vnoise(`${seed}b`, x, y, 45) - 0.5) * 10;
            row.push(d - wob);
        }
        F.push(row);
    }

    // marching squares; a vertex on an edge interpolates the field
    const pointAt = key => {
        const [kind, i, j] = key.split(',');
        const ii = Number(i);
        const jj = Number(j);
        if (kind === 'h') {
            const a = F[jj][ii];
            const b = F[jj][ii + 1];
            const u = a / (a - b);
            return [x0 + (ii + u) * cell, y0 + jj * cell];
        }
        const a = F[jj][ii];
        const b = F[jj + 1][ii];
        const u = a / (a - b);
        return [x0 + ii * cell, y0 + (jj + u) * cell];
    };
    const segs = [];
    for (let j = 0; j < ny - 1; j += 1) {
        for (let i = 0; i < nx - 1; i += 1) {
            const a = F[j][i] < 0;
            const b = F[j][i + 1] < 0;
            const c = F[j + 1][i + 1] < 0;
            const d = F[j + 1][i] < 0;
            const code = a * 8 + b * 4 + c * 2 + d * 1;
            const top = `h,${i},${j}`;
            const bottom = `h,${i},${j + 1}`;
            const left = `v,${i},${j}`;
            const right = `v,${i + 1},${j}`;
            const table = {
                1: [[left, bottom]], 2: [[bottom, right]], 3: [[left, right]], 4: [[top, right]],
                6: [[top, bottom]], 7: [[left, top]], 8: [[left, top]], 9: [[top, bottom]],
                11: [[top, right]], 12: [[left, right]], 13: [[bottom, right]], 14: [[left, bottom]],
            };
            if (code === 5 || code === 10) {
                const mid = (F[j][i] + F[j][i + 1] + F[j + 1][i + 1] + F[j + 1][i]) / 4 < 0;
                if (code === 5) segs.push(...(mid ? [[left, top], [bottom, right]] : [[left, bottom], [top, right]]));
                else segs.push(...(mid ? [[left, bottom], [top, right]] : [[left, top], [bottom, right]]));
            } else if (table[code]) segs.push(...table[code]);
        }
    }

    // join the segments into loops by shared edge ids; the longest loop wins
    const adj = new Map();
    segs.forEach(([a, b], n) => {
        if (!adj.has(a)) adj.set(a, []);
        if (!adj.has(b)) adj.set(b, []);
        adj.get(a).push(n);
        adj.get(b).push(n);
    });
    const used = new Set();
    const loops = [];
    segs.forEach((seg, n) => {
        if (used.has(n)) return;
        used.add(n);
        const loop = [seg[0], seg[1]];
        let cur = seg[1];
        for (let guard = 0; guard < 20000; guard += 1) {
            const next = (adj.get(cur) || []).find(q => !used.has(q));
            if (next === undefined) break;
            used.add(next);
            const s2 = segs[next];
            cur = s2[0] === cur ? s2[1] : s2[0];
            loop.push(cur);
            if (cur === loop[0]) break;
        }
        loops.push(loop);
    });
    if (!loops.length) {
        return { d: `M${f1x(x0)} ${f1x(y0)}L${f1x(x1)} ${f1x(y0)}L${f1x(x1)} ${f1x(y1)}L${f1x(x0)} ${f1x(y1)}Z`, box: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } };
    }
    loops.sort((a, b) => b.length - a.length);
    let pts = loops[0].map(pointAt);
    pts.pop();

    // two Chaikin passes, then every other corner keeps the vertex count sane
    for (let pass = 0; pass < 2; pass += 1) {
        const cut = [];
        for (let i = 0; i < pts.length; i += 1) {
            const a = pts[i];
            const b = pts[(i + 1) % pts.length];
            cut.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25]);
            cut.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
        }
        pts = cut;
    }
    const keep = pts.filter((_, i) => i % 2 === 0);

    let bx0 = 1e9;
    let by0 = 1e9;
    let bx1 = -1e9;
    let by1 = -1e9;
    for (const [x, y] of keep) {
        bx0 = Math.min(bx0, x);
        by0 = Math.min(by0, y);
        bx1 = Math.max(bx1, x);
        by1 = Math.max(by1, y);
    }
    return {
        d: `M${keep.map(([x, y]) => `${f1x(x)} ${f1x(y)}`).join('L')}Z`,
        box: { x: bx0, y: by0, w: bx1 - bx0, h: by1 - by0 },
    };
}

const f1x = value => Math.round(value * 10) / 10;

const majority = list => {
    let indoor = 0;
    let outdoor = 0;
    for (const { tag } of list) {
        if (tag === 'indoor') indoor += 1;
        else outdoor += 1;
    }
    if (indoor === outdoor) {
        // ties go to the most recent scene
        const latest = list.reduce((best, entry) => (entry.at > best.at ? entry : best), list[0]);
        return latest.tag;
    }
    return indoor > outdoor ? 'indoor' : 'outdoor';
};

/**
 * Indoor, outdoor or unknown, per PLACE: the majority `locationTag` of the
 * scenes that stood at the node itself; failing that, the majority over its
 * descendants' scenes (a container inherits); failing that, `''` - never a
 * room, an outdoor-style attachment if it sits in a lot.
 *
 * @param {object} atlas the `buildAtlas` result
 * @returns {Map<string, 'indoor'|'outdoor'|''>} node id -> class
 */
export function classifyPlaces(atlas) {
    const nodes = atlas?.nodes || {};
    const out = new Map();
    const own = new Map();
    const below = new Map();

    for (const entry of atlas?.observations || []) {
        const tag = locationTagValue(entry?.locationTag);
        if (!tag || !entry?.nodeId || !nodes[entry.nodeId]) continue;
        const at = Number.isFinite(entry.obsIndex) ? entry.obsIndex : 0;
        if (!own.has(entry.nodeId)) own.set(entry.nodeId, []);
        own.get(entry.nodeId).push({ at, tag });
        for (let up = nodes[entry.nodeId].parentId ? nodes[nodes[entry.nodeId].parentId] : null; up; up = up.parentId ? nodes[up.parentId] : null) {
            if (!below.has(up.id)) below.set(up.id, []);
            below.get(up.id).push({ at, tag });
        }
    }

    for (const id of Object.keys(nodes)) {
        const direct = own.get(id);
        if (direct && direct.length) {
            out.set(id, majority(direct));
            continue;
        }
        const inherited = below.get(id);
        out.set(id, inherited && inherited.length ? majority(inherited) : '');
    }
    return out;
}

/**
 * Which nodes are lots. Candidates come from three ranks - the user's
 * override (deliberate), the LLM's `lot` vote (evidence) and the structural
 * guess (code) - and are claimed greedily: rank first, then the higher node,
 * and a claim is refused when it would sit inside or above an existing lot.
 * A lot never contains another lot; a user's No forbids a node outright.
 *
 * @param {object} atlas the `buildAtlas` result
 * @param {Map<string, 'indoor'|'outdoor'|''>} classes from `classifyPlaces`
 * @param {Map<string, boolean>|Record<string, boolean>} [overrides] per node KEY: true forces a lot, false forbids one
 * @returns {{ ids: Set<string>, why: Map<string, 'declared'|'structural'|'override'>, rejected: number }}
 */
export function resolveLots(atlas, classes, overrides) {
    const nodes = atlas?.nodes || {};
    const classOf = id => (classes instanceof Map ? classes.get(id) : classes?.[id]) || '';
    const forced = overrides instanceof Map ? overrides : new Map(Object.entries(overrides || {}));
    const levelOf = node => (Number.isFinite(node.level) ? node.level : 99);
    const blocked = node => forced.get(node.key) === false;

    const candidates = [];
    let rejected = 0;

    /* The declared layer: a `lot` vote or an explicit Yes - never a region
       or city, whatever anyone says. A Yes beats a vote on the same node. */
    for (const node of Object.values(nodes)) {
        const user = forced.get(node.key);
        const score = user === true ? 2 : (user === undefined && (node.lotVotes || 0) > 0) ? 1 : 0;
        if (!score) continue;
        if (levelOf(node) < 2) {
            rejected += 1;
            continue;
        }
        candidates.push({ node, score, why: score === 2 ? 'override' : 'declared' });
    }

    /* The structural guess: for an indoor place with no lot above it, the
       nearest ancestor that owns outdoor ground; else the nearest ancestor
       that is not a floor or a wing; never a region or city. A user's No
       blocks the node itself - the search steps over it. */
    const claimedAbove = node => {
        for (let up = node.parentId ? nodes[node.parentId] : null; up; up = up.parentId ? nodes[up.parentId] : null) {
            if (candidates.some(c => c.node.id === up.id)) return true;
        }
        return false;
    };
    const search = node => {
        for (let up = node.parentId ? nodes[node.parentId] : null; up; up = up.parentId ? nodes[up.parentId] : null) {
            if (levelOf(up) < 2) break;
            if (blocked(up)) continue;
            const ownsGround = (up.children || []).some(id => classOf(id) === 'outdoor');
            if (ownsGround) return up;
        }
        for (let up = node.parentId ? nodes[node.parentId] : null; up; up = up.parentId ? nodes[up.parentId] : null) {
            if (levelOf(up) < 2) return null;
            if (blocked(up)) continue;
            if (!FLOORISH.test(up.name || '')) return up;
        }
        return null;
    };
    for (const node of Object.values(nodes)) {
        if (classOf(node.id) !== 'indoor' || claimedAbove(node)) continue;
        const found = search(node);
        if (found && !blocked(found)) candidates.push({ node: found, score: 0, why: 'structural' });
    }

    /* Claim in rank order (the user's word first), ties to the higher node,
       and never nested in either direction. */
    const within = (id, root) => {
        for (let at = nodes[id]; at; at = at.parentId ? nodes[at.parentId] : null) {
            if (at.id === root.id) return true;
        }
        return false;
    };
    candidates.sort((a, b) => b.score - a.score || levelOf(a.node) - levelOf(b.node) || a.node.id.localeCompare(b.node.id));
    const ids = new Set();
    const why = new Map();
    for (const { node, score, why: reason } of candidates) {
        if (ids.has(node.id)) continue;
        let nested = false;
        for (const held of ids) {
            if (within(held, node) || within(node.id, nodes[held])) {
                nested = true;
                break;
            }
        }
        if (!nested) {
            ids.add(node.id);
            why.set(node.id, reason);
        }
    }
    return { ids, why, rejected };
}
