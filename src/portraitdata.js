/**
 * The portrait maker's half: the request the LLM receives and the answer
 * read back. Pure - no DOM, no SillyTavern. The caller gathers the context
 * blocks (the card's fields, the world info SillyTavern's own scan
 * activates, the whole story) and this file shapes them into one request
 * in blocks named the way SillyTavern names its own prompt variables.
 *
 * The `look` that comes back is the character's appearance as plain prose -
 * never of a drawing - and it is kept in the chat's metadata: redraws reuse
 * it, and the Library's appearance tab will read it when that day comes.
 */

import { compileBgPrompt } from './prompts.js';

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
 * One request as the LLM sees it: the rules on top, then the context in
 * named blocks. Empty blocks are dropped outright - an empty tag is just
 * noise to the reader.
 *
 * @param {{subject?:string, subjectIsCard?:boolean, fields?:{description?:string, personality?:string, scenario?:string}, worldInfo?:{before?:string, after?:string}, story?:string, systemPrompt?:string}} input
 * @returns {{systemPrompt:string, prompt:string}}
 */
export function buildPortraitRequest({
    subject = '',
    subjectIsCard = false,
    fields = {},
    worldInfo = {},
    story = '',
    systemPrompt = '',
} = {}) {
    const name = String(subject ?? '').trim();
    const lines = [];

    lines.push('<subject>');
    lines.push(
        `${name} - the one to draw. The person the user plays is never the subject. ${
            subjectIsCard
                ? 'The card describes them directly.'
                : 'The card and world info may describe the world around them; the story shows how they look.'
        }`,
    );
    lines.push('</subject>');

    const block = (tag, value) => {
        const text = String(value ?? '').trim();
        if (!text) return;
        lines.push(`<${tag}>`);
        lines.push(text);
        lines.push(`</${tag}>`);
    };

    block('charDescription', fields.description);
    block('charPersonality', fields.personality);
    block('scenario', fields.scenario);
    block('worldInfoBefore', worldInfo.before);
    block('worldInfoAfter', worldInfo.after);
    block('story', story);

    return {
        systemPrompt: String(systemPrompt ?? '').trim(),
        prompt: lines.join('\n'),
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
 * Reads the LLM's answer: one JSON object carrying `look` and `prompt`.
 * Fences and any prose around the object are shed; a balanced-object scan
 * keeps braces inside string values from ending it early.
 *
 * @param {string} text the raw answer
 * @returns {{ok:true, look:string, prompt:string}|{ok:false, error:string}}
 */
export function parsePortraitReply(text) {
    const object = firstObject(String(text ?? ''));
    if (!object) return { ok: false, error: 'no JSON object in the answer' };

    let parsed;
    try {
        parsed = JSON.parse(object);
    } catch {
        return { ok: false, error: 'the JSON object does not parse' };
    }

    const look = String(parsed?.look ?? '').trim().replace(/\s+/g, ' ');
    const prompt = String(parsed?.prompt ?? '').trim().replace(/\s+/g, ' ');
    if (!look) return { ok: false, error: 'the answer carries no look' };
    if (!prompt) return { ok: false, error: 'the answer carries no image prompt' };
    return { ok: true, look, prompt };
}

/**
 * The final image prompt: the look's phrasing under the style prefix. The
 * style presets end in a colon ("... Character:"), which introduces the
 * description as their answer - `compileBgPrompt` already joins that way.
 *
 * @param {string} description what the LLM wrote (or the edited look)
 * @param {string} style the user's style (settings.portraitStyle)
 * @returns {string}
 */
export function compilePortraitPrompt(description, style = '') {
    return compileBgPrompt(description, style);
}

/** The first balanced {...} in the text (string braces counted), or ''. */
function firstObject(text) {
    const start = text.indexOf('{');
    if (start < 0) return '';

    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let i = start; i < text.length; i += 1) {
        const ch = text[i];
        if (inString) {
            if (escaped) escaped = false;
            else if (ch === '\\') escaped = true;
            else if (ch === '"') inString = false;
            continue;
        }
        if (ch === '"') inString = true;
        else if (ch === '{') depth += 1;
        else if (ch === '}') {
            depth -= 1;
            if (!depth) return text.slice(start, i + 1);
        }
    }
    return '';
}
