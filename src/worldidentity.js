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
    const manual = new Set(Array.isArray(record.manualKeys) ? record.manualKeys : []);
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
        } else if (!anchor || (expanded.has(anchorKey) && !snapshot.firstStops.has(anchorKey)
            && !(manual.has(anchorKey) && snapshot.narratedKeys.has(anchorKey)))) {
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
