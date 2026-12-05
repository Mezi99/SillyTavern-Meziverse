/**
 * The Music DJ: a quiet watcher that reads each new reply and picks music to
 * match its mood.
 *
 * Deliberately independent from the background watcher: its own switch, its
 * own pace, its own editable prompt, its own LLM call - so backgrounds and
 * music can be on and off in any combination, and a later build may give
 * each its own model without touching the other.
 *
 * The protocol is Marinara's YouTube DJ contract in our own words: one JSON
 * intent (`play` / `volume` / `none`) with a mood and a search query - the
 * app searches and plays the top candidate, so the DJ never invents video
 * ids. The story arrives as the chat's own recent turns (see history.js):
 * raw, tags and all, with only the user's prompt regexes applied - the DJ
 * judges the story the way the main chat model reads it.
 *
 * The prompt core is the user's to edit; the pick style and the answer
 * format are appended by code, so no edit can break parsing - or take the
 * story's own genre out of the pick.
 *
 * Pure: the question's assembly and the answer parse have no DOM and no side
 * effects. The watcher call and the pacing below are the runtime, and the
 * player is reached only through the controller handed in.
 */

import { chatMessages, generateRaw } from './st.js';
import { splitStory } from './history.js';
import { djSystemPrompt } from './prompts.js';

const LOG = '[Meziverse music dj]';

/* ---------- the protocol (pure) ---------- */

// The DJ's words themselves - the core, the pick styles, the answer format -
// and the system-prompt stitcher live in prompts.js. What stays here is the
// question's assembly from the story and the playing track, and the parsing
// of the answer back.

/**
 * The DJ's question, as chat turns shaped like the main chat: the story's
 * recent turns in their own roles, the latest story turn as its own
 * assistant message (the turn to judge), and one user message carrying what
 * plays and - on a manual retry - the order to choose differently.
 *
 * @param {{history?:Array<{role:string, text:string}>, last?:{role:string, text:string}|null, playing?:{title?:string, channel?:string, mood?:string}|null, forceFreshPick?:boolean}} parts
 * @returns {Array<{role:string, content:string}>}
 */
export function djMessages({ history = [], last = null, playing = null, forceFreshPick = false } = {}) {
    const messages = [];

    for (const turn of history) {
        if (turn?.text) messages.push({ role: turn.role === 'user' ? 'user' : 'assistant', content: turn.text });
    }
    if (last?.text) messages.push({ role: last.role === 'user' ? 'user' : 'assistant', content: last.text });

    const lines = [];
    lines.push(playing?.title
        ? `CURRENTLY PLAYING: ${playing.title}${playing.channel ? ` - ${playing.channel}` : ''}${playing.mood ? ` (chosen for mood: ${playing.mood})` : ''}`
        : 'CURRENTLY PLAYING: nothing');
    if (forceFreshPick) {
        lines.push('FORCED FRESH PICK: the current track is rejected - choose a different, fitting one.');
    }
    lines.push('');
    lines.push(last?.text
        ? 'The assistant message just above is the latest story turn. Pick the music for it, weighing it against the recent turns before it.'
        : 'The story is just beginning. Pick the music for it.');
    messages.push({ role: 'user', content: lines.join('\n') });

    return messages;
}

/**
 * The DJ's answer, from whatever shape it came in: the JSON object found in
 * the text (fences and chatter tolerated), normalized to the one intent the
 * player understands. Anything unreadable is "none" - the DJ failing must
 * never stop the music that is already playing.
 *
 * @param {string} text
 * @returns {{action:'play'|'volume'|'none', mood:string|null, searchQuery:string|null, alternates:string[], volume:number|null}}
 */
export function parseDjAnswer(text) {
    const intent = { action: 'none', mood: null, searchQuery: null, alternates: [], volume: null };

    const json = extractObject(typeof text === 'string' ? text : '');
    if (!json) return intent;

    const action = String(json.action ?? '').trim().toLowerCase();
    intent.action = action === 'play' || action === 'volume' ? action : 'none';

    const mood = typeof json.mood === 'string' ? json.mood.trim() : '';
    intent.mood = mood || null;

    const query = typeof json.searchQuery === 'string' ? json.searchQuery.trim() : '';
    intent.searchQuery = query || null;

    // Two backup searches at most, each a distinct non-empty string. Anything
    // else the model sends is ignored rather than trusted with a search.
    if (Array.isArray(json.alternates)) {
        const seen = new Set();
        for (const value of json.alternates) {
            const alternate = typeof value === 'string' ? value.trim().slice(0, 80) : '';
            if (!alternate || seen.has(alternate)) continue;
            seen.add(alternate);
            intent.alternates.push(alternate);
            if (intent.alternates.length === 2) break;
        }
    }

    const volume = Number(json.volume);
    intent.volume = Number.isFinite(volume) && json.volume !== null && json.volume !== ''
        ? Math.max(0, Math.min(100, Math.round(volume)))
        : null;

    // A play with nothing to search is not a play.
    if (intent.action === 'play' && !intent.searchQuery) intent.action = 'none';
    // A volume with no number is not a volume.
    if (intent.action === 'volume' && intent.volume === null) intent.action = 'none';
    // The answer format says every other field is empty on a non-play.
    if (intent.action !== 'play') intent.alternates = [];

    return intent;
}

/**
 * The safety net for a model that ignores the prompt's query rules: strip
 * wrapping quotes and punctuation, collapse spaces, and - for orchestra -
 * drop the filler words that make a YouTube title match nothing. Songs keep
 * their "Artist - Title" shape and are only trimmed.
 */
const QUERY_EDGES_RE = /^[\s"'“”‘’`.,!?:;(){}\[\]-]+|[\s"'“”‘’`.,!?:;(){}\[\]-]+$/g;
const ORCHESTRA_FILLER = [
    'no copyright', 'copyright free', 'royalty free', 'instrumental',
    'extended', 'hd', '4k', '1 hour', '10 hours', 'loop',
];

export function tidyQuery(query, mode = 'orchestra') {
    let text = typeof query === 'string'
        ? query.trim().replace(QUERY_EDGES_RE, '').replace(/\s+/g, ' ').trim()
        : '';
    if (mode !== 'orchestra' || !text) return text;

    for (const phrase of ORCHESTRA_FILLER) {
        const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
        text = text.replace(new RegExp(`\\b${escaped}\\b`, 'gi'), ' ');
    }
    // Dropping a filler word can leave the comma that introduced it.
    return text.replace(/[,;:]+/g, ' ').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean).slice(0, 7).join(' ');
}

/** The first JSON object in a string - code fences and chatter tolerated. */
function extractObject(text) {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start < 0 || end <= start) return null;

    try {
        const parsed = JSON.parse(text.slice(start, end + 1));
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch {
        return null;
    }
}

/* ---------- the watcher (runtime) ---------- */

/**
 * How many story turns the DJ reads before the one it judges. Small on
 * purpose - the story is the chat's own words, so one or two turns carry the
 * scene - and tunable for small local models (Show last request shows
 * exactly what a value sends).
 */
const DJ_STORY_TURNS = 2;

let uiIsOpen = () => true;
let controller = null;
let sinceDj = 0;
let lastDjRequest = null;

/**
 * Wires the DJ to the story through the player's controller. The DJ only
 * ever asks and applies: it plays through `controller.play` and turns the
 * volume through `controller.setVolume`, and reads the settings it needs
 * through the same door. `enabled` is the floor (the player and the key);
 * `auto` is the watcher's own switch - Fresh pick works without it.
 *
 * @param {{isOpen?:() => boolean, controller:object}} parts
 */
export function initMusicDj({ isOpen, controller: player } = {}) {
    if (typeof isOpen === 'function') uiIsOpen = isOpen;
    controller = player ?? null;
}

/** A chat change forgets the pace - each chat counts its own replies. */
export function resetMusicDjPacing() {
    sinceDj = 0;
}

/**
 * One finished reply arrived: at the set pace - at most one call every N
 * replies - ask the DJ what the scene should sound like. A reply whose
 * `<music>` tag already cued a track never gets here (music.js decides).
 * The auto watcher's own switch gates this; Fresh pick does not use it.
 */
export function musicDjArrived() {
    if (!controller?.enabled?.() || !controller?.auto?.() || !uiIsOpen()) return;

    sinceDj += 1;
    const everyN = Math.max(1, Number(controller.everyN?.()) || 1);
    if (sinceDj < everyN) return;
    sinceDj = 0;

    askDj().catch(error => {
        console.warn(`${LOG} the pick failed`, error);
    });
}

/** The manual retry: the same question, with the order to choose differently. */
export async function musicDjFreshPick() {
    if (!controller?.enabled?.()) return null;
    return askDj({ forceFreshPick: true });
}

/** The last question verbatim - for the settings panel. */
export function getLastDjRequest() {
    return lastDjRequest;
}

/** Asks the DJ and applies its one intent. */
async function askDj({ forceFreshPick = false } = {}) {
    // The player's loader: from here until the answer is applied (or gone),
    // the widget says "Selecting track..." - in the player, never a toast.
    controller?.picking?.(true);
    try {
        const { history, last } = await splitStory(chatMessages(), { turns: DJ_STORY_TURNS });
        const mode = controller?.pickMode?.();
        const request = {
            systemPrompt: djSystemPrompt({ core: controller?.promptCore?.(), mode }),
            prompt: djMessages({
                history,
                last,
                playing: controller?.current?.() ?? null,
                forceFreshPick,
            }),
            // Deliberately no responseLength: on providers that count the prompt
            // against the budget, any cap this request can afford starves the
            // answer to nothing ("No message generated"). The global response
            // length is used instead, and `parseDjAnswer` extracts the JSON
            // whatever else comes with it.
        };
        lastDjRequest = request;

        // The one ride: the controller's own connection (whatever the
        // Connections tab has chosen for the Music Agent), falling back to
        // the plain call when no controller is wired.
        const answer = controller?.ask
            ? await controller.ask(request)
            : await generateRaw(request);
        if (!answer.ok) {
            console.warn(`${LOG} the watcher call failed`, answer.error);
            return null;
        }

        const intent = parseDjAnswer(answer.text);

        if (intent.action === 'volume' && intent.volume !== null) {
            controller?.setVolume?.(intent.volume);
        }
        if (intent.action === 'play') {
            // The model's query is cleaned here - not in the prompt's hands
            // alone - and each backup is cleaned the same way. A query that
            // tidies to nothing is not a play.
            const query = tidyQuery(intent.searchQuery, mode);
            if (query) {
                const alternates = [...new Set(intent.alternates.map(alternate => tidyQuery(alternate, mode)).filter(Boolean))].slice(0, 2);
                controller?.play?.(query, { mood: intent.mood, alternates });
            }
        }

        return intent;
    } finally {
        controller?.picking?.(false);
    }
}
