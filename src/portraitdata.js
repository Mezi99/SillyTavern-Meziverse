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

import { DEFAULT_PORTRAIT_FRAME, PORTRAIT_GROUNDS, PORTRAIT_STYLE_PRESETS, PORTRAIT_SYSTEM_PROMPT, portraitCutoutFrame } from './prompts.js';
import { buildContextRequest } from './storycontext.js';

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
 * The portrait's own request: the story context with the look writer's
 * task and system prompt attached. A thin dress over
 * `buildContextRequest` - gathering and wiring are `storycontext.js`'s to
 * own, document and lend to other agents.
 *
 * @param {{subject?:string, fields?:object, subjectLore?:Array<object>, worldInfo?:object, story?:string, task?:string}} input
 * @returns {{systemPrompt:string, prompt:string}}
 */
export function buildPortraitRequest(input = {}) {
    return buildContextRequest({ ...input, systemPrompt: PORTRAIT_SYSTEM_PROMPT });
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
 * backdrop belong to the closing words. The framing words are the
 * caller's (`frame`, the user's tunable - hips-cropped and bottom-
 * anchored by default); the cutout frame adds the flat ground - the
 * caller's `ground` when given, the look-aware chroma pick otherwise;
 * the scene frame leaves the ground to the style's own backdrop words.
 *
 * @param {string} look the saved look line (or the edited one)
 * @param {string} style the user's style (settings.portraitStyle)
 * @param {{cutout?:boolean, scene?:string, ground?:string, frame?:string}} [options]
 *        `cutout` picks the frame; `scene` is the style's backdrop clause
 *        for scene mode; `ground` overrides the frame's ground colour;
 *        `frame` overrides the framing words.
 * @returns {string}
 */
export function compilePortraitPrompt(look, style = '', { cutout = true, scene = '', ground = '', frame = '' } = {}) {
    const prefix = String(style ?? '').trim().replace(/[.\s]+$/, '');
    const line = portraitPhrasing(look).replace(/[.\s]+$/, '');

    // The style is a prefix that introduces its answer: a colon already
    // does ("... Character:"), a full sentence earns one ("... shading. Character:").
    const lead = !prefix ? '' : /:$/.test(prefix) ? prefix : `${prefix}. Character:`;

    // A line already wearing its style is never dressed twice.
    const bare = prefix.toLowerCase().replace(/:$/, '');
    const body = lead && !line.toLowerCase().startsWith(bare) ? `${lead} ${line}` : line;

    const framing = String(frame ?? '').trim() || DEFAULT_PORTRAIT_FRAME;
    const clause = cutout
        ? portraitCutoutFrame(framing, String(ground ?? '').trim() || portraitGround(String(look ?? '')))
        : [framing, String(scene ?? '').trim()].filter(Boolean).join(' ');

    return body ? `${body}. ${clause}` : clause;
}
