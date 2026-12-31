/**
 * The map's map-level places and the Map Agent's prompt, derived the same way
 * the chat-prompt injection derives KnownLocations: lots first with their
 * inner location chains, then other land places, then transports, then the
 * exact current location.
 *
 * Pure: no DOM, no Three.js, no SillyTavern. `buildMapPlaces` answers "what
 * does the map draw and what may the Map Agent style" from the atlas and the
 * plan layout; `buildMapAgentPrompt` turns that structure into the grouped
 * text the agent reads.
 *
 *   - A LOT (resolveLots) is one map place; its wings, floors, rooms and
 *     outdoor attachments are INNER LOCATIONS of that lot — context for the
 *     agent, never separate map places or `places` entries.
 *   - A standalone pin outside every lot (a street, a lone landmark) is
 *     another map place of its own.
 *   - Regions/cities/areas stay territory containers, not map places.
 */

import { stoodPlaces } from './mapdata.js';
import { classifyPlaces, resolveLots } from './maplots.js';
export { buildMapAgentPrompt } from './prompts.js';

/* ---------- tree helpers ---------- */

function chainNames(atlas, nodeId) {
    const nodes = atlas?.nodes || {};
    const names = [];
    for (let at = nodes[nodeId]; at; at = at.parentId ? nodes[at.parentId] : null) names.unshift(at.name);
    return names;
}

/** Names from below `rootId` down to `nodeId`; [] for the root itself. */
function belowNames(atlas, rootId, nodeId) {
    const nodes = atlas?.nodes || {};
    const names = [];
    let at = nodes[nodeId];
    while (at && at.id !== rootId) {
        names.unshift(at.name);
        at = at.parentId ? nodes[at.parentId] : null;
    }
    return at ? names : [];
}

function transportAncestor(nodes, nodeId) {
    let at = nodes[nodeId];
    while (at) {
        if (at.kind === 'mobile') return at;
        at = at.parentId ? nodes[at.parentId] : null;
    }
    return null;
}

function firstSeen(node) {
    const visit = Array.isArray(node?.visits) && node.visits.length ? node.visits[0] : null;
    return Number.isFinite(visit) ? visit : Infinity;
}

function orderIndexMap(atlas) {
    const map = new Map();
    (atlas?.order || []).forEach((id, index) => map.set(id, index));
    return map;
}

function compareNodes(orderIndex) {
    return (a, b) => {
        const seen = firstSeen(a) - firstSeen(b);
        if (seen) return seen;
        return (orderIndex.get(a.id) ?? 0) - (orderIndex.get(b.id) ?? 0);
    };
}

const childNodes = (atlas, node) => (node?.children || [])
    .map(id => atlas.nodes[id])
    .filter(child => child && child.kind !== 'mobile' && child.kind !== 'transient');

/* ---------- map places ---------- */

/**
 * The map-level places, their inner locations and the current place.
 *
 * @param {object} atlas buildAtlas output
 * @param {object|null} layout layoutAtlas output (plan layout)
 * @param {{classes?:Map<string,string>|null, lots?:{ids:Set<string>}|null, overrides?:Map<string,boolean>|null, nowId?:string, messages?:Array<object>}} [options]
 * @returns {object}
 */
export function buildMapPlaces(atlas, layout, { classes = null, lots = null, overrides = null, nowId = '', messages = null } = {}) {
    const nodes = atlas?.nodes || {};
    const empty = {
        places: [], transports: [], placeOf: {}, knownIds: [], knownOnly: [], now: null,
        destinations: [], destinationOf: {}, firstStops: new Map(), narratedKeys: new Set(), lotIds: [], nowId: '',
    };
    if (!Object.keys(nodes).length) return empty;

    const cls = classes instanceof Map ? classes : classifyPlaces(atlas);
    const lotInfo = lots && lots.ids ? lots : resolveLots(atlas, cls, overrides || undefined);
    const lotIds = new Set();
    for (const id of lotInfo.ids || []) {
        const node = nodes[id];
        if (!node || node.kind === 'mobile' || node.kind === 'transient') continue;
        if (transportAncestor(nodes, id)) continue;
        lotIds.add(id);
    }

    const orderIndex = orderIndexMap(atlas);
    const compare = compareNodes(orderIndex);
    const items = layout?.items || {};
    const stood = stoodPlaces(atlas);

    // A direct outdoor scene remains a destination even if later scenes
    // give it children. Never infer outdoor access from a descendant.
    const outdoors = new Set((atlas.observations || [])
        .filter(o => !o.moving && !o.transit && o.locationTag === 'outdoor')
        .map(o => o.nodeId));

    const lotOf = id => {
        for (let at = nodes[id]; at; at = at.parentId ? nodes[at.parentId] : null) {
            if (lotIds.has(at.id)) return at.id;
        }
        return null;
    };

    /* Other map places: physical pins outside every lot, plus stood leaves
       outside lots (for layouts that collapsed the tree). */
    const otherIds = new Set();
    for (const item of Object.values(items)) {
        const node = item?.n;
        if (!node || item.hub || item.room || item.attach || item.wing || item.lot) continue;
        if (node.kind === 'mobile' || node.kind === 'transient') continue;
        if (!item.pin) continue;
        if (lotOf(node.id) || transportAncestor(nodes, node.id)) continue;
        otherIds.add(node.id);
    }
    for (const id of stood) {
        const node = nodes[id];
        if (!node || node.kind === 'mobile' || node.kind === 'transient') continue;
        if (lotOf(id) || transportAncestor(nodes, id)) continue;
        if (!outdoors.has(id) && childNodes(atlas, node).length) continue;
        otherIds.add(id);
    }

    /* now: the exact current node and the map place it resolves to */
    const nowNodeId = nowId && nodes[nowId]
        ? nowId
        : (atlas.observations?.length ? (atlas.observations[atlas.observations.length - 1]?.nodeId || '') : '');
    const nowNode = nowNodeId && nodes[nowNodeId] ? nodes[nowNodeId] : null;
    const nowLot = nowNode && !transportAncestor(nodes, nowNodeId) ? lotOf(nowNodeId) : null;
    const nowPlaceId = nowLot || (otherIds.has(nowNodeId) ? nowNodeId : null);
    const nowPlaceKind = nowPlaceId ? (lotIds.has(nowPlaceId) ? 'lot' : 'place') : null;
    const nowInside = !!(nowPlaceId && nowNodeId !== nowPlaceId);
    const roomChain = nowPlaceId && nowNode ? belowNames(atlas, nowPlaceId, nowNodeId) : [];
    const now = nowNode ? {
        nodeId: nowNodeId,
        key: nowNode.key || '',
        name: nowNode.name,
        chain: chainNames(atlas, nowNodeId),
        chainText: chainNames(atlas, nowNodeId).join(' | '),
        placeId: nowPlaceId,
        placeKind: nowPlaceKind,
        placeName: nowPlaceId ? (nodes[nowPlaceId]?.name || '') : '',
        inside: nowInside,
        roomChain,
        roomChainText: roomChain.join(' > '),
    } : null;

    /* placeOf: every inner node resolves to its map place */
    const placeOf = {};
    for (const id of Object.keys(nodes)) {
        const node = nodes[id];
        if (!node) continue;
        if (lotIds.has(id)) { placeOf[id] = id; continue; }
        if (otherIds.has(id)) { placeOf[id] = id; continue; }
        if (transportAncestor(nodes, id)) continue;
        const lot = lotOf(id);
        if (lot) placeOf[id] = lot;
    }

    /* lots */
    const places = [];
    const lotNodes = [...lotIds].map(id => nodes[id]).filter(Boolean).sort(compare);
    for (const node of lotNodes) {
        const item = items[node.id];
        const anchor = item ? { x: item.plan?.ax ?? item.ax, y: item.plan?.ay ?? item.ay } : null;
        const inner = [];
        for (const id of stood) {
            if (id === node.id) continue;
            if (placeOf[id] !== node.id) continue;
            const innerNode = nodes[id];
            if (!innerNode) continue;
            const chain = belowNames(atlas, node.id, id);
            if (!chain.length) continue;
            inner.push({
                id, key: innerNode.key || '', name: innerNode.name,
                indoor: cls.get(id) || '',
                chain, chainText: chain.join(' > '),
                fullChain: chainNames(atlas, id).join(' | '),
                isNow: id === nowNodeId,
            });
        }
        inner.sort((a, b) => compare(nodes[a.id], nodes[b.id]));

        // all inner nodes with layout data, kept for the later Look inside view
        const interior = [];
        for (const [id, candidate] of Object.entries(nodes)) {
            if (id === node.id || placeOf[id] !== node.id) continue;
            const it = items[id];
            interior.push({
                id,
                key: candidate.key || '',
                name: candidate.name,
                indoor: cls.get(id) || '',
                chain: belowNames(atlas, node.id, id),
                isNow: id === nowNodeId,
                hasItem: !!it,
                wing: !!it?.wing,
                attach: !!it?.attach,
                room: it?.room && Number.isFinite(it.ax) && Number.isFinite(it.ay)
                    ? { x: it.ax, y: it.ay, w: it.room.w, h: it.room.h }
                    : null,
            });
        }

        places.push({
            id: node.id,
            key: node.key || '',
            name: node.name,
            kind: 'lot',
            indoor: cls.get(node.id) || '',
            chain: chainNames(atlas, node.id),
            chainText: chainNames(atlas, node.id).join(' | '),
            isNow: node.id === nowPlaceId,
            nowInside: node.id === nowPlaceId && nowInside ? roomChain.slice() : [],
            anchor,
            outline: item?.outline?.box ? { ...item.outline.box } : null,
            inner,
            interior,
        });
    }

    /* other map places outside lots */
    const otherNodes = [...otherIds].map(id => nodes[id]).filter(Boolean).sort(compare);
    for (const node of otherNodes) {
        const item = items[node.id];
        const anchor = item ? { x: item.plan?.ax ?? item.ax, y: item.plan?.ay ?? item.ay } : null;
        places.push({
            id: node.id,
            key: node.key || '',
            name: node.name,
            kind: 'place',
            indoor: cls.get(node.id) || '',
            chain: chainNames(atlas, node.id),
            chainText: chainNames(atlas, node.id).join(' | '),
            isNow: node.id === nowPlaceId,
            nowInside: [],
            anchor,
            outline: null,
            inner: [],
            interior: [],
        });
    }

    /* stood places that resolve to no map place (e.g. a container alone) */
    const knownOnly = [];
    for (const id of stood) {
        const node = nodes[id];
        if (!node || transportAncestor(nodes, id)) continue;
        if (placeOf[id]) continue;
        knownOnly.push({ id, name: node.name, chainText: chainNames(atlas, id).join(' | ') });
    }
    knownOnly.sort((a, b) => compare(nodes[a.id], nodes[b.id]));

    /* transports: same shape as KnownLocations (name + inner rooms) */
    const transports = [];
    const mobiles = Object.values(nodes)
        .filter(node => node && node.kind === 'mobile' && String(node.medium || '').toLowerCase() !== 'walk')
        .sort(compare);
    for (const mobile of mobiles) {
        const inner = [];
        const collect = id => {
            const node = nodes[id];
            if (!node) return;
            for (const kid of node.children || []) {
                const child = nodes[kid];
                if (!child || child.kind === 'mobile' || child.kind === 'transient') continue;
                const trail = [];
                let at = child;
                while (at && at.id !== mobile.id) { trail.unshift(at.name); at = at.parentId ? nodes[at.parentId] : null; }
                inner.push(trail.join(' > '));
                collect(child.id);
            }
        };
        collect(mobile.id);
        transports.push({ name: mobile.name, inner });
    }

    // Travel and expansion share a parent identity but not a hit target.
    const directTags = new Set((atlas.observations || [])
        .filter(o => !o.moving && !o.transit && ['indoor', 'outdoor'].includes(o.locationTag))
        .map(o => o.nodeId));
    const destinationOf = { ...placeOf };
    const destinations = [];
    for (const place of places) {
        const lot = place.kind === 'lot' ? place.name : '';
        // A parking area can outvote a bedroom in inherited classifications.
        // Prefer a confirmed interior for arrival unless the lot has its own tag.
        const hasInterior = !directTags.has(place.id) && place.inner.some(i => i.indoor === 'indoor');
        destinations.push({
            id: place.id, key: place.key, name: place.name, placeId: place.id,
            location: place.chainText, lot, locationTag: place.indoor === 'indoor' || hasInterior ? 'Indoor' : 'Outdoor',
        });
        for (const inner of place.inner) {
            if (!outdoors.has(inner.id)) continue;
            destinationOf[inner.id] = inner.id;
            destinations.push({
                id: inner.id, key: inner.key, name: inner.name, placeId: place.id,
                location: inner.fullChain, lot, locationTag: 'Outdoor',
            });
        }
    }

    // Rebuild from the current branch's narrated endings. Intermediate
    // observations never consume the first stop, even on a multi-scene turn.
    const firstStops = new Map();
    const narratedKeys = new Set();
    for (const o of atlas.observations || []) {
        if (o.transit || o.moving) continue;
        const reply = messages?.[o.at.msgIndex];
        // ST also sets is_system when hiding old character replies. Their
        // tags are still atlas history, though splitStory omits their prose.
        if (messages && (!reply || reply.is_user)) continue;
        if (reply?.is_system && !reply.gen_finished && !Array.isArray(reply.swipes)) continue;
        const key = nodes[placeOf[o.nodeId]]?.key;
        if (key) narratedKeys.add(key);
        if (o.last && key && !firstStops.has(key)) firstStops.set(key, o.at.msgIndex);
    }

    return {
        places, destinations, destinationOf, firstStops, narratedKeys,
        transports,
        placeOf,
        knownIds: places.map(place => place.id),
        knownOnly,
        now,
        lotIds: [...lotIds],
        nowId: nowNodeId,
    };
}

/** One candidate for the explicit completed reply, never the atlas fallback.
 * expandedKeys contains stable atlas keys of previously expanded anchors. */
export function firstStopForReply(map, msgIndex, expandedKeys = new Set()) {
    if (!Number.isInteger(msgIndex) || msgIndex < 0) return null;
    return map.places.find(p => map.firstStops.get(p.key) === msgIndex && !expandedKeys.has(p.key)) || null;
}
