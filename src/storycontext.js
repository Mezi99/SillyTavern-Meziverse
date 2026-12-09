/**
 * The story context every agent reads - the portrait maker's source today,
 * Storybook's and the profile sheet's tomorrow. One place decides what a
 * question about a character is allowed to know: the card's fields, the
 * entries ABOUT the subject found by name, the world info SillyTavern's
 * own scan activates, and the whole story - wrapped as reference, with the
 * asking agent's own instructions last.
 *
 * The contract for reuse is two calls:
 *
 *     const context = await storyContext('Mike');
 *     const request = buildContextRequest({ ...context, task, systemPrompt });
 *
 * `storyContext` gathers and knows nothing about any agent; the task and
 * the system prompt are the ONLY agent-specific words, passed at compose
 * time. Everything is plain data between the two - no settings reads, no
 * SillyTavern calls inside the composer.
 */
import { cardFields, chatMessages, ctx, promptClean, worldInfoBlocks, worldInfoEntries } from './st.js';

/**
 * The story's share of one request, in characters. The request carries the
 * whole story when it can - a character mentioned only in old turns
 * matters - and drops the oldest turns only when the budget says so.
 *
 * @param {number} [maxContext] the connection's context size in tokens
 * @returns {number}
 */
export function storyBudget(maxContext) {
    const tokens = Number(maxContext) || 4096;
    return Math.min(60000, Math.max(16000, Math.round(tokens * 3)));
}

/**
 * The story as the request's story block: every turn with its speaker's
 * name, cleaned the way the chat cleans it. Whole turns only - the budget
 * drops the oldest, never a slice. Nothing of the user's own content is
 * ever stripped: whatever the chat's regexes leave, this block carries.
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
 * The entries about one subject - a story's missing half. The keyword
 * scan only sees the last messages and many cards opt out of its surface
 * entirely, so the subject's own entry can be absent from the activated
 * lore at ask time however rich it is. Here the NAME decides: every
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
 * The whole story context for one subject, gathered. Everything a
 * question about this character may know, as plain data - the fields, the
 * subject's own lore found by name, the world info SillyTavern's own scan
 * activates for this story (a dry run: nothing is injected and no event
 * fires), and the whole story within its budget. The persona is a scan
 * surface - the lorebook fires where it fires in the chat - but never
 * rides the output itself.
 *
 * @param {string} name the subject asked for
 * @returns {Promise<{subject:string, fields:{description?:string, personality?:string, scenario?:string}, subjectLore:Array<{title:string, content:string, rank:number}>, worldInfo:{before:string, after:string}, story:string}>}
 */
export async function storyContext(name) {
    const fields = cardFields() || {};
    const messages = chatMessages();
    const subject = String(name ?? '').trim();

    const worldInfo = await worldInfoBlocks({
        messages,
        globalScanData: {
            personaDescription: String(fields.persona ?? ''),
            characterDescription: String(fields.description ?? ''),
            characterPersonality: String(fields.personality ?? ''),
            characterDepthPrompt: String(fields.charDepthPrompt ?? ''),
            scenario: String(fields.scenario ?? ''),
            creatorNotes: String(fields.creatorNotes ?? ''),
            trigger: 'normal',
        },
    });

    const story = await buildStoryBlock(messages, {
        budget: storyBudget(ctx()?.maxContext),
        clean: promptClean,
    });

    // The subject's own lore, found by NAME: the scan above only sees the
    // last messages and the card opts out of its surface, so the entry a
    // question needs most is the one it is least likely to carry.
    const about = subjectLore(subject, await worldInfoEntries());

    return {
        subject,
        fields: {
            description: fields.description,
            personality: fields.personality,
            scenario: fields.scenario,
        },
        subjectLore: about,
        worldInfo,
        story,
    };
}

/**
 * One request as the LLM sees it: the context wrapped in tags - the card,
 * the subject's own lore, the lore, the whole story - and the asking
 * agent's task LAST, the name answered for there and nowhere else. Empty
 * blocks are dropped outright: an empty tag is just noise to the reader.
 * The composer is pure - the task and the system prompt are the only
 * agent-specific words.
 *
 * @param {{subject?:string, fields?:{description?:string, personality?:string, scenario?:string}, subjectLore?:Array<{title?:string, content?:string}>, worldInfo?:{before?:string, after?:string}, story?:string, task?:string, systemPrompt?:string}} input
 *        `task` may carry `{{subject}}` - it becomes the name - and a task
 *        without it gets the name appended, so the question always knows
 *        who it is asking about.
 * @returns {{systemPrompt:string, prompt:string}}
 */
export function buildContextRequest({
    subject = '',
    fields = {},
    subjectLore = [],
    worldInfo = {},
    story = '',
    task = '',
    systemPrompt = '',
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
        systemPrompt: String(systemPrompt ?? ''),
        prompt: `${lines.join('\n')}\n\n${tail}`.trim(),
    };
}
