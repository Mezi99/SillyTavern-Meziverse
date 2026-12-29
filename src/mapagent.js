/**
 * The Map Agent: a quiet watcher that reads the story and writes the 3D
 * world's renderable spec for the world3d lab.
 *
 * Same engine as the Music DJ: its own switch, pace, prompt reset and LLM
 * call riding `generateOn('mapAgent', ...)` (see connections.js). The story
 * is read through `splitStory`, so hidden / summarized messages never reach
 * it and the user's prompt regexes apply exactly as in the main chat.
 *
 * Nothing here guesses a genre, an atmosphere or a building's shape from the
 * story text: the agent writes all of it into a bounded JSON world spec
 * (world / places / context). This module parses, validates, clamps and merges
 * that answer into `chatMetadata.meziverse.world` (st.js worldStore /
 * saveWorldRecord). Coordinates are never written by the agent - the renderer
 * owns positions; only the agent's look and placement hints are taken.
 */

import { CONNECTION_AGENTS, generateOn } from './connections.js';
import { splitStory, STORY_BUDGET } from './history.js';
import { mapAgentSnapshot } from './map.js';
import { mapAgentSystemPrompt } from './prompts.js';
import { mapAgentAutoOn, mapAgentEveryN, mapAgentOn, mapAgentPrompt, mapMode, mapOn, mapTravelTemplate } from './settings.js';
import { chatMessages, currentChatId, on, saveWorldRecord, sendUserMessage, worldStore } from './st.js';
import {
    cleanContext,
    cleanPlace,
    cleanWorld,
    mergeWorldSpec,
    nextContextId,
    parseMapAnswer,
    resolveWorldSpec,
} from './worldspec.js';

export { cleanContext, cleanPlace, cleanWorld, mergeWorldSpec, nextContextId, parseMapAnswer, resolveWorldSpec };

const LOG = '[Meziverse map agent]';
const AGENT_ID = CONNECTION_AGENTS.some(agent => agent.id === 'mapAgent') ? 'mapAgent' : 'backgroundAgent';

/* ---------- the prompt (pure) ---------- */

const placeLines = places => (places || []).map(p => [
    p.id,
    p.name,
    p.level === 0 ? 'world-region' : p.level === 1 ? 'city' : p.kind || 'place',
    p.indoor === 'outdoor' ? 'outdoor' : p.indoor === 'indoor' ? 'indoor' : '',
    p.parent ? `in ${p.parent}` : '',
    p.now ? 'NOW' : '',
    p.scenes ? `${p.scenes} scenes` : '',
].filter(Boolean).join(' | ')).join('\n');

const contextLines = context => Object.values(context || {})
    .map(c => `${c.id} | ${c.name} | ${c.kind} | at ${c.at} ${c.dir} ${c.dist} | ${c.description}`)
    .join('\n');

/**
 * The Map Agent's user prompt. One builder for both hands (rebuild reads the
 * whole visible chat; turn reads the last turns) so the contract never drifts.
 *
 * @param {object} input
 * @param {'rebuild'|'turn'} input.mode
 * @param {string} input.story
 * @param {string} input.last
 * @param {object|null} input.snapshot mapAgentSnapshot()
 * @param {object|null} input.world existing stored record
 * @param {{id:string,name:string,description:string}|null} [input.traveledTo]
 */
export function mapAgentUserPrompt({ mode, story, last, snapshot, world, traveledTo }) {
    const places = snapshot?.places || [];
    const now = snapshot?.now || null;
    const current = resolveWorldSpec(world);
    const parts = [];
    parts.push(`<task>${mode === 'rebuild'
        ? 'REBUILD the whole world from the story and every place below. Write the world block, a places entry for every story place that matters, and 8 to 18 context places around them (neighbour buildings, shops, landmarks - each with a 1-2 sentence description).'
        : 'TURN update: describe only what changed in the latest turn - the current place if it is new or its look needs a correction, the weather or time of day if it shifted, and up to 3 new context places that came into view. Keep every existing id.'}</task>`);
    const meta = [
        snapshot?.date ? `date: ${snapshot.date}` : '',
        snapshot?.time ? `time: ${snapshot.time}` : '',
        snapshot?.weather ? `weather: ${snapshot.weather}` : '',
        now ? `now: ${now.id} (${now.name})` : '',
    ].filter(Boolean).join(' | ');
    if (meta) parts.push(`<sceneNow>${meta}</sceneNow>`);
    parts.push(`<places>\n${placeLines(places) || '(no places tagged yet)'}\n</places>`);
    if (Object.keys(current.context).length) parts.push(`<worldContext>\n${contextLines(current.context)}\n</worldContext>`);
    if (world && Object.keys(current.places).length) {
        parts.push(`<worldNow>${JSON.stringify({ world: current.world, places: current.places }).slice(0, 6000)}</worldNow>`);
    }
    if (traveledTo) {
        parts.push(`<traveledTo id="${traveledTo.id}">${traveledTo.name}: ${traveledTo.description}</traveledTo>\nThe user travelled to this context place. If the new scene in the story is there, promote it: find the matching place id in <places> (usually the NOW place) and return it in "promote": [{"atlasId":"...","contextId":"${traveledTo.id}"}].`);
    }
    parts.push(`<story>\n${story || '(no story yet)'}\n</story>`);
    if (last) parts.push(`<latestTurn>\n${last}\n</latestTurn>`);
    return parts.join('\n\n');
}

/** The visible story excerpt for a watcher call (hidden messages never pass splitStory). */
async function readStory({ turns, budget }) {
    const { history, last } = await splitStory(chatMessages(), { turns, budget });
    const story = history.map(turn => `${turn.role === 'user' ? 'User' : 'Narrator'}: ${turn.text}`).join('\n\n');
    const latest = last ? `${last.role === 'user' ? 'User' : 'Narrator'}: ${last.text}` : '';
    return { story, last: latest };
}

/* ---------- the watcher (runtime) ---------- */

let uiIsOpen = () => true;
let sinceAgent = 0;
let busy = false;
let lastTurnSig = '';
let lastChatId = null;
let lastRequest = null;
let lastStatus = '';
let lastError = '';
let pendingTravel = null;

/** Event broadcast so the map window/HUD and world3d update after a write. */
function announce(type, extra = {}) {
    try {
        if (type === 'status' && typeof window !== 'undefined') {
            window.__mzMapAgentStatus = { status: lastStatus, error: lastError, busy };
        }
        window.dispatchEvent(new CustomEvent('meziverse-world', { detail: { type, ...extra } }));
    } catch { /* no window in tests */ }
}

/** The last Map Agent request verbatim (Settings viewer). */
export function getLastMapRequest() {
    return lastRequest;
}

/** The current agent status line for the world3d HUD. */
export function mapAgentStatus() {
    return { status: lastStatus, error: lastError, busy };
}

/** A chat change forgets the pace and any pending travel. */
export function resetMapAgentPacing() {
    sinceAgent = 0;
    lastTurnSig = '';
    lastChatId = null;
    pendingTravel = null;
}

/** Records the destination the user chose in the travel card. */
export function markTravelTarget(id) {
    const ctx = worldStore()?.context?.[id];
    pendingTravel = ctx ? { id, name: ctx.name || 'Place', description: ctx.description || '' } : null;
    if (pendingTravel) announce('travel-pending', { id });
}

/** The context place waiting for the story's next scene (or null). */
export function pendingTravelTarget() {
    return pendingTravel;
}

/**
 * Wires the agent to the story. Called once at boot after the map exists.
 *
 * @param {{isOpen?:() => boolean}} parts
 */
export function initMapAgent({ isOpen } = {}) {
    if (typeof isOpen === 'function') uiIsOpen = isOpen;

    on('GENERATION_ENDED', mapAgentArrived);
    on('GENERATION_STOPPED', mapAgentArrived);
    on('CHAT_CHANGED', () => resetMapAgentPacing());

    // the HUD buttons and the Settings panel both speak through DOM events
    window.addEventListener('meziverse-map-agent', event => {
        const action = event.detail?.action;
        if (action === 'rebuild') rebuildWorld().catch(error => console.warn(`${LOG} rebuild failed`, error));
        else if (action === 'travel') {
            const id = event.detail?.id;
            if (id) {
                const sent = travelToPlace(id);
                if (!sent) {
                    lastError = 'Could not send the travel message through the chat composer.';
                    lastStatus = `Map Agent: ${lastError}`;
                    announce('status', { error: true });
                }
            }
        } else if (action === 'status') announce('status');
    });
}

/** One AI reply landed: at the set pace, ask for a turn update. */
export function mapAgentArrived() {
    if (!mapAgentOn() || !mapAgentAutoOn() || !mapOn() || !uiIsOpen()) return;
    if (mapMode() !== 'world3d') return;
    sinceAgent += 1;
    const everyN = mapAgentEveryN();
    if (sinceAgent < everyN) return;
    sinceAgent = 0;
    askAgent('turn').catch(error => console.warn(`${LOG} the turn update failed`, error));
}

/** The manual rebuild button: describe every known place at once. */
export async function rebuildWorld() {
    if (!mapAgentOn()) {
        lastStatus = 'Map Agent is switched off in Settings.';
        announce('status');
        return null;
    }
    return askAgent('rebuild');
}

async function askAgent(mode) {
    if (!mapAgentOn() || busy || !currentChatId()) return null;
    const snapshot = mapAgentSnapshot();
    if (!snapshot) return null;
    const chatId = currentChatId();
    if (chatId !== lastChatId) {
        lastChatId = chatId;
        lastTurnSig = '';
        pendingTravel = null;
    }
    if (mode === 'turn' && snapshot.signature === lastTurnSig) return null;
    busy = true;
    lastError = '';
    lastStatus = mode === 'rebuild' ? 'Map Agent: describing the world\u2026' : 'Map Agent: updating the scene\u2026';
    announce('status');
    // a provider that stalls must not lock the agent's busy flag forever: the
    // signal frees this caller after two minutes even if the wire call keeps going
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const stallTimer = controller ? setTimeout(() => controller.abort(), 120000) : 0;
    try {
        const read = mode === 'rebuild'
            ? await readStory({ turns: 100, budget: 24000 })
            : await readStory({ turns: 3, budget: STORY_BUDGET });
        const world = worldStore();
        const traveled = pendingTravel;
        const request = {
            systemPrompt: mapAgentSystemPrompt({ core: mapAgentPrompt() }),
            prompt: mapAgentUserPrompt({
                mode,
                story: read.story,
                last: mode === 'turn' ? read.last : '',
                snapshot,
                world,
                traveledTo: traveled,
            }),
        };
        lastRequest = { ...request, mode, at: Date.now() };
        const answer = await generateOn(AGENT_ID, { ...request, signal: controller?.signal || undefined });
        if (!answer.ok) {
            lastError = answer.error === 'cancelled'
                ? 'the call timed out or was cancelled.'
                : answer.error || 'The Map Agent call failed.';
            lastStatus = `Map Agent: ${lastError}`;
            console.warn(`${LOG} call failed`, answer.error);
            announce('status', { error: true });
            return null;
        }
        const delta = parseMapAnswer(answer.text);
        if (!delta) {
            lastError = 'The answer had no readable JSON.';
            lastStatus = 'Map Agent: the answer had no readable JSON.';
            announce('status', { error: true });
            return null;
        }
        const knownIds = new Set(snapshot.places.map(p => p.id));
        const merged = mergeWorldSpec(world, delta, { mode, knownIds });
        const saved = saveWorldRecord(merged);
        lastTurnSig = snapshot.signature;
        if (traveled && !merged.context[traveled.id]) pendingTravel = null;
        lastStatus = `World updated (${saved})${mode === 'rebuild' ? ' \u00b7 rebuilt' : ''}`;
        announce('updated', { saved, mode });
        announce('status');
        return merged;
    } catch (error) {
        lastError = String(error?.message || error);
        lastStatus = `Map Agent: ${lastError}`;
        console.warn(`${LOG} failed`, error);
        announce('status', { error: true });
        return null;
    } finally {
        if (stallTimer) clearTimeout(stallTimer);
        busy = false;
        announce('status');
    }
}

/* ---------- travel ---------- */

/**
 * The message the Travel button sends: the editable template with {name} and
 * {description} filled in. Empty when the context place is gone.
 */
export function travelMessageFor(id) {
    const record = worldStore();
    const ctx = record?.context?.[id];
    if (!ctx) return '';
    const name = typeof ctx.name === 'string' && ctx.name.trim() ? ctx.name.trim() : 'that place';
    const description = typeof ctx.description === 'string' ? ctx.description.trim() : '';
    const template = mapTravelTemplate();
    return template
        .replace(/\{name\}/g, name)
        .replace(/\{description\}/g, description)
        .replace(/\{summary\}/g, record?.world?.summary || '')
        .trim();
}

/**
 * Send the travel message through SillyTavern's own composer (so generation,
 * streaming and regexes run exactly as a typed message). Returns false when
 * the place is gone or the composer is missing.
 */
export function travelToPlace(id) {
    const message = travelMessageFor(id);
    if (!message) return false;
    markTravelTarget(id);
    const sent = sendUserMessage(message);
    if (sent) {
        lastStatus = 'Travelling\u2026';
        announce('status');
        announce('travel-sent', { id });
    }
    return sent;
}

/** Read-only view of the world for the HUD's JSON viewer. */
export function worldRecordView() {
    return worldStore();
}

