/**
 * The floor-plan lab's lot resolution (LAB-FLOORPLAN): which places are
 * indoor rooms, and which nodes are LOTS - the sites (house, school, castle,
 * compound) that draw as plates with plans inside and their own outdoor
 * attachments around them.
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
