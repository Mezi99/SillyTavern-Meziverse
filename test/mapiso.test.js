import test from 'node:test';
import assert from 'node:assert/strict';

import {
    ANG_DEFAULT,
    EDGE_NORMALS,
    TILT_DEFAULT,
    cameraAt,
    clamp,
    clampFocus,
    cssRgb,
    facing,
    facingFactor,
    fitCamera,
    flatMatrix,
    flattenWorld,
    groundLabel,
    groundTileFor,
    horizonY,
    order,
    project,
    roomGeometry,
    segments,
    skyPalette,
    tweenWall,
    unproject,
    visibleGroundRect,
    wallpaperMatrix,
    zoomFloor,
    zoomWalls,
} from '../src/mapiso.js';
import { planLayout } from '../src/mapplan.js';

/* deterministic pseudo-random for the tests (no Math.random even here) */
function seeded(seed) {
    let s = seed >>> 0 || 1;
    return () => {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        return s / 4294967296;
    };
}

const camOf = (state, w = 1100, h = 720) => cameraAt(state, w, h);

/* ---------- 5. project / unproject are inverses on the ground ---------- */

test('mapiso: project and unproject invert each other on the ground for any camera', () => {
    const rnd = seeded(11);
    for (let i = 0; i < 200; i += 1) {
        const state = {
            ang: rnd() * 360,
            elev: 10 + rnd() * 60,
            s: 0.05 + rnd() * 5,
            fx: (rnd() - 0.5) * 900,
            fy: (rnd() - 0.5) * 900,
        };
        const cam = camOf(state, 800 + rnd() * 700, 500 + rnd() * 500);
        const sx = (rnd() - 0.2) * cam.w * 1.4;
        const sy = (rnd() - 0.2) * cam.h * 1.4;
        const [gx, gy] = unproject(cam, sx, sy);
        const [px, py] = project(cam, gx, gy, 0);
        assert.ok(Math.abs(px - sx) < 1e-6, `x inverse (${px} vs ${sx})`);
        assert.ok(Math.abs(py - sy) < 1e-6, `y inverse (${py} vs ${sy})`);
        // and the other way round
        const [x, y] = [(rnd() - 0.5) * 1200, (rnd() - 0.5) * 1200];
        const [ax, ay] = project(cam, x, y, 0);
        const [bx, by] = unproject(cam, ax, ay);
        assert.ok(Math.abs(bx - x) < 1e-6 && Math.abs(by - y) < 1e-6);
    }
});

test('mapiso: the flat matrix maps ground points exactly like project', () => {
    const cam = camOf({ ang: 37, elev: 29, s: 1.4, fx: 120, fy: -80 }, 1000, 640);
    const m = flatMatrix(cam).match(/matrix\(([^)]+)\)/)[1].trim().split(/\s+/).map(Number);
    const [a, b, c, d, e, f] = m;
    for (const [x, y] of [[0, 0], [120, -80], [-310, 450], [900, 130]]) {
        const [px, py] = project(cam, x, y, 0);
        assert.ok(Math.abs(a * x + c * y + e - px) < 1e-6);
        assert.ok(Math.abs(b * x + d * y + f - py) < 1e-6);
    }
});

/* ---------- 1. painter order ---------- */

function disjointRooms(rnd) {
    // rectangles on a 5x4 grid with random cell spans - guaranteed disjoint
    const cells = Array.from({ length: 20 }, (_, i) => i);
    for (let i = cells.length - 1; i > 0; i -= 1) {
        const j = Math.floor(rnd() * (i + 1));
        [cells[i], cells[j]] = [cells[j], cells[i]];
    }
    const rooms = [];
    for (let k = 0; k < 6; k += 1) {
        const at = cells.pop();
        const cx = at % 5;
        const cy = Math.floor(at / 5);
        rooms.push({ x: cx * 90 + Math.floor(rnd() * 8), y: cy * 90 + Math.floor(rnd() * 8), w: 18 + rnd() * 34, h: 18 + rnd() * 34 });
    }
    return rooms;
}

function ruleOrder(A, B, cam) {
    // the pair rule of section 6, mirroring order()
    const sa = cam.sa;
    const ca = cam.ca;
    let behind = null;
    let w = 0;
    if (A.x + A.w <= B.x + 1e-6 && Math.abs(sa) > 0.02) { behind = sa > 0; w = Math.abs(sa); }
    else if (A.x >= B.x + B.w - 1e-6 && Math.abs(sa) > 0.02) { behind = sa < 0; w = Math.abs(sa); }
    if (A.y + A.h <= B.y + 1e-6 && Math.abs(ca) > 0.02 && Math.abs(ca) >= w) behind = ca > 0;
    else if (A.y >= B.y + B.h - 1e-6 && Math.abs(ca) > 0.02 && Math.abs(ca) >= w) behind = ca < 0;
    return behind; // true: A before B; false: B before A; null: ambiguous
}

test('mapiso: order() respects the pair rule at every angle and is a permutation', () => {
    const rnd = seeded(23);
    for (let set = 0; set < 50; set += 1) {
        const rooms = disjointRooms(rnd);
        for (let deg = 0; deg < 360; deg += 5) {
            const cam = camOf({ ang: deg, elev: 32, s: 1, fx: 200, fy: 160 });
            const out = order(rooms, cam);
            assert.equal(out.length, rooms.length);
            assert.deepEqual(new Set(out), new Set(rooms), 'output is a permutation of the input');
            const at = new Map(out.map((r, i) => [r, i]));
            for (let i = 0; i < rooms.length; i += 1) {
                for (let j = 0; j < rooms.length; j += 1) {
                    if (i === j) continue;
                    const A = rooms[i];
                    const B = rooms[j];
                    // only pairs with a clear separation on at least one axis
                    const sepX = A.x + A.w <= B.x + 1e-6 || A.x >= B.x + B.w - 1e-6;
                    const sepY = A.y + A.h <= B.y + 1e-6 || A.y >= B.y + B.h - 1e-6;
                    if (!sepX && !sepY) continue;
                    const behind = ruleOrder(A, B, cam);
                    if (behind === null) continue;
                    if (behind) assert.ok(at.get(A) < at.get(B), `A before B at ${deg}deg set ${set}`);
                    else assert.ok(at.get(A) > at.get(B), `B before A at ${deg}deg set ${set}`);
                }
            }
        }
    }
});

test('mapiso: order() is deterministic and handles an empty list', () => {
    const rooms = [{ x: 0, y: 0, w: 10, h: 10 }, { x: 20, y: 0, w: 10, h: 10 }];
    const cam = camOf({ ang: 45, elev: 32, s: 1, fx: 0, fy: 0 });
    assert.deepEqual(order(rooms, cam).map(r => r.x), order(rooms, cam).map(r => r.x));
    assert.deepEqual(order([], cam), []);
});

/* ---------- 2. wall segments and door gaps ---------- */

test('mapiso: a wall with one door gives two segments summing to the wall minus the door', () => {
    const room = { x: 0, y: 0, w: 64, h: 48, plate: 'lot' };
    const doors = [{ vertical: true, at: 64, start: 16, width: 16, plate: 'lot' }];
    const east = segments(room, 1, doors);
    assert.equal(east.segs.length, 2);
    const lengthOf = seg => Math.hypot(seg.b[0] - seg.a[0], seg.b[1] - seg.a[1]);
    const total = east.segs.reduce((sum, seg) => sum + lengthOf(seg), 0);
    assert.equal(total, 48 - 16);
    assert.deepEqual(east.segs[0], { a: [64, 0], b: [64, 16] });
    assert.deepEqual(east.segs[1], { a: [64, 32], b: [64, 48] });
    assert.equal(east.len, 48);
    // a door on another plate never cuts this room's wall
    const other = segments(room, 1, [{ vertical: true, at: 64, start: 16, width: 16, plate: 'wing' }]);
    assert.equal(other.segs.length, 1);
});

test('mapiso: a door on a shared wall gaps both rooms edges at the same place', () => {
    const A = { x: 0, y: 0, w: 40, h: 40, plate: 'lot' };
    const B = { x: 40, y: 0, w: 40, h: 40, plate: 'lot' };
    const doors = [{ vertical: true, at: 40, start: 16, width: 16, plate: 'lot' }];
    const aEast = segments(A, 1, doors);
    const bWest = segments(B, 3, doors);
    assert.equal(aEast.segs.length, 2);
    assert.equal(bWest.segs.length, 2);
    assert.deepEqual(aEast.segs[0].b, [40, 16]);
    // the gap on B's west edge spans the same y range
    const bGap = [bWest.segs[0].b[1], bWest.segs[1].a[1]];
    const aGap = [aEast.segs[0].b[1], aEast.segs[1].a[1]];
    assert.deepEqual(aGap, bGap);
    assert.deepEqual(aGap, [16, 32]);
    // horizontal door on a north/south wall
    const C = { x: 0, y: 0, w: 40, h: 40, plate: 'lot' };
    const hDoors = [{ vertical: false, at: 0, start: 8, width: 8, plate: 'lot' }];
    const north = segments(C, 0, hDoors);
    assert.equal(north.segs.length, 2);
    assert.deepEqual(north.segs[0], { a: [0, 0], b: [8, 0] });
    assert.deepEqual(north.segs[1], { a: [16, 0], b: [40, 0] });
});

/* ---------- 3. facingFactor ---------- */

test('mapiso: facingFactor is continuous and monotone; one degree moves it at most 0.06', () => {
    const factors = [];
    for (let f = -1; f <= 1.0001; f += 0.01) factors.push(facingFactor(f, 'cutaway'));
    for (let i = 1; i < factors.length; i += 1) {
        assert.ok(factors[i] >= factors[i - 1] - 1e-12, 'monotone non-decreasing');
        assert.ok(factors[i] - factors[i - 1] < 0.03, 'smooth');
    }
    assert.equal(factors[0], 0.16, 'the lip at the front');
    assert.equal(factors[factors.length - 1], 1, 'full height at the back');
    assert.equal(facingFactor(0, 'up'), 1);
    assert.equal(facingFactor(0, 'down'), 0.16);
    for (let edge = 0; edge < 4; edge += 1) {
        let prev = null;
        for (let deg = 0; deg < 360; deg += 1) {
            const cam = camOf({ ang: deg, elev: 32, s: 1, fx: 0, fy: 0 });
            const v = facingFactor(facing(edge, cam), 'cutaway');
            if (prev !== null) assert.ok(Math.abs(v - prev) <= 0.06, `edge ${edge} at ${deg}deg: ${Math.abs(v - prev)}`);
            prev = v;
        }
    }
    // the normals point north, east, south, west
    assert.deepEqual(EDGE_NORMALS, [[0, -1], [1, 0], [0, 1], [-1, 0]]);
});

test('mapiso: tweenWall approaches the target and snaps within 0.004', () => {
    let cur = 0.16;
    let steps = 0;
    let r = tweenWall(cur, 1);
    while (r.moving && steps < 100) {
        cur = r.value;
        r = tweenWall(cur, 1);
        steps += 1;
    }
    assert.equal(r.value, 1);
    assert.equal(r.moving, false);
    assert.ok(steps < 40);
    assert.deepEqual(tweenWall(0.999, 1), { value: 1, moving: false });
    assert.deepEqual(tweenWall(1, 1), { value: 1, moving: false });
});

/* ---------- 4. wallpaper matrix ---------- */

test('mapiso: the wallpaper matrix maps the wall rectangle onto the projected quad', () => {
    const cam = camOf({ ang: 32, elev: 32, s: 1.6, fx: 20, fy: -10 }, 1000, 700);
    for (let edge = 0; edge < 4; edge += 1) {
        const room = { x: 0, y: 0, w: 64, h: 48, plate: 'lot' };
        const q = segments(room, edge, []);
        const p0 = project(cam, q.p0[0], q.p0[1], 0);
        const p1 = project(cam, q.p1[0], q.p1[1], 0);
        // the picture's p0 is the endpoint with the smaller screen x
        const flip = p0[0] > p1[0];
        const a = flip ? p1 : p0;
        const b = flip ? p0 : p1;
        const Lw = q.len;
        const Hw = 35;
        const sz = cam.s * cam.vz;
        const m = wallpaperMatrix(a, b, Lw, Hw, sz).match(/matrix\(([^)]+)\)/)[1].trim().split(/\s+/).map(Number);
        const apply = (x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
        const corner = (pt, z) => project(cam, pt[0], pt[1], z);
        const baseA = flip ? q.p1 : q.p0;
        const baseB = flip ? q.p0 : q.p1;
        const target = [
            corner(baseA, Hw), corner(baseB, Hw),
            corner(baseA, 0), corner(baseB, 0),
        ];
        const mapped = [apply(0, 0), apply(Lw, 0), apply(0, Hw), apply(Lw, Hw)];
        for (let i = 0; i < 4; i += 1) {
            assert.ok(Math.abs(mapped[i][0] - target[i][0]) < 0.01, `corner ${i} x: ${mapped[i]} vs ${target[i]}`);
            assert.ok(Math.abs(mapped[i][1] - target[i][1]) < 0.01, `corner ${i} y: ${mapped[i]} vs ${target[i]}`);
        }
    }
});

/* ---------- 6. flattenWorld ---------- */

function sampleLayout() {
    const plan = planLayout(
        [{ id: 'a', name: 'Living Room' }, { id: 'b', name: 'Kitchen' }],
        [['a', 'b']],
        'house-seed');
    const lot = {
        n: { id: 'lot', key: 'k-lot', name: 'Maison 78' },
        x: 10, y: 20, ax: 110, ay: 70, r: 90, pin: false, lot: true,
        plan: { rooms: plan.rooms, doors: plan.doors, trails: plan.trails },
        outline: { d: 'M0 0L10 0L10 10Z', box: { x: -5, y: -6, w: 40, h: 30 } },
        kids: [],
    };
    for (const [i, room] of plan.rooms.entries()) {
        lot.kids.push({
            n: { id: room.id, key: `k-${room.id}`, name: room.name },
            x: room.x + room.w / 2, y: room.y + room.h / 2,
            ax: lot.ax + room.x + room.w / 2, ay: lot.ay + room.y + room.h / 2,
            r: 17, pin: true, room, kids: [],
        });
        if (i === 0) {
            // an outdoor attachment pin under the lot
            lot.kids.push({
                n: { id: 'side', key: 'k-side', name: 'Sidewalk' },
                x: 60, y: 60, ax: 170, ay: 130, r: 17, pin: true, attach: true, kids: [],
            });
        }
    }
    // an inner wing (a plate of its own) nested in the lot
    const wing = {
        n: { id: 'wing', key: 'k-wing', name: 'West Wing' },
        x: -60, y: -50, ax: 50, ay: 20, r: 20, pin: false, wing: true,
        block: { x0: 0, y0: 0, x1: 10, y1: 10 },
        outline: { d: 'M0 0L5 0L5 5Z', box: { x: 0, y: 0, w: 15, h: 15 } },
        plan: null, kids: [],
    };
    // a free pin outside any lot
    const free = {
        n: { id: 'fountain', key: 'k-fountain', name: 'Fountain' },
        x: 200, y: 80, ax: 300, ay: 130, r: 17, pin: true, kids: [],
    };
    const root = {
        n: { id: 'region', key: 'k-region', name: 'Region' },
        x: 0, y: 0, ax: 0, ay: 0, r: 400, pin: false, kids: [lot, free],
    };
    // lot's local coords are relative to root
    lot.ax = lot.x; lot.ay = lot.y;
    for (const kid of lot.kids) {
        kid.ax = lot.ax + kid.x;
        kid.ay = lot.ay + kid.y;
    }
    wing.ax = lot.ax + wing.x;
    wing.ay = lot.ay + wing.y;
    const order = [root, lot, wing, ...lot.kids, free];
    return { layout: { roots: [root], order, items: {} }, plan };
}

test('mapiso: flattenWorld carries planLayout rectangles into world coordinates', () => {
    const { layout, plan } = sampleLayout();
    const flat = flattenWorld(layout);
    assert.equal(flat.rooms.length, plan.rooms.length);
    plan.rooms.forEach((room, i) => {
        const got = flat.rooms.find(r => r.id === room.id);
        assert.ok(got);
        assert.equal(got.x, layout.roots[0].kids[0].ax + room.x);
        assert.equal(got.y, layout.roots[0].kids[0].ay + room.y);
        assert.equal(got.w, room.w);
        assert.equal(got.h, room.h);
        assert.equal(got.plate, 'lot');
        assert.equal(got.lotId, 'lot');
        assert.equal(got.key, `k-${room.id}`);
        assert.equal(got.name, room.name);
    });
    assert.equal(flat.doors.length, plan.doors.length);
    const lotItem = layout.roots[0].kids[0];
    plan.doors.forEach((src, i) => {
        const door = flat.doors[i];
        assert.equal(door.plate, 'lot');
        assert.equal(door.vertical, src.vertical);
        assert.equal(door.at, (src.vertical ? lotItem.ax : lotItem.ay) + src.at);
        assert.equal(door.start, (src.vertical ? lotItem.ay : lotItem.ax) + src.start);
        assert.equal(door.width, src.width);
    });
    assert.ok(flat.plates.some(p => p.id === 'lot' && p.kind === 'site'));
    assert.ok(flat.plates.some(p => p.id === 'wing' && p.kind === 'inner'));
    const site = flat.tags.find(t => t.id === 'lot');
    const inner = flat.tags.find(t => t.id === 'wing');
    assert.ok(site && inner);
    assert.deepEqual(site.rooms.sort(), ['a', 'b']);
    assert.deepEqual(site.pins, ['side']);
    assert.deepEqual(inner.rooms, []);
    // every non-room place is a pin: attach, free, and hub if present
    assert.equal(flat.pins.length, 2);
    const kinds = Object.fromEntries(flat.pins.map(p => [p.id, p.kind]));
    assert.deepEqual(kinds, { side: 'attach', fountain: 'free' });
    assert.equal(flat.pins.find(p => p.id === 'side').x, 70);
    assert.equal(flat.pins.find(p => p.id === 'side').y, 80);
    // plate boxes are absolute
    const lotPlate = flat.plates.find(p => p.id === 'lot');
    assert.deepEqual(lotPlate.box, { x: lotPlate.ax - 5, y: lotPlate.ay - 6, w: 40, h: 30 });
});

test('mapiso: flattenWorld gives a roomless park-style plate a tag anchored over its pins', () => {
    const park = {
        n: { id: 'park', key: 'k-park', name: 'Riverside Park' },
        x: 20, y: 30, ax: 20, ay: 30, r: 80, pin: false, lot: true,
        outline: { d: 'M0 0L1 0L1 1Z', box: { x: 0, y: 0, w: 120, h: 100 } },
        plan: null,
        kids: [
            { n: { id: 'f', key: 'k-f', name: 'Fountain' }, x: 10, y: 10, ax: 30, ay: 40, r: 15, pin: true, attach: true, kids: [] },
        ],
    };
    const lay = { roots: [park], order: [park, ...park.kids], items: {} };
    const flat = flattenWorld(lay);
    assert.equal(flat.rooms.length, 0);
    const tag = flat.tags.find(t => t.id === 'park');
    assert.ok(tag);
    assert.equal(tag.name, 'Riverside Park');
    assert.deepEqual(tag.pins, ['f']);
    assert.deepEqual(tag.rooms, []);
});

test('mapiso: flattenWorld skips a lot/wing/attach hub child (the owner already draws a pin)', () => {
    const outline = { d: 'M0 0L1 0L1 1Z', box: { x: 0, y: 0, w: 10, h: 10 } };
    const lot = { n: { id: 'lot', key: 'k-lot', name: 'Lot' }, x: 0, y: 0, ax: 0, ay: 0, r: 40, pin: false, lot: true, outline, plan: null, kids: [] };
    const lotHub = { n: { id: 'lot', key: 'k-lot', name: 'Lot' }, ax: 0, ay: -20, r: 17, pin: true, hub: true, kids: [] };
    const armory = { n: { id: 'armory', key: 'k-armory', name: 'Armory' }, x: 50, y: 50, ax: 50, ay: 50, r: 17, pin: false, attach: true, kids: [] };
    const armoryHub = { n: { id: 'armory', key: 'k-armory', name: 'Armory' }, ax: 62, ay: 40, r: 17, pin: true, hub: true, kids: [] };
    const region = { n: { id: 'region', key: 'k-region', name: 'Region' }, x: 0, y: 0, ax: 0, ay: 0, r: 400, pin: false, kids: [] };
    const regionHub = { n: { id: 'region', key: 'k-region', name: 'Region' }, ax: 0, ay: -60, r: 17, pin: true, hub: true, kids: [] };
    lot.kids.push(lotHub, armory);
    armory.kids.push(armoryHub);
    region.kids.push(regionHub, lot);
    const lay = {
        roots: [region],
        order: [region, regionHub, lot, lotHub, armory, armoryHub],
        items: {
            region, 'hub:region': regionHub,
            lot, 'hub:lot': lotHub,
            armory, 'hub:armory': armoryHub,
        },
    };
    const flat = flattenWorld(lay);
    // only the ordinary container's own hub pin and the attachment's own pin
    // survive; the lot and attach hub children (which already draw themselves)
    // are skipped
    assert.deepEqual(flat.pins.map(p => [p.id, p.kind]), [['region', 'hub'], ['armory', 'attach']]);
    assert.equal(flat.pins[0].showLabel, false);
    assert.equal(flat.pins.length, 2, 'no duplicate ghost pin for the lot or the attachment');
});

test('mapiso: roomGeometry reads name and class only, never visits', () => {
    assert.equal(roomGeometry({ name: 'Lobby', cls: 'small' }).height, 3.6 * 8 * 1.25);
    assert.equal(roomGeometry({ name: 'Great Hall', cls: 'med' }).height, 3.6 * 8 * 1.25);
    assert.equal(roomGeometry({ name: 'Bedroom', cls: 'large' }).height, 3.4 * 8 * 1.25);
    assert.equal(roomGeometry({ name: 'Closet', cls: 'small' }).height, 2.4 * 8 * 1.25);
    assert.equal(roomGeometry({ name: 'Kitchen', cls: 'med' }).height, 2.7 * 8 * 1.25);
    assert.deepEqual(roomGeometry({ name: 'Kitchen', cls: 'med', visits: 50, stops: 12 }), roomGeometry({ name: 'Kitchen', cls: 'med' }));
});

/* ---------- helpers: zoom, fit, ground, sky ---------- */

test('mapiso: fit and zoom bounds frame the projected world and keep 0.3 reachable', () => {
    const bounds = { x0: -200, x1: 200, y0: -100, y1: 100 };
    const state = { ang: ANG_DEFAULT, elev: TILT_DEFAULT, s: 1, fx: 0, fy: 0 };
    const fit = fitCamera(bounds, state, 1000, 700);
    assert.equal(fit.fx, 0);
    assert.equal(fit.fy, 0);
    assert.ok(fit.s > 0);
    const cam = camOf({ ...state, ...fit }, 1000, 700);
    const corners = [[bounds.x0, bounds.y0], [bounds.x1, bounds.y0], [bounds.x1, bounds.y1], [bounds.x0, bounds.y1]]
        .map(([x, y]) => project(cam, x, y, 0));
    for (const [x, y] of corners) {
        assert.ok(x >= 69 && x <= 931, `fits width: ${x}`);
        assert.ok(y >= 69 && y <= 631, `fits height: ${y}`);
    }
    assert.equal(zoomFloor(fit.s), 0.3);
    assert.equal(zoomFloor(0.05), 0.0425);
    assert.equal(zoomWalls(0.5), 0);
    assert.equal(zoomWalls(1.1), 1);
    assert.ok(zoomWalls(0.8) > 0 && zoomWalls(0.8) < 1);
});

test('mapiso: groundTileFor follows the scene weatherTag unless the user picked a tile', () => {
    assert.equal(groundTileFor('', 'auto'), 'sunny');
    assert.equal(groundTileFor('clear', 'auto'), 'sunny');
    assert.equal(groundTileFor('sunny', 'auto'), 'sunny');
    assert.equal(groundTileFor('rain', 'auto'), 'rain');
    assert.equal(groundTileFor('snow', 'auto'), 'snow');
    assert.equal(groundTileFor('blizzard', 'auto'), 'snow');
    assert.equal(groundTileFor('scorching', 'auto'), 'scorching');
    assert.equal(groundTileFor('freezing', 'auto'), 'freezing');
    assert.equal(groundTileFor('rain', 'snow'), 'snow');
    assert.equal(groundTileFor('snow', 'grass'), 'snow', 'an old ground pick falls back to the weatherTag');
    assert.equal(groundTileFor('', 'nonsense'), 'sunny');
    assert.equal(groundLabel('rain'), 'Rain');
    assert.equal(groundLabel('auto'), 'Auto');
});

test('mapiso: the sky palette gets warmer with warmth and darker with night', () => {
    const noon = skyPalette({ warm: 0.15, night: 0 });
    const dusk = skyPalette({ warm: 1, night: 0.2 });
    const night = skyPalette({ warm: 0.05, night: 1 });
    assert.deepEqual(noon.zen, [74, 134, 200]);
    assert.ok(dusk.hor[0] > noon.hor[0] && dusk.hor[2] < noon.hor[2], 'the horizon warms');
    assert.ok(night.zen[0] < 30 && night.hor[0] < 40, 'night is deep');
    assert.equal(cssRgb([1.4, 2.6, 3]), 'rgb(1,3,3)');
});

test('mapiso: horizon and visible ground rect sit where the camera says', () => {
    const cam = camOf({ ang: 0, elev: 10, s: 0.4, fx: 0, fy: 0 }, 1000, 700);
    const hy = horizonY(cam);
    assert.ok(hy < 350, 'a low tilt at far zoom lifts the horizon on screen');
    const rect = visibleGroundRect(cam, hy);
    assert.ok(rect.w > 0 && rect.h > 0 && Number.isFinite(rect.x) && Number.isFinite(rect.y));
    const close = camOf({ ang: 0, elev: 32, s: 4, fx: 0, fy: 0 }, 1000, 700);
    assert.ok(horizonY(close) < 0, 'zoomed in the horizon is off-screen: all ground');
});

test('mapiso: constants and clamp keep their documented values', () => {
    assert.equal(TILT_DEFAULT, 32);
    assert.equal(ANG_DEFAULT, 32);
    assert.equal(clamp(5, 0, 3), 3);
});

test('mapiso: clampFocus keeps the focus in the world and stops the far edge at the horizon', () => {
    // 1. the focus can never leave the world bounds
    const bounds = { x0: -100, x1: 100, y0: -100, y1: 100 };
    const cam = { ang: 0, fx: 500, fy: -500 };
    clampFocus(cam, bounds, { fx: 0, fy: 0 });
    assert.equal(cam.fx, 100);
    assert.equal(cam.fy, -100);

    // 2. a medium world: looking north (ang 0, depth = y) the far edge is
    // y0 = -100, so the horizon limit is -100 + 1900 - 40 = 1760. A drag south
    // from 0 to 2000 is stopped with the far edge 40px below the horizon.
    const medium = { x0: -50, x1: 50, y0: -100, y1: 4000 };
    const c2 = { ang: 0, fx: 0, fy: 2000 };
    clampFocus(c2, medium, { fx: 0, fy: 0 });
    assert.equal(c2.fy, 1760);
    assert.equal(-100 - c2.fy, -1900 + 40, 'the far edge stays the margin short of the horizon');

    // 3. a huge world whose far edge was already past the horizon at Fit is
    // not snapped: only the world-bounds clamp applies.
    const huge = { x0: -50, x1: 50, y0: -100, y1: 8000 };
    const c3 = { ang: 0, fx: 0, fy: 3000 };
    clampFocus(c3, huge, { fx: 0, fy: 3000 });
    assert.equal(c3.fy, 3000, 'a focus already beyond the horizon stays put');
    const c3b = { ang: 0, fx: 0, fy: 4200 };
    clampFocus(c3b, huge, { fx: 0, fy: 3000 });
    assert.equal(c3b.fy, 4200, 'no horizon snap when the world already extends past it');
    const c4 = { ang: 0, fx: 0, fy: 9000 };
    clampFocus(c4, huge, { fx: 0, fy: 3000 });
    assert.equal(c4.fy, 8000, 'still clamped to the world bounds');

    // 4. depth follows the view direction after a quarter turn (ang 90 ->
    // depth = x): pushing east stops at x1 = 50 before any horizon issue
    const c5 = { ang: 90, fx: 500, fy: 0 };
    clampFocus(c5, { x0: -50, x1: 50, y0: -100, y1: 100 }, { fx: 0, fy: 0 });
    assert.equal(c5.fx, 50);
});
