/**
 * Threads / Last seen HUD: the character-view pair beside the cartouche,
 * the thread chip and its picker/details panel, the two extra Layers rows,
 * the Who-list buttons in the place card, the legend groups, the live
 * region, and the top-right menu minimise control.
 *
 * The map's pure character data lives in mapthreads.js; drawing and stage
 * overlays live in mapthreadsoverlay.js. This module owns only interaction
 * state and its DOM. Nothing here is persisted except the viewer's
 * top-right menu preference (localStorage, best-effort).
 */

import {
    buildLastSeen,
    buildThreads,
    metaLine,
    ordinalLabel,
    personKey,
    summaryLine,
} from './mapthreads.js';

const esc = value => String(value ?? '').replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
const MENU_KEY = 'mz.map.menuMin';
const STOP_PREVIEW = 8;

const ICON = {
    thread: '<svg class="mz-thread-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 17c4-1 3-7 8-8s5-4 8-5"/><path d="m16 3 4 1-1 4"/></svg>',
    pin: '<svg class="mz-thread-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s6-5.5 6-10.4A6 6 0 0 0 6 10.6C6 15.5 12 21 12 21z"/><circle cx="12" cy="10.3" r="2.2"/></svg>',
    chev: '<svg class="mz-thread-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
    chevR: '<svg class="mz-thread-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>',
    menu: '<svg class="mz-thread-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
    x: '<svg class="mz-thread-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>',
    search: '<svg class="mz-thread-svg" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.4"/><path d="m16 16 4.2 4.2"/></svg>',
    check: '<svg class="mz-thread-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4.5 4.5L19 7"/></svg>',
};

function paintEl(el, markup) {
    if (!el || el.__mzPaint === markup) return false;
    el.__mzPaint = markup;
    el.innerHTML = markup;
    return true;
}

function readMenuPref() {
    try {
        return globalThis.localStorage?.getItem(MENU_KEY) === '1';
    } catch {
        return false;
    }
}

function writeMenuPref(on) {
    try {
        globalThis.localStorage?.setItem(MENU_KEY, on ? '1' : '0');
    } catch {
        /* a private window keeps the preference until it closes */
    }
}

function placeNodeName(atlas, nodeId) {
    return atlas?.nodes?.[nodeId]?.name || '';
}

function parentName(atlas, nodeId) {
    const node = atlas?.nodes?.[nodeId];
    const parent = node?.parentId ? atlas.nodes[node.parentId] : null;
    return parent?.name || '';
}

/**
 * @param {object} options
 * @param {HTMLElement} options.winEl map window element
 * @param {HTMLElement} options.stage map stage element
 * @param {object} options.els map.js element cache
 * @param {() => void} options.closeLayers close the Layers/Style popover
 * @param {(nodeKey:string) => void} options.onPanTo select and pan to a place
 * @param {() => void} options.onChange map-affecting state changed
 */
export function createThreadsUi({ winEl, stage, els, closeLayers = () => {}, onPanTo = () => {}, onChange = () => {} }) {
    const state = {
        mode: null,            // null | 'thread' | 'last'
        threadKey: '',
        threadName: '',
        threadInitial: '',
        chipHidden: false,
        panel: null,           // null | 'people' | 'details'
        query: '',
        menuMin: readMenuPref(),
        inside: false,
    };
    let data = {
        atlas: null,
        layout: null,
        activeLayout: null,
        derived: null,
        threads: { people: [], byKey: {} },
        lastSeen: { groups: [], byNode: {} },
    };
    let opener = null;

    /* ---------- mount our DOM beside the existing map HUD ---------- */

    const hud = document.createElement('div');
    hud.className = 'mz-thread-hud';
    hud.innerHTML = '<div class="mz-thread-row"></div><div class="mz-thread-chipwrap"><div data-mz-thread-chip></div><div data-mz-thread-panel></div></div>';
    const row = hud.querySelector('.mz-thread-row');
    const chipBox = hud.querySelector('[data-mz-thread-chip]');
    const panelBox = hud.querySelector('[data-mz-thread-panel]');
    const chipWrap = hud.querySelector('.mz-thread-chipwrap');
    const cart = els.cart || winEl.querySelector('[data-mz-map-cart]');
    if (cart) {
        cart.parentNode.insertBefore(hud, cart);
        row.appendChild(cart);
    } else {
        stage.prepend(hud);
    }
    const pair = document.createElement('div');
    pair.className = 'mz-thread-pair';
    pair.setAttribute('role', 'group');
    pair.setAttribute('aria-label', 'Character views');
    pair.innerHTML = `<button type="button" class="mz-thread-pairbtn" data-mz-thread-act="pair-thread">${ICON.thread}</button><button type="button" class="mz-thread-pairbtn" data-mz-thread-act="pair-last">${ICON.pin}</button>`;
    row.appendChild(pair);

    const live = document.createElement('div');
    live.className = 'mz-thread-live mz-sr-only';
    live.setAttribute('aria-live', 'polite');
    live.setAttribute('data-mz-thread-live', '');
    stage.appendChild(live);

    /* Layers rows, injected after the existing three */
    const layersPanel = winEl.querySelector('[data-mz-map-pop-panel="layers"]');
    const layersRows = document.createElement('div');
    layersRows.className = 'mz-thread-layersrows';
    if (layersPanel) layersPanel.appendChild(layersRows);

    /* top-right menu minimise */
    const top = winEl.querySelector('.mz-map-top');
    const menuIn = document.createElement('button');
    menuIn.type = 'button';
    menuIn.className = 'mz-thread-menumin';
    menuIn.dataset.mzThreadAct = 'menu-min';
    menuIn.setAttribute('aria-label', 'Hide map menu');
    menuIn.title = 'Hide map menu';
    menuIn.innerHTML = ICON.chevR;
    top?.appendChild(menuIn);
    const menuOpen = document.createElement('button');
    menuOpen.type = 'button';
    menuOpen.className = 'mz-thread-menuopen';
    menuOpen.dataset.mzThreadAct = 'menu-open';
    menuOpen.setAttribute('aria-label', 'Show map menu');
    menuOpen.title = 'Show map menu';
    menuOpen.innerHTML = `${ICON.menu}<span class="mz-thread-menubadge" hidden></span>`;
    stage.appendChild(menuOpen);

    /* ---------- helpers ---------- */

    const people = () => data.threads.people;
    const byKey = () => data.threads.byKey;
    const chosen = () => (state.threadKey ? byKey()[state.threadKey] || null : null);
    const lost = () => state.mode === 'thread' && !!state.threadKey && !chosen();
    const noPeople = () => !people().length;
    const inside = () => !!state.inside;
    const activeThread = () => (state.mode === 'thread' && !inside() ? chosen() : null);
    const activeLast = () => (state.mode === 'last' && !inside() ? data.lastSeen : null);

    function placeName(nodeId) {
        return placeNodeName(data.atlas, nodeId) || 'Unknown place';
    }

    function announce(text) {
        if (live.textContent === text) return;
        live.textContent = text;
    }

    function setStateKey(person) {
        state.threadKey = person?.key || '';
        state.threadName = person?.name || '';
        state.threadInitial = person?.initial || '';
    }

    function clearThread() {
        const was = state.threadName || chosen()?.name || 'the character';
        setStateKey(null);
        state.panel = null;
        announce(`Stopped following ${was}.`);
        onChange();
    }

    function selectPerson(key) {
        const person = byKey()[key];
        if (!person) return;
        setStateKey(person);
        state.mode = 'thread';
        state.chipHidden = false;
        state.panel = null;
        state.query = '';
        opener = chipBox.querySelector('[data-mz-thread-act="chip"]') || opener;
        announce(`Following ${person.name}. ${summaryLine(person, placeName)}.`);
        onChange();
        returnFocus();
    }

    function openPeople() {
        state.mode = 'thread';
        state.panel = 'people';
        state.query = '';
        opener = chipBox.querySelector('[data-mz-thread-act="chip"]') || opener;
        renderHud();
        focusPanel();
    }

    function openDetails() {
        state.panel = 'details';
        opener = chipBox.querySelector('[data-mz-thread-act="chip"]') || opener;
        renderHud();
        focusPanel();
    }

    function closePanel(focus = false) {
        if (!state.panel) return;
        state.panel = null;
        renderHud();
        if (focus) returnFocus();
    }

    function returnFocus() {
        const target = chipBox.querySelector('[data-mz-thread-act="chip"]') || opener || pair.querySelector('[data-mz-thread-act="pair-thread"]');
        if (target && typeof target.focus === 'function') target.focus({ preventScroll: true });
    }

    function focusPanel() {
        requestAnimationFrame(() => {
            const input = panelBox.querySelector('[data-mz-thread-find]');
            if (input) {
                input.focus({ preventScroll: true });
                return;
            }
            const row = panelBox.querySelector('.mz-thread-prow[aria-selected="true"]') || panelBox.querySelector('.mz-thread-prow') || panelBox.querySelector('.mz-thread-stoprow') || panelBox.querySelector('.mz-thread-pact button');
            if (row) row.focus({ preventScroll: true });
        });
    }

    function toggleThreadsLayer() {
        if (state.mode === 'thread') {
            state.mode = null;
            state.panel = null;
        } else {
            state.mode = 'thread';
            state.chipHidden = false;
            if (!state.threadKey && !noPeople()) state.panel = 'people';
            closeLayers();
        }
        announce(state.mode === 'thread' ? (chosen() ? `Following ${chosen().name}.` : 'Threads on. Choose a character.') : 'Threads hidden.');
        onChange();
        if (state.panel) {
            renderHud();
            focusPanel();
        }
    }

    function setLast(on) {
        if (on) {
            state.mode = 'last';
            state.panel = null;
            state.chipHidden = false;
            announce(`Showing where ${people().length} character${people().length === 1 ? ' was' : 's were'} last seen.`);
        } else {
            state.mode = null;
            announce('Last seen hidden.');
        }
        onChange();
    }

    function togglePairThread() {
        if (state.mode !== 'thread') {
            state.mode = 'thread';
            state.chipHidden = false;
            if (!state.threadKey && !noPeople()) state.panel = 'people';
            announce(chosen() ? `Following ${chosen().name}.` : 'Choose a character to follow.');
            onChange();
            if (state.panel) {
                renderHud();
                focusPanel();
            }
            return;
        }
        if (state.chipHidden) {
            state.chipHidden = false;
            state.panel = null;
        } else {
            state.panel = null;
            state.chipHidden = true;
        }
        onChange();
    }

    function togglePairLast() {
        if (state.mode === 'last') setLast(false);
        else setLast(true);
    }

    function toggleMenu() {
        state.menuMin = !state.menuMin;
        writeMenuPref(state.menuMin);
        state.panel = null;
        if (state.menuMin) closeLayers();
        syncChrome();
        applyMenuState();
        renderHud();
    }

    function pickWho(key, active) {
        const person = byKey()[key];
        if (!person) return;
        if (active) {
            clearThread();
            return;
        }
        closePanel(false);
        selectPerson(key);
    }

    /* ---------- sync / render ---------- */

    let lastLiveTitle = '';
    let lastCount = -1;

    function syncChrome() {
        stage.classList.toggle('has-cast', people().length > 0 && !inside());
        stage.classList.toggle('is-menu-min', state.menuMin);
        top?.classList.toggle('is-menu-min', state.menuMin);
        const badge = menuOpen.querySelector('.mz-thread-menubadge');
        if (badge) {
            const n = lastCount < 0 ? 0 : lastCount;
            badge.hidden = n <= 0;
            badge.textContent = String(n);
        }
    }

    function applyMenuState() {
        menuOpen.hidden = !state.menuMin;
        menuOpen.setAttribute('aria-label', 'Show map menu');
        menuOpen.title = 'Show map menu';
        menuIn.setAttribute('aria-label', 'Hide map menu');
        menuIn.title = 'Hide map menu';
    }

    function renderPair() {
        const show = people().length > 0 && !inside();
        pair.hidden = !show;
        const threadOn = state.mode === 'thread';
        const lastOn = state.mode === 'last';
        const hidden = threadOn && state.chipHidden;
        const person = chosen();
        const th = pair.querySelector('[data-mz-thread-act="pair-thread"]');
        const la = pair.querySelector('[data-mz-thread-act="pair-last"]');
        if (th) {
            th.setAttribute('aria-pressed', String(threadOn));
            const hide = threadOn && !state.chipHidden;
            let label;
            if (threadOn) label = hide ? 'Hide the character thread panel' : 'Show the character thread panel';
            else label = 'Follow a character\u2019s thread';
            th.setAttribute('aria-label', label);
            th.title = threadOn ? (hide ? 'Hide thread panel' : 'Show thread panel') : 'Threads: follow a character';
            const badge = hidden && person && !lost() ? `<span class="mz-thread-pairdisc">${esc(person.initial)}</span>` : '';
            const key = `${threadOn}|${hidden}|${person?.key || ''}|${lost() ? 1 : 0}`;
            if (th.dataset.mzSig !== key) {
                th.dataset.mzSig = key;
                th.innerHTML = `${ICON.thread}${badge}`;
            }
        }
        if (la) {
            la.setAttribute('aria-pressed', String(lastOn));
            la.setAttribute('aria-label', 'Last seen: show where each character was last seen');
            la.title = 'Last seen: show where each character was last seen';
        }
    }

    function renderChip() {
        const modeOk = state.mode === 'thread' && !inside();
        if (!modeOk || state.chipHidden || (noPeople() && !state.threadKey)) {
            paintEl(chipBox, '');
            return;
        }
        const person = chosen();
        if (!person && !state.threadKey) {
            paintEl(chipBox, `<div class="mz-thread-chip is-empty"><button type="button" class="mz-thread-chipmain" data-mz-thread-act="chip" aria-haspopup="dialog" aria-expanded="${state.panel === 'people'}" title="Follow a character: pick someone to trace through the story."><span class="mz-thread-chiptico">${ICON.thread}</span><span class="mz-thread-chiptext"><b>Follow a character</b><small>Pick someone to trace through the story</small></span><span class="mz-thread-chev">${ICON.chev}</span></button></div>`);
            return;
        }
        if (!person) {
            // Lost: the person was removed by an edit / swipe; keep their name for the way back.
            const name = state.threadName || 'Character';
            paintEl(chipBox, `<div class="mz-thread-chip is-lost"><button type="button" class="mz-thread-chipmain" data-mz-thread-act="chip" aria-haspopup="dialog" aria-expanded="${state.panel === 'people'}" title="${esc(name)} no longer appears in the story."><span class="mz-thread-chiptico">${ICON.thread}</span><span class="mz-thread-chiptext"><b>${esc(name)}</b><small>No longer appears in the story</small></span></button><button type="button" class="mz-thread-chipclear" data-mz-thread-act="clear" aria-label="Stop following ${esc(name)}" title="Stop following">${ICON.x}</button></div>`);
            return;
        }
        const line = summaryLine(person, placeName);
        const title = `${person.name}: ${line}. Appearances in story order, not a travel route.`;
        paintEl(chipBox, `<div class="mz-thread-chip"><button type="button" class="mz-thread-chipmain" data-mz-thread-act="chip" aria-haspopup="dialog" aria-expanded="${state.panel === 'details'}" title="${esc(title)}"><span class="mz-thread-chiptico">${ICON.thread}</span><span class="mz-thread-chiptext"><b>${esc(person.name)}</b><small>${esc(line)}</small></span><span class="mz-thread-chev">${ICON.chev}</span></button><button type="button" class="mz-thread-chipclear" data-mz-thread-act="clear" aria-label="Stop following ${esc(person.name)}" title="Stop following">${ICON.x}</button></div>`);
    }

    function peoplePanel() {
        const all = people();
        const q = state.query.trim().toLowerCase();
        const list = all.filter(p => !q || p.name.toLowerCase().includes(q));
        const check = all.length > 8
            ? `<label class="mz-thread-find">${ICON.search}<input type="text" data-mz-thread-find placeholder="Find a name" aria-label="Find a name" value="${esc(state.query)}" autocomplete="off"></label>`
            : '';
        const rows = list.map(p => {
            const on = state.threadKey === p.key && !lost();
            return `<button type="button" class="mz-thread-prow" role="option" data-mz-thread-person="${esc(p.key)}" aria-selected="${on}"><span class="mz-thread-disc${on ? ' is-on' : ''}">${esc(p.initial)}</span><span class="mz-thread-prowtx"><b title="${esc(p.name)}">${esc(p.name)}</b><small>${esc(metaLine(p, placeName))}</small></span>${on ? `<span class="mz-thread-check">${ICON.check}</span>` : ''}</button>`;
        }).join('');
        return `<div class="mz-thread-panel" role="dialog" aria-label="Follow a character"><h4>Follow a character</h4>${check}<div class="mz-thread-plist" role="listbox" aria-label="Characters, most recently seen first">${rows || '<p class="mz-thread-pnote">No one by that name.</p>'}</div><p class="mz-thread-pnote">Shows where they appeared, in story order. Not a travel route.</p></div>`;
    }

    function detailsPanel() {
        const person = chosen();
        if (!person) return '';
        const total = person.stops.length;
        const from = Math.max(0, total - STOP_PREVIEW);
        const rows = [];
        if (from > 0) rows.push(`<li><button type="button" disabled><span class="mz-thread-ord">\u2026</span><span class="mz-thread-stopmain"><small>${from} earlier stop${from === 1 ? '' : 's'}</small></span></button></li>`);
        for (let i = from; i < total; i += 1) {
            const nodeId = person.stops[i];
            const obs = person.stopObs[i] || {};
            const node = data.atlas?.nodes?.[nodeId];
            const where = parentName(data.atlas, nodeId);
            const date = obs.date || '';
            const sub = [where, date].filter(Boolean).join(' \u00b7 ');
            const isLast = i === total - 1;
            rows.push(`<li><button type="button" class="mz-thread-stoprow" data-mz-thread-stop="${esc(nodeId)}"><span class="mz-thread-ord${isLast ? ' is-last' : ''}">${i + 1}</span><span class="mz-thread-stopmain"><b>${esc(node?.name || 'Unknown place')}</b><small>${esc(sub)}</small></span>${isLast ? '<span class="mz-thread-lasttag">Last seen</span>' : ''}</button></li>`);
        }
        const placeLine = person.placeCount === 1 ? '1 place' : `${person.placeCount} places`;
        const appearanceLine = `${total} appearance${total === 1 ? '' : 's'}`;
        return `<div class="mz-thread-panel" role="dialog" aria-label="${esc(person.name)}: stops in order"><div class="mz-thread-panelwho"><span class="mz-thread-disc is-on">${esc(person.initial)}</span><span class="mz-thread-prowtx"><b>${esc(person.name)}</b><small>${placeLine} \u00b7 ${appearanceLine}</small></span></div><h4>Stops in order</h4><ol class="mz-thread-stops">${rows.join('')}</ol><div class="mz-thread-pact"><button type="button" data-mz-thread-act="change">Change</button><button type="button" class="is-danger" data-mz-thread-act="stop">Stop following</button></div><p class="mz-thread-pnote">Order of appearances, not travel: the line joins one place to the next they were seen at.</p></div>`;
    }

    function renderPanel() {
        if (!state.panel || inside() || state.mode === 'last') {
            paintEl(panelBox, '');
            return;
        }
        const active = document.activeElement;
        const wasSearch = active && active.matches && active.matches('[data-mz-thread-find]');
        const caret = wasSearch ? active.selectionStart : 0;
        const markup = state.panel === 'people' ? peoplePanel() : detailsPanel();
        const wrote = paintEl(panelBox, markup);
        if (wrote && wasSearch) {
            const input = panelBox.querySelector('[data-mz-thread-find]');
            if (input) {
                input.focus({ preventScroll: true });
                try { input.setSelectionRange(caret, caret); } catch { /* not a text input after a state change */ }
            }
        }
    }

    function renderLayersRows() {
        const dis = noPeople();
        const hide = inside();
        const threadOn = state.mode === 'thread';
        const lastOn = state.mode === 'last';
        const p = chosen();
        const helper = dis ? 'No named characters in the story yet' : 'Follow one character through the places they appear';
        let sub = '';
        if (threadOn && !dis) {
            if (p && !lost()) sub = `<button type="button" class="mz-thread-layersub has" data-mz-thread-act="open-picker"><span class="mz-thread-disc is-on">${esc(p.initial)}</span><b>${esc(p.name)}</b><em>Change</em></button>`;
            else sub = `<button type="button" class="mz-thread-layersub" data-mz-thread-act="open-picker">${ICON.thread}<b>Choose a character</b><em>\u2192</em></button>`;
        }
        const markup = `<button type="button" class="mz-map-row mz-thread-layerrow" data-mz-thread-act="toggle-threads" aria-pressed="${threadOn && !dis}" ${dis ? 'disabled aria-disabled="true"' : ''} ${hide ? 'hidden' : ''}><span class="mz-thread-keyico is-accent">${ICON.thread}</span><span class="mz-map-rowtext">Threads<small>${helper}</small></span><span class="mz-map-switch" aria-hidden="true"></span></button>${sub}${sub ? '' : ''}<button type="button" class="mz-map-row mz-thread-layerrow" data-mz-thread-act="toggle-last" aria-pressed="${lastOn && !dis}" ${dis ? 'disabled aria-disabled="true"' : ''} ${hide ? 'hidden' : ''}><span class="mz-thread-keyico is-accent">${ICON.pin}</span><span class="mz-map-rowtext">Last seen<small>${dis ? 'No named characters in the story yet' : 'Show where each character was last seen'}</small></span><span class="mz-map-switch" aria-hidden="true"></span></button>`;
        const wrote = paintEl(layersRows, markup);
        if (wrote) {
            // A hidden sub row must not leave a gap when Threads is off.
            const subEl = layersRows.querySelector('.mz-thread-layersub');
            if (!sub && subEl) subEl.remove();
        }
    }

    function renderHud() {
        renderPair();
        renderChip();
        renderPanel();
        renderLayersRows();
        applyMenuState();
        syncChrome();
    }

    /** Update live region texts when data changes the chosen person's state. */
    let wasLost = false;
    function noteLost() {
        const nowLost = lost();
        if (nowLost && !wasLost && state.threadName) announce(`${state.threadName} no longer appears in the story.`);
        wasLost = nowLost;
    }

    /* ---------- place card and legend decoration ---------- */

    function presentPeople(nodeId) {
        const counts = data.derived?.present?.[nodeId] || {};
        return Object.entries(counts)
            .map(([name, count]) => ({ key: personKey(name), name, count, person: byKey()[personKey(name)] || null }))
            .filter(x => x.key)
            .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    }

    function decorateDetail(nodeId = '') {
        const box = els.detail?.querySelector('.mz-map-who');
        if (!box || !nodeId) return;
        const all = presentPeople(nodeId);
        const shown = all.slice(0, 6);
        const more = all.length - shown.length;
        const active = state.mode === 'thread' && state.threadKey && !lost() ? state.threadKey : '';
        const html = shown.map(({ key, name, count, person }) => {
            const on = active === key;
            const initial = person?.initial || (Array.from(name.trim())[0] || '?').toUpperCase();
            const label = on ? `Showing ${name}'s thread. Click to stop following.` : `Follow ${name}'s thread (${count} ${count === 1 ? 'scene' : 'scenes'})`;
            return `<button type="button" class="mz-thread-wbtn${on ? ' is-on' : ''}" data-mz-thread-who="${esc(key)}" aria-pressed="${on}" title="${esc(label)}" aria-label="${esc(label)}"><span class="mz-thread-disc">${esc(initial)}</span><span class="mz-thread-wbtnname">${esc(name)}</span><i>${count}</i>${on ? `<span class="mz-thread-wbtnico">${ICON.thread}</span>` : ''}</button>`;
        }).join('') + (more > 0 ? `<button type="button" class="mz-thread-wbtn mz-thread-wmore" data-mz-thread-act="open-picker">+${more} more</button>` : '');
        if (box.__mzHtml !== html) {
            box.__mzHtml = html;
            box.innerHTML = html;
        }
        const sect = box.closest('.mz-map-sect');
        if (sect && !sect.querySelector('.mz-thread-whohint')) {
            const hint = document.createElement('p');
            hint.className = 'mz-thread-whohint';
            hint.textContent = 'Tap a name to follow their thread on the map.';
            sect.appendChild(hint);
        }
    }

    function decorateLegend() {
        const keyEl = els.key;
        if (!keyEl) return;
        keyEl.querySelector('.mz-thread-keygroups')?.remove();
        const open = keyEl.querySelector('.mz-map-keyhead')?.getAttribute('aria-expanded') === 'true';
        const person = activeThread();
        const last = activeLast();
        let html = '';
        if (open && person) {
            html = `<div class="mz-thread-kg"><div class="mz-thread-kgh">Threads</div><div class="mz-thread-kr"><span class="mz-thread-ksym"><svg width="26" height="14" viewBox="0 0 26 14" aria-hidden="true"><path d="M1 11 Q13 1 25 7" fill="none" stroke="var(--mz-thread-casing)" stroke-width="4.5" stroke-linecap="round"/><path d="M1 11 Q13 1 25 7" fill="none" stroke="var(--mz-accent)" stroke-width="2" stroke-linecap="round"/><path d="m11 3.2 3.2 1.6-2.6 2.4" fill="none" stroke="var(--mz-accent)" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg></span>Order of appearances</div><div class="mz-thread-kr"><span class="mz-thread-ksym"><span class="mz-thread-ord">2</span></span>A stop (number = order, 2\u00d7 = returned)</div><div class="mz-thread-kr"><span class="mz-thread-ksym"><span class="mz-thread-disc is-on">${esc(person.initial)}</span></span>Last seen</div><div class="mz-thread-knote">Appearances in story order, not a travel route.</div></div>`;
        } else if (open && last?.groups?.length) {
            html = `<div class="mz-thread-kg"><div class="mz-thread-kgh">Last seen</div><div class="mz-thread-kr"><span class="mz-thread-ksym"><span class="mz-thread-kring"></span></span>A place where someone was last seen</div><div class="mz-thread-kr"><span class="mz-thread-ksym"><span class="mz-thread-disc is-on">A</span></span>Name tag: portrait or initial, then name</div><div class="mz-thread-knote">Only each character\u2019s most recent appearance.</div></div>`;
        }
        if (!html) return;
        keyEl.insertAdjacentHTML('beforeend', html);
    }

    /* ---------- public data and hooks ---------- */

    function setData({ atlas, layout, activeLayout, derived, inside: isInside = false, layerCount = null }) {
        const threads = buildThreads(atlas);
        data = {
            ...data,
            atlas,
            layout,
            activeLayout,
            derived,
            threads,
            lastSeen: buildLastSeen(atlas, threads),
        };
        state.inside = !!isInside;
        if (layerCount !== null) lastCount = layerCount;
        if (state.threadKey) {
            const p = byKey()[state.threadKey];
            if (p) {
                state.threadName = p.name;
                state.threadInitial = p.initial;
            }
        }
        if (!activeLayout || !data.atlas) {
            // no placed world: keep state but draw nothing
        }
        noteLost();
    }

    function reset() {
        state.mode = null;
        state.threadKey = '';
        state.threadName = '';
        state.threadInitial = '';
        state.chipHidden = false;
        state.panel = null;
        state.query = '';
        opener = null;
        wasLost = false;
        paintEl(chipBox, '');
        paintEl(panelBox, '');
    }

    function setLayerCount(n) {
        lastCount = Number.isFinite(Number(n)) ? Number(n) : -1;
        syncChrome();
    }

    function sync() {
        noteLost();
        renderHud();
    }

    function openPickerFromWho() {
        state.mode = 'thread';
        state.chipHidden = false;
        state.panel = 'people';
        state.query = '';
        onChange();
        renderHud();
        focusPanel();
    }

    /* ---------- events ---------- */

    winEl.addEventListener('click', event => {
        const personBtn = event.target.closest('[data-mz-thread-person]');
        if (personBtn) {
            selectPerson(personBtn.dataset.mzThreadPerson);
            return;
        }
        const stopBtn = event.target.closest('[data-mz-thread-stop]');
        if (stopBtn) {
            const node = data.atlas?.nodes?.[stopBtn.dataset.mzThreadStop];
            state.panel = null;
            renderHud();
            if (node) {
                onPanTo(node.key);
                returnFocus();
            }
            return;
        }
        const whoBtn = event.target.closest('[data-mz-thread-who]');
        if (whoBtn) {
            const key = whoBtn.dataset.mzThreadWho;
            const active = state.mode === 'thread' && state.threadKey === key && !lost();
            pickWho(key, active);
            return;
        }
        const actEl = event.target.closest('[data-mz-thread-act]');
        if (!actEl) return;
        const act = actEl.dataset.mzThreadAct;
        if (act === 'chip') {
            if (state.panel) {
                state.panel = null;
                renderHud();
                return;
            }
            opener = actEl;
            if (!chosen()) {
                state.panel = 'people';
                state.query = '';
                renderHud();
                focusPanel();
            } else {
                openDetails();
            }
        } else if (act === 'clear' || act === 'stop') {
            clearThread();
        } else if (act === 'change') {
            state.panel = 'people';
            state.query = '';
            renderHud();
            focusPanel();
        } else if (act === 'open-picker') {
            openPickerFromWho();
        } else if (act === 'toggle-threads') {
            toggleThreadsLayer();
        } else if (act === 'toggle-last') {
            setLast(state.mode !== 'last');
        } else if (act === 'pair-thread') {
            togglePairThread();
        } else if (act === 'pair-last') {
            togglePairLast();
        } else if (act === 'menu-min' || act === 'menu-open') {
            toggleMenu();
        }
    });

    panelBox.addEventListener('input', event => {
        const input = event.target.closest('[data-mz-thread-find]');
        if (!input) return;
        state.query = input.value;
        renderPanel();
    });

    panelBox.addEventListener('keydown', event => {
        if (!event.target.closest('.mz-thread-plist')) return;
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') return;
        const rows = [...panelBox.querySelectorAll('.mz-thread-prow')];
        if (!rows.length) return;
        event.preventDefault();
        const at = rows.indexOf(document.activeElement);
        let next = 0;
        if (event.key === 'ArrowDown') next = (at + 1 + rows.length) % rows.length;
        else if (event.key === 'ArrowUp') next = (at - 1 + rows.length) % rows.length;
        else if (event.key === 'End') next = rows.length - 1;
        rows[next].focus();
    });

    /* Outside click / map drag closes the panel; Escape closes it before the window. */
    document.addEventListener('pointerdown', event => {
        if (!state.panel || !winEl || winEl.hidden) return;
        if (event.target.closest && event.target.closest('.mz-thread-chipwrap, .mz-thread-pair, [data-mz-thread-who], [data-mz-thread-act="open-picker"]')) return;
        closePanel(false);
    }, true);

    window.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || !state.panel || !winEl || winEl.hidden) return;
        event.preventDefault();
        event.stopPropagation();
        closePanel(true);
    }, true);

    // The top-left chip sits under the cartouche; when a popover opens, the
    // panel closes so two surfaces never fight over the stage.
    winEl.addEventListener('click', event => {
        if (state.panel && event.target.closest && event.target.closest('[data-mz-map-pop], [data-mz-map-mode]')) {
            state.panel = null;
            renderHud();
        }
    });

    applyMenuState();
    syncChrome();

    return {
        state,
        setData,
        reset,
        sync,
        setLayerCount,
        decorateDetail,
        decorateLegend,
        closePanel,
        activeThread,
        activeLast,
        isThreadsOn: () => state.mode === 'thread',
        isLastOn: () => state.mode === 'last',
        isChipHidden: () => !!state.chipHidden,
        threadsData: () => data.threads,
        lastSeenData: () => data.lastSeen,
        hasPeople: () => people().length > 0,
        isLost: lost,
        /** Called by map.js when Outside data changed under the chosen name. */
        refreshActive: () => {
            noteLost();
            renderHud();
        },
        getThreadName: () => state.threadName || chosen()?.name || '',
        getThreadInitial: () => state.threadInitial || chosen()?.initial || '',
    };
}
