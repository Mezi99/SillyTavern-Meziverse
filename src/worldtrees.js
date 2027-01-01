// Three original miniature tree silhouettes. Each species shares one bark
// mesh and one leaf mesh. Instance colours leave the branches untinted.
function treeModel(THREE, shape) {
    const bark = { xyz: [], indices: [], tones: [] };
    const leaves = { xyz: [], indices: [], tones: [] };

    // Stack offset rings about a local axis. Vary their radius in the same
    // direction up the crown, so the profile has distinct leafy ridges.
    function rings(part, sides, rows, phase, roughness) {
        const first = part.tones.length;
        rows.forEach(([x, y, z, radius, value], row) => {
            for (let i = 0; i < sides; i++) {
                const a = i * Math.PI * 2 / sides;
                const wave = Math.sin(3 * a + phase) + 0.6 * Math.cos(5 * a - phase + row * 0.6);
                const r = radius * (1 + roughness * wave);
                part.xyz.push(x + Math.cos(a) * r, y + Math.sin(a) * r,
                    z + radius * roughness * Math.sin(4 * a + phase));
                part.tones.push(value * (1 + wave * 0.06));
                if (!row) continue;
                const u = first + (row - 1) * sides + i;
                const v = i === sides - 1 ? u - i : u + 1;
                part.indices.push(u, v, v + sides, u, v + sides, u + sides);
            }
        });
    }

    const pine = shape === 'pine', narrow = shape === 'poplar';
    rings(bark, 6, [[0, 0, -0.5, 1.8, 0.58], [0, 0, 3, 1.27, 0.83],
        [0.35, 0, 10, 1, 1], [0, 0, pine ? 29 : 22, 0.32, 0.65]], 0, 0.07);
    if (pine) {
        for (let i = 0; i < 4; i++) {
            const z = 6 + i * 6.7, r = 11 - i * 1.75;
            rings(leaves, 10, [[0, 0, z, 0.1, 0.32], [0, 0, z + 1, r, 0.64 + i * 0.1],
                [0, 0, z + 6, r * 0.54, 1], [0, 0, z + 14, 0.02, 1.32]], i * 2, 0.17);
        }
    } else {
        const count = narrow ? 4 : 5;
        for (let i = 0; i <= count; i++) {
            const a = i * 2.4;
            const top = i === count;
            const d = top ? 0.5 : narrow ? 3.2 : 7 + Math.sin(a);
            const x = d * Math.cos(a), y = d * Math.sin(a);
            const z = top ? (narrow ? 32 : 27) : 18 + i * (narrow ? 3 : 1.2);
            const r = narrow ? 5 : 8 + Math.cos(a);
            const h = narrow ? 11 : 8.5;
            if (!top) rings(bark, 5, [[0.15, 0, 7 + i, 0.85, 0.95],
                [x * 0.68, y * 0.68, z - h * 0.68, 0.64, 0.8], [x, y, z, 0.2, 0.6]], a, 0.05);
            const lift = top ? 1.18 : 0.84 + i * 0.06;
            rings(leaves, 8, [[x, y, z - h, 0.05, 0.34],
                [x, y, z - h * 0.57, r * 0.82, 0.55 * lift],
                [x, y, z + h * 0.05, r, 0.85 * lift],
                [x * 0.92, y * 0.92, z + h * 0.69, r * 0.75, 1.12 * lift],
                [x * 0.82, y * 0.82, z + h, 0.05, 1.4 * lift]], a + 0.8, 0.14);
        }
    }
    function geometry(part) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(part.xyz, 3));
        geo.setAttribute('color', new THREE.Float32BufferAttribute(part.tones.flatMap(t => [t, t, t]), 3));
        geo.setIndex(part.indices);
        geo.computeVertexNormals();
        return geo;
    }
    return [geometry(bark), geometry(leaves)];
}

export function plantTrees(THREE, root, spots, data, random) {
    const { pattern } = data.world.terrain;
    const groups = { pine: [], poplar: [], broadleaf: [] };
    // Give the first planting at each site priority. A spatial bucket
    // limits overlap checks to neighbouring crowns, even on large maps.
    const cells = new Map();
    for (const spot of spots) {
        const [x, y] = spot;
        const species = random('treekind', x, y);
        const pine = species < (data.urban ? 0.12 : 0.54);
        const shape = pine ? 'pine' : random('column', x, y) < 0.28 ? 'poplar' : 'broadleaf';
        const radius = (shape === 'pine' ? 9 : shape === 'poplar' ? 6 : 12) * spot[2];
        const cx = Math.floor(x / 48), cy = Math.floor(y / 48);
        let occupied = false;
        for (let u = cx - 1; u <= cx + 1 && !occupied; u++) {
            for (let v = cy - 1; v <= cy + 1 && !occupied; v++) {
                occupied = cells.get(u + ':' + v)?.some(p => Math.hypot(p.x - x, p.y - y) < radius + p.radius);
            }
        }
        if (occupied) continue;
        const key = cx + ':' + cy;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push({ x, y, radius });
        groups[shape].push(spot);
    }
    const dummy = new THREE.Object3D();
    for (const [shape, group] of Object.entries(groups)) {
        if (!group.length) continue;
        const [trunks, crowns] = treeModel(THREE, shape).map((geo, i) => {
            const mat = new THREE.MeshStandardMaterial({
                color: i ? '#ffffff' : '#674736', vertexColors: true, roughness: 0.95,
            });
            const mesh = new THREE.InstancedMesh(geo, mat, group.length);
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            root.add(mesh);
            return mesh;
        });
        const palette = pattern === 'snowy' ? ['#cedcdb', '#acc6c2']
            : pattern === 'alien' ? [data.world.palette.accent]
                : pattern === 'sandy' ? ['#929257', '#827841']
                    : shape === 'pine' ? ['#36624e', '#426e54']
                        : ['#537442', '#688847', '#818547', '#527b54', '#74954f', '#9e803e'];
        group.forEach(([x, y, s], i) => {
            dummy.position.set(x, y, data.zAt(x, y));
            dummy.rotation.z = random('tree-turn', x, y) * Math.PI * 2;
            dummy.scale.set(s * 0.88, s * 0.88, s * (0.86 + random('tree-height', x, y) * 0.2));
            dummy.updateMatrix();
            trunks.setMatrixAt(i, dummy.matrix);
            crowns.setMatrixAt(i, dummy.matrix);
            const color = palette[Math.floor(random('leaf', x, y) * palette.length)];
            crowns.setColorAt(i, new THREE.Color(color));
        });
    }
}
