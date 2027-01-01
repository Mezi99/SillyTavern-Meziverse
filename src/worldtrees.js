// Adapted from the frozen streetscape and finishes lab. One canopy atlas
// per scene, with opaque cutouts so overlapping sprays need no depth sorting.
function canopy(T) {
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 512;
    const g = canvas.getContext('2d');
    let seed = 719;
    const random = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296;
    g.lineCap = 'round';
    g.strokeStyle = '#514037';
    function branch(x, y, angle, length, depth) {
        const u = x + length * Math.sin(angle), v = y - length * Math.cos(angle);
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(u, v);
        g.lineWidth = depth * 1.3 + 1;
        g.stroke();
        if (depth) {
            for (const dir of [-1, 0, 1]) {
                branch(u, v, angle + dir * (.48 + random() * .52), length * (.54 + random() * .26), depth - 1);
            }
        } else {
            for (let i = 0; i < 13; i++) {
                const radius = random() * 37, a = random() * Math.PI * 2;
                const value = Math.floor(130 + random() * 125);
                g.fillStyle = 'rgb(' + value + ',' + value + ',' + value + ')';
                g.beginPath();
                g.ellipse(u + Math.cos(a) * radius, v + Math.sin(a) * radius, 4 + random() * 4, 8 + random() * 9, a, 0, Math.PI * 2);
                g.fill();
            }
        }
    }
    for (let i = 0; i < 7; i++) branch(256, 310, (i - 3) * .68, 71, 3);
    // Keep transparent texels neutral when mipmaps blend the edges at city zoom.
    const pixels = g.getImageData(0, 0, 512, 512);
    for (let i = 0; i < pixels.data.length; i += 4) {
        if (!pixels.data[i + 3]) pixels.data.fill(164, i, i + 3);
    }
    const texture = new T.DataTexture(pixels.data, 512, 512);
    texture.flipY = true;
    texture.generateMipmaps = true;
    texture.magFilter = T.LinearFilter;
    texture.minFilter = T.LinearMipmapLinearFilter;
    texture.needsUpdate = true;
    return texture;
}

function branch(T, points, radius) {
    const curve = new T.CatmullRomCurve3(points.map(p => new T.Vector3(...p)));
    const tube = new T.TubeGeometry(curve, 6, radius, 6);
    const pos = tube.attributes.position, pt = new T.Vector3();
    for (let i = 0; i < pos.count; i++) {
        const t = Math.floor(i / 7) / 6;
        pt.fromBufferAttribute(pos, i).lerp(curve.getPointAt(t), t * .85);
        pos.setXYZ(i, pt.x, pt.y, pt.z);
    }
    tube.computeVertexNormals();
    return tube;
}

// Bake the lab's Y-up branches and leaf cards into Z-up batches. Keeping
// the trunk and first layer first lets overview zoom skip the finer detail.
function treeModel(T, shape) {
    const pine = shape === 'pine', narrow = shape === 'poplar';
    const width = pine ? 0.79 : narrow ? 0.56 : 1;
    const height = pine || narrow ? 1.18 : 1;
    const trunk = branch(T, [[0,0,0],[.09,1.5,.04],[0,2.7,0],[-.26,4,.2],[0,6,0]], .24);
    const limb = branch(T, [[0,0,0],[.48,.41,.09],[1.24,1.17,-.18],[1.75,2,0]], .115);
    const card = new T.PlaneGeometry();
    const litter = new T.CircleGeometry(.5, 6);
    let state = 391;
    const rng = () => (state = Math.imul(state, 1664525) + 1013904223 >>> 0) / 4294967296;
    function batch(build) {
        const xyz = [], uv = [], colors = [], indices = [];
        const point = new T.Vector3();
        function add(source, x, y, z, yaw, pitch, sx, sy, sz, tone) {
            const start = xyz.length / 3;
            const attrs = source.attributes;
            const rotation = new T.Euler(pitch, yaw, 0, 'YXZ');
            for (let i = 0; i < attrs.position.count; i++) {
                point.fromBufferAttribute(attrs.position, i);
                point.set(point.x * sx, point.y * sy, point.z * sz).applyEuler(rotation);
                xyz.push((point.x + x) * 5, -(point.z + z) * 5, (point.y + y) * 5);
                uv.push(attrs.uv.getX(i), attrs.uv.getY(i));
                colors.push(tone, tone, tone);
            }
            for (const index of source.index.array) indices.push(index + start);
        }
        build(add);
        const geo = new T.BufferGeometry();
        geo.setAttribute('position', new T.Float32BufferAttribute(xyz, 3));
        geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
        geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
        geo.setIndex(indices);
        geo.computeVertexNormals();
        return geo;
    }
    const tips = Array.from({ length: 8 }, (_, i) => ({
        a: i * 2.4, r: width * (1.15 - i * (pine ? .14 : .064)),
        base: (1.68 + i * .34) * height,
    }));
    const bark = batch(add => {
        add(trunk, 0, 0, 0, 0, 0, 1, height, 1, 1);
        for (const { a, r, base } of tips) {
            add(limb, 0, base, 0, a, 0, r, height, r, .94);
        }
    });
    const leaves = batch(add => {
        for (let k = 0; k < 4; k++) {
            tips.forEach(({ a, r, base }, i) => {
                const size = k ? 2.3 + rng() : 3.65;
                const span = size * width * (pine ? 1.2 - i * .09 : 1);
                const x = 1.75 * r * Math.cos(a) + (rng() - .5) * width;
                const z = -1.75 * r * Math.sin(a) + (rng() - .5) * width;
                // Cross steep and nearly horizontal sprays at each branch tip.
                add(card, x, base + (1.81 + rng() * .75) * height, z,
                    a + k * 1.54, -[.82, .31, 1.33, .55][k], span, size, 1,
                    .72 + i * .12 + rng() * .58);
            });
        }
    });
    const fallen = batch(add => {
        for (let i = 0; i < 18; i++) {
            add(litter, (rng() - .5) * 5, .04, (rng() - .5) * 2,
                rng() * 6, -Math.PI / 2, .15 + rng() * .15, .12, 1, .7 + rng());
        }
    });
    return { bark, leaves, fallen, trunkCount: trunk.index.count };
}

export function treeSeason(date) {
    const month = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i.exec(date);
    const number = month ? 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(month[1].toLowerCase()) / 3 + 1
        : Number(/\b\d{4}-(\d{2})-\d{2}\b/.exec(date)?.[1]);
    if (number >= 9 && number <= 11 || /\b(autumn|fall)\b/i.test(date)) return 'autumn';
    if (number === 12 || number <= 2 || /\bwinter\b/i.test(date)) return 'winter';
    if (number >= 3 && number <= 5 || /\bspring\b/i.test(date)) return 'spring';
    return 'summer';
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
    if (!cells.size) return () => {};
    const dummy = new THREE.Object3D();
    const season = treeSeason(data.date || data.world.era);
    const autumn = season === 'autumn' && !['snowy', 'alien', 'sandy'].includes(pattern);
    const foliage = new THREE.MeshLambertMaterial({
        map: canopy(THREE), side: THREE.DoubleSide, vertexColors: true, alphaTest: .4, alphaToCoverage: true,
        emissive: 0x251004, emissiveIntensity: .25,
    });
    const bark = new THREE.MeshStandardMaterial({ color: '#60412b', vertexColors: true });
    const detail = [];
    for (const [shape, group] of Object.entries(groups)) {
        if (!group.length) continue;
        const model = treeModel(THREE, shape);
        function batch(geo, mat, name) {
            const mesh = new THREE.InstancedMesh(geo, mat, group.length);
            mesh.name = name;
            mesh.castShadow = name !== 'fallen';
            mesh.receiveShadow = true;
            root.add(mesh);
            return mesh;
        }
        const trunks = batch(model.bark, bark, 'trunk');
        const crowns = batch(model.leaves, foliage, 'crown');
        const litter = autumn && shape !== 'pine' ? batch(model.fallen,
            new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), 'fallen') : null;
        detail.push({ model, litter });
        const palette = pattern === 'snowy' ? ['#cedcdb', '#acc6c2']
            : pattern === 'alien' ? [data.world.palette.accent]
                : pattern === 'sandy' ? ['#929257', '#827841']
                    : shape === 'pine' ? ['#36624e', '#426e54']
                        : autumn ? ['#b96236', '#ce913d', '#938244', '#a45333', '#758443', '#ad7638']
                            : season === 'spring' ? ['#99bd54', '#79ab60', '#b6c66a']
                                : season === 'winter' ? ['#77704c', '#786048', '#606642']
                                    : ['#537442', '#688847', '#818547', '#527b54', '#74954f'];
        group.forEach(([x, y, s, padHeight = 0], i) => {
            dummy.position.set(x, y, data.zAt(x, y));
            dummy.rotation.z = random('tree-turn', x, y) * Math.PI * 2;
            dummy.scale.set(s * 0.88, s * 0.88, s * (0.86 + random('tree-height', x, y) * 0.2));
            dummy.updateMatrix();
            trunks.setMatrixAt(i, dummy.matrix);
            crowns.setMatrixAt(i, dummy.matrix);
            const color = palette[Math.floor(random('leaf', x, y) * palette.length)];
            const tint = new THREE.Color(color);
            crowns.setColorAt(i, tint);
            if (litter) {
                dummy.position.z += padHeight;
                dummy.updateMatrix();
                litter.setMatrixAt(i, dummy.matrix);
                litter.setColorAt(i, tint);
            }
        });
    }
    // Orthographic zoom determines projected size equally across the map.
    return pixelsPerUnit => {
        for (const { model, litter } of detail) {
            model.bark.setDrawRange(0, pixelsPerUnit < .55 ? model.trunkCount : Infinity);
            model.leaves.setDrawRange(0, pixelsPerUnit < .55 ? model.leaves.index.count / 4
                : pixelsPerUnit < 1 ? model.leaves.index.count / 2 : Infinity);
            if (litter) litter.visible = pixelsPerUnit >= 1;
        }
    };
}
