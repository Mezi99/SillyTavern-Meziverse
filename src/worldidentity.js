/**
 * Project the saved World3D record onto the active narrated atlas. Numeric
 * node IDs are local to one build. The bindings below belong to this chat
 * and keep the original suggestion reversible across swipes and branches.
 */
import { foldSegment, splitAspect, splitMapChain } from './mapdata.js';
import { cleanPlace, resolveWorldSpec } from './worldspec.js';

function address(chain) {
    return JSON.stringify(chain.map(part => foldSegment(splitAspect(part).core)));
}

export function reconcileWorld(record, snapshot) {
    if (!record || !snapshot) return record;
    // Never discard an unbound older record while a chat is still loading.
    if (!record.identity && !snapshot.places.length) return record;
    const previous = record.identity || {};
    const byId = new Map(snapshot.places.map(p => [p.id, p]));
    const byKey = new Map(snapshot.places.map(p => [p.key, p]));
    const arrivals = new Map();
    for (const place of snapshot.places) {
        if (!snapshot.narratedKeys.has(place.key)) continue;
        const path = address(place.chain);
        // Ambiguous paths must not consume a suggestion.
        arrivals.set(path, arrivals.has(path) ? null : place);
    }

    const current = resolveWorldSpec(record);
    const styles = new Map(Object.entries(previous.styles || {}));
    for (const [id, style] of Object.entries(current.places)) {
        const key = previous.keys?.[id] || byId.get(id)?.key;
        if (key) styles.set(key, style);
    }
    const keys = {};
    const places = {};
    for (const [key, style] of styles) {
        const site = byKey.get(key);
        if (!site) continue;
        keys[site.id] = key;
        places[site.id] = style;
        styles.delete(key);
    }

    const context = {};
    const anchors = {};
    const dormant = {};
    const promoted = {};
    const expanded = new Set(Array.isArray(record.expandedKeys) ? record.expandedKeys : []);
    const all = { ...previous.dormant, ...current.context };
    const order = new Intl.Collator('en', { numeric: true });
    let count = 0;
    for (const id of Object.keys(all).sort(order.compare)) {
        const item = all[id];
        if (!item || !/^[a-zA-Z0-9_-]{1,16}$/.test(id)) continue;
        const oldId = item.at === 'now' ? snapshot.now?.placeId : item.at;
        const anchorKey = previous.anchors?.[id] || byId.get(oldId)?.key;
        const anchor = byKey.get(anchorKey);
        if (anchorKey) anchors[id] = anchorKey;
        const bound = { ...item, at: anchor?.id || '' };
        // Older suggestions had only a name and a nearby anchor. Only an
        // exact sibling can match that draft, never a global leaf-name hit.
        const chain = item.location ? splitMapChain(item.location)
            : anchor ? [...anchor.chain.slice(0, -1), item.name] : [];
        const site = arrivals.get(address(chain));
        if (site && site.key !== anchorKey) {
            dormant[id] = bound;
            if (!promoted[site.id]) {
                promoted[site.id] = id;
                keys[site.id] = site.key;
                places[site.id] ??= cleanPlace({ ...item, note: item.description });
            }
        } else if (!anchor || (expanded.has(anchorKey) && !snapshot.firstStops.has(anchorKey))) {
            // The generating stop disappeared or became a pass-through.
            dormant[id] = bound;
        } else if (count >= 140) {
            // Restoring an old branch can exceed the active renderer budget.
            dormant[id] = bound;
        } else {
            context[id] = bound;
            count++;
        }
    }

    const identity = { keys, anchors, dormant, promoted, styles: Object.fromEntries(styles) };
    const positions = rememberSites(previous.positions, snapshot.places, promoted);
    if (positions) identity.positions = positions;
    const next = { ...record, places, context, identity };
    return JSON.stringify(next) === JSON.stringify(record) ? record : next;
}

/** Resolve chained relative positions regardless of atlas order. A cycle or
 * missing parent keeps the atlas position instead of moving a different lot. */
export function promotedAnchors(positions, identity, offset) {
    if (!identity?.promoted || !identity.dormant) return positions;
    const out = new Map(positions);
    const visiting = new Set();
    const done = new Set();
    function locate(id) {
        if (done.has(id)) return out.get(id);
        if (visiting.has(id)) return null;
        const item = identity.dormant[identity.promoted[id]];
        if (!item) return out.get(id);
        visiting.add(id);
        const parent = locate(item.at);
        visiting.delete(id);
        if (!parent) return null;
        out.set(id, offset(parent, item));
        done.add(id);
        return out.get(id);
    }
    for (const id of Object.keys(identity.promoted)) locate(id);
    return out;
}

// Bind only the World3D projection. A growing plate may rotate around a
// sibling on the atlas, but an established neighbourhood stays in place.
// Promoted sites follow their original parent via promotedAnchors instead.
function rememberSites(saved, places, promoted) {
    const positions = new Map(Object.entries(saved || {}).filter(([, p]) =>
        Number.isFinite(p?.x) && Number.isFinite(p?.y)));
    const sites = places.filter(p => !promoted[p.id] && p.key &&
        Number.isFinite(p.anchor?.x) && Number.isFinite(p.anchor?.y));
    const fixed = sites.filter(p => positions.has(p.key));
    const occupied = fixed.map(p => positions.get(p.key));
    for (const site of sites) {
        if (positions.has(site.key)) continue;
        // Transfer the atlas displacement of the nearest established sibling
        // in the most specific common territory. New roots keep atlas spacing.
        const parts = site.key.split('/');
        let best = 0, distance = Infinity, dx = 0, dy = 0;
        for (const other of fixed) {
            const path = other.key.split('/');
            let depth = 0;
            while (depth < parts.length - 1 && parts[depth] === path[depth]) depth++;
            if (!depth || depth < best) continue;
            const d = Math.hypot(site.anchor.x - other.anchor.x, site.anchor.y - other.anchor.y);
            if (depth === best && d >= distance) continue;
            best = depth;
            distance = d;
            const ref = positions.get(other.key);
            dx = ref.x - other.anchor.x;
            dy = ref.y - other.anchor.y;
        }
        const x = site.anchor.x + dx, y = site.anchor.y + dy;
        let point = { x, y };
        // Preserve the initial atlas on migration. Resolve conflicts introduced
        // by translating new sites into a previously established district.
        if (fixed.length) {
            for (let i = 1; i <= 96 && occupied.some(p => Math.hypot(point.x - p.x, point.y - p.y) < 160); i++) {
                const r = 95 * Math.sqrt(i);
                point = { x: x + r * Math.cos(i * 2.4), y: y + r * Math.sin(i * 2.4) };
            }
        }
        positions.set(site.key, point);
        occupied.push(point);
    }
    return positions.size ? Object.fromEntries(positions) : null;
}
