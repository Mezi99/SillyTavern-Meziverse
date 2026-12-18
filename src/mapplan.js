/**
 * The floor-plan lab's pure core: an indoor container's rooms laid out on a
 * grid, doors where the story actually walked. LAB-FLOORPLAN - APPROVED
 * (v2.17.5) and implemented as the map's Floorplan mode. This whole file is
 * one feature's core; the seams in mapdata.js / map.js stay tagged so the
 * feature's boundary remains visible (Node mode is untouched by any of it).
 *
 * Pure like mapdata.js: names and walk pairs in, geometry out. Nothing here
 * stores, draws or fetches. The rules the geometry keeps:
 *
 *   - A room never changes size or position once placed - growing the story
 *     only adds rooms (prefix stability: the plan for the first k rooms IS
 *     the first k rooms of the full plan).
 *   - Room size comes from the room's NAME plus the building's seed, never
 *     from visit counts or anything else that changes over a story.
 *   - A room is never dropped. If every anchor side is blocked it lands
 *     beyond the plan's right edge - a room with no position poisons the
 *     bounds with NaN and takes the whole chart down.
 *   - Everything is deterministic: the same atlas in, the same plan out.
 *     Seeded from the building's hashFold - never Math.random.
 *
 * Everything is in grid units (UNIT px each); the renderer scales, this
 * module never learns about pixels beyond UNIT.
 */

/**
 * Pixels per grid unit - the room weight against the map's nodes: a room
 * lands at roughly a node pin's footprint, so indoor and outdoor places
 * read at one weight and floorplans appear as you zoom in.
 */
export const UNIT = 8;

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

/**
 * mulberry32: the tiny deterministic generator the approved mock drew with -
 * the same family as randomFrom in mapdata.js, kept local so the lab is
 * self-contained (and reproduces the approved look).
 */
function randomFrom(seed) {
    let a = seed | 0;
    return () => {
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** One deterministic coin flip per key: `unit('seed', 'room', 3)` is always the same. */
const unit = (...key) => randomFrom(hash(key.join('|')))();

const SMALL = [[3, 3], [4, 3], [3, 4]];
const LARGE = [[8, 6], [7, 6], [8, 7]];
const MED = [[5, 5], [6, 5], [5, 6], [6, 6]];

/* The floor's tone from the same name that fixes the size (3.2): cool tile
   for wet/service rooms, stone for halls and passages, warm wood for the
   living rooms. COOL is tested first - a "kitchen hallway" is a kitchen. */
const COOL = /kitchen|bath|toilet|wc|laundry|pantry|scullery|lab|clinic|infirmary|dispensary|workshop|forge|engine|galley|storage|utility/;
const STONE = /hall(way)?$|corridor|passage|landing|lobby|foyer|vestibule|entrance|stair|cellar|dungeon|cell|crypt|courtyard|yard|atrium|lift|elevator/;

/**
 * A room's size, fixed forever from its NAME and the building's seed. The
 * visit count lives in the right rail; it must never reach the geometry.
 *
 * @param {string} name the room's name ('Kitchen', 'The great hall')
 * @param {string} [seed] the building's hashFold (two houses differ)
 * @returns {{ w: number, h: number, cls: 'hall'|'small'|'large'|'med', open: boolean, tone: 'warm'|'cool'|'stone' }}
 */
export function roomSize(name, seed = '') {
    const n = String(name).toLowerCase();
    const r = randomFrom(hash(seed + n));
    const pick = options => options[Math.floor(r() * options.length)];
    let cls = 'med';
    let w;
    let h;
    if (/hallway|corridor|passage|landing|elevator hall|^hall$/.test(n)) {
        cls = 'hall';
        w = 9;
        h = 2;
    } else if (/closet|bath|toilet|wc|airlock|pantry|stair|lift|elevator|cell|escape|vestibule/.test(n)) {
        cls = 'small';
        [w, h] = pick(SMALL);
    } else if (/living|common|great hall|main hall|bridge|engine|cargo|ballroom|ward|lobby|courtyard|cellar|barracks|hangar/.test(n)) {
        cls = 'large';
        [w, h] = pick(LARGE);
    } else {
        [w, h] = pick(MED);
    }
    return {
        w,
        h,
        cls,
        open: /courtyard|yard|garden|balcony|escape|terrace/.test(n),
        tone: COOL.test(n) ? 'cool' : STONE.test(n) ? 'stone' : 'warm',
    };
}

/* ---------- fitted room labels (4.2) ---------- */

/** The label's width estimate: chars x size x this, plus letter-spacing. */
export const LABEL_CHAR = 0.56;

/**
 * A room label that fits its room (4.2): one line at base size, else smaller,
 * else two lines at the best word split, else clipped with an ellipsis at the
 * minimum size. The full name always lives in the room's title and detail
 * card, so an ellipsis on a 3x3 closet is honest.
 *
 * @param {string} name
 * @param {number} w the room's width in world px
 * @param {number} h the room's height in world px
 * @param {number} [base] the first size tried
 * @param {number} [min] the floor for the size
 * @returns {{ lines: string[], size: number }}
 */
export function fitLabel(name, w, h, base = 8, min = 6.4) {
    const text = String(name);
    const wide = (t, size) => t.length * size * LABEL_CHAR;
    for (let s = base; s >= min - 1e-6; s -= 0.8) {
        if (wide(text, s) <= w - 4) return { lines: [text], size: s };
    }
    const cuts = [...text.matchAll(/[ \-]/g)].map(m => m.index);
    if (cuts.length) {
        let best = null;
        for (const i of cuts) {
            const a = text.slice(0, i + 1).trim();
            const b = text.slice(i + 1).trim();
            const longest = Math.max(a.length, b.length);
            if (!best || longest < best.longest) best = { a, b, longest };
        }
        for (let s = base; s >= min - 1e-6; s -= 0.8) {
            if (best.longest * s * LABEL_CHAR <= w - 4 && 2 * s * 1.15 <= h - 2) return { lines: [best.a, best.b], size: s };
        }
    }
    const max = Math.max(3, Math.floor((w - 4) / (min * LABEL_CHAR)));
    return { lines: [text.length > max ? `${text.slice(0, max - 1)}\u2026` : text], size: min };
}

/* ---------- the lot-name placer (4.3) ---------- */

/**
 * Where a lot's name goes: deterministic and collision-aware. Candidates are
 * tried in order - the site above its block then below, an inner plate below
 * its block then above - and the first whose box is free wins; if every one
 * collides, the first is kept and nudged outward in 6px steps (max 5). A lot
 * name is never dropped (a room label is dropped before a lot label).
 *
 * @param {{ name: string, size: number, ls?: number, cx: number, block: {x0: number, y0: number, x1: number, y1: number}, inner: boolean }} spec
 * @param {Array<{x: number, y: number, w: number, h: number}>} obstacles boxes already claimed (rooms, pins, placed names)
 * @returns {{ x: number, y: number, w: number, h: number, baseline: number }} the name's world box
 */
export function placeLotName(spec, obstacles) {
    const { name, size, ls = 0, cx, block, inner } = spec;
    // the collision box is inflated a touch: the real glyphs run wider than
    // LABEL_CHAR's estimate, so a snug box let names overlap on the map
    const w = (name.length * size * LABEL_CHAR + ls * name.length) * 1.45;
    const boxAt = baseline => ({ x: cx - w / 2, y: baseline - size, w, h: size * 1.2, baseline });
    const free = box => !obstacles.some(o => box.x < o.x + o.w && o.x < box.x + box.w && box.y < o.y + o.h && o.y < box.y + box.h);
    const first = inner ? block.y1 + 17 : block.y0 - 14;
    const second = inner ? block.y0 - 9 : block.y1 + 17;
    const out = inner ? 1 : -1;   // outward = away from the block
    const candidates = [first, second];
    // a nudge step must clear a whole line box, or stacked names still touch
    for (let k = 1; k <= 8; k += 1) candidates.push(first + out * k * size * 1.5);
    for (const baseline of candidates) {
        const box = boxAt(baseline);
        if (free(box)) return box;
    }
    return boxAt(candidates[0]);
}

/** Rectangle overlap in grid units (touching edges do not overlap). */
const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * Slides `room` against every anchor - seeded side order, offsets sorted by
 * distance from the centred slot - and takes the first free spot. Never
 * returns without a position: when every anchor side is blocked the room
 * lands beyond the plan's right edge (rule: never drop a room).
 */
function placeRoom(room, anchors, placed, seed) {
    const sides = ['E', 'S', 'W', 'N'];
    const rot = Math.floor(unit(seed, room.id, 'side') * 4);
    for (const anchor of anchors) {
        for (let s = 0; s < 4; s++) {
            const side = sides[(rot + s) % 4];
            const horiz = side === 'E' || side === 'W';
            const lenA = horiz ? anchor.h : anchor.w;
            const lenR = horiz ? room.h : room.w;
            const need = Math.min(2, lenA, lenR);
            const ideal = (lenA - lenR) / 2;
            const offs = [];
            for (let o = -(lenR - need); o <= lenA - need; o++) offs.push(o);
            offs.sort((p, q) => Math.abs(p - ideal) - Math.abs(q - ideal)
                || unit(seed, room.id, p) - unit(seed, room.id, q));
            for (const o of offs) {
                const c = side === 'E' ? { x: anchor.x + anchor.w, y: anchor.y + o }
                    : side === 'W' ? { x: anchor.x - room.w, y: anchor.y + o }
                        : side === 'S' ? { x: anchor.x + o, y: anchor.y + anchor.h }
                            : { x: anchor.x + o, y: anchor.y - room.h };
                if (!placed.some(q => hit({ x: c.x, y: c.y, w: room.w, h: room.h }, q))) {
                    room.x = c.x;
                    room.y = c.y;
                    return;
                }
            }
        }
    }
    room.x = Math.max(...placed.map(q => q.x + q.w));
    room.y = 0;
}

/**
 * The wall two rooms share - exactly touching, at least 2 units long - or
 * null. Rooms that merely touch at a corner share nothing.
 *
 * @returns {{ vertical: boolean, at: number, from: number, to: number } | null}
 */
export function sharedWall(A, B) {
    if (A.x + A.w === B.x || B.x + B.w === A.x) {
        const from = Math.max(A.y, B.y);
        const to = Math.min(A.y + A.h, B.y + B.h);
        if (to - from >= 2) return { vertical: true, at: A.x + A.w === B.x ? B.x : A.x, from, to };
    }
    if (A.y + A.h === B.y || B.y + B.h === A.y) {
        const from = Math.max(A.x, B.x);
        const to = Math.min(A.x + A.w, B.x + B.w);
        if (to - from >= 2) return { vertical: false, at: A.y + A.h === B.y ? B.y : A.y, from, to };
    }
    return null;
}

/**
 * Lays the rooms out on the grid: one room at a time, in first-seen order,
 * each beside the rooms the story came from. The plan for the first k rooms
 * is exactly the prefix of the plan for all of them - a room placed once
 * never moves, whatever the story adds later.
 *
 * Anchors per room: the rooms it was walked to/from (among those placed),
 * then the busiest hub (a corridor spine falls out of the walk naturally),
 * then the most recent. A walk that crossed OUTSIDE the container between
 * two scenes is not a walked pair (the caller filters).
 *
 * @param {{ id: string, name: string }[]} roomsInFirstSeenOrder
 * @param {[string, string][]} walkedPairs pairs of room ids walked between in CONSECUTIVE scenes, in story order
 * @param {string} seed the building's hashFold
 * @returns {{ rooms: object[], doors: object[], trails: [object, object][] }} rooms in grid units { id, name, x, y, w, h, cls, open }
 */
export function planRooms(roomsInFirstSeenOrder, walkedPairs, seed) {
    const rooms = [];
    const byId = {};
    const index = new Map(roomsInFirstSeenOrder.map((r, i) => [r.id, i]));
    for (const src of roomsInFirstSeenOrder) {
        const room = { id: src.id, name: src.name, ...roomSize(src.name, seed), x: 0, y: 0 };
        if (rooms.length) {
            // Only pairs whose both rooms are placed (or are this room) may
            // influence this placement - otherwise a later scene could change
            // where an earlier room goes (prefix stability).
            const known = walkedPairs.filter(([a, b]) => index.get(a) <= rooms.length && index.get(b) <= rooms.length);
            const degree = id => known.filter(([a, b]) => a === id || b === id).length;
            const walked = known
                .filter(([a, b]) => a === room.id || b === room.id)
                .map(([a, b]) => byId[a === room.id ? b : a])
                .filter(Boolean);
            const hub = rooms.slice().sort((a, b) => degree(b.id) - degree(a.id))[0];
            // Anchors: rooms it was walked to/from, the busiest hub, then most recent.
            const anchors = [...walked, hub, ...rooms.slice().reverse()]
                .filter((v, i, all) => v && all.indexOf(v) === i);
            placeRoom(room, anchors, rooms, seed);
        }
        rooms.push(room);
        byId[room.id] = room;
    }

    const doors = [];
    const trails = [];
    const seen = new Set();
    for (const [a, b] of walkedPairs) {
        const key = [a, b].sort().join('|');
        if (seen.has(key) || !byId[a] || !byId[b] || a === b) continue;
        seen.add(key);
        const wall = sharedWall(byId[a], byId[b]);
        if (!wall) {
            // The story walked between rooms that do not touch (a fire escape
            // to a bedroom through the window): honest dotted trail, no door.
            trails.push([byId[a], byId[b]]);
            continue;
        }
        // The door is a 2-unit gap centred on the shared wall, swinging into
        // the smaller room.
        const width = Math.min(2, wall.to - wall.from);
        const start = wall.from + Math.floor((wall.to - wall.from - width) / 2);
        const A = byId[a];
        const B = byId[b];
        doors.push({ a, b, ...wall, start, width, into: A.w * A.h <= B.w * B.h ? a : b });
    }
    return { rooms, doors, trails };
}

/**
 * One container's plan in PIXELS: the grid scaled by UNIT and anchored so the
 * FIRST room's centre sits on the container's origin - the same anchor
 * discipline `pack()` uses (its first item sits at 0,0), and the one frame in
 * which a growing story never slides a room already placed. (The approved
 * mock centred the plan's bounding box because it drew a story whose end it
 * already knew; a growing story would re-centre on every rebuild, which
 * hard rule 1 forbids. The box is still returned - the renderer and the
 * container's radius want it.)
 *
 * Rooms carry both their pixel rect (x, y, w, h - relative to the container
 * centre) and their grid rect (gx, gy, gw, gh): the renderer builds wall
 * segments on grid keys and draws in pixels. Doors carry their pixel values
 * with the grid values kept under `g` for the same reason. Trails pair the
 * same room objects `rooms` holds.
 *
 * @param {{ id: string, name: string }[]} roomsInFirstSeenOrder
 * @param {[string, string][]} walkedPairs
 * @param {string} seed the building's hashFold
 * @returns {{ rooms: object[], doors: object[], trails: [object, object][], box: { x0: number, y0: number, x1: number, y1: number }, inner: number }}
 */
export function planLayout(roomsInFirstSeenOrder, walkedPairs, seed) {
    const { rooms, doors, trails } = planRooms(roomsInFirstSeenOrder, walkedPairs, seed);
    const offX = -(rooms[0].x + rooms[0].w / 2) * UNIT;
    const offY = -(rooms[0].y + rooms[0].h / 2) * UNIT;

    const byId = new Map();
    const outRooms = rooms.map(room => {
        const out = {
            id: room.id,
            name: room.name,
            cls: room.cls,
            open: room.open,
            tone: room.tone,
            gx: room.x,
            gy: room.y,
            gw: room.w,
            gh: room.h,
            x: room.x * UNIT + offX,
            y: room.y * UNIT + offY,
            w: room.w * UNIT,
            h: room.h * UNIT,
        };
        byId.set(room.id, out);
        return out;
    });

    const along = door => (door.vertical ? 'y' : 'x');
    const across = door => (door.vertical ? 'x' : 'y');
    const scale = (value, axis) => value * UNIT + (axis === 'x' ? offX : offY);
    const outDoors = doors.map(door => ({
        a: door.a,
        b: door.b,
        into: door.into,
        vertical: door.vertical,
        at: scale(door.at, across(door)),
        from: scale(door.from, along(door)),
        to: scale(door.to, along(door)),
        start: scale(door.start, along(door)),
        width: door.width * UNIT,
        g: { at: door.at, from: door.from, to: door.to, start: door.start, width: door.width },
    }));

    const outTrails = trails.map(([a, b]) => [byId.get(a.id), byId.get(b.id)]);

    const box = {
        x0: Math.min(...outRooms.map(r => r.x)),
        y0: Math.min(...outRooms.map(r => r.y)),
        x1: Math.max(...outRooms.map(r => r.x + r.w)),
        y1: Math.max(...outRooms.map(r => r.y + r.h)),
    };
    const inner = Math.max(...outRooms.map(r => Math.max(
        Math.hypot(r.x, r.y),
        Math.hypot(r.x + r.w, r.y),
        Math.hypot(r.x, r.y + r.h),
        Math.hypot(r.x + r.w, r.y + r.h))));
    return { rooms: outRooms, doors: outDoors, trails: outTrails, box, inner };
}
