/**
 * The portrait maker's half: the request the LLM receives and the line it
 * gets back. Pure - no DOM, no SillyTavern. The caller gathers the context
 * blocks (the card's fields, the world info SillyTavern's own scan
 * activates, the whole story) and this file wraps them as reference
 * material, with the task - the question - coming last so it survives a
 * long story.
 *
 * The answer is one plain line: the character's appearance, never of a
 * drawing. It is kept in the chat's metadata - redraws reuse it, and the
 * Library's appearance tab will read it when that day comes.
 */

import { PORTRAIT_FRAME_SCENE, PORTRAIT_GROUNDS, PORTRAIT_STYLE_PRESETS, PORTRAIT_SYSTEM_PROMPT, portraitCutoutFrame } from './prompts.js';

/**
 * The story's share of one portrait request, in characters. The request
 * carries the whole story when it can - a character mentioned only in old
 * turns matters - and drops the oldest turns only when the budget says so.
 *
 * @param {number} [maxContext] the connection's context size in tokens
 * @returns {number}
 */
export function storyBudget(maxContext) {
    const tokens = Number(maxContext) || 4096;
    return Math.min(60000, Math.max(16000, Math.round(tokens * 3)));
}

/**
 * The size the generator is asked for - a hidden setting the calibration
 * matrix flips, parsed from "WIDTHxHEIGHT". The poster is 3:5 (768x1280)
 * and `preparePortrait` crops anything else to it, so a less tall canvas
 * is safe to try: it makes a waist-up figure feel complete.
 *
 * @param {string} value settings.portraitSize
 * @returns {{width:number, height:number}}
 */
export function parsePortraitSize(value) {
    const match = /^\s*(\d{2,5})\s*[x\u00d7]\s*(\d{2,5})\s*$/i.exec(String(value ?? ''));
    if (!match) return { width: 768, height: 1280 };
    return { width: Number(match[1]), height: Number(match[2]) };
}

/**
 * One request as the LLM sees it: the context wrapped in tags - the card,
 * the subject's own lore, the lore, the whole story - and the task last,
 * the name asked for there and nowhere else. Empty blocks are dropped
 * outright: an empty tag is just noise to the reader.
 *
 * @param {{subject?:string, fields?:{description?:string, personality?:string, scenario?:string}, subjectLore?:Array<{title?:string, content?:string}>, worldInfo?:{before?:string, after?:string}, story?:string, task?:string}} input
 * @returns {{systemPrompt:string, prompt:string}}
 */
export function buildPortraitRequest({
    subject = '',
    fields = {},
    subjectLore = [],
    worldInfo = {},
    story = '',
    task = '',
} = {}) {
    const name = String(subject ?? '').trim();
    const lines = ['<context>'];

    const block = (tag, value) => {
        const text = String(value ?? '').trim();
        if (!text) return;
        lines.push(`<${tag}>`);
        lines.push(text);
        lines.push(`</${tag}>`);
    };

    const joined = parts => parts.map(part => String(part ?? '').trim()).filter(Boolean).join('\n\n');

    block('character_card', joined([fields.description, fields.personality, fields.scenario]));
    block('character_lore', (Array.isArray(subjectLore) ? subjectLore : [])
        .filter(entry => String(entry?.content ?? '').trim())
        .map(entry => `### ${String(entry?.title ?? 'Entry').trim()}\n${String(entry.content).trim()}`)
        .join('\n\n'));
    block('lore', joined([worldInfo.before, worldInfo.after]));
    block('chat', story);
    lines.push('</context>');

    // The task comes last and names its subject - the one question the
    // long context above must not bury. A hand-edited task that forgot
    // the macro still gets the name asked for.
    let tail = String(task ?? '');
    if (!/\{\{\s*subject\s*\}\}/i.test(tail)) tail += `\n\nThe character to describe: ${name}`;
    tail = tail.replace(/\{\{\s*subject\s*\}\}/gi, name);

    return {
        systemPrompt: PORTRAIT_SYSTEM_PROMPT,
        prompt: `${lines.join('\n')}\n\n${tail}`.trim(),
    };
}

/**
 * The story as the request's story block: every turn with its speaker's
 * name, cleaned the way the chat cleans it. Whole turns only - the budget
 * drops the oldest, never a slice.
 *
 * @param {Array<{name?:string, mes?:string, is_user?:boolean, is_system?:boolean}>} messages
 * @param {{budget?:number, clean?:Function|null}} [options]
 *        `clean` runs per turn the way the chat does (async is fine).
 * @returns {Promise<string>}
 */
export async function buildStoryBlock(messages, { budget = storyBudget(), clean = null } = {}) {
    const entries = [];
    for (const message of Array.isArray(messages) ? messages : []) {
        if (!message || typeof message !== 'object' || message.is_system) continue;

        let text = String(message.mes ?? '');
        if (typeof clean === 'function') {
            text = String(await clean(text, { isUser: !!message.is_user }) ?? text);
        }
        text = text.trim();
        if (!text) continue;

        const name = String(message.name ?? '').trim() || (message.is_user ? 'User' : 'Narrator');
        entries.push(`${name}: ${text}`);
    }

    const ceiling = Math.max(0, Number(budget) || 0);
    const picked = [];
    let used = 0;
    for (let i = entries.length - 1; i >= 0; i -= 1) {
        const cost = entries[i].length + 2;
        if (picked.length && used + cost > ceiling) break;
        picked.unshift(entries[i]);
        used += cost;
    }
    return picked.join('\n\n');
}

/**
 * The entries about one subject - the portrait's missing half. The keyword
 * scan only sees the last messages and many cards opt out of its surface
 * entirely, so the subject's own entry can be absent from the activated
 * lore at draw time however rich it is. Here the NAME decides: every
 * active-book entry keyed, titled or written about the subject goes in -
 * the subject's own entries first, and never cut by the budget.
 *
 * @param {string} subject the character asked for ("Mike", "Anna Astor")
 * @param {Array<{comment?:string, key?:string[], keysecondary?:string[], content?:string, order?:number, disabled?:boolean}>} entries
 * @param {{budget?:number}} [options] `budget` caps the written-about
 *        extras; keyed and titled entries are immune.
 * @returns {Array<{title:string, content:string, rank:number}>}
 */
export function subjectLore(subject, entries, { budget = 12000 } = {}) {
    const aliases = subjectAliases(subject);
    if (!aliases.length || !Array.isArray(entries)) return [];

    const picked = [];
    for (const entry of entries) {
        const content = String(entry?.content ?? '').trim();
        if (!content) continue;

        const keys = [...(entry?.key ?? []), ...(entry?.keysecondary ?? [])];
        const title = String(entry?.comment ?? '').trim();
        let rank = -1;
        if (keys.some(key => mentions(key, aliases))) rank = 0;
        else if (mentions(title, aliases)) rank = 1;
        else if (mentions(content, aliases)) rank = 2;
        if (rank < 0) continue;

        picked.push({ title: title || 'Entry', content, rank, order: Number(entry?.order) || 0, disabled: !!entry?.disabled });
    }

    // A disabled entry is a draft, never the live file: it joins only when
    // nothing enabled is the subject's OWN file (keyed or titled for them) -
    // so a character whose cast entry sits switched off still gets drawn,
    // and a live file always wins over a draft one.
    const covered = picked.some(item => !item.disabled && item.rank <= 1);
    const usable = picked.filter(item => !item.disabled || (!covered && item.rank <= 1));
    usable.sort((a, b) => a.rank - b.rank || Number(a.disabled) - Number(b.disabled) || b.order - a.order);

    const kept = [];
    let used = 0;
    for (const item of usable) {
        const cost = item.title.length + item.content.length + 2;
        if (item.rank <= 1 || used + cost <= budget) {
            kept.push(item);
            used += cost;
        }
    }
    return kept;
}

/**
 * The names one subject answers to: the whole name, every word of it, and
 * any quoted nickname inside it ("Michael 'Mike' Johanson" answers to all
 * three). Two letters or more - a one-letter alias matches everything.
 *
 * @param {string} subject
 * @returns {string[]}
 */
function subjectAliases(subject) {
    const text = String(subject ?? '').trim();
    if (!text) return [];

    const aliases = new Set();
    const add = value => {
        const word = String(value ?? '').trim();
        if (word.length >= 2) aliases.add(word);
    };

    add(text);
    for (const match of text.matchAll(/['"\u2018\u2019\u201C\u201D]([^'"\u2018\u2019\u201C\u201D]{2,})['"\u2018\u2019\u201C\u201D]/g)) add(match[1]);
    for (const word of text.split(/[^\p{L}\p{N}]+/u)) add(word);

    return [...aliases];
}

/** Does this text say any of the subject's names - as whole words? */
function mentions(text, aliases) {
    const body = String(text ?? '');
    if (!body) return false;
    return aliases.some(alias => {
        const safe = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp(`(^|[^\\p{L}\\p{N}])${safe}(?![\\p{L}\\p{N}])`, 'iu').test(body);
    });
}

/**
 * Reads the LLM's answer: the one description. Fences, wrapping quotes
 * and any leading label ("Look:", "Kika:") are shed; lines join with a
 * space. A runaway answer is cut at the last sentence end near the cap -
 * a comma serves when the answer is one long phrase list - never mid-word.
 *
 * @param {string} text the raw answer
 * @returns {{ok:true, look:string}|{ok:false, error:string}}
 */
export function parsePortraitReply(text) {
    let lines = String(text ?? '')
        .replace(/```[a-z]*\n?/gi, '')
        .split(/\r?\n/)
        .map(part => part.trim())
        .filter(Boolean);

    if (!lines.length) return { ok: false, error: 'the answer came back empty' };

    lines[0] = lines[0].replace(/^[A-Za-z][\w' -]{0,39}:\s+/, '');
    let line = lines.join(' ').replace(/\s+/g, ' ').trim();

    if (/^(["'])[\s\S]*\1$/.test(line)) line = line.slice(1, -1).trim();
    line = line.replace(/[,;]+$/, '');

    if (line.length > 700) {
        const head = line.slice(0, 700);
        const sentence = Math.max(head.lastIndexOf('. '), head.lastIndexOf('; '));
        const comma = head.lastIndexOf(', ');
        const cut = sentence > 250 ? sentence + 1 : comma > 250 ? comma : 700;
        line = head.slice(0, cut).trim().replace(/[,;]+$/, '');
    }

    if (!line) return { ok: false, error: 'the answer came back empty' };
    return { ok: true, look: line };
}

/**
 * Words that mark a phrase as below-the-waist, a carried object, or a
 * pose - things the poster's crop cannot show and the look line should
 * never carry to the image model. Whole words, case-insensitive. "hips"
 * rides along because a whole-word "hip" lets the plural slip past.
 */
const PHRASE_STOPWORDS = [
    'skirt', 'skirts', 'trousers', 'pants', 'jeans', 'shorts', 'leggings', 'stockings', 'tights',
    'hem', 'kilt', 'boots', 'shoes', 'sandals', 'geta', 'zori', 'heels', 'barefoot', 'feet', 'foot',
    'legs', 'thighs', 'knees', 'hip', 'hips',
    'sword at', 'dagger at', 'holster', 'scabbard', 'sheath', 'cane', 'staff', 'bag', 'basket',
    // The flavor the look keeps and the picture cannot show: what sits in
    // the hands and how the body stands - the crop is a bust, and a posed
    // arm breaks the tight silhouette the cutout keys.
    'standing', 'stands', 'walking', 'sitting', 'kneeling', 'leaning', 'leans', 'perched',
    'crouching', 'crouched', 'reclining', 'lying', 'arms crossed', 'arms folded',
    'hands on hips', 'hand on hip',
    'holding', 'holds', 'held', 'carry', 'carries', 'carrying', 'carried', 'clutching', 'clutches',
    'gripping', 'grips', 'grasping', 'wielding',
    'in his hand', 'in her hand', 'in one hand', 'in their hands',
    'from his hand', 'from her hand',
    'around his neck', 'around her neck', 'under his arm', 'under her arm',
    'at his side', 'at her side', 'slung',
];

const STOPWORD_RE = PHRASE_STOPWORDS.map(word => new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i'));

/**
 * The look as the image prompt wears it: any clause the model would draw
 * below the waist, in the hands or in a pose is dropped, never the whole
 * look. Clauses are comma, semicolon and sentence pieces alike - the look
 * is free text now. The saved look stays whole - this is phrasing for the
 * picture, not a rewrite of the character. When the filter would leave
 * almost nothing standing, the look comes back untouched.
 *
 * @param {string} look the saved look
 * @returns {string}
 */
export function portraitPhrasing(look) {
    const text = String(look ?? '').trim();
    const phrases = text.split(/[,;.]+/).map(part => part.trim()).filter(Boolean);
    const kept = phrases.filter(part => !STOPWORD_RE.some(pattern => pattern.test(part)));
    return kept.length >= 3 ? kept.join(', ') : text;
}

/**
 * The style record behind a stored style text - the preset it matches, or
 * a plain record for a hand-written style: no scene ground of its own and
 * an average key. The dropdown is only a lens on the stored text; the
 * compile and the key read this.
 */
export function portraitStyleRecord(styleText, presets = PORTRAIT_STYLE_PRESETS) {
    const text = String(styleText ?? '').trim();
    const record = presets.find(item => item.text.trim() === text);
    if (record) return record;
    return { id: '', name: 'Custom', text, cutout: true, cutoutTolerance: 45, scene: '' };
}

/**
 * The style the mode wants on its shelf: one the mode does not list moves
 * to the nearest listed style (the ids are unique, so "nearest" is the
 * head of the list) - and a hand-written style stays exactly where it is:
 * hands are never touched.
 */
export function nearestListedStyle(styleText, cutout, presets = PORTRAIT_STYLE_PRESETS) {
    const text = String(styleText ?? '').trim();
    const record = presets.find(item => item.text.trim() === text);
    if (!record) return text;

    const listed = presets.filter(item => (cutout ? item.cutout : true));
    if (listed.includes(record)) return text;
    return String((listed[0] || record).text);
}

/**
 * The cutout's ground, chosen AGAINST the look line: a ground the look
 * mentions by colour is not a ground for it ("green eyes" keeps the green
 * off the table). White garments defeat a white ground - a chroma ground
 * gives the key a distance no flood can mistake - and when every ground
 * is taken, plain white stands.
 *
 * @param {string} look the saved look line
 * @returns {string} the ground's name
 */
export function portraitGround(look) {
    const text = String(look ?? '');
    for (const ground of PORTRAIT_GROUNDS) {
        if (!ground.avoid.test(text)) return ground.name;
    }
    return 'pure white';
}

/**
 * The final image prompt, in the order the model weighs best: the style's
 * medium, then the look, then the frame clause LAST - framing and
 * backdrop belong to the closing words. The cutout frame demands the flat
 * white ground the key eats; the scene frame leaves the ground to the
 * style's own backdrop words.
 *
 * @param {string} look the saved look line (or the edited one)
 * @param {string} style the user's style (settings.portraitStyle)
 * @param {{cutout?:boolean, scene?:string}} [options]
 *        `cutout` picks the frame; `scene` is the style's backdrop clause
 *        for scene mode.
 * @returns {string}
 */
export function compilePortraitPrompt(look, style = '', { cutout = true, scene = '' } = {}) {
    const prefix = String(style ?? '').trim().replace(/[.\s]+$/, '');
    const line = portraitPhrasing(look).replace(/[.\s]+$/, '');

    // The style is a prefix that introduces its answer: a colon already
    // does ("... Character:"), a full sentence earns one ("... shading. Character:").
    const lead = !prefix ? '' : /:$/.test(prefix) ? prefix : `${prefix}. Character:`;

    // A line already wearing its style is never dressed twice.
    const bare = prefix.toLowerCase().replace(/:$/, '');
    const body = lead && !line.toLowerCase().startsWith(bare) ? `${lead} ${line}` : line;

    const frame = cutout
        ? portraitCutoutFrame(portraitGround(String(look ?? '')))
        : [PORTRAIT_FRAME_SCENE, String(scene ?? '').trim()].filter(Boolean).join(' ');

    return body ? `${body}. ${frame}` : frame;
}
