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
import { resolveWorldSpec } from './worldspec.js';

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
        destinations: [], destinationOf: {}, firstStops: new Map(), lotIds: [], nowId: '',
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
    const destinationOf = { ...placeOf };
    const destinations = [];
    for (const place of places) {
        const lot = place.kind === 'lot' ? place.name : '';
        destinations.push({
            id: place.id, key: place.key, name: place.name, placeId: place.id,
            location: place.chainText, lot, locationTag: place.indoor === 'indoor' ? 'Indoor' : 'Outdoor',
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
    for (const o of atlas.observations || []) {
        if (!o.last || o.transit || o.moving) continue;
        const reply = messages?.[o.at.msgIndex];
        if (messages && (!reply || reply.is_user || reply.is_system)) continue;
        const key = nodes[placeOf[o.nodeId]]?.key;
        if (key && !firstStops.has(key)) firstStops.set(key, o.at.msgIndex);
    }

    return {
        places, destinations, destinationOf, firstStops,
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

/* ---------- the Map Agent's prompt (pure) ---------- */

const indoorTag = value => (value === 'indoor' ? 'indoor' : value === 'outdoor' ? 'outdoor' : 'location');

const contextLines = context => Object.values(context || {})
    .map(c => `${c.id} | ${c.name} | ${c.kind} | at ${c.at} ${c.dir} ${c.dist} | ${c.description}`)
    .join('\n');

function placeBlock(place, isNew = false) {
    const lines = [];
    const title = place.kind === 'lot' ? 'Lot' : 'Place';
    const headerNow = place.isNow && !(place.nowInside && place.nowInside.length) ? ' [NOW]' : '';
    lines.push(`- ${place.id} | ${title}: ${place.name}${headerNow}${isNew ? ' [NEW]' : ''}`);
    if (place.kind === 'lot') {
        for (const inner of place.inner || []) {
            lines.push(`    ${indoorTag(inner.indoor)}: ${inner.chainText}${inner.isNow ? ' [NOW]' : ''}`);
        }
        if (!(place.inner || []).length) lines.push('    (no inner locations known)');
    } else if (place.chainText && place.chainText !== place.name) {
        lines.push(`    chain: ${place.chainText}`);
    }
    return lines.join('\n');
}

/**
 * Builds the Map Agent's user prompt from the structured snapshot.
 *
 * @param {object} input
 * @param {'rebuild'|'turn'} input.mode
 * @param {string} input.story
 * @param {string} input.last
 * @param {object} input.snapshot mapAgentSnapshot() result
 * @param {object|null} input.world existing stored record
 * @param {{id:string,name:string,description:string}|null} [input.traveledTo]
 */
export function buildMapAgentPrompt({ mode, story, last, snapshot, world, traveledTo }) {
    const places = snapshot?.places || [];
    const now = snapshot?.now || null;
    const current = resolveWorldSpec(world);
    const parts = [];

    // on a turn, map places missing from the stored world are the new lots/places
    const storedPlaces = world && world.places && typeof world.places === 'object' ? world.places : {};
    const newIds = mode === 'turn'
        ? new Set((snapshot?.knownIds || places.map(place => place.id)).filter(id => !storedPlaces[id]))
        : new Set();
    const newList = places.filter(place => newIds.has(place.id));

    parts.push(`<task>${mode === 'rebuild'
        ? 'REBUILD the whole world from the story and the map places below. Write the world block, one "places" entry for every map place id in <mapPlaces> (each Lot and other Place - never their inner locations), and add 4 to 6 context places around each map place (neighbour buildings, shops, landmarks - each with a 1-2 sentence description; they are the only surrounding buildings on the map).'
        : newList.length
            ? `TURN update: these map places just appeared this turn: ${newList.map(place => `${place.id} (${place.name})`).join(', ')}. Write one "places" entry for each, and add 4 to 6 context places around each new map place only. Also update the weather/time of day if it shifted, and correct the current map place's look only if the turn gives a reason. Keep every existing id. Do not add context places around existing map places. Never write places entries for floors, wings, rooms or other inner locations.`
            : 'TURN update: no new map places appeared this turn. Do NOT add new context places and do not write new places entries. Update only what actually changed: the weather/time of day if it shifted, or the current map place\'s look if this turn gives a concrete reason (a new room or floor inside an existing lot is only an inner location - never write a places or context entry for it). Keep every existing id. Never write places entries for floors, wings, rooms or other inner locations.'}</task>`);

    const nowLines = [];
    const meta = [
        snapshot?.date ? `date: ${snapshot.date}` : '',
        snapshot?.time ? `time: ${snapshot.time}` : '',
        snapshot?.weather ? `weather: ${snapshot.weather}` : '',
    ].filter(Boolean).join(' | ');
    if (meta) nowLines.push(meta);
    if (now) {
        nowLines.push(`Current location: ${now.chainText}`);
        if (now.placeId) {
            const title = now.placeKind === 'lot' ? 'Lot' : 'Place';
            nowLines.push(`Current map place: ${now.placeId} | ${title}: ${now.placeName}${now.inside ? ` (inside: ${now.roomChainText})` : ''}`);
        } else {
            nowLines.push('Current map place: (none - the exact location is not a map place)');
        }
    }
    if (nowLines.length) parts.push(`<current>\n${nowLines.join('\n')}\n</current>`);

    const mapLines = [
        'Write one "places" entry for every map place listed below (the id after "-").',
        'The indented lines are inner locations inside that lot: context only - never make places entries for floors, wings, rooms or attachments.',
    ];
    if (newIds.size) mapLines.push('[NEW] marks map places that appeared this turn.');
    for (const place of places) mapLines.push(placeBlock(place, newIds.has(place.id)));
    if (snapshot?.knownOnly?.length) {
        mapLines.push('', 'Other known locations with no map place (context only):');
        for (const item of snapshot.knownOnly) mapLines.push(`- ${item.chainText}`);
    }
    if (snapshot?.transports?.length) {
        mapLines.push('', 'Transports (context only - not land map places, never add them to "places"):');
        for (const t of snapshot.transports) mapLines.push(t.inner.length ? `${t.name} (${t.inner.join(', ')})` : t.name);
    }
    parts.push(`<mapPlaces>\n${mapLines.join('\n')}\n</mapPlaces>`);

    if (world && Object.keys(current.context).length) {
        parts.push(`<worldContext>\nContext places already written (continue their cN ids; do not reuse one for a different place):\n${contextLines(current.context)}\n</worldContext>`);
    }
    if (world && Object.keys(current.places).length) {
        parts.push(`<worldNow>${JSON.stringify({ world: current.world, places: current.places }).slice(0, 6000)}</worldNow>`);
    }
    if (traveledTo) {
        parts.push(`<traveledTo id="${traveledTo.id}">${traveledTo.name}: ${traveledTo.description}</traveledTo>\nThe user travelled to this context place. If the new scene in the story is there, promote it: find the matching map place id in <mapPlaces> (usually the NOW place) and return it in "promote": [{"atlasId":"...","contextId":"${traveledTo.id}"}].`);
    }
    parts.push(`<story>\n${story || '(no story yet)'}\n</story>`);
    if (last) parts.push(`<latestTurn>\n${last}\n</latestTurn>`);
    return parts.join('\n\n');
}
