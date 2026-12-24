/**
 * Pure Diorama framing helpers: the story's occupied bounds (never the tweaked
 * territory blobs), its extent, and the land radii used for Diorama's terrain
 * bake. No DOM, no state.
 */

/** Regions with water above this keep their own radius (open sea/island look). */
export const DIO_WATER_EXPAND_LIMIT = 0.5;

/**
 * The bounds of the story's occupied places: site/lot plates, wings, pins,
 * hubs and attachments (not the pure region/city/plot containers). Falls back
 * to the layout's full bounds when nothing occupied is present.
 *
 * @param {object} layout layoutAtlas output
 * @returns {{x0:number,x1:number,y0:number,y1:number}}
 */
export function storyBounds(layout) {
    const items = (layout && layout.order) || [];
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const item of items) {
        if (!item) continue;
        if (!(item.pin || item.hub || item.lot || item.wing || item.attach)) continue;
        const ax = Number(item.ax);
        const ay = Number(item.ay);
        if (!Number.isFinite(ax) || !Number.isFinite(ay)) continue;
        const r = Math.max(Number.isFinite(item.r) ? Number(item.r) : 0, 17) + 24;
        x0 = Math.min(x0, ax - r);
        y0 = Math.min(y0, ay - r);
        x1 = Math.max(x1, ax + r);
        y1 = Math.max(y1, ay + r);
    }
    if (!Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(x1) || !Number.isFinite(y1)) {
        const bounds = layout && layout.bounds;
        if (bounds && [bounds.x0, bounds.x1, bounds.y0, bounds.y1].every(Number.isFinite)) {
            return { x0: bounds.x0, x1: bounds.x1, y0: bounds.y0, y1: bounds.y1 };
        }
        return { x0: 0, y0: 0, x1: 1, y1: 1 };
    }
    return { x0, x1, y0, y1 };
}

/** The larger side of a bounds box in world units (at least 1). */
export function dioramaExtent(bounds) {
    if (!bounds) return 1;
    const w = Number(bounds.x1) - Number(bounds.x0);
    const h = Number(bounds.y1) - Number(bounds.y0);
    const e = Math.max(Number.isFinite(w) ? w : 0, Number.isFinite(h) ? h : 0);
    return e > 0 ? e : 1;
}

/**
 * One region's Diorama bake radius: land-heavy regions (water <= threshold)
 * grow to reach the horizon haze; water-heavy regions keep their own radius
 * so the story sits on an island in open sea. Threshold is a tunable default.
 */
export function dioramaRegionRadius(radius, water, extent, threshold = DIO_WATER_EXPAND_LIMIT) {
    const r = Number.isFinite(radius) ? radius : 0;
    const w = Number.isFinite(water) ? water : 0;
    const e = Number.isFinite(extent) && extent > 0 ? extent : 0;
    if (w > threshold) return r;
    return Math.max(r, 3 * e);
}

/** Whether a Diorama layout is a single master location (land may expand to the horizon). */
export function dioramaExpands(roots) {
    return (roots || []).length <= 1;
}

/** Per-root bake radii for the Diorama, reading water from the terrain record.
 *  Only a single master location expands; multiple continents keep their own
 *  radii so they stay separate landmasses like Node/Floorplan. */
export function dioramaRegionRadii(roots, record, extent, threshold = DIO_WATER_EXPAND_LIMIT) {
    const list = roots || [];
    const expand = dioramaExpands(list);
    return list.map(root => {
        const fold = root && root.n ? root.n.fold : '';
        const water = Number(record?.regions?.[fold]?.water);
        const own = Number.isFinite(root?.r) ? root.r : 0;
        return {
            radius: expand ? dioramaRegionRadius(own, water, extent, threshold) : own,
            water: Number.isFinite(water) ? water : 0,
        };
    });
}
