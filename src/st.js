/**
 * The only file that talks to SillyTavern.
 *
 * Everything else imports from here, so when SillyTavern changes an internal,
 * there is one place to fix. Nothing in here reads or writes chat data on its
 * own: it hands the context over and lets the caller decide.
 */

import { normalizeStore, setStamp, toCssBgUrl } from './backgrounds.js';
import { modelBansNegatives } from './imagesize.js';

/* SillyTavern's Backgrounds module, loaded softly: the node suite runs this
   file outside the app, where the path resolves to nothing - which is fine,
   because nothing there asks for the default. */
let stBackgrounds = null;
import('../../../../backgrounds.js').then(module => {
    stBackgrounds = module;
}).catch(() => {});

/* SillyTavern's regex engine, loaded softly the same way. It carries the
   user's own prompt regexes - the scripts presets ship to clean their
   scaffolding out of the story - and it is the ONLY cleaning a story excerpt
   gets. Where it is missing (a fork without it, the node suite) the text
   goes raw: we strip nothing ourselves. */
let stRegex = null;
const stRegexReady = import('../../../regex/engine.js').then(module => {
    stRegex = module;
}).catch(() => {});

/**
 * The background SillyTavern shows by default - the authored url its own
 * Backgrounds module keeps. The mirror's first fallback for a chat with
 * nothing recorded, before the procedural scene. Empty when SillyTavern
 * can't say (yet).
 */
export function stDefaultBackground() {
    try {
        return String(stBackgrounds?.background_settings?.url ?? '').trim();
    } catch {
        return '';
    }
}

/**
 * SillyTavern's own context object, or null while the app is still loading.
 *
 * Deliberately never cached. `getContext()` hands back a fresh snapshot each
 * call, and some of what it points at (chatMetadata above all) is *rebound* by
 * SillyTavern as chats load and clear. A cached snapshot keeps pointing at the
 * old object, so writes land somewhere the save never reads. The snapshot is
 * only a small object of references, so rebuilding it per call costs nothing
 * and every read stays live.
 */
export function ctx() {
    const st = globalThis.SillyTavern;
    if (!st || typeof st.getContext !== 'function') return null;

    try {
        return st.getContext();
    } catch {
        return null;
    }
}

/**
 * Resolves once SillyTavern has finished starting: the extension menu and the
 * Extensions panel are in the page. Safe to call whether this script ran before
 * or after the app_ready event.
 */
export function whenReady() {
    return new Promise(resolve => {
        const menuReady = () => !!document.getElementById('extensionsMenu');

        if (menuReady()) {
            resolve();
            return;
        }

        let settled = false;
        const done = () => {
            if (settled) return;
            settled = true;
            clearInterval(poll);
            resolve();
        };

        const context = ctx();
        context?.eventSource?.once?.(context.eventTypes.APP_READY, done);

        // app_ready can already have fired (extension toggled on later), so also
        // watch for the menu itself. Cheap: it stops as soon as either arrives.
        const poll = setInterval(() => {
            if (menuReady()) done();
        }, 200);
    });
}

/** Subscribe to a SillyTavern event by name, e.g. 'CHAT_CHANGED'. */
export function on(eventName, handler) {
    const context = ctx();
    const type = context?.eventTypes?.[eventName];
    if (!context?.eventSource || !type) return false;
    context.eventSource.on(type, handler);
    return true;
}

/**
 * Sets (or clears with an empty value) one SillyTavern extension prompt in
 * chat, at the given depth, as a system role, excluded from World Info scans.
 * The numeric values are verified against SillyTavern 1.19.0:
 * `extension_prompt_types.IN_CHAT = 1`, `extension_prompt_roles.SYSTEM = 0`
 * (the enums themselves are not exposed on the context snapshot).
 *
 * @param {string} key
 * @param {string} value
 * @param {number} [depth]
 * @returns {boolean} whether ST offered the API
 */
export function setExtensionPrompt(key, value, depth = 0) {
    const context = ctx();
    if (!context || typeof context.setExtensionPrompt !== 'function') return false;
    const safeDepth = Number.isFinite(Number(depth)) ? Math.max(0, Math.trunc(Number(depth))) : 0;
    try {
        context.setExtensionPrompt(String(key), String(value ?? ''), 1, safeDepth, false, 0);
        return true;
    } catch (error) {
        console.warn('[Meziverse] could not set the extension prompt', error);
        return false;
    }
}

/** The open chat's file id, or null when no chat is open. */
export function currentChatId() {
    const context = ctx();
    if (!context || typeof context.getCurrentChatId !== 'function') return null;
    try {
        return context.getCurrentChatId() || null;
    } catch {
        return null;
    }
}

/** The active chat's messages. Always an array, never undefined. */
export function chatMessages() {
    const messages = ctx()?.chat;
    return Array.isArray(messages) ? messages : [];
}

/* ---------- chat-scoped cast portraits ---------- */

/**
 * The one key a character's portrait is stored under. Names are compared
 * case-insensitively and with runs of whitespace collapsed.
 *
 * @param {string} name
 * @returns {string}
 */
export function castKey(name) {
    const value = typeof name === 'string' ? name : '';
    const normalised = typeof value.normalize === 'function' ? value.normalize('NFC') : value;
    return normalised.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** The open chat's portrait paths, keyed by `castKey`. Never null. */
export function castImages() {
    const cast = ctx()?.chatMetadata?.meziverse?.cast;
    return cast && typeof cast === 'object' && !Array.isArray(cast) ? cast : {};
}

/**
 * A stored portrait path as the page can show it: already a url or root path
 * passes through, a bare `user/...` path gains its leading slash.
 */
export function imageSource(path) {
    const value = typeof path === 'string' ? path.trim() : '';
    if (!value) return '';
    if (/^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(value)) return value;
    return `/${value}`;
}

/** Writes one portrait path into the open chat's metadata and persists it. */
export function setCastImage(name, path) {
    const key = castKey(name);
    if (!key || typeof path !== 'string' || !path.trim()) return 'failed';

    const metadata = ctx()?.chatMetadata;
    if (!metadata || typeof metadata !== 'object') return 'failed';

    if (!metadata.meziverse || typeof metadata.meziverse !== 'object') metadata.meziverse = {};
    if (!metadata.meziverse.cast || typeof metadata.meziverse.cast !== 'object') {
        metadata.meziverse.cast = {};
    }

    metadata.meziverse.cast[key] = path.trim();

    // Read the path back through a fresh context. The round trip is the proof
    // the write landed on the object SillyTavern will serialise, not on a
    // snapshot it has since dropped.
    if (castImages()[key] !== path.trim()) return 'failed';

    return saveChatMetadata() ? 'saved' : 'memory-only';
}

/** Removes one portrait path from the open chat's metadata and persists it. */
export function removeCastImage(name) {
    const key = castKey(name);
    if (!key) return 'failed';

    const cast = ctx()?.chatMetadata?.meziverse?.cast;
    if (!cast || typeof cast !== 'object' || !(key in cast)) return 'failed';

    delete cast[key];
    return saveChatMetadata() ? 'saved' : 'memory-only';
}

/** The looks this chat keeps for its cast - appearance prose, keyed by `castKey`. Never null. */
export function castLooks() {
    const looks = ctx()?.chatMetadata?.meziverse?.looks;
    return looks && typeof looks === 'object' && !Array.isArray(looks) ? looks : {};
}

/**
 * Writes one character's look - the appearance prose the portrait maker
 * wrote, plus the image phrasing it built - into the open chat's metadata
 * and persists it. The look outlives the picture: redraws read it, and the
 * Library's appearance tab will read it when that day comes.
 *
 * @param {string} name
 * @param {{look:string, prompt?:string}} entry
 * @returns {'saved'|'memory-only'|'failed'}
 */
export function setCastLook(name, { look, prompt } = {}) {
    const key = castKey(name);
    const text = String(look ?? '').trim();
    if (!key || !text) return 'failed';

    const metadata = ctx()?.chatMetadata;
    if (!metadata || typeof metadata !== 'object') return 'failed';

    if (!metadata.meziverse || typeof metadata.meziverse !== 'object') metadata.meziverse = {};
    if (!metadata.meziverse.looks || typeof metadata.meziverse.looks !== 'object') {
        metadata.meziverse.looks = {};
    }

    metadata.meziverse.looks[key] = {
        look: text,
        prompt: String(prompt ?? '').trim(),
        at: Date.now(),
    };

    // Read back through a fresh context: the proof the write landed on the
    // object SillyTavern will serialise (the portrait rule, same as above).
    if (castLooks()[key]?.look !== text) return 'failed';

    return saveChatMetadata() ? 'saved' : 'memory-only';
}

/**
 * Asks SillyTavern to persist the chat's metadata.
 *
 * Prefers the immediate save over the debounced one: a portrait is attached by
 * hand and then the page may be reloaded at any moment, so waiting out a
 * debounce is how images get lost. Falls back to the debounced call when that
 * is all there is. Never fails quietly — if nothing can persist, say so.
 *
 * @returns {boolean} whether anything was asked to write the chat to disk
 */
export function saveChatMetadata() {
    const context = ctx();
    if (!context) {
        console.warn('[Meziverse] no SillyTavern context: chat metadata cannot be saved');
        return false;
    }

    const attempts = [context.saveMetadata, context.saveMetadataDebounced, context.saveChat];

    for (const attempt of attempts) {
        if (typeof attempt !== 'function') continue;

        try {
            Promise.resolve(attempt.call(context))?.catch?.(error => {
                console.warn('[Meziverse] could not save chat metadata', error);
            });
            return true;
        } catch (error) {
            console.warn('[Meziverse] could not save chat metadata', error);
            return false;
        }
    }

    console.warn('[Meziverse] SillyTavern offers no way to save chat metadata');
    return false;
}

/* ---------- the chat's own place verdicts ---------- */

/**
 * The user's settled decisions about suspicious places, read from this chat's
 * metadata. `unique` holds node keys the user says are separate places; `same`
 * holds pairs the user says are one. Nothing here guesses: a bad store reads
 * as no decisions at all.
 *
 * @returns {{unique:string[], same:Array<[string,string]>}}
 */
export function mapVerdicts() {
    const value = ctx()?.chatMetadata?.meziverse?.mapVerdicts;
    if (!value || typeof value !== 'object') return { unique: [], same: [] };

    const unique = [];
    const keys = new Set();
    for (const key of Array.isArray(value.unique) ? value.unique : []) {
        const text = typeof key === 'string' ? key.trim() : '';
        if (text && !keys.has(text)) {
            keys.add(text);
            unique.push(text);
        }
    }

    const same = [];
    const pairs = new Set();
    for (const pair of Array.isArray(value.same) ? value.same : []) {
        if (!Array.isArray(pair) || pair.length < 2) continue;
        const a = typeof pair[0] === 'string' ? pair[0].trim() : '';
        const b = typeof pair[1] === 'string' ? pair[1].trim() : '';
        // A repeated key is a deliberate "this one" verdict: the user has
        // settled that exact node, even when a bare tag had healed onto it.
        if (!a || !b) continue;
        const id = [a, b].sort().join('\u0000');
        if (pairs.has(id)) continue;
        pairs.add(id);
        same.push([a, b]);
    }

    return { unique, same };
}

/**
 * Saves one place verdict in the open chat and asks SillyTavern to persist it.
 * The latest choice wins: calling a place unique withdraws any `same` pair that
 * named it, and calling two places the same withdraws either's `unique` note.
 * The decision outlives a reload because it lives in the chat, not the scene.
 *
 * @param {'unique'|'same'} kind
 * @param {string[]} keys one or more keys for `unique`; two for `same` (the
 *   same key twice settles that one place)
 * @returns {'saved'|'memory-only'|'failed'}
 */
export function addMapVerdict(kind, keys) {
    const context = ctx();
    const metadata = context?.chatMetadata;
    if (!metadata || typeof metadata !== 'object') return 'failed';

    const wanted = (Array.isArray(keys) ? keys : [])
        .map(key => typeof key === 'string' ? key.trim() : '')
        .filter(Boolean);
    if ((kind === 'unique' && !wanted.length) || (kind === 'same' && wanted.length !== 2)) {
        return 'failed';
    }

    if (!metadata.meziverse || typeof metadata.meziverse !== 'object') metadata.meziverse = {};
    const store = metadata.meziverse.mapVerdicts;
    if (!store || typeof store !== 'object' || Array.isArray(store)) metadata.meziverse.mapVerdicts = {};
    const target = metadata.meziverse.mapVerdicts;

    if (!Array.isArray(target.unique)) target.unique = [];
    if (!Array.isArray(target.same)) target.same = [];

    if (kind === 'unique') {
        for (const key of wanted) {
            if (!target.unique.includes(key)) target.unique.push(key);
        }
        target.same = target.same.filter(pair => !Array.isArray(pair)
            || !wanted.some(key => pair.includes(key)));
    } else {
        const [a, b] = wanted;
        target.unique = target.unique.filter(key => key !== a && key !== b);
        const held = target.same.some(pair => Array.isArray(pair)
            && pair.length >= 2 && ((pair[0] === a && pair[1] === b) || (pair[0] === b && pair[1] === a)));
        if (!held) target.same.push([a, b]);
    }

    const read = mapVerdicts();
    if (kind === 'unique' ? !wanted.every(key => read.unique.includes(key))
        : !read.same.some(pair => pair.includes(wanted[0]) && pair.includes(wanted[1]))) {
        return 'failed';
    }

    return saveChatMetadata() ? 'saved' : 'memory-only';
}

/**
 * The user's hand-set lot decisions for this chat (LAB-FLOORPLAN): per node
 * KEY, true forces the node to be a lot, false forbids it, absent = let the
 * resolver decide. A bad store reads as no decisions at all.
 *
 * @returns {Map<string, boolean>}
 */
export function lotOverrides() {
    const value = ctx()?.chatMetadata?.meziverse?.lots;
    const out = new Map();
    if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
    for (const [key, flag] of Object.entries(value)) {
        const name = typeof key === 'string' ? key.trim() : '';
        if (name && typeof flag === 'boolean') out.set(name, flag);
    }
    return out;
}

/**
 * Sets one node's lot verdict (true = a lot, false = never, null = back to
 * automatic) and asks SillyTavern to persist it. The decision lives in the
 * chat, so it outlives a reload.
 *
 * @returns {'saved'|'memory-only'|'failed'}
 */
export function setLotOverride(key, value) {
    const context = ctx();
    const metadata = context?.chatMetadata;
    if (!metadata || typeof metadata !== 'object') return 'failed';
    const name = typeof key === 'string' ? key.trim() : '';
    if (!name || (value !== true && value !== false && value !== null)) return 'failed';

    if (!metadata.meziverse || typeof metadata.meziverse !== 'object') metadata.meziverse = {};
    const store = metadata.meziverse.lots;
    if (!store || typeof store !== 'object' || Array.isArray(store)) metadata.meziverse.lots = {};
    const target = metadata.meziverse.lots;

    if (value === null) delete target[name];
    else target[name] = value;

    return saveChatMetadata() ? 'saved' : 'memory-only';
}

/** The active persona's name, or ''. */
export function personaName() {
    try {
        return String(ctx()?.name1 || '').trim();
    } catch {
        return '';
    }
}

/** Story text as display text: `{{user}}` is the persona's own name. */
export function say(value) {
    const raw = String(value ?? '');
    const name = personaName();
    return name ? raw.replace(/\{\{\s*user\s*\}\}/gi, name) : raw;
}

/**
 * Uploads a prepared image into the chat's portrait folder.
 *
 * SillyTavern does the writing; this only hands it the bytes it already knows
 * how to store. The returned path is the server's own path, without a leading
 * slash; callers add one when they use it as an image source.
 *
 * @param {{image:string, format?:string, filename?:string}} upload base64 without the data-url prefix
 * @returns {Promise<string|null>}
 */
export async function uploadImage({ image, format = 'webp', filename = 'portrait.webp' } = {}) {
    const context = ctx();
    if (!image) return null;

    let headers = {};
    try {
        headers = context?.getRequestHeaders?.() || {};
    } catch {
        headers = {};
    }

    if (!Object.keys(headers).some(key => key.toLowerCase() === 'content-type')) {
        headers = { ...headers, 'Content-Type': 'application/json' };
    }

    try {
        const response = await fetch('/api/images/upload', {
            method: 'POST',
            headers,
            body: JSON.stringify({
                image,
                format,
                filename,
                ch_name: 'meziverse',
            }),
        });

        if (!response.ok) {
            throw new Error(`upload failed (${response.status})`);
        }

        const data = await response.json();
        const path = typeof data?.path === 'string' ? data.path.trim() : '';
        return path || null;
    } catch (error) {
        console.warn('[Meziverse] could not upload the portrait', error);
        return null;
    }
}

/**
 * Saves one prepared portrait into the tidy home for chat characters -
 * `characters/Meziverse/Chat Characters/` - and answers its path.
 *
 * The sprites endpoint is the one route that writes into a nested folder
 * (`/api/images/upload` flattens every path it is handed), and it stores
 * under `spriteName`, replacing only a same-named file. Ours carry
 * timestamps, so every portrait is its own file and the chat's pointer is
 * the only thing that ever moves.
 *
 * @param {{image:string, format?:string, filename:string}} upload base64 without the data-url prefix
 * @returns {Promise<string|null>} the path, the way the sprite list reports it
 */
export async function uploadChatPortrait({ image, format = 'webp', filename = 'portrait.webp' } = {}) {
    if (!image) return null;

    const clean = String(format || 'webp').toLowerCase();
    const base = String(filename).replace(/\.[a-z0-9.+-]+$/i, '').trim() || 'portrait';

    const binary = atob(image);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);

    const form = new FormData();
    form.append('name', 'Meziverse/Chat Characters');
    form.append('label', 'portrait');
    form.append('spriteName', base);
    form.append('avatar', new Blob([bytes], { type: `image/${clean === 'jpg' ? 'jpeg' : clean}` }), `${base}.${clean}`);

    try {
        const response = await fetch('/api/sprites/upload', {
            method: 'POST',
            headers: formHeaders(),
            body: form,
        });
        if (!response.ok) throw new Error(`upload failed (${response.status})`);
        return `characters/Meziverse/Chat Characters/${base}.${clean}`;
    } catch (error) {
        console.warn('[Meziverse] could not save the portrait', error);
        return null;
    }
}

/* ---------- expression sprites ---------- */

/**
 * The sprites SillyTavern's own expression system keeps - one folder per
 * character under its characters directory, labels coming from the file
 * names. Everything here is a thin mirror of SillyTavern's own sprite
 * endpoints; the images are SillyTavern's to store, ours to list.
 */

/** Request headers as SillyTavern sends them, minus any Content-Type. */
function formHeaders() {
    let headers = {};
    try {
        headers = ctx()?.getRequestHeaders?.() || {};
    } catch {
        headers = {};
    }

    const clean = {};
    for (const [key, value] of Object.entries(headers)) {
        if (key.toLowerCase() !== 'content-type') clean[key] = value;
    }
    return clean;
}

/**
 * One character's sprite folder, as the server lists it:
 * `[{ label, path }]`, label from the file name. Null when the call fails;
 * a character with no sprites answers an empty list.
 *
 * @param {string} name the sprite folder's name (a library record's display name)
 */
export async function spriteList(name) {
    const folder = String(name ?? '').trim();
    if (!folder) return [];

    try {
        const response = await fetch(`/api/sprites/get?name=${encodeURIComponent(folder)}`, {
            headers: formHeaders(),
        });
        if (!response.ok) throw new Error(`list failed (${response.status})`);
        const data = await response.json();
        return Array.isArray(data) ? data : [];
    } catch (error) {
        console.warn('[Meziverse] could not list the sprites', error);
        return null;
    }
}

/**
 * Uploads one sprite file into a character's folder. The server keys the
 * file by `spriteName` (which must start with `label`) and replaces an
 * existing file of the same name - one label, one sprite.
 */
export async function spriteUpload({ name, label, spriteName, file } = {}) {
    if (!name || !label || !spriteName || !file) {
        return { ok: false, error: 'The sprite needs a character, a label and an image.' };
    }

    const form = new FormData();
    form.append('name', String(name));
    form.append('label', String(label));
    form.append('spriteName', String(spriteName));
    form.append('avatar', file);

    try {
        const response = await fetch('/api/sprites/upload', {
            method: 'POST',
            headers: formHeaders(),
            body: form,
        });
        if (!response.ok) throw new Error(`upload failed (${response.status})`);
        return { ok: true, error: '' };
    } catch (error) {
        console.warn('[Meziverse] could not upload the sprite', error);
        return { ok: false, error: errorText(error) };
    }
}

/** Uploads a zip of sprites - the whole pack at once. Answers the count. */
export async function spriteUploadZip({ name, file } = {}) {
    if (!name || !file) return { ok: false, count: 0, error: 'The pack needs a character and a file.' };

    const form = new FormData();
    form.append('name', String(name));
    form.append('avatar', file);

    try {
        const response = await fetch('/api/sprites/upload-zip', {
            method: 'POST',
            headers: formHeaders(),
            body: form,
        });
        if (!response.ok) throw new Error(`upload failed (${response.status})`);
        const data = await response.json();
        return { ok: true, count: Number(data?.count) || 0, error: '' };
    } catch (error) {
        console.warn('[Meziverse] could not upload the sprite pack', error);
        return { ok: false, count: 0, error: errorText(error) };
    }
}

/** Deletes one sprite file from a character's folder. */
export async function spriteDelete({ name, label, spriteName } = {}) {
    if (!name || !(spriteName || label)) {
        return { ok: false, error: 'The sprite needs a character and a name.' };
    }

    try {
        const response = await fetch('/api/sprites/delete', {
            method: 'POST',
            headers: { ...(formHeaders()), 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: String(name), label: String(label || ''), spriteName: String(spriteName || label) }),
        });
        if (!response.ok) throw new Error(`delete failed (${response.status})`);
        return { ok: true, error: '' };
    } catch (error) {
        console.warn('[Meziverse] could not delete the sprite', error);
        return { ok: false, error: errorText(error) };
    }
}

/**
 * A message rendered the way SillyTavern renders it.
 *
 * This is the whole point of borrowing ST's formatter: regex scripts, Markdown,
 * quotes, rules, lists, colour spans and any other display extension behave
 * exactly as they do in the native chat. The result is already sanitised by ST.
 *
 * @param {object} message
 * @param {number} index its index in the chat, used by regex scripts
 * @returns {string} HTML, or '' when SillyTavern cannot format it
 */
export function formatMessage(message, index) {
    const context = ctx();
    const text = typeof message?.mes === 'string' ? message.mes : '';
    if (!context || !text) return '';

    const name = message.name || '';
    const isSystem = !!message.is_system;
    const isUser = !!message.is_user;

    try {
        if (typeof context.messageFormatting === 'function') {
            return String(context.messageFormatting(text, name, isSystem, isUser, index) ?? '');
        }
        if (typeof context.messageFormatter?.format === 'function') {
            return String(context.messageFormatter.format({
                mes: text,
                ch_name: name,
                isSystem,
                isUser,
                messageId: index,
            }) ?? '');
        }
    } catch (error) {
        console.warn('[Meziverse] could not format a message', error);
    }

    return '';
}

/**
 * Sends a line through SillyTavern's own composer, so generation, streaming,
 * extensions and regex all run exactly as in the native chat.
 *
 * @param {string} text
 * @returns {boolean} whether the composer was found and clicked
 */
export function sendUserMessage(text) {
    const input = document.getElementById('send_textarea');
    const button = document.getElementById('send_but');
    if (!(input instanceof HTMLTextAreaElement) || !button) return false;

    input.value = text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    button.click();
    return true;
}

/* ---------- composer actions ---------- */

/**
 * Clicks one of SillyTavern's own textbox-area controls. All its rules —
 * busy gates, empty-input semantics, impersonate filling the box, continue
 * extending the last reply — live in the handlers behind these elements.
 *
 * @param {string} id the element id, e.g. 'send_but'
 * @returns {boolean} whether the element was found and clicked
 */
export function clickComposerControl(id) {
    const control = document.getElementById(id);
    if (!(control instanceof Element)) return false;

    control.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    control.click();
    return true;
}

/**
 * Clicks one of SillyTavern's own three-lines menu options. Both the new
 * chat confirm and the parent-chat switch run through its handlers.
 *
 * @param {string} id option id, e.g. 'option_start_new_chat'
 * @returns {boolean} whether the option was found and clicked
 */
export function clickOptionsMenu(id) {
    const option = document.getElementById(id);
    if (!(option instanceof Element)) return false;

    // The menu itself may be display:none — ST's own handlers run regardless.
    option.click();
    return true;
}

/**
 * Whether SillyTavern currently shows "Back to parent chat" in its menu.
 * SillyTavern itself decides this (bookmarks.js): it appears only in a
 * chat that was branched off another.
 *
 * @returns {boolean}
 */
export function hasParentChat() {
    try {
        return !!ctx()?.chatMetadata?.main_chat;
    } catch {
        return false;
    }
}

/** SillyTavern's own composer textarea — the input our box mirrors. */
export function stComposer() {
    const textarea = document.getElementById('send_textarea');
    return textarea instanceof HTMLTextAreaElement ? textarea : null;
}

/** Stops the generation SillyTavern is running. */
export function stopGeneration() {
    const context = ctx();
    if (typeof context?.stopGeneration !== 'function') return false;
    try {
        context.stopGeneration();
        return true;
    } catch {
        return false;
    }
}

/* ---------- swipes ---------- */

/** Whether SillyTavern's swipe engine can be reached at all. */
export function swipeSupported() {
    return typeof ctx()?.swipe?.right === 'function';
}

/**
 * SillyTavern's own gate for swiping: the setting is on, nothing is
 * generating and no swipe is mid-flight. When it cannot be asked, swiping
 * is assumed fine — SillyTavern still guards the swipe itself.
 */
export function swipingAllowed() {
    const api = ctx()?.swipe;
    if (typeof api?.isAllowed !== 'function') return true;
    try {
        return !!api.isAllowed();
    } catch {
        return false;
    }
}

/**
 * Swipes a message through SillyTavern's own engine, so a switch within the
 * swipes, the wrap-around and the new reply past the last swipe all run
 * exactly as they do behind SillyTavern's own chevrons — including the save.
 *
 * @param {('left'|'right')} direction
 * @param {number} index the message's index in the chat
 * @returns {Promise<boolean>} whether the swipe was handed over
 */
export async function swipeMessage(direction, index) {
    const api = ctx()?.swipe;
    if (direction !== 'left' && direction !== 'right') return false;
    if (typeof api?.[direction] !== 'function') return false;

    const message = chatMessages()[Number(index)];
    if (!message) return false;

    try {
        await api[direction](null, { message });
        return true;
    } catch (error) {
        console.warn('[Meziverse] could not swipe the message', error);
        return false;
    }
}

/* ---------- message actions ---------- */

/**
 * Clicks one of SillyTavern's own per-message buttons in its copy of the
 * chat, so the handler that knows the rules does the work.
 *
 * @param {string} selector a `.mes`-child button selector, e.g. '.mes_copy'
 * @param {number} index the message's index in the chat
 * @returns {Promise<boolean>} whether the button was found and pressed
 */
async function pressMessageButton(selector, index) {
    const button = document.querySelector(`#chat .mes[mesid="${Number(index)}"] ${selector}`);
    if (!(button instanceof Element)) return false;

    // ST binds .mes_copy on pointerup, the rest on click; send both.
    button.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    button.click();
    return true;
}

/**
 * Copies a message's text through SillyTavern's own handler, which brings
 * its "Copied!" toast.
 *
 * @param {number} index the message's index in the chat
 * @returns {Promise<boolean>}
 */
export async function copyMessage(index) {
    return pressMessageButton('.mes_copy', index);
}

/* ---------- editing ---------- */

/**
 * Opens SillyTavern's editor on a message: its textarea appears in its own
 * chat DOM, its rules run (one editor at a time; a previous edit elsewhere
 * is auto-accepted), and accept/cancel/delete become reachable there.
 *
 * @param {number} index the message's index in the chat
 * @returns {Promise<boolean>} whether the edit button was found and pressed
 */
export async function editMessage(index) {
    return pressMessageButton('.mes_edit', index);
}

/**
 * SillyTavern's own editor textarea for the message being edited, if one is
 * open on that message. The textarea lives in ST's chat DOM and is the text
 * its accept/cancel handlers act on, so the pane must mirror this element.
 *
 * @param {number} [index] when given, the editor must belong to that message
 * @returns {HTMLTextAreaElement|null}
 */
export function editorTextarea(index) {
    const textarea = document.querySelector('#chat .mes .edit_textarea');
    if (!(textarea instanceof HTMLTextAreaElement)) return null;
    if (index === undefined) return textarea;

    const host = textarea.closest('.mes');
    return host && host.getAttribute('mesid') === String(Number(index)) ? textarea : null;
}

/**
 * Accepts the open edit through SillyTavern's own handler: it reads its
 * textarea, updates the chat, saves and re-renders.
 *
 * @returns {Promise<boolean>}
 */
export async function acceptEdit() {
    const textarea = editorTextarea();
    if (!textarea) return false;

    const done = textarea.closest('.mes')?.querySelector('.mes_edit_done');
    if (!(done instanceof Element)) return false;

    done.click();
    return true;
}

/**
 * Discards the open edit through SillyTavern's own handler: the original
 * text is restored, nothing is saved.
 *
 * @returns {Promise<boolean>}
 */
export async function cancelEdit() {
    const textarea = editorTextarea();
    if (!textarea) return false;

    const cancel = textarea.closest('.mes')?.querySelector('.mes_edit_cancel');
    if (!(cancel instanceof Element)) return false;

    cancel.click();
    return true;
}

/**
 * Deletes the message being edited through SillyTavern's own handler. When
 * the message can lose a swipe instead, SillyTavern's own popup asks which.
 *
 * @returns {Promise<boolean>}
 */
export async function deleteEditedMessage() {
    const textarea = editorTextarea();
    if (!textarea) return false;

    const del = textarea.closest('.mes')?.querySelector('.mes_edit_delete');
    if (!(del instanceof Element)) return false;

    del.click();
    return true;
}

/**
 * Includes a message in the prompts again, or excludes it from them, through
 * SillyTavern's own handler: it flips is_system, keeps its chat in sync and
 * saves. It reports no event, so the caller must refresh the pane itself.
 *
 * @param {number} index the message's index in the chat
 * @param {boolean} hidden true to exclude, false to include again
 * @returns {Promise<boolean>}
 */
export async function setPromptHidden(index, hidden) {
    const message = chatMessages()[Number(index)];
    if (!message) return false;

    const already = !!message.is_system;
    if (already === !!hidden) return true;

    return pressMessageButton(hidden ? '.mes_hide' : '.mes_unhide', index);
}

/**
 * Branches the chat at a message, through SillyTavern's own /branch-create.
 * The copy holds every message up to and including the pinned turn, and
 * SillyTavern opens it at once — CHAT_CHANGED carries the rest.
 *
 * @param {number} mesId index in the chat of the turn to branch from
 * @returns {Promise<string|null>} the new chat's file name, or null on failure
 */
export async function branchChat(mesId) {
    const context = ctx();
    if (typeof context?.executeSlashCommandsWithOptions !== 'function') return null;

    try {
        const result = await context.executeSlashCommandsWithOptions(`/branch-create ${Number(mesId)}`);
        // newer ST returns a closure result whose pipe is the branch name
        const name = typeof result === 'string' ? result : result?.pipe;
        return typeof name === 'string' && name ? name : null;
    } catch (error) {
        console.warn('[Meziverse] could not branch the chat', error);
        return null;
    }
}

/* ---------- location backgrounds ---------- */

/**
 * Stamps one reply's variant with the background record in effect for it.
 * The write goes through the message object SillyTavern will serialise -
 * `extra.meziverse.bg`, mirrored into the variant's own `swipe_info` slot -
 * so it rides the message through swipes, deletions and branches untouched.
 * Persisting is the chain's business: one `saveChatMetadata()` per landing
 * covers the stamp and any store change together.
 *
 * @param {number} index the message to stamp
 * @param {number} swipeId the variant of it the chain resolved
 * @param {string} recordId
 * @returns {boolean} whether anything changed (the stamp moved or landed fresh)
 */
export function stampMessageBg(index, swipeId, recordId) {
    const message = chatMessages()[Number(index)];
    if (!message || typeof message !== 'object') return false;

    return setStamp(message, Number(swipeId) || 0, recordId);
}

/**
 * The open chat's background store, normalized and live.
 *
 * Mutating it edits `chatMetadata.meziverse.bg` in place - the object
 * SillyTavern serialises - so callers write records and then ask
 * `saveChatMetadata()` to persist. With no chat open the store is detached:
 * writes to it are simply lost, which is right, because there is nothing to
 * save them to. Pure logic lives in backgrounds.js; this only anchors the
 * store to SillyTavern's metadata.
 */
export function bgStore() {
    const metadata = ctx()?.chatMetadata;
    if (!metadata || typeof metadata !== 'object') return normalizeStore();

    if (!metadata.meziverse || typeof metadata.meziverse !== 'object') metadata.meziverse = {};
    if (!metadata.meziverse.bg || typeof metadata.meziverse.bg !== 'object') metadata.meziverse.bg = {};

    return normalizeStore(metadata.meziverse.bg);
}

/**
 * The open chat's library bindings: which library character a one-word
 * tag name means in THIS story (`chatMetadata.meziverse.libBind`), so two
 * characters answering to "Mike" can split across chats. tagKey → entryKey.
 */
export function libBindStore() {
    const metadata = ctx()?.chatMetadata;
    if (!metadata || typeof metadata !== 'object') return {};
    const store = metadata.meziverse?.libBind;
    return store && typeof store === 'object' && !Array.isArray(store) ? store : {};
}

/** Binds a tag name to a library character in this chat; null clears it. */
export function setLibBind(tagName, entryKey) {
    const metadata = ctx()?.chatMetadata;
    const key = castKey(tagName);
    if (!metadata || typeof metadata !== 'object' || !key) return;

    if (!metadata.meziverse || typeof metadata.meziverse !== 'object') metadata.meziverse = {};
    if (!metadata.meziverse.libBind || typeof metadata.meziverse.libBind !== 'object') metadata.meziverse.libBind = {};

    if (entryKey) metadata.meziverse.libBind[key] = castKey(entryKey);
    else delete metadata.meziverse.libBind[key];

    saveChatMetadata();
}

/**
 * The open chat's library-offs: which names the library must ignore in
 * THIS story (`chatMetadata.meziverse.libOff`) - a temporary character
 * that shares a name with a saved one. tagKey → true.
 */
export function libOffStore() {
    const metadata = ctx()?.chatMetadata;
    if (!metadata || typeof metadata !== 'object') return {};
    const store = metadata.meziverse?.libOff;
    return store && typeof store === 'object' && !Array.isArray(store) ? store : {};
}

/** Disengages (or re-engages) the library for a tag name in this chat. */
export function setLibOff(tagName, off) {
    const metadata = ctx()?.chatMetadata;
    const key = castKey(tagName);
    if (!metadata || typeof metadata !== 'object' || !key) return;

    if (!metadata.meziverse || typeof metadata.meziverse !== 'object') metadata.meziverse = {};
    if (!metadata.meziverse.libOff || typeof metadata.meziverse.libOff !== 'object') metadata.meziverse.libOff = {};

    if (off) metadata.meziverse.libOff[key] = true;
    else delete metadata.meziverse.libOff[key];

    saveChatMetadata();
}

/**
 * The open chat's terrain record - the map's land as one small JSON
 * (`chatMetadata.meziverse.terrain`). Null with no chat open or before
 * anything has been derived. The record is read-only here; writing goes
 * through `saveTerrainRecord` so the chat file is asked to persist.
 */
export function terrainStore() {
    const record = ctx()?.chatMetadata?.meziverse?.terrain;
    return record && typeof record === 'object' && !Array.isArray(record) ? record : null;
}

/**
 * Writes (or clears) the open chat's terrain record and persists it.
 *
 * @param {object|null} record the record to keep, or null to clear it
 * @returns {'saved'|'memory-only'|'failed'}
 */
export function saveTerrainRecord(record) {
    const metadata = ctx()?.chatMetadata;
    if (!metadata || typeof metadata !== 'object') return 'failed';
    if (!metadata.meziverse || typeof metadata.meziverse !== 'object') metadata.meziverse = {};
    if (record) metadata.meziverse.terrain = record;
    else delete metadata.meziverse.terrain;
    return saveChatMetadata() ? 'saved' : 'memory-only';
}

/**
 * The open chat's 3D world spec - the Map Agent's written world
 * (`chatMetadata.meziverse.world`): `{ world, places, context, updatedAt }`.
 * Non-canon until the story actually visits a place. Null with no chat open
 * or before the agent has written anything.
 */
export function worldStore() {
    const record = ctx()?.chatMetadata?.meziverse?.world;
    return record && typeof record === 'object' && !Array.isArray(record) ? record : null;
}

/**
 * Writes (or clears) the open chat's world spec and persists it in the chat
 * file through SillyTavern's metadata save.
 *
 * @param {object|null} record the record to keep, or null to clear it
 * @returns {'saved'|'memory-only'|'failed'}
 */
export function saveWorldRecord(record) {
    const metadata = ctx()?.chatMetadata;
    if (!metadata || typeof metadata !== 'object') return 'failed';
    if (!metadata.meziverse || typeof metadata.meziverse !== 'object') metadata.meziverse = {};
    if (record) metadata.meziverse.world = record;
    else delete metadata.meziverse.world;
    return saveChatMetadata() ? 'saved' : 'memory-only';
}

/**
 * The background SillyTavern has locked to this chat
 * (`chat_metadata.custom_background`), as its raw value, or null.
 */
export function customBackground() {
    const value = ctx()?.chatMetadata?.custom_background;
    return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/**
 * Makes SillyTavern set a chat background from an image path, the same way
 * its own image-generation "background" mode does: the FORCE_SET_BACKGROUND
 * event locks it to the chat, registers it in the chat's background list and
 * persists the metadata. The scene's own backdrop mirror follows the event.
 *
 * Idempotent: when the image is already the chat's background nothing is
 * emitted. Afterwards the chat's background list is de-duplicated in place -
 * SillyTavern appends every forced background unconditionally, and a re-applied
 * cached image would otherwise pile up copies.
 *
 * @param {string} imagePath the path Image Generation returned
 * @returns {Promise<boolean>} whether the background now shows that image
 */
export async function forceSetBackground(imagePath) {
    const context = ctx();
    const path = String(imagePath ?? '').trim();
    const type = context?.eventTypes?.FORCE_SET_BACKGROUND;
    if (!path || !context?.eventSource || !type) return false;

    const url = toCssBgUrl(path);
    if (customBackground() === url) {
        // The lock already holds this picture, so SillyTavern needs no event
        // - but the screen must agree with the lock: a hand-back or a chat
        // change may have repainted #bg1 since the lock was written.
        const bg1 = document.getElementById('bg1');
        if (bg1 && bg1.style.backgroundImage.trim() !== url) bg1.style.backgroundImage = url;
        return true;
    }

    try {
        await context.eventSource.emit(type, { url, path });
    } catch (error) {
        console.warn('[Meziverse] could not set the chat background', error);
        return false;
    }

    dedupeChatBackgrounds();
    return true;
}

/** Collapses duplicates SillyTavern appended to the chat's background list. */
function dedupeChatBackgrounds() {
    const list = ctx()?.chatMetadata?.chat_backgrounds;
    if (!Array.isArray(list)) return;

    const seen = new Set();
    const unique = list.filter(item => {
        const key = String(item ?? '');
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
    });

    if (unique.length === list.length) return;

    // In place: the metadata object keeps its identity across the save.
    list.length = 0;
    list.push(...unique);
}

/**
 * The background-image SillyTavern's screen (`#bg1`) currently shows, as its
 * inline CSS value - the exact string to write back to restore it. Empty when
 * nothing was ever set inline.
 */
export function shownBackground() {
    return document.getElementById('bg1')?.style.backgroundImage || '';
}

/**
 * Hands the chat's background back to what it showed before the chain took
 * over - the `lock`/`shown` pair captured at takeover. A lock goes back both
 * as the chat's `custom_background` and on the screen, exactly the way
 * SillyTavern's own lock behaves; no lock means the metadata key is removed,
 * so the screen is left as the pair was found.
 *
 * @param {{lock?:string|null, shown?:string}} baseline
 * @returns {boolean} whether the restore ran
 */
export function restoreBackground(baseline) {
    const context = ctx();
    const meta = context?.chatMetadata;
    if (!meta || !baseline || typeof baseline !== 'object') return false;

    const lock = String(baseline.lock ?? '').trim();
    if (lock) {
        meta.custom_background = lock;
    } else {
        delete meta.custom_background;
    }
    saveChatMetadata();

    // The screen gets a picture back, never a hole: an empty pair leaves
    // whatever is showing (restorePlan routes it to SillyTavern's unlock).
    const shown = lock || String(baseline.shown ?? '').trim();
    const bg1 = document.getElementById('bg1');
    if (bg1 && shown) bg1.style.backgroundImage = shown;
    return true;
}

/**
 * SillyTavern's own unlock - its `/unlockbg` behavior: drop the chat's lock
 * and hand the screen back to the global background. The fallback for a chat
 * the chain drew before the takeover baseline existed (its pre-chain state is
 * unknowable, so what "no lock" means is SillyTavern's to say).
 *
 * @returns {boolean} whether the unlock ran
 */
export function unlockBackground() {
    const context = ctx();
    const unlock = context?.SlashCommandParser?.commands?.unlockbg?.callback;
    if (typeof unlock === 'function') {
        try {
            unlock();
            return true;
        } catch (error) {
            console.warn('[Meziverse] could not unlock the chat background', error);
        }
    }

    const meta = context?.chatMetadata;
    if (!meta) return false;
    delete meta.custom_background;
    saveChatMetadata();
    return true;
}

/* ---------- image generation ---------- */

/**
 * A throwable as plain text for a message a person will read. Never
 * "[object Object]": errors speak through their message, anything else
 * through JSON, and only the truly opaque get a shrug.
 *
 * @param {*} error
 * @returns {string}
 */
export function errorText(error) {
    if (!error) return 'unknown failure';
    if (typeof error === 'string') return error;
    if (typeof error.message === 'string' && error.message.trim()) return error.message;

    try {
        const json = JSON.stringify(error);
        if (json && json !== '{}' && json !== '""') return json;
    } catch {
        // circular or exotic: fall through to the shrug
    }

    return 'unexpected failure';
}

/**
 * Whether SillyTavern's own Image Generation is set up well enough to draw
 * backgrounds: its settings exist and its /imagine command is registered.
 * The extension does the API keys, sources and models; we only need this gate.
 *
 * @returns {{ok:boolean, text:string}} what to tell the user
 */
export function imageGenerationStatus() {
    const context = ctx();
    const sd = context?.extensionSettings?.sd ?? context?.extension_settings?.sd;

    if (!sd) {
        return { ok: false, text: 'Image Generation settings not found. Enable the Image Generation extension.' };
    }
    if (typeof context?.SlashCommandParser?.commands?.imagine?.callback !== 'function') {
        return { ok: false, text: 'The /imagine command is not registered. Enable the Image Generation extension.' };
    }

    const source = sd.source ? String(sd.source) : 'unknown source';
    const model = sd.model ? String(sd.model) : 'default model';
    return { ok: true, text: `SillyTavern Image Generation: ${source} - ${model}` };
}

/**
 * Generates one image through SillyTavern's own /imagine command.
 *
 * The command is invoked the way the chat invokes it, with the differences
 * that make it ours: `quiet` keeps the image out of the chat entirely (the
 * prompt is then discarded by SillyTavern - callers keep their own copy),
 * and `extend` is off so the prompt reaches the image model verbatim, with
 * no rewrite pass and no review popup in the way. SillyTavern saves the file
 * and returns its path.
 *
 * @param {{prompt:string, negative?:string, width?:number|string, height?:number|string, signal?:AbortSignal}} request
 * @returns {Promise<{ok:true, path:string}|{ok:false, error:string, aborted:boolean}>}
 */
export async function imagine({ prompt, negative, width, height, signal } = {}) {
    const text = String(prompt ?? '').trim();
    if (!text) return { ok: false, error: 'The image prompt is empty.', aborted: false };

    const callback = ctx()?.SlashCommandParser?.commands?.imagine?.callback;
    if (typeof callback !== 'function') {
        return {
            ok: false,
            error: 'Image Generation is not available. Enable the Image Generation extension and set an API.',
            aborted: false,
        };
    }

    const controller = new AbortController();
    if (signal) {
        if (signal.aborted) return { ok: false, error: 'The generation was cancelled.', aborted: true };
        signal.addEventListener('abort', () => controller.abort(), { once: true });
    }

    const args = {
        quiet: 'true',
        gallery: 'false',
        extend: 'false',
        _abortController: controller,
    };
    const cleanNegative = String(negative ?? '').trim();
    if (cleanNegative) args.negative = cleanNegative;
    if (width && height) {
        args.width = String(width);
        args.height = String(height);
    }

    // Some models refuse a negative prompt outright (Chroma: "no longer
    // supports seed, negative prompt, LoRA, scheduler, strength, input
    // images, or resolutions that require upscaling") and SillyTavern's
    // generator always MERGES the global negative in - an empty arg
    // cannot remove it and the request 400s. That is SillyTavern's bug
    // to fix; until it does, a banned model draws with no negative at
    // all: ours is withheld and the global one is blanked for this call
    // only. (Proven at the API: an empty negative passes.)
    const bansNegatives = modelBansNegatives(String(ctx()?.extensionSettings?.sd?.model ?? ''));
    let restoreNegative = null;
    if (bansNegatives) {
        delete args.negative;
        const store = ctx()?.extensionSettings?.sd;
        if (store && typeof store.negative_prompt === 'string') {
            restoreNegative = store.negative_prompt;
            store.negative_prompt = '';
        }
    }

    try {
        const path = String(await callback(args, text) ?? '').trim();
        if (signal?.aborted || controller.signal.aborted) {
            return { ok: false, error: 'The generation was cancelled.', aborted: true };
        }
        if (!path) {
            return {
                ok: false,
                error: 'Image Generation returned nothing. Check its source, model and API key.',
                aborted: false,
            };
        }
        return { ok: true, path };
    } catch (error) {
        if (signal?.aborted || controller.signal.aborted) {
            return { ok: false, error: 'The generation was cancelled.', aborted: true };
        }
        console.warn('[Meziverse] Image Generation failed', error);
        return {
            ok: false,
            error: `Image Generation failed: ${errorText(error)}`,
            aborted: false,
        };
    } finally {
        if (restoreNegative !== null) {
            try { ctx().extensionSettings.sd.negative_prompt = restoreNegative; } catch { /* gone is gone */ }
        }
    }
}

/**
 * The character card's own fields, macros already expanded the way
 * SillyTavern expands them - the same seams its main prompt reads
 * (`description`, `personality`, `scenario` and kin). Null when there is
 * no card or SillyTavern keeps the fields from us.
 */
export function cardFields() {
    const context = ctx();
    try {
        return typeof context?.getCharacterCardFields === 'function' ? context.getCharacterCardFields() : null;
    } catch (error) {
        console.warn('[Meziverse] could not read the character card', error);
        return null;
    }
}

/**
 * The world info SillyTavern's own scan activates for this story, split the
 * way its main prompt splits it: the before-char block and the after-char
 * block. A dry run - the scan decides exactly as it does for a generation,
 * but no SillyTavern event fires and nothing is injected. Blocks arrive
 * with their macros expanded.
 *
 * @param {{messages?:Array<{name?:string, mes?:string}>, globalScanData?:object}} input
 * @returns {Promise<{before:string, after:string}>}
 */
export async function worldInfoBlocks({ messages = [], globalScanData = {} } = {}) {
    const context = ctx();
    const get = context?.getWorldInfoPrompt;
    if (typeof get !== 'function') return { before: '', after: '' };

    // The scan reads the story the way the generation would: names along
    // with the words only when the user's own setting says so, newest
    // first, the way SillyTavern hands it over.
    const includeNames = !!context?.powerUserSettings?.world_info_include_names;
    const chatForWI = (Array.isArray(messages) ? messages : [])
        .map(message => (includeNames ? `${message.name || ''}: ${message.mes ?? ''}` : String(message.mes ?? '')))
        .reverse();

    const expand = value => {
        const text = String(value ?? '').trim();
        if (!text) return '';
        try {
            return String(context.substituteParams?.(text) ?? text).trim();
        } catch {
            return text;
        }
    };

    try {
        const result = await get.call(context, chatForWI, Number(context?.maxContext) || 4096, true, globalScanData);
        return { before: expand(result?.worldInfoBefore), after: expand(result?.worldInfoAfter) };
    } catch (error) {
        console.warn('[Meziverse] could not read the world info', error);
        return { before: '', after: '' };
    }
}

/**
 * Every entry of every ACTIVE lorebook - the whole shelf, not only what
 * the keyword scan happened to fire. The scan only sees the last messages
 * and many cards opt out of its surface entirely, so a subject's own entry
 * can be absent from the activated lore at draw time however rich it is.
 * Here the NAME decides instead: the caller matches entries against the
 * subject asked for. The active set is SillyTavern's own (global books,
 * the character's book and its extra books, the chat's book, the persona
 * book) and each book arrives whole through `loadWorldInfo`, macros left
 * as written - the caller expands what it keeps. Disabled entries come
 * along FLAGGED, never silently dropped: the matcher decides what a draft
 * may contribute.
 *
 * @returns {Promise<Array<{world:string, uid:number|string, comment:string, key:string[], keysecondary:string[], content:string, constant:boolean, order:number, disabled:boolean}>>}
 */
export async function worldInfoEntries() {
    const context = ctx();
    const names = [];
    const push = value => {
        const name = String(value ?? '').trim();
        if (name && !names.includes(name)) names.push(name);
    };

    let wi = null;
    try {
        wi = await import('/scripts/world-info.js');
    } catch (error) {
        console.warn('[Meziverse] could not reach the world info index', error);
    }

    const character = context?.characters?.[context?.characterId];
    try {
        if (Array.isArray(wi?.selected_world_info)) wi.selected_world_info.forEach(push);
        const charLore = wi?.world_info?.charLore;
        const fileName = String(character?.avatar ?? '').replace(/\.[^.]+$/, '');
        const extra = Array.isArray(charLore) ? charLore.find(row => row?.name === fileName) : null;
        if (Array.isArray(extra?.extraBooks)) extra.extraBooks.forEach(push);
    } catch (error) {
        console.warn('[Meziverse] could not read the world info index', error);
    }

    push(character?.data?.extensions?.world || character?.world);
    push(context?.chatMetadata?.[wi?.METADATA_KEY || 'world_info']);
    push(context?.powerUserSettings?.persona_description_lorebook);

    const entries = [];
    for (const name of names) {
        const book = await loadWorldInfoBook(context, wi, name);
        for (const raw of Object.values(book?.entries ?? {})) {
            if (!raw) continue;
            entries.push({
                world: name,
                uid: raw.uid,
                comment: String(raw.comment ?? ''),
                key: Array.isArray(raw.key) ? raw.key.map(item => String(item)) : [],
                keysecondary: Array.isArray(raw.keysecondary) ? raw.keysecondary.map(item => String(item)) : [],
                content: String(raw.content ?? ''),
                constant: !!raw.constant,
                order: Number(raw.order) || 0,
                disabled: !!raw.disable,
            });
        }
    }
    return entries;
}

/** One lorebook, whole - the context seam first, the endpoint as fallback. */
async function loadWorldInfoBook(context, wi, name) {
    try {
        if (typeof context?.loadWorldInfo === 'function') return await context.loadWorldInfo(name);
        if (typeof wi?.loadWorldInfo === 'function') return await wi.loadWorldInfo(name);
        const response = await fetch('/api/worldinfo/get', {
            method: 'POST',
            headers: { ...(context?.getRequestHeaders?.() ?? {}), 'Content-Type': 'application/json' },
            body: JSON.stringify({ name }),
        });
        return response.ok ? await response.json() : null;
    } catch (error) {
        console.warn(`[Meziverse] could not load the lorebook ${name}`, error);
        return null;
    }
}

/**
 * One quiet call to the main connection's LLM - the watcher's question about
 * where the story is now. Only what we pass goes over the wire: no card, no
 * chat history, so the caller decides exactly what the LLM sees. Structured
 * output is requested with a schema when the caller has one.
 *
 * The prompt can be one string, or chat-style messages (`{role, content}`) -
 * SillyTavern renders those with the preset's own chat format, so the story
 * arrives shaped like the main chat does.
 *
 * A signal rides along when there is one: SillyTavern builds that accept a
 * per-call abort stop the request at once; builds that do not (their own
 * stop button governs raw generation) ignore it - and the seam's abort race
 * still frees the chain from waiting on the answer.
 *
 * @param {{prompt:string|Array<{role:string, content:string}>, systemPrompt?:string, responseLength?:number, jsonSchema?:object, signal?:AbortSignal}} request
 * @returns {Promise<{ok:boolean, text:string, error:string}>}
 */
export async function generateRaw({ prompt, systemPrompt, responseLength, jsonSchema, signal } = {}) {
    const context = ctx();
    const messages = Array.isArray(prompt)
        ? prompt.filter(message => message && typeof message === 'object' && String(message.content ?? '').trim())
        : null;
    const text = messages ?? String(prompt ?? '').trim();
    if (!text || (Array.isArray(text) && !text.length)) {
        return { ok: false, text: '', error: 'The watcher prompt is empty.' };
    }

    if (typeof context?.generateRaw !== 'function') {
        return { ok: false, text: '', error: 'SillyTavern offers no raw generation here.' };
    }

    try {
        const result = await context.generateRaw({
            prompt: text,
            systemPrompt: String(systemPrompt ?? ''),
            responseLength: Number.isFinite(Number(responseLength)) ? Number(responseLength) : undefined,
            jsonSchema,
            trimNames: false,
            signal,
        });
        return { ok: true, text: String(result ?? '').trim(), error: '' };
    } catch (error) {
        console.warn('[Meziverse] the watcher call failed', error);
        return { ok: false, text: '', error: `The watcher call failed: ${errorText(error)}` };
    }
}

/**
 * One message as SillyTavern would send it in the chat prompt: the user's own
 * prompt regexes applied (their placement rules included) and NOTHING else.
 * We decide no stripping of our own - whatever the user's scripts clean out
 * of the story goes, and whatever they leave stays, tags and scaffolding
 * alike. This is exactly the pass SillyTavern runs on each chat message when
 * it builds a prompt (see its `getRegexedString(..., { isPrompt: true })`).
 *
 * `depth` is the message's distance from the chat's end, so scripts scoped
 * to a depth band still land where they would in the main chat.
 *
 * @param {string} text
 * @param {{isUser?:boolean, depth?:number}} [who]
 * @returns {Promise<string>}
 */
export async function promptClean(text, { isUser = false, depth } = {}) {
    const raw = typeof text === 'string' ? text : String(text ?? '');
    await stRegexReady;

    const engine = stRegex;
    if (typeof engine?.getRegexedString !== 'function') return raw;

    try {
        return engine.getRegexedString(
            raw,
            isUser ? engine.regex_placement.USER_INPUT : engine.regex_placement.AI_OUTPUT,
            { isPrompt: true, depth },
        );
    } catch {
        return raw;
    }
}
