import {cleanPlace, resolveWorldSpec} from './worldspec.js';

// A three-site street study. Keep a district's existing assignments before
// filling vacancies. Durable keys survive an atlas rebuild that renumbers IDs.
export function streetStudy(structure, record, promotions = []) {
    const spec = resolveWorldSpec(record);
    const focus = structure.places.find(p => p.id === structure.now?.placeId);
    if (!focus) return null;
    const district = focus.chain.slice(0,-1).join(' / ');
    const saved = Array.isArray(record?.labStreets) && record.labStreets.find(s=>s?.district===district);
    const previous = Array.isArray(saved?.keys) ? saved.keys : [];
    const local = structure.places.filter(p => p.chain.slice(0,-1).join(' / ') === district);
    const candidates = local.map(p => ({
        key:p.key, name:p.name, current:p.id===focus.id, suggested:false,
        style:spec.places[p.id] || cleanPlace({wall:spec.world.materials.wall}),
        styled:!!spec.places[p.id],
    }));
    const keys = new Map(local.map(p=>[p.id,p.key]));
    for(const c of Object.values(spec.context)){
        if(!keys.has(c.at) || !c.travelable || !c.name)continue;
        candidates.push({
            key:'suggestion:'+c.id, name:c.name, suggested:true, current:false,
            style:cleanPlace({...c,note:c.description}), styled:true, dir:c.dir,
        });
    }
    const aliases = new Map((Array.isArray(promotions)?promotions:[]).map(p=>[
        'suggestion:'+p?.contextId, keys.get(structure.placeOf?.[p?.atlasId] || p?.atlasId),
    ]));
    const slots = [null,null,null];
    const remaining = new Map(candidates.map(p=>[p.key,p]));
    for(const [i,key] of previous.slice(0,3).entries()){
        const next=remaining.has(key)?key:aliases.get(key);
        if(remaining.has(next)){
            slots[i]=remaining.get(next);
            remaining.delete(next);
        }
    }
    for(const site of remaining.values()){
        let i=slots.indexOf(null);
        if(site.dir?.includes('w') && !slots[2])i=2;
        if(site.dir?.includes('e') && !slots[1])i=1;
        if(i<0 && site.current){
            i=slots.findIndex(p=>p.suggested);
            if(i<0)i=2;
        }
        if(i>=0)slots[i]=site;
    }
    return {district, slots, atmosphere:spec.world.atmosphere};
}

// Only store assignments. The authoritative appearance stays in the world spec.
export function rememberStreet(structure, record, prior, promotions) {
    const history = Array.isArray(prior?.labStreets) ? prior.labStreets : [];
    const study = streetStudy(structure, {...record,labStreets:history}, promotions);
    if (!study) return history.slice(0,32);
    const entry = {district:study.district, keys:study.slots.map(p=>p?.key || null)};
    return [entry,...history.filter(s=>s?.district!==entry.district).slice(0,31)];
}
