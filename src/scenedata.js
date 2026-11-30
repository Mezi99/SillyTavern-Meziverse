/**
 * Scene review data: the pure half of the window.
 *
 * scenereview.js owns the DOM; this file only reads the chat and answers
 * questions about it. Every row keeps two ordinals on purpose: `at` counts all
 * complete scene tags (the number `sceneTagAt` and `editSceneAttrs` write by)
 * while `tagIndex` counts only usable scenes (the number `describeScenes` and
 * the map's observations speak in). Conflating the two writes the wrong tag.
 *
 * Nothing here is stored. The flags are derived from the story every rebuild,
 * and the only write product is a plan of whole-message edits for the UI to
 * run through SillyTavern's own editor, one message at a time.
 */

import {
    buildAtlas,
    extractObservations,
    foldSegment,
    sourceOf,
} from './mapdata.js';
import { describeScene, describeScenes, isUsableScene } from './scene.js';
import { editSceneAttrs, parseMessage } from './tags.js';

const digitsFolded = value => String(value ?? '').replace(/\d+/g, '#');

const locationKey = levels => levels.join(' | ');

const isEnRouteLevel = level => foldSegment(level) === 'en route';

/**
 * An En Route chain names a vehicle, not a place. The guide must not read its
 * rooms as land places: route context above the keyword is where the vehicle
 * was, and the room belongs to the vehicle alone. Such rows stay editable and
 * keep their soft metadata chips, but they never trade typo/parent fixes with
 * the land map.
 */
const isTransportChain = levels => Array.isArray(levels) && levels.some(isEnRouteLevel);

/** The same location text the guide shows, read straight from a tag. */
const displayedLocation = value => String(value ?? '')
    .split('|').map(level => level.trim()).filter(Boolean).join(' | ');

function completeSceneTags(mes) {
    return parseMessage({ mes: typeof mes === 'string' ? mes : '' })
        .tags.filter(tag => tag.name === 'scene' && tag.closed);
}

/** A prefix key that cannot collide when a name itself contains a slash. */
const pathKey = folds => (folds.length ? folds.map(fold => encodeURIComponent(fold)).join('/') : '~empty');

/** Levenshtein distance over two short strings. */
function editDistance(a, b) {
    const left = String(a ?? '');
    const right = String(b ?? '');
    if (left === right) return 0;
    if (!left.length) return right.length;
    if (!right.length) return left.length;

    let prior = Array.from({ length: right.length + 1 }, (_, i) => i);
    for (let i = 1; i <= left.length; i += 1) {
        const row = [i];
        for (let j = 1; j <= right.length; j += 1) {
            row[j] = Math.min(
                prior[j] + 1,
                row[j - 1] + 1,
                prior[j - 1] + (left[i - 1] === right[j - 1] ? 0 : 1),
            );
        }
        prior = row;
    }
    return prior[right.length];
}

function addFlag(row, flag) {
    if (row.flags.some(held => held.key === flag.key)) return;
    row.flags.push(flag);
}

/**
 * Every usable scene of the open chat, in story order, with the flags the
 * review window shows. Only each message's selected swipe is read - the same
 * source the map draws - so an unselected variant never becomes editable.
 *
 * @param {object[]} messages SillyTavern's chat array
 * @param {{persona?: string, verdicts?:object}} [options]
 * @returns {{rows:object[], summary:object}}
 */
export function buildReview(messages, { persona = '', verdicts = null } = {}) {
    const list = Array.isArray(messages) ? messages : [];
    const rows = [];

    list.forEach((message, msgIndex) => {
        const source = sourceOf(message);
        const scenes = describeScenes(source, { persona });
        if (!scenes.length) return;

        // Every complete scene tag, including the ones too thin to show.
        // parseMessage is the cache describeScenes itself reads, so the tag
        // objects here are the same identities even with the tag/scene caches
        // in play. `at` counts all of them, the way sceneTagAt and
        // editSceneAttrs do - not just the usable ones describeScenes shows.
        const complete = parseMessage(source).tags.filter(tag => tag.name === 'scene' && tag.closed);

        scenes.forEach(({ tag, scene }, tagIndex) => {
            const at = complete.indexOf(tag);
            const levels = (Array.isArray(scene.levels) ? scene.levels : []).map(level => String(level).trim()).filter(Boolean);
            const row = {
                id: `${msgIndex}:${at < 0 ? tagIndex : at}`,
                msgIndex,
                at: at < 0 ? tagIndex : at,
                tagIndex,
                of: scenes.length,
                before: typeof source?.mes === 'string' ? source.mes : '',
                levels,
                placeKey: locationKey(levels),
                date: scene.date || '',
                time: scene.time || '',
                hour: Number.isFinite(scene.hour) ? scene.hour : null,
                weather: scene.weather || '',
                weatherTag: scene.weatherTag || '',
                present: Array.isArray(scene.present) ? scene.present : [],
                flags: [],
                fix: null,
                hard: false,
                nodeId: '',
                nodeKey: '',
                nodeResolved: false,
            };
            rows.push(row);
        });
    });

    const atlas = attachMapFlags(rows, list, persona, verdicts);
    attachStoryFlags(rows, atlas);

    rows.forEach(row => {
        row.hard = row.flags.some(flag => flag.hard);
    });

    const places = new Set(rows.filter(row => row.placeKey && !isTransportChain(row.levels)).map(row => row.placeKey));
    return {
        rows,
        summary: {
            scenes: rows.length,
            messages: new Set(rows.map(row => row.msgIndex)).size,
            places: places.size,
            flagged: rows.filter(row => row.flags.length).length,
            hard: rows.filter(row => row.hard).length,
        },
    };
}

/** A place's full chain of names, root first - what a merge writes into a tag. */
function nodePath(atlas, node) {
    const parts = [];
    for (let at = node; at; at = at.parentId ? atlas.nodes[at.parentId] : null) parts.unshift(at.name);
    return parts;
}

/** A place's readable name with just enough of its path to tell twins apart. */
function nodeLabel(atlas, node) {
    return node ? nodePath(atlas, node).join(' › ') : 'another place';
}

/**
 * The two ways a user can settle a suspicion: a twin, or a separate place.
 * A `same` choice carries the twin's `levels` - merging is an edit to the
 * chat (the tag is rewritten to that chain), not a suppressed flag - while
 * a `unique` choice is a pure verdict: separate places have nothing to write.
 */
function verdictChoices(atlas, here, others = [], uniqueKeys = null, includeHere = false) {
    const seen = new Set();
    const choices = others
        .filter(node => node && node.key && !node.resolved && (includeHere || node !== here))
        .filter(node => !seen.has(node.key) && seen.add(node.key))
        .slice(0, 4)
        .map(node => ({
            kind: 'same',
            keys: [here?.key, node.key].filter(Boolean),
            levels: nodePath(atlas, node),
            label: `Same as ${nodeLabel(atlas, node)}`,
        }));
    const keys = (uniqueKeys || (here?.key ? [here.key] : [])).filter(Boolean);
    if (keys.length) choices.push({ kind: 'unique', keys, label: 'Different place' });
    return choices;
}

/** Flags the atlas already raised on the map, attached to their rows. */
function attachMapFlags(rows, messages, persona, verdicts) {
    const observations = extractObservations(messages, { persona });
    if (!observations.length) return null;

    const atlas = buildAtlas(observations, { verdicts });
    const byScene = new Map();
    rows.forEach(row => byScene.set(`${row.msgIndex}:${row.tagIndex}`, row));

    const nodes = Object.values(atlas.nodes);
    const foldNodes = new Map();
    for (const node of nodes) {
        const bucket = foldNodes.get(node.fold) || [];
        bucket.push(node);
        foldNodes.set(node.fold, bucket);
    }

    atlas.observations.forEach(obs => {
        const row = byScene.get(`${obs.at.msgIndex}:${obs.at.tagIndex}`);
        if (!row) return;
        const node = atlas.nodes[obs.nodeId];
        row.nodeId = node?.id || '';
        row.nodeKey = node?.key || '';
        row.nodeResolved = !!node?.resolved;
    });

    const sameOf = new Map();
    (atlas.flags.same || []).forEach(pair => {
        if (!Array.isArray(pair) || pair.length < 2) return;
        const [a, b] = pair;
        sameOf.set(a, b);
        sameOf.set(b, a);
    });
    atlas.observations.forEach(obs => {
        const row = byScene.get(`${obs.at.msgIndex}:${obs.at.tagIndex}`);
        if (!row || !sameOf.has(obs.nodeId)) return;
        const other = atlas.nodes[sameOf.get(obs.nodeId)];
        const here = atlas.nodes[obs.nodeId];
        if (row.nodeResolved || other?.resolved) return;
        addFlag(row, {
            key: 'map-same',
            kind: 'similar',
            hard: true,
            label: `Looks like: ${nodeLabel(atlas, other)}`,
            choices: verdictChoices(atlas, here, other ? [other] : [],
                [here?.key, other?.key].filter(Boolean)),
        });
    });

    const ambiguous = new Set(atlas.flags.ambiguous || []);
    const mobile = new Set(atlas.flags.mobilePending || []);
    if (!ambiguous.size && !mobile.size) return atlas;

    rows.forEach(row => {
        if (row.nodeResolved) return;
        row.levels.forEach(level => {
            const fold = foldSegment(level);
            const here = atlas.nodes[row.nodeId];
            const twins = foldNodes.get(fold) || [];
            if (ambiguous.has(fold)) {
                addFlag(row, {
                    key: `map-ambiguous:${fold}`,
                    kind: 'ambiguous',
                    hard: true,
                    label: 'Name lives in more than one place',
                    choices: verdictChoices(atlas, here, twins, twins.map(node => node.key), true),
                });
            }
            if (mobile.has(fold)) {
                addFlag(row, {
                    key: `map-mobile:${fold}`,
                    kind: 'mobile',
                    hard: true,
                    label: 'May be a moving place',
                    choices: verdictChoices(atlas, here),
                });
            }
        });
    });
    return atlas;
}

/**
 * A short location is a parent-less form only when it is the tail of a deeper
 * one: "Office" fits "Building | Office", but two houses' kitchens do not.
 */
const isTailOf = (shortLevels, deepLevels) => {
    if (!Array.isArray(shortLevels) || !Array.isArray(deepLevels)) return false;
    if (!shortLevels.length || shortLevels.length >= deepLevels.length) return false;
    const offset = deepLevels.length - shortLevels.length;
    return shortLevels.every((level, i) => foldSegment(level) === foldSegment(deepLevels[offset + i]));
};

/** The atlas node named by a location, so a verdict can carry its stable key. */
function nodeForLevels(atlas, levels) {
    if (!atlas?.nodes || !Array.isArray(levels)) return null;
    const wanted = levels.map(foldSegment).join('/');
    for (const node of Object.values(atlas.nodes)) {
        const path = [];
        for (let at = node; at; at = at.parentId ? atlas.nodes[at.parentId] : null) path.unshift(at.fold);
        if (path.join('/') === wanted) return node;
    }
    return null;
}

/** The guide's own checks: spelling drift, missing parents, missing metadata. */
function attachStoryFlags(rows, atlas) {
    const guideRows = rows.filter(row => row.placeKey && !row.nodeResolved && !isTransportChain(row.levels));
    const counts = new Map();
    guideRows.forEach(row => {
        const held = counts.get(row.placeKey) || { levels: row.levels, count: 0 };
        held.count += 1;
        counts.set(row.placeKey, held);
    });

    const leaves = new Map();
    counts.forEach(info => {
        const leaf = foldSegment(info.levels[info.levels.length - 1] || '');
        if (!leaf) return;
        const held = leaves.get(leaf) || [];
        held.push(info);
        leaves.set(leaf, held);
    });

    rows.forEach(row => {
        // A settled place is no longer a suspicion: the user's verdict wins
        // over every derived flag, hard or soft, until a new story edit lands.
        if (row.nodeResolved) return;

        // A vehicle room is its vehicle's own space. Its route context is
        // where the vehicle was, not a missing land parent, so the guide may
        // leave it alone without hiding the row or its metadata chips.
        if (row.placeKey && !isTransportChain(row.levels)) {
            const current = counts.get(row.placeKey);
            const here = digitsFolded(row.placeKey.toLowerCase());
            let best = null;

            counts.forEach((info, key) => {
                if (key === row.placeKey || info.count <= current.count) return;
                if (info.levels.length !== row.levels.length) return;
                if (digitsFolded(key.toLowerCase()) === here) return;

                const distance = editDistance(row.placeKey.toLowerCase(), key.toLowerCase());
                if (distance > 2 || (distance === 0 && key === row.placeKey)) return;
                if (!best || distance < best.distance || (distance === best.distance && info.count > best.info.count)) {
                    best = { distance, info };
                }
            });

            if (best) {
                const to = best.info.levels;
                const at = row.levels.findIndex((level, i) => level !== to[i]);
                const from = row.levels[at < 0 ? row.levels.length - 1 : at];
                const target = to[at < 0 ? to.length - 1 : at];
                addFlag(row, {
                    key: 'typo',
                    kind: 'typo',
                    hard: true,
                    from: from || '?',
                    to: target || '?',
                    label: `${from || '?'} → ${target || '?'}`,
                });
                row.fix = {
                    kind: 'typo',
                    levels: [...to],
                    from: from || '?',
                    to: target || '?',
                    label: `${from || '?'} → ${target || '?'}`,
                };
            } else if (row.levels.length) {
                const leaf = foldSegment(row.levels[row.levels.length - 1]);
                let deep = null;
                for (const info of leaves.get(leaf) || []) {
                    if (!isTailOf(row.levels, info.levels)) continue;
                    if (!deep || info.levels.length > deep.levels.length
                        || (info.levels.length === deep.levels.length && info.count > deep.count)) {
                        deep = info;
                    }
                }
                if (deep) {
                    const parents = deep.levels.slice(0, -1).join(' › ');
                    const here = atlas?.nodes?.[row.nodeId];
                    const deepNode = nodeForLevels(atlas, deep.levels);
                    addFlag(row, {
                        key: 'parents',
                        kind: 'parents',
                        hard: true,
                        parents,
                        label: `Parents missing → ${parents} …`,
                        // Merging with the deeper place is exactly what the fix
                        // writes, so it stays a fix ("Use …") and no `same`
                        // choice duplicates it. Only the split is a verdict.
                        choices: verdictChoices(atlas, here, [], [here?.key, deepNode?.key].filter(Boolean)),
                    });
                    row.fix = {
                        kind: 'parents',
                        levels: [...deep.levels],
                        label: `Use ${deep.levels.join(' › ')}`,
                    };
                }
            }
        }

        if (!row.time) {
            addFlag(row, { key: 'soft-time', kind: 'gap', hard: false, label: 'no time' });
        }
        if (!row.weather && !row.weatherTag) {
            addFlag(row, { key: 'soft-weather', kind: 'gap', hard: false, label: 'no weather' });
        }
    });
}

/**
 * The by-place tree: one node per folded level identity, so a spelling drift
 * folds into its neighbours instead of making a twin branch. Nodes carry both
 * their exact rows (ending here) and every row underneath, which is what a
 * rename writes. Vehicles live in their own namespace and on their own shelf:
 * an `En Route` chain is a vehicle, never a place under the places heading.
 *
 * @param {object[]} rows
 * @returns {{roots:object[], placeRoots:object[], vehicleRoots:object[], byKey:Map<string,object>}}
 */
export function buildPlaceTree(rows) {
    const byKey = new Map();

    const makeTree = namespace => {
        const root = { key: '', depth: -1, name: '', displays: new Map(), rows: [], all: [], children: new Map() };
        const makeNode = (folds, name, depth) => {
            const key = namespace + pathKey(folds);
            let node = byKey.get(key);
            if (node) return node;

            node = {
                key,
                depth,
                name,
                displays: new Map(),
                rows: [],
                all: [],
                children: new Map(),
            };
            byKey.set(key, node);
            return node;
        };
        return { root, makeNode };
    };

    const place = makeTree('');
    const vehicle = makeTree('~vehicle:');

    rows.forEach(row => {
        const transport = isTransportChain(row.levels);
        const namespace = transport ? '~vehicle:' : '';
        const { root, makeNode } = transport ? vehicle : place;
        root.all.push(row);
        if (!row.levels.length) {
            const node = makeNode([], 'No place', 0);
            root.children.set(node.key, node);
            node.displays.set('No place', (node.displays.get('No place') || 0) + 1);
            node.all.push(row);
            node.rows.push(row);
            return;
        }

        const folds = [];
        row.levels.forEach((level, depth) => {
            folds.push(foldSegment(level));
            const node = makeNode([...folds], level, depth);
            const parent = depth === 0 ? root : byKey.get(namespace + pathKey(folds.slice(0, -1)));
            parent.children.set(node.key, node);
            node.displays.set(level, (node.displays.get(level) || 0) + 1);
            node.all.push(row);
            if (depth === row.levels.length - 1) node.rows.push(row);
        });
    });

    const finish = node => {
        const [name] = [...node.displays.entries()].sort((a, b) => b[1] - a[1]);
        node.name = name ? name[0] : node.name;
        delete node.displays;
        node.children = [...node.children.values()];
        node.children.forEach(finish);
        return node;
    };

    const placeRoots = [...place.root.children.values()].map(finish);
    const vehicleRoots = [...vehicle.root.children.values()].map(finish);
    return {
        roots: [...placeRoots, ...vehicleRoots],
        placeRoots,
        vehicleRoots,
        byKey,
    };
}

/** Search covers place levels, cast, date, time, weather and message number. */
export function matchesRow(row, query) {
    const q = String(query ?? '').trim().toLowerCase();
    if (!q) return true;

    const haystack = [
        ...row.levels,
        ...row.present,
        row.date,
        row.time,
        row.weather,
        row.weatherTag,
        String(row.msgIndex + 1),
        `#${row.msgIndex + 1}`,
        `${row.tagIndex + 1}/${row.of}`,
    ].join(' ').toLowerCase();
    return haystack.includes(q);
}

/**
 * Turns row edits into one whole-message write per message. Several tags in
 * one message are folded into a single edit/accept round-trip, applied in tag
 * order to the latest text so none overwrites the last. No-op edits vanish.
 *
 * @param {object[]} rows the current review rows
 * @param {Array<{id:string|number, levels:string[]}>} targets
 * @returns {Array<{msgIndex:number, before:string, after:string, edits:number}>}
 */
export function planEdits(rows, targets) {
    const byId = new Map((Array.isArray(rows) ? rows : []).map(row => [String(row.id), row]));
    const grouped = new Map();
    const tagsByBefore = new Map();

    const tagsFor = before => {
        if (!tagsByBefore.has(before)) tagsByBefore.set(before, completeSceneTags(before));
        return tagsByBefore.get(before);
    };

    for (const target of Array.isArray(targets) ? targets : []) {
        const id = String(target?.id ?? '');
        const row = byId.get(id);
        if (!row) continue;

        const levels = (Array.isArray(target.levels) ? target.levels : row.levels)
            .map(level => String(level ?? '').trim()).filter(Boolean);
        if (!levels.length) continue;

        const location = locationKey(levels);
        if (location === row.placeKey) continue;

        // The guide's row and the raw tag must still agree. A malformed tag or
        // a shifted ordinal must fail closed, never edit a neighbouring scene.
        const before = typeof row.before === 'string' ? row.before : '';
        const expectedTag = tagsFor(before)[row.at];
        const expected = expectedTag ? String(expectedTag.attrs.location ?? '') : '';
        if (!expected || displayedLocation(expected) !== row.placeKey) continue;

        const edits = grouped.get(row.msgIndex) || new Map();
        edits.set(row.at, { location, expect: expected });
        grouped.set(row.msgIndex, edits);
    }

    const writes = [];
    for (const [msgIndex, edits] of grouped) {
        const first = [...byId.values()].find(row => row.msgIndex === msgIndex);
        const before = typeof first?.before === 'string' ? first.before : '';
        let after = before;
        let applied = 0;

        for (const [at, { location, expect }] of [...edits].sort((a, b) => a[0] - b[0])) {
            const next = editSceneAttrs(after, at, { location }, { expect: { location: expect } });
            if (next === after) continue;
            after = next;
            applied += 1;
        }

        // Every intended attribute is checked after the whole message is
        // rewritten, so one bad edit can never leave a half-correct write.
        const final = completeSceneTags(after);
        const honest = [...edits].every(([at, { location }]) =>
            String(final[at]?.attrs.location ?? '') === location);
        if (applied && after !== before && honest) {
            writes.push({ msgIndex, before, after, edits: applied });
        }
    }
    return writes;
}

/** All rows at one row's exact (unfolded) location, including the row itself. */
export function exactRows(rows, row) {
    if (!row) return [];
    return rows.filter(candidate => candidate.placeKey === row.placeKey);
}

/** Rename changes for every row under a folded tree node. */
export function renameChanges(rows, node, name) {
    if (!node || node.depth < 0) return [];
    const value = String(name ?? '').trim();
    if (!value) return [];

    return node.all.map(row => {
        const levels = [...row.levels];
        while (levels.length <= node.depth) levels.push('');
        levels[node.depth] = value;
        return { id: row.id, levels };
    });
}
