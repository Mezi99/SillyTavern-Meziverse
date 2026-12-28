/**
 * The chat-prompt injection wiring: puts the tag instructions (always, while
 * the Meziverse scene is open) and the known-locations block (when Map is on
 * and Send map data is on) into SillyTavern's outgoing chat prompt.
 *
 * The build itself is pure (`mapprompt.js`); this file owns the ST events,
 * the atlas build, the extension-prompt key and the dev-only drift counter.
 */

import { buildAtlas, extractObservations } from './mapdata.js';
import {
    buildKnownLocations,
    buildTagAtlas,
    composeInjection,
    generationMessages,
    isStoryGeneration,
    nodeChain,
    promptKeyForOrder,
} from './mapprompt.js';
import {
    chatMessages,
    currentChatId,
    lotOverrides,
    mapVerdicts,
    on,
    personaName,
    setExtensionPrompt,
} from './st.js';
import {
    mapOn,
    mapPromptDepth,
    mapPromptOn,
    mapPromptOrder,
    tagRulesText,
} from './settings.js';

const LOG = '[Meziverse map]';
const PERF_DEBUG = typeof location !== 'undefined' && new URLSearchParams(location.search).has('mzmapperf');

let sceneOpen = () => false;
let cachedTagAtlas = () => null;
let activeKey = null;
let pending = null;
let driftChatId;
let driftTotals = { exact: 0, folded: 0, new: 0 };

/** Clears whatever extension-prompt key this module last set. */
function clearActivePrompt() {
    if (!activeKey) return;
    setExtensionPrompt(activeKey, '', 0);
    activeKey = null;
}

/** Sets one prompt at the configured depth/order, clearing the old key when order moved. */
function applyPrompt(text, depth, order) {
    const key = promptKeyForOrder(order);
    if (activeKey && activeKey !== key) setExtensionPrompt(activeKey, '', 0);
    if (!text) {
        setExtensionPrompt(key, '', depth);
        activeKey = null;
        return;
    }
    activeKey = setExtensionPrompt(key, text, depth) ? key : null;
}

function resetDebugTotals() {
    const id = currentChatId();
    if (id === driftChatId) return;
    driftChatId = id;
    driftTotals = { exact: 0, folded: 0, new: 0 };
}

/**
 * Builds the atlas from a message list, reusing the map's cached tag atlas
 * only when the whole chat is unchanged (normal and continue generations).
 */
function atlasFor(messages, { allowCache = false } = {}) {
    if (allowCache) {
        const cached = cachedTagAtlas();
        if (cached) return cached;
    }
    return buildTagAtlas(messages, { verdicts: mapVerdicts(), persona: personaName() });
}

/** Whether a node sits inside a transport's subtree (a transport itself included). */
function insideTransport(nodes, nodeId) {
    for (let at = nodes[nodeId]; at; at = at.parentId ? nodes[at.parentId] : null) {
        if (at.kind === 'mobile') return true;
    }
    return false;
}

function snapshotPre(atlas) {
    const preKeys = new Set();
    const preChains = new Map();
    if (!atlas?.nodes) return { preKeys, preChains };
    for (const id of atlas.order || []) {
        const node = atlas.nodes[id];
        if (!node || node.kind === 'mobile' || node.kind === 'transient') continue;
        if (insideTransport(atlas.nodes, id)) continue;
        preKeys.add(node.key);
        preChains.set(node.key, nodeChain(atlas, id));
    }
    return { preKeys, preChains };
}

function onGenerationStarted(type, dryRun) {
    clearActivePrompt();
    pending = null;
    if (dryRun || !sceneOpen() || !isStoryGeneration(type)) return;

    const rawChat = chatMessages();
    const messages = generationMessages(rawChat, type);
    const wantMap = mapOn() && mapPromptOn();
    const debug = PERF_DEBUG;

    let atlas = null;
    if (wantMap || debug) {
        atlas = atlasFor(messages, { allowCache: type === 'normal' || type === 'continue' });
    }

    const mapText = wantMap && atlas ? buildKnownLocations(atlas, { overrides: lotOverrides() }).text : '';
    const text = composeInjection({ rulesText: tagRulesText(), mapText });
    if (text) applyPrompt(text, mapPromptDepth(), mapPromptOrder());

    if (debug) {
        // A continue keeps its old message and appends tags; only tags beyond
        // the old count belong to this generation.
        const last = rawChat[rawChat.length - 1];
        const preTagCount = type === 'continue' && last
            ? extractObservations([last], { persona: personaName() }).length
            : 0;
        const { preKeys, preChains } = snapshotPre(atlas);
        pending = {
            chatId: currentChatId(),
            preTagCount,
            preKeys,
            preChains,
            verdicts: mapVerdicts(),
        };
    }
}

function finishGeneration(completed) {
    const p = pending;
    pending = null;
    clearActivePrompt();
    if (!p || !completed || !PERF_DEBUG) return;
    if (p.chatId !== currentChatId()) return;

    const chat = chatMessages();
    const targetIndex = chat.length - 1;
    const target = chat[targetIndex];
    if (!target || target.is_user) return;

    const observations = extractObservations(chat, { persona: personaName() });
    if (!observations.length) return;
    const atlas = buildAtlas(observations, { verdicts: p.verdicts });
    const reply = (atlas.observations || []).filter(obs =>
        obs.at?.msgIndex === targetIndex && (obs.at?.tagIndex ?? 0) >= p.preTagCount);

    const counts = { exact: 0, folded: 0, new: 0 };
    for (const obs of reply) {
        if (obs.moving || obs.transit || !obs.nodeId) continue;
        const node = atlas.nodes[obs.nodeId];
        if (!node || node.kind === 'mobile' || node.kind === 'transient') continue;
        if (insideTransport(atlas.nodes, node.id)) continue;

        const raw = String(obs.placeFull ?? '').trim();
        if (!p.preKeys.has(node.key)) counts.new += 1;
        else if (p.preChains.get(node.key) === raw) counts.exact += 1;
        else counts.folded += 1;
    }

    if (!counts.exact && !counts.folded && !counts.new) return;
    driftTotals.exact += counts.exact;
    driftTotals.folded += counts.folded;
    driftTotals.new += counts.new;
    console.debug(`${LOG}[drift] reply exact=${counts.exact} folded=${counts.folded} new=${counts.new} | totals exact=${driftTotals.exact} folded=${driftTotals.folded} new=${driftTotals.new}`);
}

/** The current token estimate for the map block shown by the settings sheet. */
export function mapPromptTokenEstimate() {
    if (!mapOn() || !mapPromptOn()) return 0;
    const atlas = atlasFor(chatMessages(), { allowCache: true });
    if (!atlas) return 0;
    return buildKnownLocations(atlas, { overrides: lotOverrides() }).tokens;
}

/**
 * Wires the injection to SillyTavern's generation events.
 *
 * @param {{isOpen?: () => boolean, cachedTagAtlas?: () => object|null}} [parts]
 *   the scene's open-state gate and the map's optional cached tag atlas
 */
export function initMapPrompt({ isOpen, cachedTagAtlas: cache } = {}) {
    if (typeof isOpen === 'function') sceneOpen = isOpen;
    if (typeof cache === 'function') cachedTagAtlas = cache;
    resetDebugTotals();

    on('GENERATION_STARTED', (type, _options, dryRun) => onGenerationStarted(type, dryRun));
    on('GENERATION_ENDED', () => finishGeneration(true));
    on('GENERATION_STOPPED', () => finishGeneration(false));

    const onChat = () => {
        clearActivePrompt();
        pending = null;
        resetDebugTotals();
    };
    on('CHAT_CHANGED', onChat);
    on('CHAT_CREATED', onChat);
}
