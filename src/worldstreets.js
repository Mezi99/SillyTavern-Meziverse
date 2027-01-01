// The same quadratic centreline drives terrain grading, paint and planting.
export function roadPoint(road, t, offset = 0) {
    const { a, dx, dy, curve } = road;
    const bend = 2 * curve * t * (1 - t);
    const slope = 2 * curve * (1 - 2 * t);
    const vx = dx + slope * dy, vy = dy - slope * dx;
    const k = offset / (Math.hypot(vx, vy) || 1);
    return [a.x + t * dx + bend * dy + k * vy, a.y + t * dy - bend * dx - k * vx];
}

export function roadDistance(roads, x, y, limit) {
    let best = limit * limit;
    for (const { a, dx, dy, length, curve } of roads) {
        const px = x - a.x, py = y - a.y;
        const t = Math.max(0, Math.min(1, (px * dx + py * dy) / (length * length)));
        const bend = 2 * curve * t * (1 - t);
        best = Math.min(best, (px - t * dx - bend * dy) ** 2 + (py - t * dy + bend * dx) ** 2);
    }
    return Math.sqrt(best);
}

export function hasCars(world) {
    if (world.genre !== 'modern' || !['urban', 'industrial'].includes(world.terrain?.pattern)) return false;
    const era = world.era || '';
    if (/car[- ]?free|no cars|pre[- ]?(?:motor|industrial|automobile)|post[- ]?apocalyp/i.test(era)) return false;
    const year = era.match(/\b(\d{4})(?:s)?\b/);
    return year ? +year[1] >= 1980 && +year[1] <= 2040 : /present|contemporary|modern|today/i.test(era);
}

export function parkingBays(data) {
    if (!hasCars(data.world)) return [];
    const bays = [];
    for (const road of data.roads) {
        if (bays.length >= 28) break;
        const { length, dx, dy, curve } = road;
        const others = data.roads.filter(r => r !== road);
        for (let d = 146; d < length - 105; d += 72) {
            const t = d / length;
            const [x, y] = roadPoint(road, t, -24);
            if (data.distanceToSite(x, y) < 156 || roadDistance(others, x, y, 65) < 65) continue;
            const slope = 2 * curve * (1 - 2 * t);
            const angle = Math.atan2(dy - slope * dx, dx + slope * dy) - Math.PI / 2;
            bays.push({ road, d, x, y, angle });
            break;
        }
    }
    return bays;
}

// Coplanar sections of a layer intentionally share a material. Drawing each
// layer in one batch joins curbs at crossings and pavers across adjacent lots.
export function buildStreets(THREE, root, data, showRoads) {
    const { urban, roads } = data;
    const layers = new Map();
    function triangle(color, z, a, b, c) {
        if (!layers.has(color)) layers.set(color, []);
        layers.get(color).push(a[0], a[1], z, b[0], b[1], z, c[0], c[1], z);
    }
    function quad(color, z, a, b, c, d) {
        triangle(color, z, a, b, c);
        triangle(color, z, c, d, a);
    }
    function strip(road, color, z, offset, width, from = 0, to = road.length) {
        const count = Math.ceil((to - from) / 18);
        let a, b;
        for (let i = 0; i <= count; i++) {
            const t = (from + (to - from) * i / count) / road.length;
            const c = roadPoint(road, t, offset - width / 2);
            const d = roadPoint(road, t, offset + width / 2);
            if (i) quad(color, z, a, b, d, c);
            a = c;
            b = d;
        }
    }
    if (showRoads) for (const road of roads) {
        if (road.length < 1) continue;
        strip(road, urban ? '#797873' : '#816a4e', 0.06, 0, urban ? 57 : 31);
        strip(road, urban ? '#bcb6a8' : '#cbb18a', 0.11, 0, urban ? 53 : 26);
        if (!urban) continue;
        strip(road, '#40464b', 0.16, 0, 35);
        // Break the lane paint at intersections. Keep the asphalt continuous.
        const others = roads.filter(r => r !== road);
        const clear = (d, offset) => {
            const [x, y] = roadPoint(road, d / road.length, offset);
            return roadDistance(others, x, y, 19) >= 19;
        };
        for (const side of [-15.5, 15.5]) {
            for (let d = 0; d < road.length; d += 8) {
                if (clear(d + 4, side)) strip(road, '#e1daca', 0.21, side, 0.82, d, Math.min(road.length, d + 8));
            }
        }
        if (hasCars(data.world)) {
            for (let d = 0; d < road.length; d += 34) {
                if (clear(d + 8, 0)) strip(road, '#edc677', 0.24, 0, 1.65, d, Math.min(road.length, d + 17));
            }
        }
    }

    if (showRoads) for (const { road, d } of data.bays) {
        // Widen just one curb, keeping the parked car outside the moving lane.
        strip(road, '#bcb6a8', 0.13, -32, 16, d - 24, d + 24);
        strip(road, '#53595a', 0.17, -24, 14, d - 20, d + 20);
        for (const end of [d - 19, d + 18]) strip(road, '#ece6d5', 0.23, -24, 12, end, end + 1);
    }
    const sites = [...data.places, ...data.context];
    const byId = new Map(data.places.map(p => [p.id, p]));
    // Extend only to a suggestion's own host, never to a different district.
    // These are pedestrian links below the road surface and above the terrain.
    for (const p of data.context) {
        const a = byId.get(p.at);
        if (!a) continue;
        const dx = p.x - a.x, dy = p.y - a.y;
        const length = Math.hypot(dx, dy);
        const gap = Math.hypot(Math.max(0, Math.abs(dx) - p.halfW - a.halfW),
            Math.max(0, Math.abs(dy) - p.halfD - a.halfD));
        if (gap > 145 || length < 1) continue;
        const link = { a, dx, dy, length, curve: 0 };
        strip(link, urban ? '#c1b6a1' : '#b89f79', 0.035, 0, gap < 88 ? 54 : 26);
    }
    for (const p of sites) {
        const kind = p.style?.kind || p.kind;
        const park = kind === 'park' || kind === 'garden';
        const margin = p.style ? 40 : 27;
        const w = p.halfW + margin, h = p.halfD + margin;
        function pad(inset, z, color) {
            const corners = [];
            const radius = 14 - inset;
            for (let i = 0; i < 4; i++) {
                const x = p.x + (i === 0 || i === 3 ? 1 : -1) * (w - 14);
                const y = p.y + (i < 2 ? 1 : -1) * (h - 14);
                for (let j = 0; j <= 5; j++) {
                    const a = (i + j / 5) * Math.PI / 2;
                    corners.push([x + radius * Math.cos(a), y + radius * Math.sin(a)]);
                }
            }
            corners.forEach((v, i) => triangle(color, z, [p.x, p.y], v, corners[(i + 1) % corners.length]));
        }
        pad(0, 0.31, '#817867');
        pad(2, 0.37, '#ded1b6');
        pad(5, 0.42, urban ? '#b8af9e' : '#b89f79');
        if (park) pad(8, 0.55, '#75905c');
        if (!urban || park) continue;
        // Narrow expansion joints, inset from the rounded corners.
        for (let x = 0; x < w - 14; x += 16) {
            for (const u of x ? [p.x - x, p.x + x] : [p.x]) {
                const v = p.y - h + 6, end = p.y + h - 6;
                quad('#968e81', 0.48, [u, v], [u + 0.55, v], [u + 0.55, end], [u, end]);
            }
        }
        for (let y = -h + 18; y < h - 14; y += 16) {
            const v = p.y + y, u = p.x - w + 6, end = p.x + w - 6;
            quad('#968e81', 0.48, [u, v], [end, v], [end, v + 0.55], [u, v + 0.55]);
        }
    }
    for (const [color, positions] of layers) {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geometry.computeVertexNormals();
        const material = new THREE.MeshStandardMaterial({ color, side: THREE.DoubleSide, roughness: 0.93 });
        const mesh = new THREE.Mesh(geometry, material);
        mesh.receiveShadow = true;
        root.add(mesh);
    }
}
