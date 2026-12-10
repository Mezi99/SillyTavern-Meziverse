/**
 * The draw's size, asked politely: image models accept only certain
 * resolutions (Chroma, for one, rejects 768x1280 outright), so the draw
 * snaps its portrait canvas to the nearest entry the CURRENT model
 * actually makes. The metadata decides - NanoGPT publishes each model's
 * supported resolutions and the docs are explicit: never hardcode a
 * capability table.
 *
 * `snapResolution` and `matchModel` are pure; `drawSize` is the one with
 * a fetch in it (cached, and failure simply keeps the size we have).
 */
const NANO_MODELS_URL = 'https://api.nano-gpt.com/api/v1/image-models?detailed=true';
const LISTING_TTL = 10 * 60 * 1000;

let listings = { at: 0, entries: null };

/**
 * The entry of this model's resolutions nearest the target canvas. The
 * poster is 3:5, so aspect decides first; a TALLER entry wins ties,
 * because the cover crop then trims the bottom - never the top. A set
 * with no pixel entries changes nothing (the bridge can only ask in
 * pixels - it derives "WIDTHxHEIGHT" from the very size we hand it).
 *
 * @param {Array<string>|null} entries e.g. ['1024x1024', '576x1024']
 * @param {{width?:number, height?:number}} [target]
 * @returns {{width:number, height:number}}
 */
export function snapResolution(entries, { width, height } = {}) {
    const target = {
        width: Math.max(1, Number(width) || 768),
        height: Math.max(1, Number(height) || 1280),
    };
    const pixels = [];
    for (const entry of Array.isArray(entries) ? entries : []) {
        const match = /^(\d{2,5})\s*[x*×]\s*(\d{2,5})$/i.exec(String(entry ?? '').trim());
        if (match) pixels.push({ width: Number(match[1]), height: Number(match[2]) });
    }
    if (!pixels.length) return target;

    const ratio = target.width / target.height;
    pixels.sort((a, b) => {
        const da = Math.abs(a.width / a.height - ratio);
        const db = Math.abs(b.width / b.height - ratio);
        if (Math.abs(da - db) > 1e-9) return da - db;
        // Same aspect: the taller-looking half first (cover trims bottom),
        // then the bigger canvas for detail.
        const ta = a.width / a.height <= ratio ? 0 : 1;
        const tb = b.width / b.height <= ratio ? 0 : 1;
        if (ta !== tb) return ta - tb;
        return (b.width * b.height) - (a.width * a.height);
    });
    return { width: pixels[0].width, height: pixels[0].height };
}

/**
 * The models that refuse a negative prompt outright - a request quirk,
 * not a preference: Chroma 400s on ANY negative content ("Chroma no
 * longer supports seed, negative prompt, LoRA, scheduler, strength,
 * input images, or resolutions that require upscaling"), so its draws
 * must go without one. SillyTavern's generator merges the global
 * negative into every request, so the caller blanks it around the call.
 * This little table grows when the per-model tuning round arrives.
 *
 * @param {string} model the image settings' model value
 * @returns {boolean}
 */
export function modelBansNegatives(model) {
    return String(model ?? '').toLowerCase().includes('chroma');
}

/**
 * The listing entry for one model - exact id first, then loose names.
 *
 * @param {Array<{id?:string, name?:string}>|null} entries
 * @param {string} model the image settings' model value
 * @returns {object|null}
 */
export function matchModel(entries, model) {
    const name = String(model ?? '').trim().toLowerCase();
    if (!name || !Array.isArray(entries)) return null;
    return entries.find(entry => String(entry?.id ?? '').toLowerCase() === name)
        || entries.find(entry => {
            const id = String(entry?.id ?? '').toLowerCase();
            return id && (id.includes(name) || name.includes(id));
        })
        || entries.find(entry => String(entry?.name ?? '').toLowerCase().includes(name))
        || null;
}

/**
 * The size the draw should ask for - the target canvas snapped to the
 * current model's resolutions. Every failure keeps the target: a missing
 * listing, an unknown model or a symbolic-only set means "ask as before".
 *
 * @param {{width?:number, height?:number}} [target]
 * @returns {Promise<{width:number, height:number}>}
 */
export async function drawSize(target = {}) {
    const wanted = {
        width: Math.max(1, Number(target.width) || 768),
        height: Math.max(1, Number(target.height) || 1280),
    };
    try {
        const settings = window.SillyTavern?.getContext?.()?.extensionSettings;
        const source = String(settings?.sd?.source ?? '').toLowerCase();
        if (source !== 'nanogpt') return wanted;

        if (!listings.entries || Date.now() - listings.at > LISTING_TTL) {
            const response = await fetch(NANO_MODELS_URL);
            if (!response.ok) return wanted;
            const data = await response.json();
            listings = { at: Date.now(), entries: Array.isArray(data?.data) ? data.data : [] };
        }

        const entry = matchModel(listings.entries, settings?.sd?.model);
        const sizes = entry?.supported_parameters?.resolutions ?? entry?.resolutions ?? null;
        return snapResolution(sizes, wanted);
    } catch {
        return wanted;
    }
}
