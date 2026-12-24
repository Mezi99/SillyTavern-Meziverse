/**
 * Pure calculations for the terrain bake: the world box the baked fields
 * cover, the texture resolution, the strip partitions and the height-only
 * signature. No DOM, no GL, no Math.random - same input, same output.
 */

/** Smallest power of two >= n (at least 1). */
export function nextPow2(n) {
    let p = 1;
    const target = Math.max(1, Math.ceil(Number(n) || 1));
    while (p < target) p *= 2;
    return p;
}

/**
 * The world rectangle the baked fields cover: the bounds of the region
 * discs (with the wobble margin), the land-hull discs and the pins, padded
 * 20% plus 200 world units on each side. Always finite.
 *
 * @param {{roots?:Array<{ax:number,ay:number,r:number}>,
 *          land?:Array<{ax:number,ay:number,r:number}>,
 *          pins?:Array<{ax:number,ay:number,r?:number,size?:number}>}} sources
 * @returns {{x:number,y:number,w:number,h:number}}
 */
export function bakeBox({ roots = [], land = [], pins = [] } = {}) {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    const add = (x, y, r) => {
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        const rr = Number.isFinite(r) ? Math.abs(r) : 0;
        x0 = Math.min(x0, x - rr);
        y0 = Math.min(y0, y - rr);
        x1 = Math.max(x1, x + rr);
        y1 = Math.max(y1, y + rr);
    };
    for (const root of roots || []) {
        if (!root) continue;
        // regionField's angular wobble: k <= 1 + b.w * 1 = 1.32
        add(root.ax, root.ay, (Number.isFinite(root.r) ? root.r : 0) * 1.32);
    }
    for (const disc of land || []) {
        if (!disc) continue;
        // landHull's noise-wobbled edge reaches ~1.3x its radius
        add(disc.ax, disc.ay, (Number.isFinite(disc.r) ? disc.r : 0) * 1.3);
    }
    for (const pin of pins || []) {
        if (!pin) continue;
        add(pin.ax, pin.ay, Math.max(Number.isFinite(pin.r) ? pin.r : 0, Number.isFinite(pin.size) ? pin.size : 0));
    }
    if (!Number.isFinite(x0)) return { x: -384, y: -384, w: 768, h: 768 };
    const w0 = Math.max(1, x1 - x0);
    const h0 = Math.max(1, y1 - y0);
    const padX = w0 * 0.2 + 200;
    const padY = h0 * 0.2 + 200;
    return { x: x0 - padX, y: y0 - padY, w: w0 + padX * 2, h: h0 + padY * 2 };
}

/** Texture side: a power of two, ~2 world units per texel, clamped 512..2048. */
export function bakeResolution(box) {
    const side = Math.max(1, Number(box?.w) || 1, Number(box?.h) || 1);
    return Math.min(2048, Math.max(512, nextPow2(Math.ceil(side / 2))));
}

/** Double a box around its centre (the one allowed re-bake after an edge check). */
export function growBox(box) {
    return {
        x: box.x - box.w / 2,
        y: box.y - box.h / 2,
        w: box.w * 2,
        h: box.h * 2,
    };
}

/**
 * Partition the texture rows into strips. World y runs with texture row
 * (GL bottom-up), matching the bake shader's gl_FragCoord.xy / uN.
 *
 * @param {{x:number,y:number,w:number,h:number}} box
 * @param {number} n texture side
 * @param {number} [strips]
 * @returns {Array<{index:number,row0:number,row1:number,rect:{x:number,y:number,w:number,h:number}}>}
 */
export function stripRects(box, n, strips = 16) {
    const out = [];
    const count = Math.max(1, Math.floor(strips));
    for (let k = 0; k < count; k += 1) {
        const row0 = Math.floor((k * n) / count);
        const row1 = Math.floor(((k + 1) * n) / count);
        if (row1 <= row0) continue;
        out.push({
            index: k,
            row0,
            row1,
            rect: {
                x: box.x,
                y: box.y + (box.h * row0) / n,
                w: box.w,
                h: (box.h * (row1 - row0)) / n,
            },
        });
    }
    return out;
}

/**
 * Height-only bake signature: the layout key, mode/extent, seed and each
 * region's height-relevant ratios (rugged, water). Colours and the forest
 * ratio only change the light pass, so they never force a re-bake.
 */
export function heightSignature({ key = '', mode = '', extent = 0, seed = 0, regions = [] } = {}) {
    const ratios = (regions || []).map(region => `${Number(region?.rugged ?? 0).toFixed(4)},${Number(region?.water ?? 0).toFixed(4)}`).join(';');
    return [String(key), String(mode), (Number(extent) || 0).toFixed(2), Number(seed) || 0, ratios].join('|');
}
