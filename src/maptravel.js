/** World3D trip planning is read-only. No scene, visit or promotion is
 * recorded here. ST substitutes the persona when it sends the message. */
import { DEFAULT_MAP_RETURN_TEMPLATE, DEFAULT_MAP_TRAVEL_TEMPLATE } from './prompts.js';

const outdoorKinds = new Set(['outdoor', 'plaza', 'park', 'garden', 'bridge', 'ruin']);

// Map data can originate in an LLM response. Do not let it introduce ST
// macros, extra fields or markup through a template substitution.
function plain(value) {
    return String(value ?? '').replace(/[<>{}]/g, '').replace(/\s+/g, ' ').trim();
}

function format(template, fields) {
    return template.split(/\r?\n/)
        .filter(line => fields.lot || !/^\s*Lot:\s*\{lot\}\s*$/i.test(line))
        .map(line => line.replace(/\{(from|name|near|description|location|lot|locationTag|summary)\}/g,
            (_, key) => plain(fields[key]))).join('\n').trim();
}

export function travelOffer(snapshot, record, { id, known }, template) {
    if (!snapshot || !id) return null;
    const dest = known ? snapshot.destinations.find(d => d.id === id) : record?.context?.[id];
    if (!dest?.name) return null;
    const now = snapshot.now;
    const near = known ? null : snapshot.places.find(p => p.id === dest.at);
    const legacy = !known && !dest.location;
    const from = now?.inside ? now.placeName + ' (' + now.name + ')' : now?.name || 'the current location';
    const fields = {
        from, name: dest.name, near: near?.name || '', description: known ? '' : dest.description,
        location: legacy && near ? [...near.chain.slice(0, -1), dest.name].join(' | ') : dest.location,
        lot: legacy ? dest.name : dest.lot,
        locationTag: legacy ? (outdoorKinds.has(dest.kind) ? 'Outdoor' : 'Indoor') : dest.locationTag,
        summary: record?.world?.summary || '',
    };
    const fallback = known ? DEFAULT_MAP_RETURN_TEMPLATE : DEFAULT_MAP_TRAVEL_TEMPLATE;
    const text = format(template || fallback, fields);
    const here = known && (snapshot.destinationOf[now?.nodeId] || now?.nodeId) === id;
    let reason = '';
    if (here) reason = 'You are here.';
    else if (dest.travelable === false) reason = 'Travel is unavailable for this place.';
    else if (!known && !near) reason = 'The nearby place is missing from this map.';
    else if (!text.includes('{{user}}') || /<\s*\/?\s*scene\b/i.test(text) || text.startsWith('/')) {
        reason = 'Use {{user}} and plain text in the travel template, or restore its default in Settings.';
    }
    return { ...fields, id, known, key: dest.key, text, legacy, here, reason };
}
