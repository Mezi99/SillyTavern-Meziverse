/**
 * The map's pure core: every scene's location chain untangled into a place
 * atlas.
 *
 * Pure like scene.js and backgrounds.js - the chat is an array of messages, a
 * message is `mes`, and nothing here stores, edits, draws or fetches. The
 * atlas is derived on demand and thrown away: node identity lives in the
 * derivation, and the only persistence the map keeps (curator decisions, UI
 * state) lives outside this file.
 *
 * The tag contract asks for a containment chain ("Region | Area | Place |
 * Spot"), but the model writes two shapes:
 *
 *   Shape 1 - stable prefix, varying tail:
 *     USA | New York City | St. Vincent's High School | Water Polo Locker Room
 *     USA | New York City | St. Vincent's High School | Main Hallway
 *     ...the tail is a spot inside a fixed container. Plain containment.
 *
 *   Shape 2 - an explicit ride:
 *     USA | New York City | En Route | Jin's Lotus Emira - Interior
 *     ...except on foot, the level after `En Route` is a MOBILE place,
 *     and the route context above it is not a place at all. Nothing else
 *     makes a place mobile: `Mike's backyard | Mike's bike` is a bike sitting
 *     in a backyard, so every level is a place. One mobile node per vehicle,
 *     keyed by name, with a trajectory of the levels the ride crossed; the
 *     journeys between places are legs (deriveLegs), not containment.
 *
 * One rule shapes everything below: false splits are cosmetic, false merges
 * corrupt the map. Auto-merge happens only on fold-equality (spelling drift),
 * aspect-stripping ("X - Interior" is X), depth-healing (a bare chain that
 * anchors onto its known subtree) and caller-provided equivalences. Anything
 * resembling but not provably equal becomes a `flags.same` pair for the
 * curator - never a merge.
 */

import { describeScenes } from './scene.js';
import { planLayout } from './mapplan.js';   // LAB-FLOORPLAN: the floor-plan lab's pure module
import { lotOutline } from './maplots.js';   // LAB-FLOORPLAN: the content-hugging plate outline

/* ---------- chain splitting ---------- */

/* A model reaching for an arrow instead of `|` ("A -> B", "A › B"): the dash
   form is folded into the separator first so no stray hyphen sticks to a
   name. `/` is deliberately NOT a separator - names use it ("Room 3/4"). */
const ARROW = /\s*-{1,3}>\s*/g;
const SEPARATOR = /[|›»>→➔⇒]/;

/**
 * Splits a location chain on `|` and the separators a model may drift to.
 *
 * @param {string} value e.g. 'USA | New York City›Local Cafe Parking Lot | Jin's Lotus Emira'
 * @returns {string[]} the display segments, trimmed, empties dropped
 */
export function splitMapChain(value) {
    const raw = typeof value === 'string' ? value : '';
    return raw
        .replace(ARROW, '|')
        .split(SEPARATOR)
        .map(level => level.trim())
        .filter(Boolean);
}

/* ---------- segments: core name + aspect ---------- */

/* The qualifiers that name the SAME place seen differently - a car's
   "Interior" is the car, not a room inside it. Anything else after a dash or
   in parentheses ("Unit 4B - Bedroom", "Kitchen (back room)") is part of the
   name: two bedrooms are two places. The lexicon is deliberately small. */
const ASPECT_WORDS = /^(?:int(?:erior)?|ext(?:erior)?|inside|outside|(?:interior|exterior)\s+view|from\s+(?:the\s+)?(?:inside|outside)|view|shot)$/i;

const DASH_ASPECT = /\s+[-‐‑‒–—]\s+(.+)$/;
const PAREN_ASPECT = /\s*[[(]\s*([^\])]+)\s*[\])]\s*$/;

/**
 * Splits a segment into its core name and its aspect ("Jin's Lotus Emira -
 * Interior" -> core "Jin's Lotus Emira", aspect "Interior"). An aspect folds
 * away for identity; a qualifier outside the lexicon stays in the name.
 *
 * @param {string} name
 * @returns {{core:string, aspect:string}}
 */
export function splitAspect(name) {
    const raw = (typeof name === 'string' ? name : '').trim();

    const paren = PAREN_ASPECT.exec(raw);
    if (paren && ASPECT_WORDS.test(paren[1].trim())) {
        return { core: raw.slice(0, paren.index).trim(), aspect: paren[1].trim() };
    }

    const dash = DASH_ASPECT.exec(raw);
    if (dash && ASPECT_WORDS.test(dash[1].trim())) {
        return { core: raw.slice(0, dash.index).trim(), aspect: dash[1].trim() };
    }

    return { core: raw, aspect: '' };
}

/* ---------- name folding ---------- */

/**
 * The identity key of a segment's core name.
 *
 * Folds only what is provably the same word: case, curly quotes, apostrophes
 * and periods ("St. Vincent's" = "St Vincents"), hyphens to spaces ("Walk-Up"
 * = "Walk Up"), `&` to "and", and "No9" / "#9" / "no. 9" to "9" ("Pier No9" =
 * "Pier 9"). Number words are NOT folded ("Fifth Street" is a name) and "the"
 * stays ("The Docks" differs from "Docks" - flagged as similar, merged by the
 * curator only).
 *
 * @param {string} name
 * @returns {string}
 */
export function foldSegment(name) {
    let value = typeof name === 'string' ? name : '';
    if (typeof value.normalize === 'function') value = value.normalize('NFC');

    return value
        .replace(/[[\]]/g, ' ')
        .replace(/[‘’ʼ´`]/g, "'")
        .replace(/[“”„‟"]/g, '')
        .replace(/(?:\b(?:no\.?|number)\s*|#)(\d+)/gi, '$1')
        .replace(/['']/g, '')
        .replace(/\./g, '')
        .replace(/&/g, ' and ')
        .replace(/[-‐‑‒–—_]/g, ' ')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
}

/* ---------- the selected swipe variant ---------- */

/**
 * The variant of one message the user chose to continue from: the index in
 * `swipes`, or 0 for a message without swipes. Everything the map derives
 * comes from that variant alone - the unselected ones are branch material
 * for later, never part of the story that happened.
 *
 * @param {object} message
 * @returns {number}
 */
export function activeSwipeId(message) {
    const id = Math.trunc(Number(message?.swipe_id ?? 0));
    return Number.isFinite(id) && id > 0 ? id : 0;
}

/**
 * The selected variant's text: `swipes[swipe_id]` where that variant exists,
 * else `mes` - the message without swipes, or the mirror that is momentarily
 * ahead of its array while a reply streams.
 *
 * @param {object} message
 * @returns {string}
 */
export function activeSwipeText(message) {
    if (!message || typeof message !== 'object') return '';
    const variant = Array.isArray(message.swipes) ? message.swipes[activeSwipeId(message)] : null;
    if (typeof variant === 'string' && variant.length) return variant;
    return typeof message.mes === 'string' ? message.mes : '';
}

/**
 * The stamp the selected variant carries - its own `swipe_info` slot first.
 * The message-level mirror follows whichever variant was stamped last, so
 * after shuffling it can name a variant that is no longer selected; it is
 * only evidence when no variant carries a stamp of its own. An unstamped
 * selected variant has no place at all: inheriting a sibling's stamp would
 * put a discarded branch on the map.
 *
 * @param {object} message
 * @returns {string|null} the background record id
 */
export function activeStamp(message) {
    if (!message || typeof message !== 'object') return null;

    const own = message.swipe_info?.[activeSwipeId(message)]?.extra?.meziverse?.bg;
    if (typeof own === 'string' && own.trim()) return own.trim();

    const slots = Array.isArray(message.swipe_info) ? message.swipe_info : [];
    const anyVariant = slots.some(slot => {
        const id = slot?.extra?.meziverse?.bg;
        return typeof id === 'string' && id.trim();
    });
    if (anyVariant) return null;

    const mirrored = message.extra?.meziverse?.bg;
    return typeof mirrored === 'string' && mirrored.trim() ? mirrored.trim() : null;
}

/* The message whose text the map reads: the selected variant's, patched onto
   a shim when the `mes` mirror lags behind it. One shim per message keeps the
   identity caches in tags.js and scene.js hitting. Exported so the scene
   review reads the same source the map draws, without a second shim cache. */
const sourceCache = new WeakMap();

export function sourceOf(message) {
    const text = activeSwipeText(message);
    const mirrored = typeof message?.mes === 'string' ? message.mes : '';
    if (text === mirrored) return message;

    let shim = sourceCache.get(message);
    if (!shim || shim.mes !== text) {
        shim = { ...message, mes: text };
        sourceCache.set(message, shim);
    }
    return shim;
}

/* ---------- observations ---------- */

/**
 * Every usable scene tag of the chat as one map observation, in story order -
 * mid-reply hops included, since a reply may carry several scene tags. Only
 * each message's SELECTED swipe variant is read: an unselected swipe is a
 * branch the story did not take, and must never become a scene or a place.
 *
 * Each observation carries `last`: true for the scene the response STOPPED
 * at - its final scene tag. The bg watcher counts only that one, so the
 * response's single picture pointer belongs to it alone (see `recordFor` in
 * map.js); the mid-reply scenes are real scenes but never own a picture.
 *
 * @param {object[]} messages SillyTavern's chat array
 * @param {{persona?: string}} [options]
 * @returns {Array<{at:{msgIndex:number, tagIndex:number}, placeFull:string, chain:string[], date:string, time:string, hour:number|null, weather:string, weatherTag:string, locationTag:string, lot:string, transportMedium:string, present:string[], last:boolean}>}
 */
export function extractObservations(messages, { persona = '' } = {}) {
    const list = Array.isArray(messages) ? messages : [];
    const out = [];

    list.forEach((message, msgIndex) => {
        describeScenes(sourceOf(message), { persona }).forEach(({ scene }, tagIndex) => {
            const placeFull = typeof scene.placeFull === 'string' ? scene.placeFull : '';
            const chain = splitMapChain(placeFull);
            if (!chain.length) return;

            out.push({
                at: { msgIndex, tagIndex },
                placeFull,
                chain,
                date: scene.date || '',
                time: scene.time || '',
                hour: Number.isFinite(scene.hour) ? scene.hour : null,
                weather: scene.weather || '',
                weatherTag: scene.weatherTag || '',
                locationTag: scene.locationTag || '',
                lot: scene.lot || '',
                transportMedium: scene.transportMedium || '',
                present: scene.present || [],
                last: false,
            });
        });

        // the scene the narration stopped at: this response's final one
        for (let i = out.length - 1; i >= 0 && out[i].at.msgIndex === msgIndex; i -= 1) {
            out[i].last = true;
            break;
        }
    });

    return out;
}

/**
 * The flat fallback for a story without scene tags: every stamped reply's
 * background record already names its place (the watcher wrote the name), so
 * the chat's drawn pictures become a simple map of visited places - the
 * Frame spec's original promise. One observation per stamped reply; a reply
 * without a stamp inherits nothing and simply has no place of its own. The
 * stamp is the SELECTED swipe variant's own (`activeStamp`): each variant
 * carries the picture drawn for it, and only the variant the user continued
 * from may name a place.
 *
 * @param {Array<{extra?:object}>} messages SillyTavern's chat array
 * @param {Record<string, {place?:string}>} records the bg store's records
 * @returns {object[]} observations like `extractObservations`, chains of one level
 */
export function extractStampObservations(messages, records = {}) {
    const list = Array.isArray(messages) ? messages : [];
    const out = [];

    list.forEach((message, msgIndex) => {
        const id = activeStamp(message);
        const record = id ? records?.[id] : null;
        const place = record && typeof record.place === 'string' ? record.place.trim() : '';
        const chain = splitMapChain(place);
        if (!chain.length) return;

        out.push({
            at: { msgIndex, tagIndex: 0 },
            placeFull: place,
            chain,
            date: '',
            time: '',
            hour: null,
            weather: '',
            weatherTag: '',
            locationTag: '',
            lot: '',
            transportMedium: '',
            present: [],
            last: true,
        });
    });

    return out;
}

/* ---------- transient and vehicle words ---------- */

/* A position like "En Route" or "Downtown Streets" is route context, not an
   atlas place. A fold is transient when EVERY word is generic and at least
   one is strongly so - so "Fifth Street Walk-Up" (a residence) is a place,
   while "Street" and "Downtown Streets" are not. */
const TRANSIENT_STRONG = new Set([
    'en', 'route', 'road', 'roads', 'street', 'streets', 'highway', 'freeway',
    'transit', 'journey', 'way', 'somewhere', 'path', 'downtown', 'uptown', 'midtown',
]);
const TRANSIENT_SOFT = new Set([
    'the', 'a', 'an', 'on', 'in', 'at', 'of', 'some', 'local', 'main', 'side',
    'area', 'district', 'city', 'north', 'south', 'east', 'west', 'central',
    'around', 'near', 'toward', 'towards', 'through', 'via', 'down', 'up', 'out',
    'inside', 'outside', 'towards', 'between',
]);

/**
 * Whether a folded name is route context rather than a place.
 *
 * @param {string} fold
 * @returns {boolean}
 */
export function isTransientFold(fold) {
    const words = String(fold ?? '').split(' ').filter(Boolean);
    if (!words.length) return false;
    return words.every(word => TRANSIENT_STRONG.has(word) || TRANSIENT_SOFT.has(word))
        && words.some(word => TRANSIENT_STRONG.has(word));
}

/* ---------- the atlas ---------- */

/**
 * Untangles observations into a place atlas.
 *
 * The atlas holds one node per place identity: containment edges for Shape 1,
 * one free-floating `mobile` node per moving place (with its trajectory of
 * positions) for Shape 2. Everything resembling-but-unproven lands in `flags`
 * for the curator - never merged here.
 *
 * Every node also gets `key`, its folded path ("usa/new york city/choi
 * house/kitchen"; mobiles "~jins lotus emira") - identity that survives a
 * rebuild, so selection, the saved view and the curator's verdicts speak in
 * keys, never in n1..nN. Each observation is annotated with `nodeId` and,
 * when its chain was pure route context (no vehicle after the keyword),
 * `transit: true`; `last` marks the scene its response stopped at (the one
 * the bg watcher draws for), and each node counts `stops`, the responses
 * that ended at it - the places pictures belong to.
 *
 * @param {Array<{chain:string[], at?:object, date?:string, time?:string, hour?:number|null, weather?:string, weatherTag?:string, locationTag?:string, lot?:string, transportMedium?:string, present?:string[]}>} observations
 * @param {{equivalences?: Array<[string, string]>, verdicts?:object}} [options]
 *   `equivalences` are known-same name pairs ("NYC" = "New York City") -
 *   the bg store's alias map and the curator's merges feed this. Raw names or
 *   folds both work. `verdicts` is the chat's saved `{unique, same}` decision
 *   list; a resolved node keeps its place but stops raising flags.
 * @returns {{nodes:Record<string,object>, order:string[], roots:string[], flags:{same:string[][], mobilePending:string[], ambiguous:string[], lotUnmatched:number}, observations:object[], resolved:Set<string>}}
 */
export function buildAtlas(observations, { equivalences = [], verdicts = null } = {}) {
    const obs = (Array.isArray(observations) ? observations : [])
        .map(entry => processObservation(entry))
        .filter(entry => entry && entry.parts.length);
    obs.forEach((entry, index) => { entry.obsIndex = index; });

    const dsu = makeDsu();
    for (const pair of equivalences) {
        if (!Array.isArray(pair) || pair.length < 2) continue;
        dsu.union(foldSegment(pair[0]), foldSegment(pair[1]));
    }
    for (const entry of obs) {
        for (const part of entry.parts) part.fold = dsu.find(part.fold);
    }

    const flags = { same: [], mobilePending: [], ambiguous: [], lotUnmatched: 0 };

    /* The En Route rule: route context is not a place. A chain with the
       literal `En Route` keyword places nothing at or above it - a flight
       changes country mid-leg, so the prefix cannot be trusted - and the
       level right after the keyword is THE vehicle: one mobile node per
       folded vehicle name. Nothing else makes a node mobile: a bike in a
       backyard is a place inside that backyard. */
    const vehicleFolds = new Set();
    for (const entry of obs) {
        // Walking names a route, never a vehicle. Handle it before collecting
        // global vehicle names or a street can absorb its entire land subtree.
        if (entry.transportMedium === 'walk' && enRouteKeyword(entry.parts) >= 0) {
            entry.parts = [];
            entry.transit = true;
            continue;
        }
        for (let i = 0; i < entry.parts.length - 1; i += 1) {
            if (entry.parts[i].fold === 'en route') vehicleFolds.add(entry.parts[i + 1].fold);
        }
    }
    for (const entry of obs) {
        const keyword = enRouteKeyword(entry.parts);
        if (keyword < 0) continue;
        const vehicle = entry.parts[keyword + 1] || null;
        if (vehicle) vehicleFolds.add(vehicle.fold);
        if (!vehicle) {
            // Pure route context - the story is on the road and no vehicle
            // names it. Places nothing, as ever.
            entry.parts = [];
            entry.transit = true;
            continue;
        }
        // A ride: the route context above the keyword is WHERE THE SHIP IS -
        // "Mara's Rest | En Route" sails inside Mara's Rest, "Corporate
        // Space | En Route" in the open region between its children. It is
        // placed as soft evidence (visited, never a stop) so the trail can
        // cross the blob hierarchy, inner to outer and into the new; the
        // keyword level itself is route talk and goes, as do generic
        // streets ("Downtown Streets | En Route") - those name no place.
        entry.moving = true;
        entry.parts = entry.parts.slice(0, keyword)
            .filter(part => !isTransientFold(part.fold))
            .concat(entry.parts.slice(keyword + 1));
    }

    const mobileFolds = vehicleFolds;

    const nodes = {};
    const order = [];
    const byFold = new Map();
    let seq = 0;

    const makeNode = (part, parent, obsIndex) => {
        const id = `n${++seq}`;
        const node = {
            id,
            fold: part.fold,
            name: part.core || part.display,
            nameCounts: { [part.core || part.display]: 1 },
            aliases: [],
            level: parent && Number.isFinite(parent.level) ? parent.level + 1 : parent ? null : 0,
            kind: 'spot',
            parentId: parent ? parent.id : null,
            children: [],
            trajectory: null,
            visits: [obsIndex],
            aspects: [],
            stops: 0,
            lastSeen: obsIndex,
        };
        if (part.aspect) node.aspects.push(part.aspect);
        nodes[id] = node;
        order.push(id);
        if (parent) parent.children.push(id);
        else node.level = 0;
        const bucket = byFold.get(part.fold) || [];
        bucket.push(node);
        byFold.set(part.fold, bucket);
        return node;
    };

    const touch = (node, part, obsIndex) => {
        if (node.visits[node.visits.length - 1] !== obsIndex) node.visits.push(obsIndex);
        const key = part.core || part.display;
        node.nameCounts[key] = (node.nameCounts[key] || 0) + 1;
        if (part.aspect && !node.aspects.includes(part.aspect)) node.aspects.push(part.aspect);
        node.lastSeen = obsIndex;
    };

    /* Most recent wins; a fork the next segment resolves is preferred. */
    const pick = (candidates, nextPart) => {
        let pool = candidates;
        if (nextPart) {
            const hits = pool.filter(node => node.children.some(id => nodes[id].fold === nextPart.fold));
            if (hits.length) pool = hits;
        }
        if (pool.length > 1 && !flags.ambiguous.includes(candidates[0].fold)) {
            flags.ambiguous.push(candidates[0].fold);
        }
        return pool.reduce((best, node) => (node.lastSeen > best.lastSeen ? node : best), pool[0]);
    };

    /* One node per mobile fold, free-floating: it travels, so it never hangs
       under a position - its trajectory is its home. */
    const mobileByFold = new Map();
    const getOrCreateMobile = (part, obsIndex) => {
        const hit = mobileByFold.get(part.fold);
        if (hit) return hit;
        const node = makeNode(part, null, obsIndex);
        node.kind = 'mobile';
        node.level = null;
        node.trajectory = [];
        mobileByFold.set(part.fold, node);
        return node;
    };

    /* Find-or-create for one chain: the chain's leading segment anchors
       anywhere (a bare chain heals onto its known subtree), later segments
       match children of the matched context, and a dropped middle level heals
       onto a unique descendant INSIDE that context - the search never leaves
       the matched subtree, so a same-named place elsewhere is never stolen. */
    const place = (entry) => {
        let current = null;
        const path = [];   // LAB-FLOORPLAN: where each chain part resolved to

        entry.parts.forEach((part, i) => {
            const next = entry.parts[i + 1] || null;

            if (mobileFolds.has(part.fold)) {
                const node = getOrCreateMobile(part, entry.obsIndex);
                touch(node, part, entry.obsIndex);
                // The tag's transportMedium is the vehicle's mode - the
                // newest spelling wins. Never read from the name.
                if (entry.transportMedium) node.medium = entry.transportMedium;
                if (!node.trajectory.some(stop => stop.obs === entry.obsIndex)) {
                    node.trajectory.push({ obs: entry.obsIndex, positionId: current ? current.id : null, moving: !!entry.moving });
                }
                current = node;
                path.push(node.id);
                return;
            }

            if (current === null) {
                const bucket = byFold.get(part.fold) || [];
                current = bucket.length ? pick(bucket, next) : makeNode(part, null, entry.obsIndex);
            } else if (current.kind === 'mobile') {
                const hits = current.children.map(id => nodes[id]).filter(node => node.fold === part.fold);
                current = hits.length ? pick(hits, next) : makeNode(part, current, entry.obsIndex);
            } else {
                let hits = current.children.map(id => nodes[id]).filter(node => node.fold === part.fold);
                if (!hits.length) {
                    hits = descendants(current).filter(node => node.fold === part.fold);
                }
                current = hits.length ? pick(hits, next) : makeNode(part, current, entry.obsIndex);
            }

            touch(current, part, entry.obsIndex);
            path.push(current.id);
        });

        entry.path = path;
        return current;
    };

    function descendants(node) {
        const out = [];
        const walk = parent => {
            for (const id of parent.children) {
                out.push(nodes[id]);
                walk(nodes[id]);
            }
        };
        walk(node);
        return out;
    }

    obs.forEach(entry => {
        entry.nodeId = place(entry)?.id || null;
        // a STOP: the response's narration ended at this place - the only
        // scenes that may own a picture (the bg watcher counts the last tag)
        if (entry.last && entry.nodeId) nodes[entry.nodeId].stops += 1;
        // LAB-FLOORPLAN: a `lot` declaration is evidence - one vote on the
        // chain level it names (matched by fold), never truth. A value that
        // matches no part of its own chain is ignored and counted for the
        // debug overlay.
        if (entry.lot) {
            const want = foldSegment(splitAspect(entry.lot).core);
            const at = want ? entry.parts.findIndex(part => part.fold === want) : -1;
            const target = at >= 0 && entry.path ? nodes[entry.path[at]] : null;
            if (target) target.lotVotes = (target.lotVotes || 0) + 1;
            else flags.lotUnmatched += 1;
        }
    });

    /* Kinds: mobile and transient as detected, leaves as spots, containers by
       level - the tag contract's own Region | Area | Place | Spot reading. A
       generic-looking name only reads as route context when it is a leaf: a
       transient-folded name WITH children ("Main Street | Building 5") is a
       real container whose name merely sounds like one. */
    for (const id of order) {
        const node = nodes[id];
        if (node.kind === 'mobile') continue;
        if (!node.children.length) node.kind = isTransientFold(node.fold) ? 'transient' : 'spot';
        else node.kind = node.level === 0 ? 'region' : node.level === 1 ? 'city' : 'site';
    }

    /* The display name: the most-written spelling of the core. */
    for (const id of order) {
        const node = nodes[id];
        const [best] = Object.entries(node.nameCounts).sort((a, b) => b[1] - a[1]);
        node.name = best ? best[0] : node.name;
        node.aliases = Object.keys(node.nameCounts).filter(name => name !== node.name);
        delete node.nameCounts;
    }

    /* Stable keys: the folded path ("usa/new york city/choi house/kitchen"),
       mobiles by name alone ("~jins lotus emira"). Identity that survives a
       rebuild - selection, the saved view and the curator's verdicts all
       speak in keys, never in n1..nN. */
    const takenKeys = new Set();
    for (const id of order) {
        const node = nodes[id];
        let key;
        if (node.kind === 'mobile') {
            key = `~${node.fold}`;
        } else {
            const path = [];
            for (let at = node; at; at = at.parentId ? nodes[at.parentId] : null) path.unshift(at.fold);
            key = path.join('/');
        }
        const base = key;
        let fork = 2;
        while (takenKeys.has(key)) key = `${base}#${fork++}`;
        takenKeys.add(key);
        node.key = key;
    }

    flagSimilar(nodes, order, flags);

    /* A saved verdict never rewrites where a scene says it is - it only
       silences the suspicion. Node keys are stable folded paths, so the
       decision follows the place through a rebuild. */
    const decisions = mapVerdictsOf(verdicts);
    const resolved = new Set();
    for (const id of order) {
        if (decisions.unique.includes(nodes[id].key)) resolved.add(id);
    }
    for (const [a, b] of decisions.same) {
        const left = order.find(id => nodes[id].key === a);
        const right = order.find(id => nodes[id].key === b);
        if (!left || !right) continue;
        resolved.add(left);
        resolved.add(right);
    }
    for (const id of resolved) nodes[id].resolved = true;

    const held = new Set(resolved);
    flags.same = flags.same.filter(([a, b]) => !held.has(a) && !held.has(b));
    for (const key of Object.keys(flags)) {
        if (!Array.isArray(flags[key]) || typeof flags[key][0] !== 'string') continue;
        const fold = flags[key][0];
        const settled = order.some(id => nodes[id].fold === fold && held.has(id));
        const live = order.some(id => nodes[id].fold === fold && !held.has(id));
        // One settled node in a suspicious fold means the user has spoken for
        // that name: the whole suspicion retires, including a bare tag that
        // healed onto one of the twins.
        if (settled || !live) flags[key] = [];
    }

    const roots = order.filter(id => !nodes[id].parentId);
    return { nodes, order, roots, flags, observations: obs, resolved };
}

/** One observation's chain as identity-ready parts (empty folds dropped). */
function processObservation(entry) {
    if (!entry || typeof entry !== 'object') return null;
    const chain = Array.isArray(entry.chain) ? entry.chain : splitMapChain(entry.placeFull);
    const parts = chain
        .map(display => {
            const { core, aspect } = splitAspect(display);
            const fold = foldSegment(core);
            return fold ? { display, core, aspect, fold } : null;
        })
        .filter(Boolean);
    if (!parts.length) return null;

    return {
        at: entry.at || null,
        obsIndex: 0,
        placeFull: entry.placeFull || chain.join(' | '),
        parts,
        date: entry.date || '',
        time: entry.time || '',
        hour: Number.isFinite(entry.hour) ? entry.hour : null,
        weather: entry.weather || '',
        weatherTag: entry.weatherTag || '',
        locationTag: entry.locationTag || '',
        lot: typeof entry.lot === 'string' ? entry.lot.trim() : '',
        transportMedium: typeof entry.transportMedium === 'string' ? entry.transportMedium : '',
        present: Array.isArray(entry.present) ? entry.present : [],
        last: !!entry.last,
    };
}

/**
 * The index of a chain's literal route keyword, or -1 when it has none. An
 * unmarked bike, street or interior is a place: only `En Route` declares a
 * ride, so a same-named bike/kitchen under a backyard/house stays where the
 * tag says it is.
 */
function enRouteKeyword(parts) {
    return parts.findIndex(part => part.fold === 'en route');
}

/** Only well-formed, chat-saved verdicts count; a malformed store is ignored. */
function mapVerdictsOf(value) {
    const unique = [];
    const seenKeys = new Set();
    for (const key of Array.isArray(value?.unique) ? value.unique : []) {
        const text = typeof key === 'string' ? key.trim() : '';
        if (text && !seenKeys.has(text)) {
            seenKeys.add(text);
            unique.push(text);
        }
    }

    const same = [];
    const seenPairs = new Set();
    for (const pair of Array.isArray(value?.same) ? value.same : []) {
        if (!Array.isArray(pair) || pair.length < 2) continue;
        const a = typeof pair[0] === 'string' ? pair[0].trim() : '';
        const b = typeof pair[1] === 'string' ? pair[1].trim() : '';
        // A repeated key is a deliberate "this one" verdict: the user has
        // settled that exact node, even when a bare tag had healed onto it.
        if (!a || !b) continue;
        const id = [a, b].sort().join('\u0000');
        if (seenPairs.has(id)) continue;
        seenPairs.add(id);
        same.push([a, b]);
    }

    return { unique, same };
}

/** Union-find over folded names: the identity behind merges. */
function makeDsu() {
    const parent = new Map();

    const find = x => {
        if (!x) return x;
        if (!parent.has(x)) parent.set(x, x);
        let root = x;
        while (parent.get(root) !== root) root = parent.get(root);
        while (parent.get(x) !== root) {
            const next = parent.get(x);
            parent.set(x, root);
            x = next;
        }
        return root;
    };

    return {
        find,
        union(a, b) {
            const ra = find(a);
            const rb = find(b);
            if (ra !== rb) parent.set(ra, rb);
        },
    };
}

/* Similarity is a flag, never a merge: two names that merely look alike are
   the curator's call. A digit difference alone never flags ("Pier 9" and
   "Pier 10" are two piers); token overlap or containment does. */
const FLAG_PAIRS_MAX = 50;

function tokens(fold) {
    return new Set(String(fold ?? '').split(/[^a-z0-9]+/).filter(Boolean));
}

/** The mobile root a node belongs to, or null for land. A room aboard a
    vehicle belongs to that vehicle alone and is never a near-twin of a land
    place or of a room aboard another vehicle. */
function vehicleRootOf(node, nodes) {
    for (let at = node; at; at = at.parentId ? nodes[at.parentId] : null) {
        if (at.kind === 'mobile') return at.id;
    }
    return null;
}

function flagSimilar(nodes, order, flags) {
    for (let i = 0; i < order.length && flags.same.length < FLAG_PAIRS_MAX; i += 1) {
        for (let j = i + 1; j < order.length && flags.same.length < FLAG_PAIRS_MAX; j += 1) {
            const a = nodes[order[i]];
            const b = nodes[order[j]];
            if (a.fold === b.fold) continue;
            if (a.fold.replace(/\d+/g, '#') === b.fold.replace(/\d+/g, '#')) continue;
            if (vehicleRootOf(a, nodes) !== vehicleRootOf(b, nodes)) continue;

            const ta = tokens(a.fold);
            const tb = tokens(b.fold);
            const shared = [...ta].filter(word => tb.has(word)).length;
            const union = new Set([...ta, ...tb]).size;
            const jaccard = union ? shared / union : 0;

            const shorter = a.fold.length <= b.fold.length ? a.fold : b.fold;
            const longer = shorter === a.fold ? b.fold : a.fold;
            const contained = shorter.length >= 5
                && new RegExp(`(?:^| )${shorter.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?: |$)`).test(longer);

            if (jaccard >= 0.6 || contained) flags.same.push([a.id, b.id]);
        }
    }
}

/* ---------- legs: the story's movement ---------- */

/**
 * The places a scene tag STOOD at - the land's language. A tag's place is
 * its deepest node; a tag aboard a parked vehicle stands at the vehicle's
 * berth; a tag on the road (En Route) stands nowhere at all - the vehicle
 * marks carry those spots on the trail. Land nodes (pins and hubs) draw for
 * these and only these: a place the story only ever crossed in a vehicle
 * opens up later, when someone gets off and a tag stands there.
 *
 * @param {object} atlas the `buildAtlas` result
 * @returns {Set<string>} node ids that own a land scene tag
 */
export function stoodPlaces(atlas) {
    const nodes = (atlas && atlas.nodes) || {};
    const out = new Set();
    ((atlas && atlas.observations) || []).forEach(entry => {
        if (!entry || !entry.nodeId || entry.moving) return;
        const node = nodes[entry.nodeId];
        if (!node) return;
        if (node.kind === 'mobile') {
            // a scene aboard a parked vehicle: the tag stands at the berth
            const stop = (node.trajectory || []).find(item => item.obs === entry.obsIndex);
            if (stop && stop.positionId) out.add(stop.positionId);
            return;
        }
        out.add(node.id);
    });
    return out;
}

/* How a journey went: the tag's `transportMedium` says. This is the ONLY
   source of a mode - a vehicle's NAME is display only and is never parsed
   (no name guessing, ever). The twelve tag values map to the road grammar's
   glyphs and labels; '' (an old chat without the field) reads as the generic
   route. */
const MEDIUMS = {
    walk: { glyph: 'walk', label: 'on foot' },
    bike: { glyph: 'bike', label: 'by bike' },
    car: { glyph: 'car', label: 'by car' },
    truck: { glyph: 'car', label: 'by truck' },
    bus: { glyph: 'car', label: 'by bus' },
    train: { glyph: 'rail', label: 'by train' },
    plane: { glyph: 'plane', label: 'by plane' },
    spaceship: { glyph: 'rocket', label: 'by spaceship' },
    carriage: { glyph: 'cart', label: 'by carriage' },
    ship: { glyph: 'boat', label: 'by ship' },
    animal: { glyph: 'animal', label: 'mounted' },
    other: { glyph: 'route', label: 'on the way' },
};

/**
 * How one journey went - from the tag's `transportMedium`, never from any
 * name. Unknown or absent reads the generic route glyph.
 *
 * @param {string} medium the normalised `transportMedium` value
 * @returns {{glyph:string, label:string, medium:string}}
 */
export function travelMode(medium) {
    return { ...(MEDIUMS[medium] || { glyph: 'route', label: 'on the way' }), medium: medium || '' };
}

/**
 * The story's movement, read off the atlas in story order: the legs between
 * places and where the story is now.
 *
 * Each observation's LOCATION is: the place a parked vehicle sits at (its
 * trajectory position), pure transit for route context (a chain that was all
 * keyword, or a leaf that still reads as route context), and the node itself
 * otherwise. A located scene somewhere new closes a leg from the last one,
 * carrying the mode seen while in transit (or none: a cut or a teleport).
 * Trips between the same two places pile onto one leg. A move between two
 * spots of one place is not a journey and leaves no leg - unless a named
 * vehicle made it.
 *
 * @param {object} atlas the `buildAtlas` result
 * @returns {{legs:object[], nowId:string|null, inTransit:boolean, transitMode:object|null, fromId:string|null, present:Record<string, Record<string, number>>}}
 *   each leg is `{a, b, key, count, at[], lastObs, order, dir:[from,to], mode:{glyph,label,medium}|null, local}`;
 *   `a`/`b` are the first trip's direction, `dir` the latest
 */
export function deriveLegs(atlas) {
    const nodes = atlas?.nodes || {};
    const obs = Array.isArray(atlas?.observations) ? atlas.observations : [];

    /* Where each scene happens. Aboard rule: a scene inside a space of a
       moving place ("... | CV-7742 Shuttle | Bunk Room") IS aboard it - the
       vehicle's parked position or leg speaks for the journey, never the
       room - while the room stays the scene's own place for "now" and cards.
       A moving stop's position is its route context ("Kessel Drift | En
       Route") - the place the ship is CROSSING, and the trail's waypoint:
       it is located for the legs, so the journey segments itself through
       every level the ship sailed. */
    const loc = obs.map(entry => {
        if (entry.transit) return { transit: true, mode: travelMode(entry.transportMedium || '') };

        const node = nodes[entry.nodeId];
        if (!node) return {};

        let aboard = node;
        while (aboard && aboard.kind !== 'mobile') aboard = aboard.parentId ? nodes[aboard.parentId] : null;
        if (aboard) {
            const stop = (aboard.trajectory || []).find(item => item.obs === entry.obsIndex);
            const position = stop && stop.positionId ? nodes[stop.positionId] : null;
            const mode = travelMode(entry.transportMedium || aboard.medium || '');
            if (position && position.kind !== 'transient') {
                return stop.moving
                    ? { id: position.id, vehicle: aboard.id, mode, moving: true, own: node.id }
                    : { id: position.id, vehicle: aboard.id, mode, parked: true, own: node.id };
            }
            return { transit: true, vehicle: aboard.id, mode, own: node.id };
        }

        for (let at = node; at; at = at.parentId ? nodes[at.parentId] : null) {
            if (at.kind === 'transient') {
                return { transit: true, mode: travelMode(entry.transportMedium || ''), own: node.id };
            }
        }
        return { id: node.id, own: node.id };
    });

    /* Walking the story in order: a located scene somewhere new closes a leg. */
    const legs = [];
    const legByKey = new Map();
    let last = null;
    let pending = null;
    let pendingVehicle = null;

    loc.forEach((where, i) => {
        if (where.transit) {
            pending = pending || where.mode;
            if (where.mode && where.mode.glyph !== 'route') pending = where.mode;
            if (where.vehicle) pendingVehicle = where.vehicle;
            return;
        }
        if (!where.id) return;

        if (last && last.id !== where.id) {
            const key = [last.id, where.id].sort().join('|');
            let leg = legByKey.get(key);
            if (!leg) {
                leg = {
                    a: last.id,
                    b: where.id,
                    key,
                    count: 0,
                    at: [],
                    lastObs: i,
                    order: i,
                    dir: [last.id, where.id],
                    mode: null,
                    vehicle: null,
                    local: false,
                };
                legByKey.set(key, leg);
                legs.push(leg);
            }
            leg.count += 1;
            leg.at.push(i);
            leg.dir = [last.id, where.id];
            leg.lastObs = i;
            leg.order = i;
            // the narration's own movement between its scene tags is always
            // trail - the reply walked us here
            if (obs[last.i]?.at?.msgIndex === obs[i]?.at?.msgIndex) leg.withinReply = true;
            const rideMode = pending || (where.vehicle ? where.mode : null);
            if (rideMode) leg.mode = rideMode;
            // the arrival leg belongs to the trip too: the ship is at the
            // berth its journey ended on
            const rider = where.vehicle || (pending ? pendingVehicle : null);
            if (rider) leg.vehicle = rider;
        }
        last = { id: where.id, i };
        // A moving scene keeps its mode alive - the trip carries to the
        // arrival leg (a flight changing country mid-leg is still one
        // journey) - while any other place ends it: a cut is a cut.
        pending = where.moving ? where.mode : null;
        pendingVehicle = where.moving ? where.vehicle : null;
    });

    /* A move between two spots of one place is not a journey - the kitchen
       to the bedroom leaves no leg. Unless a NAMED vehicle made the trip
       (the shuttle from the landing pad to the docking bay) or the REPLY
       itself walked us there: a narration's own scene tags are its trail. */
    for (let i = legs.length - 1; i >= 0; i -= 1) {
        const leg = legs[i];
        const parentA = nodes[leg.a]?.parentId;
        const parentB = nodes[leg.b]?.parentId;
        leg.local = !!parentA && parentA === parentB && nodes[parentA]?.level >= 2
            && !leg.withinReply
            && (!leg.mode || leg.mode.glyph === 'route');
        if (leg.local) legs.splice(i, 1);
    }

    /* The story's now: the last scene's own place - a room aboard is a place
       of its own - or the position or road it is on. */
    const tail = loc[loc.length - 1] || {};
    const tailOwn = tail.own && nodes[tail.own] ? nodes[tail.own] : null;
    const nowOwn = tailOwn && tailOwn.kind !== 'mobile' && tailOwn.kind !== 'transient' ? tail.own : null;
    const present = {};
    loc.forEach((where, i) => {
        const ids = [where.own, where.id].filter((id, k, all) => id && all.indexOf(id) === k);
        if (!ids.length) return;
        for (const id of ids) {
            const bucket = present[id] || (present[id] = {});
            for (const name of obs[i].present || []) bucket[name] = (bucket[name] || 0) + 1;
        }
    });

    return {
        legs,
        nowId: nowOwn || tail.id || (last && last.id) || null,
        inTransit: !!(tail.transit || tail.moving),
        transitMode: tail.transit ? pending || tail.mode : (tail.moving ? tail.mode : null),
        fromId: (last && last.id) || null,
        present,
    };
}

/* ---------- layout: where things sit on the chart ---------- */

export const PIN_R = 17;
const PLACE_PAD = { plot: 36, city: 58, region: 82 };

/** FNV-1a over the folded name: the seed behind every slot and shape. */
export function hashFold(fold) {
    let h = 2166136261;
    for (const c of String(fold)) {
        h ^= c.charCodeAt(0);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

/** A tiny deterministic generator - the same seed draws the same chart. */
function randomFrom(seed) {
    let s = seed >>> 0 || 1;
    return () => {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        return s / 4294967296;
    };
}

/**
 * The points of a WALKED path between two places: a bowed line that wanders
 * like a footpath instead of ruling straight across the map. The wander is
 * seeded (the same journey always walks the same way) and fades to nothing
 * at both ends, so the path lands exactly on its nodes - it can never spill
 * outside them.
 *
 * @param {number} ax @param {number} ay start
 * @param {number} bx @param {number} by end
 * @param {number} seed the journey's seed (same trip, same walk)
 * @param {number} [bow] how far the path bows sideways (signed, world units)
 * @param {number} [steps] how many wander samples along the way
 * @returns {Array<[number, number]>} points from start to end
 */
export function walkedPoints(ax, ay, bx, by, seed, bow = 0, steps = 8) {
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const rand = randomFrom(seed);
    const points = [];
    for (let i = 0; i <= steps; i += 1) {
        const t = i / steps;
        // the bow is the journey's arc; the wander is the walker - both
        // vanish at the endpoints
        const fade = Math.sin(Math.PI * t);
        const offset = bow * fade + (rand() - 0.5) * len * 0.06 * fade;
        points.push([ax + dx * t + nx * offset, ay + dy * t + ny * offset]);
    }
    points[0] = [ax, ay];
    points[points.length - 1] = [bx, by];
    return points;
}

/**
 * Sample points along the exact curve `walkedPath` draws (quadratics through
 * the midpoints), so a road baked from these points lies on the dotted trail
 * to the pixel. `perSpan` samples per quadratic span.
 *
 * @param {Array<[number, number]>} points `walkedPoints` output
 * @param {number} [perSpan] samples per span
 * @returns {Array<[number, number]>} points along the curve, endpoints exact
 */
export function walkSegments(points, perSpan = 6) {
    const n = points.length;
    if (n < 2) return points.slice();
    const out = [points[0]];
    let start = points[0];
    for (let i = 1; i < n - 1; i += 1) {
        const end = [(points[i][0] + points[i + 1][0]) / 2, (points[i][1] + points[i + 1][1]) / 2];
        for (let k = 1; k <= perSpan; k += 1) {
            const t = k / perSpan;
            const u = 1 - t;
            out.push([
                u * u * start[0] + 2 * u * t * points[i][0] + t * t * end[0],
                u * u * start[1] + 2 * u * t * points[i][1] + t * t * end[1],
            ]);
        }
        start = end;
    }
    out.push(points[n - 1]);
    return out;
}

/**
 * One walk per journey leg - the single source behind the dotted trail,
 * the lit road and the fog corridor. The walk wanders like a footpath
 * (seeded: the same journey always walks the same way) and lands exactly
 * on both places. Endpoints resolve through `pointFor` so every consumer
 * lands on the same marks - trail stops included - and the same journey
 * draws one line everywhere it appears.
 *
 * @param {Array<object>} legs `deriveLegs` output (legs carry dir/key/count)
 * @param {(id:string) => ({ax:number,ay:number}|null)} pointFor endpoint resolver
 * @returns {Array<{leg:object, from:object, to:object,
 *                  pts:Array<[number,number]>, d:string}>}
 */
export function trailWalks(legs, pointFor) {
    const seen = new Map();
    const out = [];
    for (const leg of legs || []) {
        const dir = leg.dir || [leg.a, leg.b];
        const from = pointFor(dir[0]);
        const to = pointFor(dir[1]);
        if (!from || !to || from === to) continue;
        const pairKey = leg.key || [dir[0], dir[1]].sort().join('|');
        const nth = seen.get(pairKey) || 0;
        seen.set(pairKey, nth + 1);
        const dx = to.ax - from.ax;
        const dy = to.ay - from.ay;
        const len = Math.hypot(dx, dy) || 1;
        const bow = (nth % 2 ? -1 : 1) * (0.16 + nth * 0.08) * len * (hashFold(pairKey) % 2 ? 1 : -1);
        const seed = hashFold(pairKey) + nth * 977;
        out.push({
            leg,
            from,
            to,
            pts: walkedPoints(from.ax, from.ay, to.ax, to.ay, seed, bow),
            d: walkedPath(from.ax, from.ay, to.ax, to.ay, seed, bow),
        });
    }
    return out;
}

/**
 * The world group's CSS transform, at full precision. The terrain canvas is
 * drawn with the same view values, so rounding here would slide the chart
 * off the land - every zoom tick would move the pins relative to the coast.
 * Keep the rounding for path data, never for the transform.
 *
 * @param {{tx:number,ty:number,s:number}} view the map view
 * @returns {string} a CSS `transform` value
 */
export function worldMatrix(view) {
    /* total: a NaN here freezes the map at translate(NaN NaN), so a broken
       view degrades to the world's origin at unit scale instead */
    const tx = Number.isFinite(view.tx) ? view.tx : 0;
    const ty = Number.isFinite(view.ty) ? view.ty : 0;
    const s = Number.isFinite(view.s) && view.s > 0 ? view.s : 1;
    return `translate(${tx.toFixed(2)}px,${ty.toFixed(2)}px) scale(${s.toFixed(5)})`;
}

/**
 * `walkedPoints` as a smooth SVG path (quadratics through the midpoints).
 *
 * @returns {string} the `d` attribute
 */
export function walkedPath(ax, ay, bx, by, seed, bow = 0, steps = 8) {
    const pts = walkedPoints(ax, ay, bx, by, seed, bow, steps);
    const r1 = value => Math.round(value * 10) / 10;
    let d = `M${r1(pts[0][0])} ${r1(pts[0][1])}`;
    for (let i = 1; i < pts.length - 1; i += 1) {
        const mx = (pts[i][0] + pts[i + 1][0]) / 2;
        const my = (pts[i][1] + pts[i + 1][1]) / 2;
        d += `Q${r1(pts[i][0])} ${r1(pts[i][1])} ${r1(mx)} ${r1(my)}`;
    }
    const last = pts[pts.length - 1];
    return `${d}L${r1(last[0])} ${r1(last[1])}`;
}

/**
 * Places items around the origin in the order given - story order, never
 * size order. Append-only is what makes the layout grow without moving: an
 * item's slot is computed from its seed and the items that came before it,
 * so a newcomer can only claim a free slot. The ring search starts at a
 * radius independent of the item's own size, too: a plate that grows (a
 * house gains a room) keeps its slot unless the growth truly collides.
 * The scatter is isotropic - a round ring, so places settle in every
 * direction with no horizontal banding - with a subtle seeded wobble off the
 * ring points so it reads organic, not grid-like.
 *
 * @returns {number} the radius enclosing the placed cluster
 */
function pack(items, gap, seed) {
    const rand = randomFrom(seed);
    const placed = [];

    items.forEach((item, i) => {
        if (!i) {
            item.x = 0;
            item.y = 0;
            placed.push(item);
            return;
        }

        const cx = placed.reduce((sum, p) => sum + p.x, 0) / placed.length;
        const cy = placed.reduce((sum, p) => sum + p.y, 0) / placed.length;
        const start = rand() * 6.2832;
        // a subtle organic wobble (seeded, deterministic): nudges the slot off
        // the exact ring point so placement reads natural, not grid-like.
        const wob = gap * 0.45;
        const wobX = (rand() - 0.5) * wob;
        const wobY = (rand() - 0.5) * wob;

        for (let rho = 0; rho < 4000; rho += 5) {
            let best = null;
            let bestDistance = 1e9;
            for (let step = 0; step < 28; step += 1) {
                const angle = start + step * 6.2832 / 28;
                const x = Math.cos(angle) * rho;
                const y = Math.sin(angle) * rho;
                if (placed.every(p => Math.hypot(p.x - x, p.y - y) >= p.r + item.r + gap)) {
                    const distance = Math.hypot(x - cx, y - cy);
                    if (distance < bestDistance) {
                        bestDistance = distance;
                        best = { x, y };
                    }
                }
            }
            if (best) {
                const nx = best.x + wobX;
                const ny = best.y + wobY;
                const clear = placed.every(p => Math.hypot(p.x - nx, p.y - ny) >= p.r + item.r + gap);
                item.x = clear ? nx : best.x;
                item.y = clear ? ny : best.y;
                placed.push(item);
                return;
            }
        }

        /* The sweep found no slot (huge siblings can demand more clearance
           than the sweep reaches). Never drop the item: a place with no
           position turns into NaN, and one NaN poisons bounds - which takes
           the whole chart's view down with it. Stand it beyond every placed
           edge on its own seeded angle: distance from the cluster's farthest
           edge is >= its own clearance, so this slot is always free. */
        const far = placed.reduce((m, p) => Math.max(m, Math.hypot(p.x, p.y) + p.r), 0) + item.r + gap + 2;
        item.x = Math.cos(start) * far;
        item.y = Math.sin(start) * far;
        placed.push(item);
    });

    return placed.length
        ? Math.max(...placed.map(p => Math.hypot(p.x, p.y) + p.r))
        : 0;
}

/**
 * A stable placement for every visible node: the data has no coordinates, so
 * the chart generates them - deterministically, seeded by the folded name, so
 * a rebuild reproduces the same chart and growing the story never moves the
 * places that are already on it.
 *
 * Visible nodes are everything except mobiles and transient route context. A
 * node is a PIN when it has no visible children or the depth collapsed it;
 * otherwise a TERRITORY: its children packed inside it, its own radius the
 * enclosing one plus a pad (plot 26, city 44, region 64), regions ringed
 * further apart. `anchor(id)` is the nearest pin at or above a node - every
 * journey edge draws to it, so collapsing the depth never loses a leg.
 *
 * @param {object} atlas the `buildAtlas` result
 * @param {{depth?: number, lots?: Set<string>, classes?: Map<string, string>}} [options] 2, 3 or 4 levels,
 *   or 99 for everything; `lots`/`classes` are the lab's lot resolution (see the LAB-FLOORPLAN seam below)
 * @returns {{items:Record<string,object>, order:object[], roots:object[], bounds:{x0:number,x1:number,y0:number,y1:number}, anchor:(id:string)=>object|null}}
 */
export function layoutAtlas(atlas, { depth = 4, inside = '', landings = null, lots = null, classes = null } = {}) {
    const nodes = atlas?.nodes || {};
    const landAt = landings instanceof Set ? landings : new Set(landings || []);
    const kidsOf = node => (node.children || [])
        .map(id => nodes[id])
        .filter(child => child && child.kind !== 'mobile' && child.kind !== 'transient');

    /* A vehicle's spaces read as spots one step down from it - the vehicle
       itself floats free of the containment levels (level null). */
    const levelOf = node => (Number.isFinite(node.level) ? node.level : node.kind === 'mobile' ? 2 : 3);

    const expands = node => kidsOf(node).length > 0
        && (depth === 99 || levelOf(node) < depth - 1);

    /* LAB-FLOORPLAN: begin the feature's seam - lots and their floor plans
       (src/mapplan.js, src/maplots.js). APPROVED v2.17.5, shipped as the
       map's Floorplan mode; the seam marks the feature's boundary: delete
       this block, the block branch in `lay`, the two lines in `walk` and the
       mapplan.js import to leave Node mode only. */
    const lotsOn = lots instanceof Set && classes instanceof Map;
    const classOf = id => (classes instanceof Map ? classes.get(id) : '') || '';
    const indoorCount = node => {
        let count = 0;
        const walk = at => {
            for (const id of at.children || []) {
                const kid = nodes[id];
                if (!kid || kid.kind === 'mobile' || kid.kind === 'transient') continue;
                if (classOf(kid.id) === 'indoor') count += 1;
                walk(kid);
            }
        };
        walk(node);
        return count;
    };
    const hasLotAbove = node => {
        for (let up = node.parentId ? nodes[node.parentId] : null; up; up = up.parentId ? nodes[up.parentId] : null) {
            if (lots.has(up.id)) return true;
        }
        return false;
    };

    /* Where each observation STOOD - its deepest node, with transit
       observations and vehicle rides standing nowhere. The walked pairs a
       plan's doors come from read this; deriveLegs stays untouched. */
    const ownOf = lotsOn
        ? (Array.isArray(atlas?.observations) ? atlas.observations : []).map(entry => {
            if (!entry || entry.transit || !entry.nodeId) return null;
            for (let at = nodes[entry.nodeId]; at; at = at.parentId ? nodes[at.parentId] : null) {
                if (at.kind === 'mobile' || at.kind === 'transient') return null;
            }
            return entry.nodeId;
        })
        : [];
    /* The walked pairs of ONE plate: consecutive observations that stood in
       two DIFFERENT of its places (a place's descendants map up to the
       direct child; a scene that ended at the plate itself maps to its
       self-room). Consecutive is adjacent in the observation list - a scene
       anywhere in between, a transit observation or a vehicle ride breaks
       the pair, so a walk that crossed outside is never a door. Pairs
       between places that are not both rooms of the plan become LINKS (the
       honest dotted trail between two separate structures). */
    const planPairs = (node, roomIds, childIds) => {
        const pairs = [];
        const childOf = fromId => {
            if (fromId === node.id) return roomIds.has(node.id) ? node.id : null;
            for (let at = nodes[fromId]; at; at = at.parentId ? nodes[at.parentId] : null) {
                if (at.parentId === node.id) return childIds.has(at.id) ? at.id : null;
            }
            return null;
        };
        for (let i = 0; i < ownOf.length - 1; i += 1) {
            const a = ownOf[i];
            const b = ownOf[i + 1];
            if (!a || !b || a === b) continue;
            const ca = childOf(a);
            const cb = childOf(b);
            if (ca && cb && ca !== cb) pairs.push([ca, cb]);
        }
        return pairs;
    };

    /* One ringed piece of a plate (an inner plate or an outdoor attachment)
       swept around the block: pack()'s deterministic sweep (seeded angle
       steps, growing rho), the block a fixed obstacle, and the FIRST free
       slot in the fixed sequence wins - so a placed piece holds its spot
       while the story grows (only new room geometry swallowing the spot
       moves it). Clearance is footprint-aware (a plate's outline box, an
       attachment's circle as a square) - origin distances would let two
       off-centre plates collide. The north side stays clear: the plate's
       name lives above the block. Never dropped: if the sweep finds
       nothing, it stands beyond the far edge. */
    const placeOutside = (item, block, placed, rand) => {
        const rad = item.drawR || item.r;
        const foot = it => {
            if (it.outline) return it.outline.box;
            const r2 = it.hug ? it.hug.r : (it.drawR || it.r);
            const hx = it.hug ? it.hug.x : 0;
            const hy = it.hug ? it.hug.y : 0;
            return { x: hx - r2, y: hy - r2, w: 2 * r2, h: 2 * r2 };
        };
        const me = foot(item);
        const hits = (a, b) => a.x < b.x + b.w + 12 && b.x < a.x + a.w + 12
            && a.y < b.y + b.h + 12 && b.y < a.y + a.h + 12;
        const blockRect = { x: block.x0, y: block.y0, w: block.x1 - block.x0, h: block.y1 - block.y0 };
        const clear = (x, y) => {
            const mine = { x: x + me.x, y: y + me.y, w: me.w, h: me.h };
            const over = p => {
                const f = foot(p);
                return hits(mine, { x: p.x + f.x, y: p.y + f.y, w: f.w, h: f.h });
            };
            return !hits(mine, blockRect) && placed.every(p => !over(p));
        };
        const start = rand() * 6.2832;
        for (let rho = 0; rho < 4000; rho += 5) {
            for (let step = 0; step < 28; step += 1) {
                const angle = start + step * 6.2832 / 28;
                const x = Math.cos(angle) * rho;
                const y = Math.sin(angle) * rho * 0.82;
                if (y < block.y0) continue;   // never north: the name is there
                if (clear(x, y)) {
                    item.x = x;
                    item.y = y;
                    return;
                }
            }
        }
        item.x = block.x1 + rad + 60;
        item.y = (block.y0 + block.y1) / 2;
    };

    /* A lot - or an inner plate of one (plates all the way down: a palace's
       wings, a house's rooms-within-rooms, a galaxy's systems). The level's
       own rooms form one central mini-plan (walls and doors, anchored on the
       origin - a room placed once never moves); its inner plates and outdoor
       attachments ring around it; the content-hugging plate wraps a lot.
       A reply that ended at the plate itself shows the plate as a room of
       its own; the lot itself keeps its hub pin instead. */
    const buildBlock = (node, subs, wantHub, isLot) => {
        const rooms = subs.filter(s => s.pin && classOf(s.n.id) === 'indoor');
        const inner = subs.filter(s => !s.pin && classOf(s.n.id) === 'indoor' && s.kids.length > 0);
        const outside = subs.filter(s => !s.hub && !rooms.includes(s) && !inner.includes(s));

        // A lot with at least one indoor place plates and plans - ONE room is
        // enough (a lone bedroom is a room, never a node); only a lot with
        // nothing to draw stays ordinary.
        if (isLot && !outside.length && !inner.length && indoorCount(node) < 1) return null;

        const seed = hashFold(node.fold);

        // The self-room: a scene that ended at the plate itself draws the
        // plate as a room inside its own plate.
        const selfRoom = !isLot && ownOf.includes(node.id)
            ? { n: node, r: PIN_R, pin: true, hub: true, selfRoom: true, kids: [] }
            : null;
        if (selfRoom) subs.push(selfRoom);   // a kid like any other (keyed hub:<id>)

        // The central plan: the level's rooms (and the self-room) with their
        // doors; walks to anything else become dotted links.
        let built = null;
        let links = [];
        const planSubs = selfRoom ? [...rooms, selfRoom] : rooms;
        if (planSubs.length) {
            const roomIds = new Set(planSubs.map(s => s.n.id));
            const childIds = new Set(subs.map(s => s.n.id));
            childIds.add(node.id);
            const roomPairs = [];
            const byId = new Map(subs.map(s => [s.n.id, s]));
            if (selfRoom) byId.set(node.id, selfRoom);
            for (const [a, b] of planPairs(node, roomIds, childIds)) {
                if (roomIds.has(a) && roomIds.has(b)) roomPairs.push([a, b]);
                else if (byId.has(a) && byId.has(b)) links.push([byId.get(a), byId.get(b)]);
            }
            built = planLayout(planSubs.map(s => ({ id: s.n.id, name: s.n.name })), roomPairs, seed);
            built.rooms.forEach((room, i) => {
                const sub = planSubs[i];
                sub.x = room.x + room.w / 2;
                sub.y = room.y + room.h / 2;
                sub.room = room;
            });
        }
        const block = built ? built.box : { x0: -1, y0: -1, x1: 1, y1: 1 };

        // The ring: inner plates and outdoor attachments, first-seen order
        // around the block. Outdoor things draw compact (the mock's sizing)
        // and their children ride behind the pin's count, never as free
        // pins - one deep child must not balloon the plate.
        const compact = Math.min(48, Math.max(26, Math.min(Math.max(block.x1 - block.x0, 140), Math.max(block.y1 - block.y0, 100)) * 0.2));
        const ringed = subs.filter(s => inner.includes(s) || outside.includes(s));
        const rand = randomFrom(seed);
        const placed = [];
        ringed.forEach(sub => {
            if (outside.includes(sub)) {
                sub.attach = true;
                const kids = sub.kids || [];
                if (kids.length) {
                    // the sub-lot: a node for itself ABOVE the nodes of its
                    // children (they pack around their own origin - shift
                    // the cluster clear of the parent's pin), and a shape
                    // that hugs them both
                    let top = Infinity;
                    for (const kid of kids) top = Math.min(top, kid.y - (kid.r || PIN_R));
                    const dy = (PIN_R + 12) - top;
                    for (const kid of kids) kid.y += dy;
                    const dots = [{ x: 0, y: 0, r: PIN_R }, ...kids.map(k => ({ x: k.x, y: k.y, r: k.r || PIN_R }))];
                    const cx = dots.reduce((sum, p) => sum + p.x, 0) / dots.length;
                    const cy = dots.reduce((sum, p) => sum + p.y, 0) / dots.length;
                    const rad = Math.max(...dots.map(p => Math.hypot(p.x - cx, p.y - cy) + p.r)) * 1.08;
                    sub.hug = { x: cx, y: cy, r: rad };
                } else {
                    sub.hug = { x: 0, y: 0, r: compact };
                }
                sub.drawR = sub.hug.r;
            }
            placeOutside(sub, block, placed, rand);
            placed.push(sub);
        });

        // The hub pin (the story stood at the lot itself) goes above the
        // name, and the outline hugs it too so it stays inside the plate.
        let hub = null;
        if (wantHub && isLot) {
            hub = { x: (block.x0 + block.x1) / 2, y: block.y0 - PIN_R - 30 };
            subs.push({ n: node, x: hub.x, y: hub.y, r: PIN_R, pin: true, hub: true, kids: [] });
        }

        // The plate: the content-hugging abstract outline - this level's
        // rooms, its inner plates' shapes and the attachments, under a
        // noisy pad. Every plate gets its own shape.
        const rects = [];
        if (built) {
            for (const room of built.rooms) rects.push({ x: room.x, y: room.y, w: room.w, h: room.h });
        }
        for (const sub of inner) {
            if (sub.outline) rects.push({ x: sub.x + sub.outline.box.x, y: sub.y + sub.outline.box.y, w: sub.outline.box.w, h: sub.outline.box.h });
        }
        const circles = placed.filter(p => p.attach).map(p => ({
            x: p.x + (p.hug ? p.hug.x : 0),
            y: p.y + (p.hug ? p.hug.y : 0),
            r: (p.hug ? p.hug.r : p.drawR || p.r) * 0.9,
        }));
        if (hub) circles.push({ x: hub.x, y: hub.y, r: PIN_R });
        const outline = lotOutline(rects, circles, node.fold, 30);

        let reach = 0;
        for (const [cx, cy] of [[outline.box.x, outline.box.y], [outline.box.x + outline.box.w, outline.box.y],
            [outline.box.x, outline.box.y + outline.box.h], [outline.box.x + outline.box.w, outline.box.y + outline.box.h]]) {
            reach = Math.max(reach, Math.hypot(cx, cy));
        }
        if (hub) reach = Math.max(reach, Math.hypot(hub.x, hub.y) + PIN_R);

        return {
            n: node,
            r: Math.max(reach + 8, PIN_R + PLACE_PAD.plot),
            pin: false,
            ...(isLot ? { lot: true } : { wing: true }),
            kids: subs,
            plan: built ? { rooms: built.rooms, doors: built.doors, trails: built.trails } : null,
            links,
            block,
            outline,
        };
    };
    /* LAB-FLOORPLAN: end lab seam helpers */

    const lay = node => {
        if (!expands(node)) return { n: node, r: PIN_R, pin: true, kids: [] };
        const subs = kidsOf(node).map(lay);
        /* A place that is also a parent keeps a pin of its own when the story
           stood, passed or journeyed there - without it a leg has nowhere real
           to land and ends on the blob's packing centre, an unmarked spot.
           The hub is packed among the children, so it never overlaps them and
           always sits inside the blob. */
        const wantsHub = node.kind !== 'mobile' && node.kind !== 'transient'
            && (landAt.has(node.id) || (node.stops || 0) > 0);
        /* LAB-FLOORPLAN: a resolved lot - or a wing under one - draws as a
           plate with its indoor plans in a row and its outdoor ground
           attached around them. Off, or the rule failing, the code path
           below is exactly today's. */
        if (lotsOn && node.kind !== 'mobile' && node.kind !== 'transient') {
            const isLot = lots.has(node.id);
            // An inner plate: an indoor-classed container with places inside,
            // under a lot - plates all the way down.
            const isWing = !isLot && hasLotAbove(node)
                && classOf(node.id) === 'indoor' && subs.length > 0;
            if (isLot || isWing) {
                const built = buildBlock(node, subs, wantsHub, isLot);
                if (built) return built;
            }
        }
        /* LAB-FLOORPLAN: end lab seam */
        if (wantsHub) subs.push({ n: node, r: PIN_R, pin: true, hub: true, kids: [] });
        const inner = pack(subs, levelOf(node) >= 2 ? 14 : 32, hashFold(node.fold));
        const pad = levelOf(node) === 0 ? PLACE_PAD.region : levelOf(node) === 1 ? PLACE_PAD.city : PLACE_PAD.plot;
        return { n: node, r: Math.max(inner + pad, PIN_R + pad), pin: false, kids: subs };
    };

    /* The world holds the places; a vehicle's rooms live in their own deck
       (inside) and leave the world to the ship's icon and its trail. */
    const roots = (inside
        ? [nodes[inside]].filter(node => node && node.kind === 'mobile')
        : (atlas?.roots || [])
            .map(id => nodes[id])
            .filter(node => node && node.kind !== 'mobile' && node.kind !== 'transient'))
        .map(lay);
    // The root ring is seeded from the world's own first region (stable under
    // chat rename and story growth - the first region never changes), so each
    // world scatters uniquely while the same world reproduces exactly.
    const worldSeed = roots.length ? hashFold(roots[0].n.fold) : 7;
    pack(roots, 130, worldSeed);

    const out = { items: {}, order: [], roots, bounds: null };
    const walk = (item, ox, oy) => {
        /* a place always stands somewhere finite: a NaN here would poison
           bounds, then fitScale, then the whole chart's view */
        if (!Number.isFinite(item.x) || !Number.isFinite(item.y)) {
            item.x = 0;
            item.y = 0;
        }
        item.ax = ox + item.x;
        item.ay = oy + item.y;
        /* LAB-FLOORPLAN: plan geometry is container-relative - carry it to
           absolute coordinates beside its item (the renderer draws from
           these; nothing else reads them). */
        if (item.room) {
            item.room.ax = ox + item.room.x;
            item.room.ay = oy + item.room.y;
        }
        if (item.plan) {
            item.plan.ax = item.ax;
            item.plan.ay = item.ay;
        }
        /* a hub shares its node with the blob that holds it - keep both */
        out.items[item.hub ? `hub:${item.n.id}` : item.n.id] = item;
        out.order.push(item);
        item.kids.forEach(child => walk(child, item.ax, item.ay));
    };
    roots.forEach(root => walk(root, 0, 0));

    const all = out.order.filter(i => Number.isFinite(i.ax) && Number.isFinite(i.ay) && Number.isFinite(i.r));
    out.bounds = all.length ? {
        x0: Math.min(...all.map(i => i.ax - i.r)),
        x1: Math.max(...all.map(i => i.ax + i.r)),
        y0: Math.min(...all.map(i => i.ay - i.r)),
        y1: Math.max(...all.map(i => i.ay + i.r)),
    } : { x0: 0, x1: 0, y0: 0, y1: 0 };

    out.anchor = id => {
        /* the place's own pin (or hub) first, then the nearest pin or hub
           above it, then the raw item - a leg must land on something drawn */
        const hub = out.items[`hub:${id}`];
        if (hub) return hub;
        for (let at = nodes[id]; at; at = at.parentId ? nodes[at.parentId] : null) {
            const item = out.items[at.id];
            if (item && item.pin) return item;
            const up = out.items[`hub:${at.id}`];
            if (up && at.id !== id) return up;
        }
        return out.items[id] || null;
    };

    return out;
}
