/**
 * Where the story's vehicles (mobile nodes) sit on the world stage and which
 * glyph they wear - the same trajectory/berth rule the 2D chart uses, as pure
 * data for the Diorama stage. No DOM, no state.
 */

import { travelMode } from './mapdata.js';

/**
 * @param {object} layout layoutAtlas output (world layout)
 * @param {object} atlas buildAtlas output
 * @param {object|null} derived deriveLegs output
 * @returns {Array<{id:string,key:string,name:string,x:number,y:number,glyph:string,children:number,spotName:string,now:boolean}>}
 */
export function vehicleMarkers(layout, atlas, derived = null) {
    const nodes = atlas?.nodes || {};
    const items = layout?.items || {};
    const legs = derived?.legs || [];
    const nowId = derived?.nowId || '';

    let nowAboard = nowId ? nodes[nowId] : null;
    while (nowAboard && nowAboard.kind !== 'mobile') {
        nowAboard = nowAboard.parentId ? nodes[nowAboard.parentId] : null;
    }

    /* Settle each vehicle's crossed positions once (same rule as renderChart):
       a place's own pin or hub wins outright; otherwise place the point inside
       that level's blob and outside its deeper children. */
    const wayPoints = new Map();
    for (const node of Object.values(nodes)) {
        if (node.kind !== 'mobile') continue;
        const seq = [];
        for (const stop of node.trajectory || []) {
            if (stop.positionId && seq[seq.length - 1] !== stop.positionId) seq.push(stop.positionId);
        }
        seq.forEach((id, i) => {
            if (wayPoints.has(id)) return;
            const home = items[`hub:${id}`] || items[id];
            if (!home) return;
            if (home.pin) {
                wayPoints.set(id, { ax: home.ax, ay: home.ay });
                return;
            }
            const item = home;
            const prevItem = i > 0 ? items[seq[i - 1]] : null;
            const nextItem = i < seq.length - 1 ? items[seq[i + 1]] : null;
            let dx = 1;
            let dy = 0;
            if (nextItem && prevItem) { dx = nextItem.ax - prevItem.ax; dy = nextItem.ay - prevItem.ay; }
            else if (nextItem) { dx = nextItem.ax - item.ax; dy = nextItem.ay - item.ay; }
            else if (prevItem) { dx = item.ax - prevItem.ax; dy = item.ay - prevItem.ay; }
            const len = Math.hypot(dx, dy) || 1;
            dx /= len;
            dy /= len;
            let p = null;
            for (let t = (item.r || 0) * 0.72; t >= 0; t -= 6) {
                const x = item.ax + dx * t;
                const y = item.ay + dy * t;
                if ((item.kids || []).every(kid => Math.hypot(x - kid.ax, y - kid.ay) > (kid.r || 0) + 8)) {
                    p = { ax: x, ay: y };
                    break;
                }
            }
            wayPoints.set(id, p || { ax: item.ax + dx * (item.r || 0) * 0.5, ay: item.ay + dy * (item.r || 0) * 0.5 });
        });
    }

    const out = [];
    const ordered = Object.values(nodes).filter(node => node.kind === 'mobile');
    for (const node of ordered) {
        const stops = node.trajectory || [];
        const lastStop = stops[stops.length - 1];
        const endLeg = legs.slice().reverse().find(leg => leg.vehicle === node.id);
        const endId = endLeg ? endLeg.dir?.[1] : (lastStop ? lastStop.positionId : null);
        const head = endId ? (wayPoints.get(endId) || items[endId] || null) : null;
        if (!head) continue;
        const aboard = !!(lastStop && lastStop.moving && endId === lastStop.positionId);
        const x = head.ax + (aboard ? 0 : 22);
        const y = head.ay + (aboard ? 0 : -22);
        const mode = travelMode(node.medium);
        const children = (node.children || [])
            .map(id => nodes[id])
            .filter(kid => kid && kid.kind !== 'mobile' && kid.kind !== 'transient').length;
        out.push({
            id: node.id,
            key: node.key || node.id,
            name: node.name || '',
            x,
            y,
            glyph: `m-${mode.glyph}`,
            children,
            spotName: nodes[endId]?.name || '',
            now: !!nowAboard && nowAboard.id === node.id,
        });
    }
    return out;
}
