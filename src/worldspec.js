/**
 * The 3D world spec's pure vocabulary and validators.
 *
 * The Map Agent writes a small JSON world design (see mapagent.js and
 * prompts.js MAP_ANSWER_FORMAT); the renderer (mapworld3d.js) and the agent's
 * merger both read it through `resolveWorldSpec`, so every value that reaches
 * a Three.js material or a geometry is bounded, clamped and enum-checked here.
 * Pure: no DOM, no Three.js, no SillyTavern.
 */

export const GENRES = ['modern', 'scifi', 'fantasy', 'historical', 'horror', 'other'];
export const PLACE_KINDS = ['house', 'apartment', 'shop', 'tower', 'office', 'school', 'temple', 'shrine', 'castle', 'station', 'factory', 'warehouse', 'dock', 'park', 'garden', 'plaza', 'bridge', 'stadium', 'hangar', 'ruin', 'outdoor', 'other'];
export const ROOFS = ['flat', 'gable', 'hip', 'dome', 'spire', 'pagoda', 'sawtooth', 'none'];
export const ARCH_STYLES = ['brick', 'concrete', 'glass', 'timber', 'stone', 'adobe', 'metal', 'crystal', 'organic', 'mixed'];
export const TERRAIN_PATTERNS = ['grassy', 'urban', 'sandy', 'rocky', 'snowy', 'industrial', 'alien', 'farmland'];
export const TIMES = ['dawn', 'day', 'dusk', 'night'];
export const WEATHERS = ['clear', 'overcast', 'rain', 'fog', 'snow', 'storm', 'wind'];
export const DIRS = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'];
export const LANDMARK_KINDS = ['tower', 'spire', 'dome', 'wall', 'statue', 'arch', 'bridge', 'towerblock', 'tree', 'rock', 'ruin', 'sign', 'other'];

const HEX = /^#[0-9a-f]{6}$/i;

/** A safe #rrggbb colour, or the fallback when the value is not one. */
export function hex(value, fallback) {
    return typeof value === 'string' && HEX.test(value.trim()) ? value.trim().toLowerCase() : fallback;
}

const enumOf = (value, list, fallback) => (list.includes(value) ? value : fallback);

export function num(value, min, max, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
}

export function text(value, max, fallback = '') {
    if (typeof value !== 'string') return fallback;
    const clean = value.replace(/\s+/g, ' ').trim();
    return clean ? clean.slice(0, max) : fallback;
}

export const DEFAULT_WORLD = Object.freeze({
    name: 'The world',
    genre: 'other',
    era: '',
    summary: '',
    palette: { ground: '#7f8a76', sky: '#a9bccd', fog: '#c6d1d8', accent: '#c49a62', water: '#4d7c93' },
    materials: { wall: '#b8b0a2', roof: '#876f5b', trim: '#ded7c7', glass: '#86a9b8', road: '#807d77' },
    architecture: { style: 'mixed', roof: 'flat', minHeight: 2, maxHeight: 10, detail: 0.5 },
    terrain: { relief: 0.35, water: 0.15, green: 0.3, rock: 0.1, pattern: 'grassy' },
    atmosphere: { time: 'day', weather: 'clear', fog: 0.2, sun: 'se' },
    density: 0.5,
    landmarks: [],
});

export const DEFAULT_PLACE = Object.freeze({
    kind: 'other',
    floors: 2,
    footprint: 1,
    roof: 'flat',
    wall: '#b8b0a2',
    roofColor: '#876f5b',
    accent: '#c49a62',
    landmark: false,
    windows: true,
    trees: 0,
    note: '',
});

export const DEFAULT_CONTEXT = Object.freeze({
    id: 'c0',
    name: 'Place',
    kind: 'other',
    description: '',
    at: 'now',
    dir: 'e',
    dist: 2.4,
    floors: 2,
    footprint: 1,
    roof: 'flat',
    wall: '#b8b0a2',
    roofColor: '#876f5b',
    accent: '#c49a62',
    travelable: true,
});

/** A stored or agent-written place entry, fully valid. */
export function cleanPlace(raw, base = DEFAULT_PLACE) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    return {
        kind: enumOf(src.kind, PLACE_KINDS, base.kind),
        floors: Math.round(num(src.floors, 1, 60, base.floors)),
        footprint: num(src.footprint, 0.5, 4, base.footprint),
        roof: enumOf(src.roof, ROOFS, base.roof),
        wall: hex(src.wall, base.wall),
        roofColor: hex(src.roofColor, base.roofColor),
        accent: hex(src.accent, base.accent),
        landmark: src.landmark === true,
        windows: src.windows !== false,
        trees: Math.round(num(src.trees, 0, 24, base.trees)),
        note: text(src.note, 120, base.note),
    };
}

// A suggested site is independent. Its proximity anchor never becomes
// its containing lot. Older records lack these fields and stay readable.
function suggestionTarget({ location, name, lot, locationTag }) {
    if (typeof location !== 'string' || location.length > 1024 || /[<>"\r\n]/.test(location)) return null;
    const chain = location.split('|').map(s => s.trim());
    if (chain.some(s => !s || /^en route$/i.test(s)) || chain.at(-1) !== name) return null;
    if (locationTag !== 'Indoor' && locationTag !== 'Outdoor') return null;
    if (lot !== name && !(locationTag === 'Outdoor' && lot === '')) return null;
    return { location: chain.join(' | '), lot, locationTag };
}

function validSuggestion(target, sites, context) {
    const path = target.location.toLowerCase();
    if (Object.values(context).some(c => c.id !== target.id && c.location?.toLowerCase() === path)) return false;
    if (!sites) return true;
    const anchor = sites.find(p => p.id === target.at);
    if (!anchor) return false;
    const parent = target.location.split(' | ').slice(0, -1).join(' | ');
    // Neighbours can cross a district boundary. Reuse an established
    // geographic parent verbatim, without nesting under a story building.
    if (!sites.some(p => p.chain.slice(0, -1).join(' | ') === parent)) return false;
    return !sites.some(p => p.chainText.toLowerCase() === path);
}

/** A context (neighbour) place entry, fully valid. */
export function cleanContext(raw, base = DEFAULT_CONTEXT) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const name = text(src.name, 60, base.name);
    const target = suggestionTarget({ ...base, ...src, name });
    return {
        ...target,
        id: base.id,
        name,
        kind: enumOf(src.kind, PLACE_KINDS, base.kind),
        description: text(src.description, 260, base.description),
        at: typeof src.at === 'string' && src.at.trim() ? src.at.trim().slice(0, 32) : base.at,
        dir: enumOf(src.dir, DIRS, base.dir),
        dist: num(src.dist, 1, 12, base.dist),
        floors: Math.round(num(src.floors, 1, 40, base.floors)),
        footprint: num(src.footprint, 0.5, 4, base.footprint),
        roof: enumOf(src.roof, ROOFS, base.roof),
        wall: hex(src.wall, base.wall),
        roofColor: hex(src.roofColor, base.roofColor),
        accent: hex(src.accent, base.accent),
        travelable: src.travelable !== false,
    };
}

/** The world block, merged field by field over `base`. */
export function cleanWorld(raw, base = DEFAULT_WORLD) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const pal = src.palette && typeof src.palette === 'object' ? src.palette : {};
    const mat = src.materials && typeof src.materials === 'object' ? src.materials : {};
    const arch = src.architecture && typeof src.architecture === 'object' ? src.architecture : {};
    const terr = src.terrain && typeof src.terrain === 'object' ? src.terrain : {};
    const atm = src.atmosphere && typeof src.atmosphere === 'object' ? src.atmosphere : {};
    const minHeight = num(arch.minHeight, 0.5, 20, base.architecture.minHeight);
    const maxHeight = Math.max(minHeight, num(arch.maxHeight, minHeight, 60, base.architecture.maxHeight));
    const landmarks = Array.isArray(src.landmarks)
        ? src.landmarks.slice(0, 16).map((item, i) => {
            const l = item && typeof item === 'object' ? item : {};
            return {
                name: text(l.name, 50, `Landmark ${i + 1}`),
                kind: enumOf(l.kind, LANDMARK_KINDS, 'other'),
                dir: enumOf(l.dir, DIRS, 'n'),
                dist: num(l.dist, 6, 40, 18),
                height: num(l.height, 1, 18, 5),
                color: hex(l.color, base.palette.accent),
            };
        })
        : base.landmarks;
    return {
        name: text(src.name, 60, base.name),
        genre: enumOf(src.genre, GENRES, base.genre),
        era: text(src.era, 60, base.era),
        summary: text(src.summary, 220, base.summary),
        palette: {
            ground: hex(pal.ground, base.palette.ground),
            sky: hex(pal.sky, base.palette.sky),
            fog: hex(pal.fog, base.palette.fog),
            accent: hex(pal.accent, base.palette.accent),
            water: hex(pal.water, base.palette.water),
        },
        materials: {
            wall: hex(mat.wall, base.materials.wall),
            roof: hex(mat.roof, base.materials.roof),
            trim: hex(mat.trim, base.materials.trim),
            glass: hex(mat.glass, base.materials.glass),
            road: hex(mat.road, base.materials.road),
        },
        architecture: {
            style: enumOf(arch.style, ARCH_STYLES, base.architecture.style),
            roof: enumOf(arch.roof, ROOFS, base.architecture.roof),
            minHeight,
            maxHeight,
            detail: num(arch.detail, 0, 1, base.architecture.detail),
        },
        terrain: {
            relief: num(terr.relief, 0, 1, base.terrain.relief),
            water: num(terr.water, 0, 1, base.terrain.water),
            green: num(terr.green, 0, 1, base.terrain.green),
            rock: num(terr.rock, 0, 1, base.terrain.rock),
            pattern: enumOf(terr.pattern, TERRAIN_PATTERNS, base.terrain.pattern),
        },
        atmosphere: {
            time: enumOf(atm.time, TIMES, base.atmosphere.time),
            weather: enumOf(atm.weather, WEATHERS, base.atmosphere.weather),
            fog: num(atm.fog, 0, 1, base.atmosphere.fog),
            sun: enumOf(atm.sun, DIRS, base.atmosphere.sun),
        },
        density: num(src.density, 0, 1, base.density),
        landmarks,
    };
}

/** The first complete JSON object in a string - code fences and chatter tolerated. */
export function parseMapAnswer(raw) {
    const source = typeof raw === 'string' ? raw : '';
    if (!source.trim()) return null;
    try {
        const direct = JSON.parse(source.trim());
        if (direct && typeof direct === 'object' && !Array.isArray(direct)) return direct;
    } catch { /* not bare JSON */ }
    const start = source.indexOf('{');
    const end = source.lastIndexOf('}');
    if (start >= 0 && end > start) {
        try {
            const parsed = JSON.parse(source.slice(start, end + 1));
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
        } catch { /* try fence-stripped */ }
    }
    const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(source);
    if (fenced) {
        const body = fenced[1].trim();
        const s = body.indexOf('{');
        const e = body.lastIndexOf('}');
        if (s >= 0 && e > s) {
            try {
                const parsed = JSON.parse(body.slice(s, e + 1));
                if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
            } catch { /* unreadable */ }
        }
    }
    return null;
}

function cleanContextId(id) {
    return typeof id === 'string' && /^[a-zA-Z0-9_-]{1,16}$/.test(id) ? id : '';
}

function contextList(raw) {
    if (Array.isArray(raw)) {
        const out = {};
        raw.forEach((item, i) => {
            if (!item || typeof item !== 'object') return;
            const id = cleanContextId(item.id) || `c${i + 1}`;
            out[id] = { ...item, id };
        });
        return out;
    }
    return raw && typeof raw === 'object' ? raw : {};
}

/** Next free cN id at or above the ids already used. */
export function nextContextId(existing) {
    let max = 0;
    const taken = new Set(Object.keys(existing || {}));
    for (const id of taken) {
        const m = /^c(\d+)$/.exec(id);
        if (m) max = Math.max(max, Number(m[1]));
    }
    let n = max + 1;
    while (taken.has(`c${n}`)) n += 1;
    return `c${n}`;
}

/**
 * Merges an agent answer into the stored spec. Pure.
 *
 * @param {object|null} base existing stored record
 * @param {object} delta parsed agent JSON
 * @param {{mode?:'rebuild'|'turn', knownIds?:Set<string>|string[]|null, placeAlias?:object|null, newPlaceIds?:Set<string>|string[]|null, nowPlaceId?:string, now?:number}} [options]
 *   `placeAlias` maps inner node ids to their map place id (the agent sometimes
 *   names a room where its lot is meant); `newPlaceIds` when given on a turn
 *   limits new context places to surroundings of map places that just appeared;
 *   `nowPlaceId` pins "now" anchors to the actual current map place.
 * @returns {{world:object, places:object, context:object, updatedAt:number}}
 */
export function mergeWorldSpec(base, delta, { mode = 'turn', knownIds = null, placeAlias = null, newPlaceIds = null, sites = null, nowPlaceId = '', now = Date.now() } = {}) {
    const current = resolveWorldSpec(base);
    const src = delta && typeof delta === 'object' && !Array.isArray(delta) ? delta : {};
    const known = knownIds instanceof Set ? knownIds : Array.isArray(knownIds) ? new Set(knownIds) : null;
    const alias = id => (typeof id === 'string' && placeAlias && Object.prototype.hasOwnProperty.call(placeAlias, id) && placeAlias[id]
        ? placeAlias[id]
        : id);
    const newIds = newPlaceIds == null
        ? null
        : newPlaceIds instanceof Set ? newPlaceIds : new Set(newPlaceIds);
    const pinnedNow = nowPlaceId ? alias(nowPlaceId) : '';
    const resolveAt = at => (at === 'now' || !at ? (pinnedNow || 'now') : (alias(at) || at));

    const world = src.world && typeof src.world === 'object' ? cleanWorld(src.world, current.world) : current.world;

    const places = { ...current.places };
    if (mode === 'rebuild' && known) {
        for (const id of Object.keys(places)) if (!known.has(id)) delete places[id];
    }
    const rawPlaces = src.places && typeof src.places === 'object' ? src.places : null;
    if (rawPlaces) {
        for (const [rawId, patch] of Object.entries(rawPlaces).slice(0, 240)) {
            const id = alias(rawId);
            if (!/^[a-zA-Z0-9_:-]{1,32}$/.test(id)) continue;
            if (known && !known.has(id)) continue;
            const basePlace = places[id] || {
                ...DEFAULT_PLACE,
                wall: world.materials.wall,
                roofColor: world.materials.roof,
                accent: world.palette.accent,
            };
            places[id] = cleanPlace({ ...basePlace, ...(patch && typeof patch === 'object' ? patch : {}) }, basePlace);
        }
    }
    if (Array.isArray(src.removePlaces)) {
        for (const rawId of src.removePlaces) if (typeof rawId === 'string') delete places[alias(rawId)];
    }

    let context = { ...current.context };
    const rawContext = src.context !== undefined ? contextList(src.context) : null;
    if (mode === 'rebuild' && rawContext) context = {};
    if (rawContext) {
        for (const [rawId, item] of Object.entries(rawContext).slice(0, 64)) {
            const given = cleanContextId(rawId) || cleanContextId(item?.id);
            const id = given || nextContextId(context);
            const existed = Object.prototype.hasOwnProperty.call(context, id);
            const baseCtx = context[id] || {
                ...DEFAULT_CONTEXT,
                id,
                wall: world.materials.wall,
                roofColor: world.materials.roof,
                accent: world.palette.accent,
            };
            const cleaned = cleanContext({ ...(item && typeof item === 'object' ? item : {}), id }, { ...baseCtx, id });
            cleaned.at = resolveAt(cleaned.at);
            const structured = baseCtx.location || ['location', 'lot', 'locationTag'].some(k => item?.[k] !== undefined);
            if (structured && (!cleaned.location || !validSuggestion(cleaned, sites, context))) continue;
            // on a turn, new context places are allowed only around map places
            // that just appeared (a new lot); existing places gain no new neighbours
            if (mode === 'turn' && newIds && !existed && !newIds.has(cleaned.at)) continue;
            context[id] = cleaned;
        }
    }
    for (const entry of Object.values(context)) {
        if (entry.at) entry.at = resolveAt(entry.at);
    }
    if (Array.isArray(src.removeContext)) {
        for (const id of src.removeContext) if (typeof id === 'string') delete context[id];
    }

    if (Array.isArray(src.promote)) {
        for (const item of src.promote) {
            const ctxId = cleanContextId(item?.contextId);
            const rawAtlasId = typeof item?.atlasId === 'string' ? item.atlasId : '';
            const atlasId = rawAtlasId ? alias(rawAtlasId) : '';
            if (!ctxId || !atlasId || !context[ctxId]) continue;
            if (known && !known.has(atlasId)) continue;
            const c = context[ctxId];
            const existing = places[atlasId] || null;
            places[atlasId] = cleanPlace({
                kind: c.kind,
                floors: c.floors,
                footprint: c.footprint,
                roof: c.roof,
                wall: c.wall,
                roofColor: c.roofColor,
                accent: c.accent,
                ...(existing || {}),
                note: existing?.note || c.description,
            }, { ...DEFAULT_PLACE, wall: c.wall, roofColor: c.roofColor, accent: c.accent });
            delete context[ctxId];
        }
    }

    // bound the context ring, lowest ids falling off first
    const ctxIds = Object.keys(context);
    if (ctxIds.length > 140) {
        ctxIds.sort((a, b) => (Number(a.replace(/\D/g, '')) || 0) - (Number(b.replace(/\D/g, '')) || 0));
        for (const id of ctxIds.slice(0, ctxIds.length - 140)) delete context[id];
    }

    return { world, places, context, updatedAt: now };
}

/** A stored or merged record read into a fully valid, safe spec. */
export function resolveWorldSpec(record) {
    const src = record && typeof record === 'object' && !Array.isArray(record) ? record : {};
    const world = cleanWorld(src.world || {}, DEFAULT_WORLD);
    const places = {};
    if (src.places && typeof src.places === 'object') {
        for (const [id, raw] of Object.entries(src.places)) {
            if (!/^[a-zA-Z0-9_:-]{1,32}$/.test(id)) continue;
            places[id] = cleanPlace(raw, DEFAULT_PLACE);
        }
    }
    const context = {};
    if (src.context && typeof src.context === 'object') {
        for (const [id, raw] of Object.entries(src.context).slice(0, 160)) {
            if (!/^[a-zA-Z0-9_-]{1,16}$/.test(id)) continue;
            context[id] = cleanContext({ ...raw, id }, { ...DEFAULT_CONTEXT, id });
        }
    }
    return { world, places, context, updatedAt: num(src.updatedAt, 0, Number.MAX_SAFE_INTEGER, 0) };
}

// A manual rebuild can restyle the whole map, but should never accumulate
// extra rings at already expanded stops or populate a pass-through.
export function unexpandedStops(snapshot, world) {
    const keys = new Set(Array.isArray(world?.expandedKeys) ? world.expandedKeys : []);
    return snapshot.places.filter(p => snapshot.firstStops.has(p.key) && !keys.has(p.key));
}

/** Restrict watcher output before the generic, backwards-compatible merger.
 * Only the application can promote, delete or relocate an existing record. */
export function mergeAgentAnswer(base, delta, snapshot, anchor = null, { nearby = false } = {}) {
    const sites = snapshot.places;
    const stops = anchor ? [anchor] : unexpandedStops(snapshot, base);
    const allowed = new Set(stops.map(p => p.id));
    const styles = nearby ? [] : anchor ? stops : sites;
    const places = {};
    for (const p of styles) {
        if (anchor && base?.identity?.promoted?.[p.id]) continue;
        const patch = delta.places?.[p.id];
        if (patch && typeof patch === 'object' && !Array.isArray(patch)) places[p.id] = patch;
    }
    const current = resolveWorldSpec(base);
    const context = {};
    const counts = new Map();
    const seen = new Set(Object.values({ ...base?.identity?.dormant, ...current.context }).map(c => {
        const near = sites.find(p => p.id === c.at);
        return (c.location || [...(near?.chain.slice(0, -1) || []), c.name].join(' | ')).toLowerCase();
    }));
    const expanded = new Set(Array.isArray(base?.expandedKeys) ? base.expandedKeys : []);
    for (const [id, item] of Object.entries(contextList(delta.context))) {
        if (!/^c\d{1,15}$/.test(id) || current.context[id] || base?.identity?.dormant?.[id] || !allowed.has(item?.at)) continue;
        const count = counts.get(item.at) || 0;
        if (Object.keys(current.context).length + Object.keys(context).length >= 140 || Object.keys(context).length >= 64) break;
        if (count >= 6 || !item.description?.trim?.() || !item.name?.trim?.()) continue;
        const candidate = cleanContext(item, { ...DEFAULT_CONTEXT, id });
        if (!candidate.location || !validSuggestion(candidate, sites, current.context)) continue;
        const near = sites.find(p => p.id === item.at);
        if (candidate.location !== [...near.chain.slice(0, -1), candidate.name].join(' | ')) continue;
        const path = candidate.location.toLowerCase();
        if (seen.has(path)) continue;
        seen.add(path);
        context[id] = { ...item, travelable: true };
        counts.set(item.at, count + 1);
    }
    const world = !nearby && (!anchor || !base) ? delta.world : undefined;
    // Keep older destinations intact even on a manual styling pass.
    const merged = mergeWorldSpec(base, { world, places, context }, { sites, knownIds: snapshot.knownIds });
    for (const stop of stops) {
        if (Object.values(merged.context).some(c => c.at === stop.id && context[c.id])) expanded.add(stop.key);
    }
    const manual = new Set(Array.isArray(base?.manualKeys) ? base.manualKeys : []);
    if (nearby && anchor && expanded.has(anchor.key)) manual.add(anchor.key);
    return { ...merged, expandedKeys: [...expanded], ...(manual.size ? { manualKeys: [...manual] } : {}),
        ...(base?.identity ? { identity: base.identity } : {}) };
}
