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
import { reconcileWorld } from './worldidentity.js';
import { travelOffer } from './maptravel.js';
import { activeSwipeText } from './mapdata.js';
import { mapAgentSnapshot } from './map.js';
import { buildMapAgentPrompt, firstStopForReply } from './mapplaces.js';
import { mapAgentSystemPrompt } from './prompts.js';
import { settings, mapAgentAutoOn, mapAgentEveryN, mapAgentOn, mapAgentPrompt, mapMode, mapOn, mapTravelTemplate } from './settings.js';
import { chatMessages, currentChatId, on, saveWorldRecord, sendUserMessage, stComposer, worldStore } from './st.js';
import {
    cleanContext,
    cleanPlace,
    cleanWorld,
    mergeAgentAnswer, mergeWorldSpec,
    nextContextId,
    parseMapAnswer,
    resolveWorldSpec,
} from './worldspec.js';

export { cleanContext, cleanPlace, cleanWorld, mergeWorldSpec, nextContextId, parseMapAnswer, resolveWorldSpec };

const LOG = '[Meziverse map agent]';
const AGENT_ID = CONNECTION_AGENTS.some(agent => agent.id === 'mapAgent') ? 'mapAgent' : 'backgroundAgent';

/* ---------- the prompt (pure; see prompts.js) ---------- */

export const mapAgentUserPrompt = buildMapAgentPrompt;

/** The visible story excerpt for a watcher call (hidden messages never pass splitStory). */
async function readStory({ turns, budget }) {
    const messages = chatMessages();
    const selected = (turns === 0 ? messages.slice(-1) : messages).map(message => {
        const mes = activeSwipeText(message);
        return mes === message?.mes ? message : { ...message, mes };
    });
    const { history, last } = await splitStory(selected, { turns, budget });
    const story = history.map(turn => `${turn.role === 'user' ? 'User' : 'Narrator'}: ${turn.text}`).join('\n\n');
    const latest = last ? `${last.role === 'user' ? 'User' : 'Narrator'}: ${last.text}` : '';
    return { story, last: latest };
}

/* ---------- the watcher (runtime) ---------- */

let uiIsOpen = () => true;
let sinceAgent = 0;
let busy = false;
let active = null;
let generation = null;
let lastTurnSig = '';
let lastChatId = null;
let lastRequest = null;
let lastStatus = '';
let lastError = '';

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

/** A chat change forgets the pace and invalidates outstanding requests. */
export function resetMapAgentPacing() {
    active?.controller?.abort();
    active = null;
    busy = false;
    generation = null;
    sinceAgent = 0;
    lastTurnSig = '';
    lastChatId = null;
    lastStatus = '';
    lastError = '';
    lastRequest = null;
    announce('status');
}

/**
 * Wires the agent to the story. Called once at boot after the map exists.
 *
 * @param {{isOpen?:() => boolean}} parts
 */
export function initMapAgent({ isOpen } = {}) {
    if (typeof isOpen === 'function') uiIsOpen = isOpen;

    // ST emits ENDED with the chat length. STOPPED can precede ENDED,
    // and quiet/background generations do not represent narrator replies.
    on('GENERATION_STARTED', (type, options, dryRun) => {
        if (dryRun || type === 'quiet' || type === 'impersonate') return;
        generation = { chatId: currentChatId(), before: activeSwipeText(chatMessages().at(-1)) };
    });
    on('GENERATION_STOPPED', () => { generation = null; });
    on('GENERATION_ENDED', length => {
        const started = generation;
        generation = null;
        const chat = chatMessages();
        if (!started || started.chatId !== currentChatId() || started.before === activeSwipeText(chat.at(-1))) return;
        if (Number.isInteger(length) && length !== chat.length) return;
        void mapAgentArrived();
    });
    on('CHAT_CHANGED', () => resetMapAgentPacing());

    // the HUD buttons and the Settings panel both speak through DOM events
    window.addEventListener('meziverse-map-agent', event => {
        const action = event.detail?.action;
        if (action === 'rebuild') rebuildWorld().catch(error => console.warn(`${LOG} rebuild failed`, error));
        else if (action === 'nearby') suggestNearby(event.detail.offer).catch(error => console.warn(LOG, error));
        else if (action === 'travel') {
            const { offer, edit, report } = event.detail;
            const error = submitTravel(offer, edit);
            if (error) report?.(error);
        } else if (action === 'status') announce('status');
    });
}

function autoEnabled() {
    return mapAgentOn() && mapAgentAutoOn() && mapOn() && uiIsOpen() && mapMode() === 'world3d';
}

export async function mapAgentArrived() {
    if (!autoEnabled()) {
        if (uiIsOpen() && mapOn() && mapMode() === 'world3d' && worldStore()) mapAgentSnapshot();
        return null;
    }
    try {
        return await askAgent('turn');
    } catch (error) {
        console.warn(LOG, 'the turn update failed', error);
        return null;
    }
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

export async function suggestNearby(offer) {
    if (!offer?.known || !offer.key || offer.chatId !== currentChatId() || !mapOn()
        || !uiIsOpen() || mapMode() !== 'world3d') return null;
    return askAgent('nearby', offer);
}

async function askAgent(mode, offer = null) {
    const nearby = mode === 'nearby';
    if (!mapAgentOn() || !currentChatId() || (busy && mode !== 'turn')) return null;
    const index = chatMessages().length - 1;
    const reply = chatMessages()[index];
    if (mode === 'turn' && (!reply || reply.is_user || reply.is_system)) return null;
    const snapshot = mapAgentSnapshot();
    if (!snapshot) return null;
    const chatId = currentChatId();
    if (chatId !== lastChatId) {
        if (lastChatId !== null) resetMapAgentPacing();
        lastChatId = chatId;
    }
    const stored = worldStore();
    const world = reconcileWorld(stored, snapshot);
    let anchor = null;
    if (nearby) {
        anchor = snapshot.places.find(p => p.key === offer.key && p.id === offer.id);
        if (!anchor || !snapshot.narratedKeys.has(anchor.key) || world?.expandedKeys?.includes(anchor.key)
            || Object.values(world?.context || {}).some(c => c.at === anchor.id && c.location)) return null;
        if (Object.keys(world?.context || {}).length >= 140) {
            lastStatus = 'World3D already has 140 active suggestions.';
            announce('status');
            return null;
        }
    }
    if (mode === 'turn') {
        if (snapshot.signature === lastTurnSig) return null;
        lastTurnSig = snapshot.signature;
        sinceAgent = Math.min(sinceAgent + 1, mapAgentEveryN());
        const expanded = new Set(Array.isArray(world?.expandedKeys) ? world.expandedKeys : []);
        anchor = firstStopForReply(snapshot, index, expanded);
        if (!anchor || sinceAgent < mapAgentEveryN()) return null;
        sinceAgent = 0;
    }
    active?.controller?.abort();
    busy = true;
    lastError = '';
    lastStatus = nearby ? `Finding places near ${anchor.name}…` : mode === 'rebuild' ? 'Map Agent: describing the world\u2026' : 'Map Agent: updating the scene\u2026';
    announce('status');
    // a provider that stalls must not lock the agent's busy flag forever: the
    // signal frees this caller after two minutes even if the wire call keeps going
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const token = { controller };
    active = token;
    const fresh = () => {
        const enabled = nearby ? mapOn() && mapMode() === 'world3d' : mode === 'rebuild' || autoEnabled();
        const valid = active === token && chatId === currentChatId() && mapAgentOn() && enabled
            && mapAgentSnapshot()?.signature === snapshot.signature && worldStore() === stored;
        if (!valid && active === token) lastStatus = 'Map changed during the request. Result discarded.';
        return valid;
    };
    const stallTimer = controller ? setTimeout(() => controller.abort(), 120000) : 0;
    try {
        const count = Math.trunc(settings().mapAgentHistory);
        const turns = Number.isFinite(count) ? Math.min(100, Math.max(0, count)) : 3;
        const read = mode === 'rebuild'
            ? await readStory({ turns: 100, budget: 24000 })
            : await readStory({ turns, budget: STORY_BUDGET });
        if (!fresh() || controller?.signal.aborted) return null;
        const request = {
            systemPrompt: mapAgentSystemPrompt({ core: mapAgentPrompt(), includeWorld: !nearby && (mode === 'rebuild' || !world), nearby, world }),
            prompt: mapAgentUserPrompt({
                mode,
                story: read.story,
                last: read.last,
                snapshot,
                world,
                anchor,
            }),
        };
        lastRequest = { ...request, mode, at: Date.now() };
        const answer = await generateOn(AGENT_ID, { ...request, signal: controller?.signal || undefined });
        if (!fresh()) return null;
        if (!answer.ok || controller?.signal.aborted) {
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
        const merged = reconcileWorld(mergeAgentAnswer(world, delta, snapshot, anchor, { nearby }), snapshot);
        const previous = resolveWorldSpec(world);
        const added = Object.keys(merged.context).filter(id => !previous.context[id]).length;
        const changed = Object.entries(merged.places).filter(([id, style]) =>
            JSON.stringify(previous.places[id]) !== JSON.stringify(style)).length;
        const designChanged = JSON.stringify(previous.world) !== JSON.stringify(merged.world);
        if (nearby && !added) {
            lastStatus = `No valid new suggestions for ${anchor.name}. Try again.`;
            return null;
        }
        const saved = saveWorldRecord(merged);
        if (saved === 'failed') throw new Error('Could not save the world to this chat.');
        const countLabel = `${added} new suggestion${added === 1 ? '' : 's'}`;
        const result = mode === 'rebuild'
            ? `${countLabel} · ${changed} place style${changed === 1 ? '' : 's'} changed · ${designChanged ? merged.world.name : 'World design unchanged'}`
            : `${countLabel} near ${anchor.name}`;
        lastStatus = saved === 'memory-only' ? 'Unsaved · ' + result : result;
        announce('updated', { saved, mode, focusKey: nearby ? anchor.key : null });
        announce('status');
        return merged;
    } catch (error) {
        if (active !== token) return null;
        lastError = String(error?.message || error);
        lastStatus = `Map Agent: ${lastError}`;
        console.warn(`${LOG} failed`, error);
        announce('status', { error: true });
        return null;
    } finally {
        if (stallTimer) clearTimeout(stallTimer);
        if (active === token) {
            active = null;
            busy = false;
            announce('status');
        }
    }
}

/* ---------- travel ---------- */

/** Re-resolve against the active chat before touching ST's composer. */
function submitTravel(offer, edit) {
    const changed = 'The map changed. Select the destination again.';
    if (!offer || offer.chatId !== currentChatId() || mapMode() !== 'world3d') return changed;
    const snapshot = mapAgentSnapshot();
    const fresh = travelOffer(snapshot, worldStore(), offer, mapTravelTemplate(offer.known));
    if (!fresh || fresh.key !== offer.key || fresh.text !== offer.text) return changed;
    if (fresh.reason) return fresh.reason;
    const box = stComposer();
    if (!box || box.disabled || box.readOnly) return 'The chat composer is unavailable.';
    const stop = document.getElementById('mes_stop');
    if ((stop && getComputedStyle(stop).display !== 'none') || document.querySelector('.mz-frame.is-generating')) {
        return 'Wait for the current response to finish.';
    }
    if (edit) {
        box.value = box.value ? box.value + '\n\n' + fresh.text : fresh.text;
        box.dispatchEvent(new Event('input', { bubbles: true }));
        announce('travel-draft');
        return '';
    }
    if (fresh.legacy) return 'Review the inferred address in a draft first.';
    if (box.value.trim()) return 'Your draft is still in the composer. Append this trip or finish the draft first.';
    const button = document.getElementById('send_but');
    if (!button || button.disabled || !sendUserMessage(fresh.text)) return 'The chat composer cannot send right now.';
    announce('travel-sent', { id: fresh.id });
    return '';
}

/** Read-only view of the world for the HUD's JSON viewer. */
export function worldRecordView() {
    return worldStore();
}

