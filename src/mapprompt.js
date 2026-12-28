/**
 * The known-locations prompt block: pure functions from an atlas to the words
 * sent with the chat model's next reply, and to its token estimate.
 *
 * No DOM, no SillyTavern: an atlas in, text out. `mapinject.js` does the event
 * wiring and the SillyTavern call; `mapprompt.js` owns the format, ordering
 * and the Current line.
 *
 * The list is written for a model to copy, not to reason about:
 *   - every known land place is a complete root-to-leaf location chain, grouped
 *     under its lot when it has one, otherwise under "Other land places";
 *   - every known transport is a name, with its known inner rooms in brackets;
 *   - the last scene's location is repeated at the end so a scene that has not
 *     moved can be copied verbatim.
 */

import { buildAtlas, extractObservations, stoodPlaces } from './mapdata.js';
import { classifyPlaces, resolveLots } from './maplots.js';

export const KNOWN_LOCATIONS_INTRO = 'These are locations already visited/known in the story. If the scene is at a place listed here, write it verbatim in the scene tag. Else, if the scene is at a new place, create a new location chain in the scene tag.';
export const OTHER_LAND_HEADING = 'Other land places (no lot)';
export const TRANSPORT_HEADING = 'Known and used transport in story, with inner rooms if any:';
export const CURRENT_LEAD = 'The last scene was here. If the scene has not moved, copy this exactly.';

export const STORY_GENERATIONS = Object.freeze(['normal', 'continue', 'swipe', 'regenerate']);
const STORY_GENERATION_SET = new Set(STORY_GENERATIONS);

/**
 * Whether a SillyTavern generation type is a story reply we inject into.
 * Quiet calls, impersonation and other extensions' calls are not story replies.
 *
 * @param {string} type
 * @returns {boolean}
 */
export function isStoryGeneration(type) {
    return STORY_GENERATION_SET.has(type);
}

/**
 * The chat messages a generation will build from at GENERATION_STARTED.
 * ST has not replaced the last reply yet for a swipe or regenerate; it holds
 * the old reply at that point, so it must be left out. A continue keeps its
 * last message (the message being continued).
 *
 * @param {Array<object>} messages
 * @param {string} type
 * @returns {Array<object>}
 */
export function generationMessages(messages, type) {
    const list = Array.isArray(messages) ? messages : [];
    return type === 'swipe' || type === 'regenerate' ? list.slice(0, -1) : list.slice();
}

/**
 * The extension-prompt key for a tuneable order value. ST sorts extension
 * prompts at the same depth and role alphabetically by key; the zero-padded
 * prefix is that sort position. 90 sorts after ST's Author's Note key
 * ("2_floating_prompt").
 *
 * @param {number} order 0-99
 * @returns {string}
 */
export function promptKeyForOrder(order = 90) {
    const n = Number.isFinite(Number(order)) ? Math.max(0, Math.min(99, Math.trunc(Number(order)))) : 90;
    return `${String(n).padStart(2, '0')}_meziverse_locations`;
}

/**
 * The rough token estimate used by the settings readout: chars / 3.6, rounded
 * up. There is no tokenizer in the extension and precision is not needed.
 *
 * @param {string} text
 * @returns {number}
 */
export function tokenEstimate(text) {
    const chars = String(text ?? '').length;
    return chars ? Math.ceil(chars / 3.6) : 0;
}

/** Root-to-node names joined as a location chain. */
export function nodeChain(atlas, nodeId) {
    const nodes = atlas?.nodes || {};
    const node = nodes[nodeId];
    if (!node) return '';
    const names = [];
    for (let at = node; at; at = at.parentId ? nodes[at.parentId] : null) {
        names.unshift(at.name);
    }
    return names.join(' | ');
}

/** Nearest mobile ancestor, including the node itself, or null. */
function transportAncestor(nodes, nodeId, includeSelf = true) {
    let at = includeSelf && nodeId ? nodes[nodeId] : null;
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

/** The names below a vehicle/transport, from its direct child down to the node. */
function pathBelow(nodes, rootId, nodeId) {
    const names = [];
    let at = nodes[nodeId];
    while (at && at.id !== rootId) {
        names.unshift(at.name);
        at = at.parentId ? nodes[at.parentId] : null;
    }
    return names.join(' | ');
}

/**
 * The exact location chain for the last observation. Land places and parked
 * transports use the atlas's canonical names; a moving En Route scene uses
 * the raw tag chain because the atlas has no route context to rebuild it.
 *
 * @param {object} atlas
 * @param {object} observation an `atlas.observations` entry
 * @returns {string}
 */
export function observationChain(atlas, observation) {
    if (!observation) return '';
    const nodes = atlas?.nodes || {};
    const raw = String(observation.placeFull ?? '').trim();

    if (observation.moving || observation.transit || !observation.nodeId) return raw;
    const node = nodes[observation.nodeId];
    if (!node) return raw;

    const transport = transportAncestor(nodes, node.id);
    if (!transport) return nodeChain(atlas, node.id);

    // A parked transport: its node is free-floating, so the berth comes from
    // the trajectory stop recorded for this observation.
    const stops = Array.isArray(transport.trajectory) ? transport.trajectory : [];
    const stop = observation.obsIndex === undefined
        ? null
        : stops.find(item => item.obs === observation.obsIndex);
    const berth = stop && stop.positionId ? nodes[stop.positionId] : null;
    if (!berth) return raw;

    const parts = [];
    for (let at = berth; at; at = at.parentId ? nodes[at.parentId] : null) parts.unshift(at.name);
    parts.push(transport.name);
    const below = [];
    let at = node;
    while (at && at.id !== transport.id) {
        below.unshift(at.name);
        at = at.parentId ? nodes[at.parentId] : null;
    }
    parts.push(...below);
    return parts.join(' | ');
}

/**
 * Builds the map part of the chat injection: <KnownLocations> plus the Current
 * line. Pure: the caller supplies the atlas and the lot overrides.
 *
 * @param {object|null} atlas `buildAtlas` result (real scene-tag observations only)
 * @param {{overrides?: Map<string, boolean>|Record<string, boolean>}} [options]
 * @returns {{ text: string, tokens: number, knownText: string, currentText: string, lots: Array<{name:string, chains:string[]}>, other: string[], transports: Array<{name:string, inner:string[]}> }}
 */
export function buildKnownLocations(atlas, { overrides } = {}) {
    const empty = { text: '', tokens: 0, knownText: '', currentText: '', lots: [], other: [], transports: [] };
    if (!atlas || !atlas.nodes) return empty;

    const nodes = atlas.nodes;
    const orderIndex = orderIndexMap(atlas);
    const compare = compareNodes(orderIndex);

    const classes = classifyPlaces(atlas);
    const resolved = resolveLots(atlas, classes, overrides);

    // A lot never belongs to a transport's inner world; a mobile node is not
    // a land site even if a stray lot vote named it.
    const lotIds = new Set();
    for (const id of resolved.ids || []) {
        const node = nodes[id];
        if (node && !transportAncestor(nodes, id)) lotIds.add(id);
    }

    // The land list is every stood place outside a transport subtree. A
    // parked transport's berth counts as land; its inner rooms do not.
    const stood = stoodPlaces(atlas);
    const land = [];
    for (const id of stood) {
        const node = nodes[id];
        if (!node || transportAncestor(nodes, id)) continue;
        land.push(node);
    }
    land.sort(compare);

    const lotGroups = new Map();
    const other = [];
    for (const node of land) {
        let lotId = null;
        for (let at = node; at; at = at.parentId ? nodes[at.parentId] : null) {
            if (lotIds.has(at.id)) {
                lotId = at.id;
                break;
            }
        }
        if (lotId) {
            if (!lotGroups.has(lotId)) lotGroups.set(lotId, []);
            lotGroups.get(lotId).push(nodeChain(atlas, node.id));
        } else {
            other.push(nodeChain(atlas, node.id));
        }
    }

    const lots = [...lotGroups.entries()].map(([id, chains]) => ({ name: nodes[id].name, chains }));

    // Every transport the story has used, except walking routes. Its inner
    // rooms are the known nodes below it (also those only seen on the road).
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
                inner.push(child);
                collect(child.id);
            }
        };
        collect(mobile.id);
        inner.sort(compare);
        transports.push({
            name: mobile.name,
            inner: inner.map(node => pathBelow(nodes, mobile.id, node.id)),
        });
    }

    const sections = [];
    for (const lot of lots) sections.push([`Lot: ${lot.name}`, ...lot.chains].join('\n'));
    if (other.length) sections.push([OTHER_LAND_HEADING, ...other].join('\n'));
    if (transports.length) {
        sections.push([
            TRANSPORT_HEADING,
            ...transports.map(item => item.inner.length ? `${item.name} (${item.inner.join(', ')})` : item.name),
        ].join('\n'));
    }

    const knownText = sections.length
        ? `<KnownLocations>\n${[KNOWN_LOCATIONS_INTRO, ...sections].join('\n\n')}\n</KnownLocations>`
        : '';

    const observations = Array.isArray(atlas.observations) ? atlas.observations : [];
    const current = observationChain(atlas, observations[observations.length - 1]);
    const currentText = current ? `${CURRENT_LEAD}\nCurrent location: ${current}` : '';
    const text = [knownText, currentText].filter(Boolean).join('\n\n');

    return {
        text,
        tokens: tokenEstimate(text),
        knownText,
        currentText,
        lots,
        other,
        transports,
    };
}

/**
 * Builds an atlas from real scene tags in the chat only. Stamped background
 * records are deliberately never read here: a story with no tags has no
 * known-locations block until it writes its first scene tag.
 *
 * @param {Array<object>} messages SillyTavern chat messages (hidden ones included)
 * @param {{verdicts?: object, persona?: string}} [options]
 * @returns {object|null} atlas or null when no tag has a usable chain
 */
export function buildTagAtlas(messages, { verdicts = null, persona = '' } = {}) {
    const obs = extractObservations(messages, { persona });
    if (!obs.length) return null;
    return buildAtlas(obs, { verdicts });
}

/**
 * Joins the instruction block and the map block into the one prompt value.
 * Empty parts are left out, so instructions alone are valid too.
 *
 * @param {{rulesText?: string, mapText?: string}} parts
 * @returns {string}
 */
export function composeInjection({ rulesText = '', mapText = '' } = {}) {
    const rules = typeof rulesText === 'string' ? rulesText.trim() : '';
    const map = typeof mapText === 'string' ? mapText.trim() : '';
    return [rules, map].filter(Boolean).join('\n\n');
}
