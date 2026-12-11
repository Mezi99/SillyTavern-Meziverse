/**
 * The cast strip: one 3:5 poster for each name in the governing scene.
 *
 * Portraits belong to the chat, not the card or the extension, so their paths
 * live in `chatMetadata.meziverse.cast` and every chat can cast the same person
 * differently. Uploading goes through SillyTavern's own image endpoint; this
 * file only prepares a small WebP and then hands it over.
 */

import { castImages, castKey, castLooks, currentChatId, ctx, imageSource, imagine, imageGenerationStatus, removeCastImage, say, setCastImage, setCastLook, uploadChatPortrait } from './st.js';
import { buildPortraitRequest, compilePortraitPrompt, parsePortraitReply, parsePortraitSize, portraitStyleRecord } from './portraitdata.js';
import { storyContext } from './storycontext.js';
import { drawSize } from './imagesize.js';
import { PORTRAIT_NEGATIVE_CUTOUT } from './prompts.js';
import { generateOn } from './connections.js';
import { hueOf, initials } from './scene.js';
import { icon } from './icons.js';
import { notify } from './notify.js';
import { avatarsOn, castFramedOn, castVisibleOn, cutoutOn, entryOn, modeOn, setCastFramed, setCastVisible, settings } from './settings.js';
import { closeFloats, placeFloat, registerFloat } from './floats.js';
import { chooseLibraryFor, closeLibrary, disengageLibraryFor, groupCastLive, isLibraryOpen, libraryCandidatesFor, matchLibraryName, onLibraryChange, openLibrary, openLibraryForAlias, openLibraryNewFor, posterStateFor, resolvePosterPortrait, speechFaceFor } from './library.js';
import { blobToBase64, imageFileName, prepareImage, preparePortrait } from './imageprep.js';

const FALLBACK_FLOOR = 180;
const FALLBACK_CEILING = 500;

/* The headroom the cast track keeps for thought bubbles above the
   posters. The pane's maximum yields the same amount while thoughts
   are on stage (overlay's paneLimits), so the two never fight over
   a short window. */
let host = null;
let track = null;
let picker = null;
let observer = null;

let names = [];
let lastScene = null;
let lastSignature = '';
let lastStructure = '';
let lastNames = '';
let lastThoughts = [];
let lastTells = [];
let busyName = '';
let busyChat = null;
// What keeps the poster busy: 'upload' (a file coming in) or 'draw' (the
// portrait maker at work - its label is a cancel button).
let busyKind = '';
let pending = null;
// Where the strip was scrolled before the mask hid it, for the encore.
let savedScroll = 0;

// The draw in flight: its cancel handle, its chat, and the request that
// asked for the look (the debug view's guest in Settings).
let drawController = null;
let lastPortraitRequest = null;

// The saved-look panel: one at a time, like every other float here.
let lookPanel = null;

// The one thought bubble: its element on the frame, whose thought it
// carries, and the ledger's thoughts by avatar.
let thoughtPop = null;
let thoughtKey = '';
let thoughtByName = new Map();

// A memory's cascade lingering on its character until the next turn.
let cascadeKey = '';
let cascadeText = '';

/** Mounts the strip inside the frame's cast region. Idempotent. */
export function mountCast(element) {
    if (!element || host === element) return;
    host = element;

    track = document.createElement('div');
    track.className = 'mz-cast-track';

    picker = document.createElement('input');
    picker.type = 'file';
    picker.accept = 'image/*';
    picker.hidden = true;
    picker.setAttribute('aria-hidden', 'true');

    // The quiet door into the Character Library, pinned at the strip's
    // edge - outside the scrolling track, so it never rides along.
    const glyph = document.createElement('button');
    glyph.type = 'button';
    glyph.className = 'mz-cast-lib';
    glyph.dataset.mzCastLibrary = '';
    glyph.title = 'Character Library';
    glyph.setAttribute('aria-label', 'Character Library');
    glyph.append(icon('mz-i-library'));

    // The theatre mask left of the door: the strip's own visibility. It
    // hides the avatars and every button riding them and nothing else -
    // the faces keep working behind the curtain.
    const mask = document.createElement('button');
    mask.type = 'button';
    mask.className = 'mz-cast-mask';
    mask.dataset.mzCastMask = '';
    mask.append(icon('mz-i-mask'));

    // Two arrows walk the strip when the row runs past the screen -
    // shown only then, and never while the avatars are behind the mask.
    const prev = document.createElement('button');
    prev.type = 'button';
    prev.className = 'mz-cast-arrow is-prev';
    prev.dataset.mzCastArrow = '-1';
    prev.title = 'Scroll avatars left';
    prev.setAttribute('aria-label', 'Scroll avatars left');
    prev.append(icon('mz-i-prev'));

    const next = document.createElement('button');
    next.type = 'button';
    next.className = 'mz-cast-arrow is-next';
    next.dataset.mzCastArrow = '1';
    next.title = 'Scroll avatars right';
    next.setAttribute('aria-label', 'Scroll avatars right');
    next.append(icon('mz-i-next'));

    // The frame button beside the mask: the theme's border around every
    // poster, or none - the user's call, never automatic.
    const frame = document.createElement('button');
    frame.type = 'button';
    frame.className = 'mz-cast-frame';
    frame.dataset.mzCastFrame = '';
    frame.append(icon('mz-i-frame'));

    host.append(track, prev, next, glyph, mask, frame, picker);
    host.hidden = true;
    paintMask();
    applyCastFrame();

    host.addEventListener('click', onClick);
    picker.addEventListener('change', onFileChosen);
    document.addEventListener('click', onDocClick);

    if (typeof ResizeObserver === 'function') {
        observer = new ResizeObserver(() => refreshCastSizing());
        observer.observe(host);
    }

    window.addEventListener('resize', refreshCastSizing);
    window.addEventListener('resize', () => placeThought());

    // The thought bubble floats over the posters, on the frame: the
    // layout never knows it exists. Only one floats at a time.
    thoughtPop = document.createElement('div');
    thoughtPop.className = 'mz-thought-pop';
    thoughtPop.setAttribute('role', 'status');
    thoughtPop.hidden = true;
    const thoughtText = document.createElement('div');
    thoughtText.className = 'mz-thought-text';
    thoughtPop.append(thoughtText);
    (host.closest('.mz-frame') || host.parentElement).append(thoughtPop);
    registerFloat(closeThought);

    track.addEventListener('scroll', () => {
        closeThought();
        paintArrows();
    }, { passive: true });

    // The library window owns the stage elsewhere; a library change just
    // redraws the strip, so posters pick up their portraits and buttons.
    onLibraryChange(() => {
        lastSignature = '';
        renderCast(lastScene);
    });
}

/**
 * Draws the cast of one scene. Reuses every poster while the names and images
 * are unchanged, so streaming frames do not reload portraits.
 *
 * @param {{present?: string[]}|null} scene
 */
export function renderCast(scene) {
    if (!host) return;

    lastScene = scene && Array.isArray(scene.present) ? scene : null;
    names = lastScene ? lastScene.present.filter(Boolean) : [];

    // Avatars off: the strip draws nothing at all - no posters, no initials,
    // no thoughts or tells to hang on them - and the signature clears so
    // switching back on redraws from scratch. The pane is untouched either
    // way: the strip never owned its height.
    if (!avatarsOn()) {
        lastSignature = '';
        lastStructure = '';
        host.hidden = true;
        track.replaceChildren();
        return;
    }

    const signature = castSignature();
    if (signature === lastSignature) {
        refreshCastSizing();
        return;
    }

    lastSignature = signature;
    const structure = castStructure();
    const joined = names.join('\u0001');
    const resetScroll = joined !== lastNames;
    lastNames = joined;

    // The door and the mask stay put as long as the Avatars master switch is
    // on: the roster emptying - a scene whose only occupant is the persona,
    // which splitPresent withholds - hides the posters and nothing else,
    // exactly what the mask's own press does.
    host.hidden = false;
    host.setAttribute('aria-label', names.length ? `Cast: ${names.join(', ')}` : 'Cast');

    if (!names.length) {
        lastStructure = '';
        track.replaceChildren();
        refreshCastSizing();
        return;
    }

    // The faces changed and nothing else did: swap each poster's picture
    // with a crossfade and never tear the strip down. A speech tag mid-
    // streaming lands here - the poster blends from face to face instead of
    // snapping - and a tag whose expression resolves to the same picture
    // never even gets this far (the signature kept it out).
    if (structure === lastStructure && updateCastFaces()) {
        applyThoughts();
        applyTells();
        refreshCastSizing();
        return;
    }

    lastStructure = structure;

    const fragment = document.createDocumentFragment();

    // One character, one poster: names answering to the same library
    // record merge, labelled by the name the scene used first. The poster
    // wears the character's latest line's expression in the shown reply.
    for (const group of groupCastLive(names)) {
        fragment.append(poster(group.name, posterFace(group.name)));
    }

    track.replaceChildren(fragment);
    if (resetScroll) {
        track.scrollLeft = 0;
        savedScroll = 0;
    }

    applyThoughts();
    applyTells();
    refreshCastSizing();
    requestAnimationFrame(refreshCastSizing);
}

/** Re-lays the strip as the story last left it - what the avatars switch flips. */
export function redrawCast() {
    renderCast(lastScene);
}

/**
 * One person's avatar as the rails draw it: the chat's own portrait image
 * when the chat has one, then the library's, and just the initial letters
 * when neither has.
 *
 * @param {string} name
 * @returns {{src:string, initial:string}}
 */
export function castAvatar(name) {
    return {
        src: imageSource(resolvePosterPortrait(name, castImages())),
        initial: initials(name),
    };
}

/**
 * Attaches the ledger's private thoughts to their posters — one toggle
 * per avatar, matched by the simple, consistent name both sides carry,
 * opening a floating bubble over that poster. Reapplied whenever the
 * ledger or the cast changes; a thought with no matching avatar simply
 * stays unspoken.
 *
 * @param {object[]} profiles
 */
export function renderThoughts(profiles) {
    lastThoughts = Array.isArray(profiles) ? profiles : [];
    applyThoughts();
}

/** Puts the thought bubble away. True when one was open. */
export function closeThought() {
    if (!thoughtPop || !thoughtKey) return false;

    thoughtKey = '';
    thoughtPop.classList.remove('is-open');
    thoughtPop.hidden = true;

    for (const button of track.querySelectorAll('.mz-thought-btn')) {
        button.classList.remove('is-on');
        button.title = 'Read thought';
        button.setAttribute('aria-label', button.title);
        button.setAttribute('aria-expanded', 'false');
    }

    return true;
}

/**
 * Opens one avatar's thought over its poster. A new one always closes
 * the last, so the strip never turns into a mess of bubbles.
 */
function openThought(key) {
    const thought = thoughtByName.get(key);
    if (!thought || !thoughtPop) return;

    closeFloats(closeThought);
    closeThought();

    thoughtKey = key;
    setThoughtBody(key, thought);
    thoughtPop.hidden = false;
    placeThought();
    thoughtPop.classList.add('is-open');

    for (const button of track.querySelectorAll('.mz-thought-btn')) {
        const open = button.dataset.mzThought === key;
        button.classList.toggle('is-on', open);
        button.title = open ? 'Hide thought' : 'Read thought';
        button.setAttribute('aria-label', button.title);
        button.setAttribute('aria-expanded', String(open));
    }
}

/** The bubble sits over its poster's own space and never leaves the window. */
function placeThought() {
    if (!thoughtKey || !thoughtPop || thoughtPop.hidden) return;

    const figure = [...track.querySelectorAll('.mz-port')]
        .find(node => textOf(node.dataset.name).trim().toLowerCase() === thoughtKey);
    if (!figure) {
        closeThought();
        return;
    }

    placeFloat(thoughtPop, figure, { mode: 'over', notch: false });
}

function onDocClick(event) {
    if (!thoughtKey || !event.isTrusted) return;
    // The click that puts a memory away is not a press against its
    // cascade; the bubble it opens must outlive it.
    if (event.target.closest?.('.mz-thought-pop') || event.target.closest?.('[data-mz-thought]') || event.target.closest?.('.mz-mind')) return;
    closeThought();
}

function applyThoughts() {
    if (!host || !track) return;

    const shown = modeOn() && entryOn('profiles');
    thoughtByName = new Map();

    if (shown) {
        for (const profile of lastThoughts) {
            const key = textOf(profile.character).trim().toLowerCase();
            if (key && profile.thought && !thoughtByName.has(key)) thoughtByName.set(key, profile.thought);
        }
    }

    // A lingering cascade reads as its character's thought for the turn.
    if (cascadeKey && cascadeText) thoughtByName.set(cascadeKey, cascadeText);

    for (const figure of track.querySelectorAll('.mz-port')) {
        const key = textOf(figure.dataset.name).trim().toLowerCase();
        const toggle = figure.querySelector('.mz-thought-btn');

        // A thought with no matching avatar stays unspoken: no toggle to
        // bring one back.
        if (!thoughtByName.has(key)) {
            toggle?.remove();
            continue;
        }

        const button = toggle || thoughtToggle(key);
        if (!toggle) figure.append(button);

        const open = thoughtKey === key;
        button.classList.toggle('is-on', open);
        button.title = open ? 'Hide thought' : 'Read thought';
        button.setAttribute('aria-label', button.title);
        button.setAttribute('aria-expanded', String(open));
    }

    // The open bubble follows its thought through re-renders; a thought
    // that leaves the ledger takes its bubble with it.
    if (thoughtKey) {
        const thought = thoughtByName.get(thoughtKey);
        if (thought) {
            setThoughtBody(thoughtKey, thought);
            placeThought();
        } else {
            closeThought();
        }
    }

    refreshCastSizing();
}

/** A memory's cascade lingers on its character as a thought, opened
 *  fresh — "After the memory" — until the next turn. A character with
 *  no portrait keeps it in the mindscape alone. */
export function showCascade(name, text) {
    if (!avatarsOn()) return;
    const key = textOf(name).trim().toLowerCase();
    if (!key || !text) return;

    cascadeKey = key;
    cascadeText = text;

    applyThoughts();
    if (thoughtByName.has(key)) openThought(key);
}

/** The next turn finishes the lingering cascade. */
export function clearCascade() {
    if (!cascadeKey) return;

    cascadeKey = '';
    cascadeText = '';
    closeThought();
    applyThoughts();
}

/** The bubble's words: the thought, or the cascade that replaced it. */
function setThoughtBody(key, thought) {
    const body = thoughtPop.querySelector('.mz-thought-text');
    const cascade = key === cascadeKey;
    thoughtPop.classList.toggle('is-cascade', cascade);

    if (!cascade) {
        body.textContent = say(thought);
        return;
    }

    const label = document.createElement('b');
    label.textContent = 'After the memory';
    body.replaceChildren(label, document.createTextNode(say(cascadeText || thought)));
}

function thoughtToggle(key) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'mz-thought-btn';
    button.dataset.mzThought = key;
    button.append(icon('mz-i-thought'));
    return button;
}

function textOf(value) {
    return typeof value === 'string' ? value : '';
}

/* ---------- told lies ---------- */

// The hairline crack over a liar's portrait. It is a bonus: the mark in
// the prose carries the tell on its own.
const FRACTURE = '<svg class="mz-fracture" viewBox="0 0 100 166" preserveAspectRatio="none" aria-hidden="true">'
    + '<path d="M64 0 L56 17 L67 33 L52 52 L61 70 L46 88 L55 104 L42 124 L49 142 L40 166"/>'
    + '<path d="M52 52 L36 60 L30 76"/>'
    + '<path d="M55 104 L70 112 L74 128"/>'
    + '</svg>';

/**
 * Cracks the portraits of everyone the shown turn caught in a lie — one
 * crack per liar, whoever is on the stage. A liar who is not in the scene's
 * present keeps the mark in the prose alone. Reapplied whenever the cast
 * is redrawn.
 *
 * @param {string[]} characters
 */
export function renderTells(characters) {
    lastTells = Array.isArray(characters) ? characters : [];
    applyTells();
}

/** Lights the crack while that liar's mark has its popover open. */
export function tellTold(name, on) {
    if (!host || !track) return;

    const key = textOf(name).trim().toLowerCase();
    if (!key) return;

    for (const figure of track.querySelectorAll('.mz-port')) {
        if (textOf(figure.dataset.name).trim().toLowerCase() === key) {
            figure.classList.toggle('is-told', !!on);
        }
    }
}

function applyTells() {
    if (!host || !track) return;

    const told = new Set();
    if (modeOn()) {
        for (const name of lastTells) {
            const key = textOf(name).trim().toLowerCase();
            if (key) told.add(key);
        }
    }

    for (const figure of track.querySelectorAll('.mz-port')) {
        const key = textOf(figure.dataset.name).trim().toLowerCase();
        const has = told.has(key);
        figure.classList.toggle('has-tell', has);

        const crack = figure.querySelector('.mz-fracture');
        if (has && !crack) figure.insertAdjacentHTML('beforeend', FRACTURE);
        if (!has && crack) crack.remove();
    }
}

/** Fits poster height to the space above the pane and the available width. */
export function refreshCastSizing() {
    if (!host || host.hidden || !track || !names.length) return;

    const trackStyle = getComputedStyle(track);

    // The track reserves the pane's height at its foot, so its own inner box
    // is the only honest measure of the stage left for posters.
    const paddingTop = number(trackStyle.paddingTop);
    const paddingBottom = number(trackStyle.paddingBottom);
    const availableHeight = track.clientHeight - paddingTop - paddingBottom;

    const paddingLeft = number(trackStyle.paddingLeft);
    const paddingRight = number(trackStyle.paddingRight);
    const availableWidth = track.clientWidth - paddingLeft - paddingRight;

    const gap = number(trackStyle.columnGap) || 20;
    const count = Math.max(1, names.length);

    // Both tokens already follow the small-screen media query.
    const floor = length('--mz-port-min-h', FALLBACK_FLOOR);
    const ceiling = length('--mz-port-max-h', FALLBACK_CEILING);

    const fromHeight = Math.max(0, availableHeight - 2);
    const fromWidth = availableWidth > 0
        ? (availableWidth - gap * (count - 1)) / count / 0.6
        : ceiling;

    const height = Math.max(floor, Math.min(ceiling, fromHeight, fromWidth));
    // On the host, not the track: the arrows read it too, to stand at the
    // posters' eye line.
    host.style.setProperty('--mz-port-h', `${Math.round(height)}px`);

    host.classList.toggle('is-scroll', track.scrollWidth > track.clientWidth + 1);
    paintArrows();
}

/* ---------- the strip's visibility (the mask) ---------- */

/**
 * The mask's press: the avatars and every button riding them step out of
 * sight - the chooser and the thought bubble shut with them - while the
 * door and the mask stay. Nothing underneath is switched off: the faces
 * keep working, and the track's scroll spot is kept for the encore.
 */
function applyCastVisibility() {
    if (!host || !track) return;

    const hidden = !castVisibleOn();
    if (hidden && !host.classList.contains('is-cast-hidden')) {
        savedScroll = track.scrollLeft;
        closeChooser();
        closeThought();
    }

    host.classList.toggle('is-cast-hidden', hidden);
    paintMask();

    if (!hidden && !host.hidden) {
        track.scrollLeft = savedScroll;
        refreshCastSizing();
        requestAnimationFrame(refreshCastSizing);
    }
}

/** The mask's face: the one thing its press will do. */
function paintMask() {
    const mask = host?.querySelector('[data-mz-cast-mask]');
    if (!mask) return;

    mask.title = castVisibleOn() ? 'Hide Avatar Strip' : 'Show Avatar Strip';
    mask.setAttribute('aria-label', mask.title);
}

/** The frame button's press: every poster wears the theme's border, or none. */
function applyCastFrame() {
    if (!host) return;

    host.classList.toggle('is-framed', castFramedOn());
    paintFrame();
}

/** The frame's face: the one thing its press will do. */
function paintFrame() {
    const frame = host?.querySelector('[data-mz-cast-frame]');
    if (!frame) return;

    frame.title = castFramedOn() ? 'Unframe portraits' : 'Frame portraits';
    frame.setAttribute('aria-label', frame.title);
}

/* ---------- the strip's walk (the arrows) ---------- */

/**
 * The arrows' state: the CSS shows them only while the row overflows
 * (is-scroll), and each one dims out at the end it would walk into.
 */
function paintArrows() {
    if (!host || !track) return;

    const end = Math.max(0, track.scrollWidth - track.clientWidth);
    const prev = host.querySelector('.mz-cast-arrow.is-prev');
    const next = host.querySelector('.mz-cast-arrow.is-next');

    if (prev) {
        const atStart = track.scrollLeft <= 1;
        prev.disabled = atStart;
        prev.classList.toggle('is-off', atStart);
    }
    if (next) {
        const atEnd = track.scrollLeft >= end - 1;
        next.disabled = atEnd;
        next.classList.toggle('is-off', atEnd);
    }
}

/** Walks the strip one poster at a time, the arrow saying which way. */
function walkCast(direction) {
    if (!track || !direction) return;

    const gap = number(getComputedStyle(track).columnGap) || 20;
    const width = track.querySelector('.mz-port')?.getBoundingClientRect().width || track.clientWidth * 0.5;
    track.scrollBy({
        left: Math.sign(direction) * (width + gap),
        behavior: settings().reducedMotion ? 'auto' : 'smooth',
    });
}

/* ---------- building one poster ---------- */

function poster(name, path) {
    const figure = document.createElement('figure');
    figure.className = 'mz-port mz-port--cast';
    figure.dataset.name = name;
    figure.style.setProperty('--h', `${hueOf(name)}deg`);

    const plate = document.createElement('div');
    plate.className = 'mz-port-plate';
    plate.setAttribute('aria-hidden', 'true');

    const monogram = document.createElement('span');
    monogram.className = 'mz-port-initial';
    monogram.textContent = initials(name);

    plate.append(monogram);

    const source = imageSource(path);
    let image = null;
    let spare = null;

    if (source) {
        figure.classList.add('has-image');
        figure.dataset.mzFace = source;

        image = document.createElement('img');
        image.className = 'mz-port-img';
        image.alt = '';
        image.decoding = 'async';
        image.loading = 'lazy';
        image.src = source;
        // The first picture settles the poster - one-shot, because from
        // then on the crossfade decides which layer wears the face.
        image.addEventListener('load', () => {
            figure.classList.add('is-loaded');
            image.classList.add('is-shown');
            refreshCastSizing();
        }, { once: true });
        image.addEventListener('error', () => {
            // The path outlived its file: show the plate and offer to replace it.
            image.hidden = true;
            figure.classList.remove('has-image', 'is-loaded');
            figure.classList.add('is-empty');
        }, { once: true });

        // The spare layer a face swap crossfades through - empty and
        // invisible until a swap picks it up.
        spare = document.createElement('img');
        spare.className = 'mz-port-img';
        spare.alt = '';
        spare.decoding = 'async';
    } else {
        figure.classList.add('is-empty');
    }

    const scrim = document.createElement('div');
    scrim.className = 'mz-port-scrim';
    scrim.setAttribute('aria-hidden', 'true');

    const caption = document.createElement('figcaption');
    caption.className = 'mz-port-tag';
    caption.textContent = name;

    const attach = document.createElement('button');
    attach.type = 'button';
    attach.className = 'mz-port-attach';
    attach.dataset.mzCastAttach = name;
    attach.title = `Add ${name}'s portrait`;
    attach.setAttribute('aria-label', `Add portrait for ${name}`);

    const attachLabel = document.createElement('span');
    attachLabel.className = 'mz-port-attach-label';
    attachLabel.append(icon('mz-i-camera'));

    const attachText = document.createElement('span');
    attachText.className = 'mz-port-attach-text';
    attachText.textContent = 'Add portrait';
    attachLabel.append(attachText);

    attach.append(attachLabel);

    // The poster's library state decides its buttons: an engaged character
    // wears their library images and cannot be re-portrait here - the door
    // hides until the library is disengaged for them. Read before anything
    // appends: the buttons below all ask it.
    const state = posterStateFor(name);
    const engaged = !!state && state !== 'off';

    figure.append(plate);
    if (image) figure.append(image, spare);
    figure.append(scrim, caption, attach);

    // No portrait yet: the draw button stands under the upload offer -
    // making a face from the story is the empty poster's main event.
    if (!source && !engaged) {
        const drawLabel = document.createElement('button');
        drawLabel.type = 'button';
        drawLabel.className = 'mz-port-attach mz-port-draw';
        drawLabel.dataset.mzCastDraw = name;
        drawLabel.title = drawTitle(name);
        drawLabel.setAttribute('aria-label', drawLabel.title);

        const drawWrap = document.createElement('span');
        drawWrap.className = 'mz-port-attach-label';
        drawWrap.append(icon('mz-i-brush'));

        const drawText = document.createElement('span');
        drawText.className = 'mz-port-attach-text';
        drawText.textContent = 'Draw portrait';
        drawWrap.append(drawText);

        drawLabel.append(drawWrap);
        figure.append(drawLabel);
    }

    // The poster's button cluster: portrait in, portrait out, and the
    // Character Library door. Plain buttons for now - the arrangement
    // comes later with the visual designer.
    const tools = document.createElement('div');
    tools.className = 'mz-port-tools';

    const library = document.createElement('button');
    library.type = 'button';
    library.className = 'mz-port-tool is-lib' + (engaged ? ' is-on' : '') + (state === 'off' ? ' is-off' : '');
    library.dataset.mzCastLibAdd = name;
    library.title = state === 'off'
        ? `${name} is not using the library in this chat`
        : engaged
            ? `${state} is in the Character Library \u2014 choose which shows`
            : `Add ${name} to the library, or use an existing character`;
    library.setAttribute('aria-label', library.title);
    library.append(icon('mz-i-library'));

    if (!engaged) {
        const change = document.createElement('button');
        change.type = 'button';
        change.className = 'mz-port-tool';
        change.dataset.mzCastAttach = name;
        change.title = source ? `Change ${name}'s portrait` : `Add ${name}'s portrait`;
        change.setAttribute('aria-label', change.title);
        change.append(icon('mz-i-camera'));
        tools.append(change);

        const draw = document.createElement('button');
        draw.type = 'button';
        draw.className = 'mz-port-tool is-draw';
        draw.dataset.mzCastDraw = name;
        draw.title = drawTitle(name);
        draw.setAttribute('aria-label', draw.title);
        draw.append(icon('mz-i-brush'));
        tools.append(draw);
    }

    tools.append(library);

    if (source && !engaged) {
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'mz-port-tool is-danger';
        remove.dataset.mzCastRemove = name;
        remove.title = `Remove ${name}'s portrait`;
        remove.setAttribute('aria-label', `Remove portrait for ${name}`);
        remove.append(icon('mz-i-trash'));
        tools.append(remove);
    }

    figure.append(tools);

    if (busyName === name && busyChat === currentChatId()) {
        figure.classList.add('is-busy');
        const drawing = busyKind === 'draw';
        const busy = document.createElement(drawing ? 'button' : 'span');
        busy.className = 'mz-port-busy' + (drawing ? ' is-cancel' : '');
        busy.textContent = drawing ? 'Drawing\u2026' : 'Adding\u2026';
        if (drawing) {
            busy.type = 'button';
            busy.dataset.mzCastCancel = name;
            busy.title = 'Cancel the drawing';
            busy.setAttribute('aria-label', 'Cancel the drawing');
        }
        figure.append(busy);
    }

    return figure;
}

/* ---------- creating a portrait ---------- */

/**
 * The draw button's face: what its press will do, with the saved look
 * riding the second line so the user sees it before deciding.
 */
function drawTitle(name) {
    const look = String(castLooks()[castKey(name)]?.look ?? '').trim();
    const base = look ? `Redraw ${name}'s portrait` : `Create ${name}'s portrait`;
    return look ? `${base}\nLook: ${look}` : base;
}

/** The last request the portrait maker sent - the debug view's guest. */
export function getLastPortraitRequest() {
    return lastPortraitRequest;
}

/** Cancels the draw in flight, if any. */
function cancelDraw() {
    drawController?.abort();
}

/** The draw button's press: the saved look's panel, or the draw itself. */
function onDrawPressed(name, anchor) {
    if (!name) return;

    if (busyName) {
        if (busyName === name && drawController) cancelDraw();
        else notify('A picture is already being made.', 'warning');
        return;
    }

    const saved = castLooks()[castKey(name)];
    if (saved?.look || saved?.prompt) openLookPanel(name, anchor);
    else drawPortrait(name);
}

/**
 * The portrait maker: describe the character through the Portrait agent,
 * draw their face through Image Generation, attach it as this chat's
 * portrait. A saved look skips the description step - the face stays
 * itself - and `fresh` asks anew, replacing the look. Nothing here is a
 * watcher: every step waits for a hand.
 */
async function drawPortrait(name, { fresh = false } = {}) {
    if (!name || busyName) return;

    const status = imageGenerationStatus();
    if (!status.ok) {
        notify(status.text, 'warning');
        return;
    }

    const chat = currentChatId();
    const controller = new AbortController();
    drawController = controller;
    busyName = name;
    busyChat = chat;
    busyKind = 'draw';
    lastSignature = '';
    renderCast(lastScene);

    try {
        const saved = castLooks()[castKey(name)] || null;
        let phrasing = fresh ? '' : String(saved?.prompt || saved?.look || '').trim();

        if (!phrasing) {
            const answer = await askLook(name, controller.signal);
            if (controller.signal.aborted || !answer) return; // askLook tells why

            setCastLook(name, answer);
            phrasing = answer.prompt;
        }

        const cutout = cutoutOn();
        // The canvas the CURRENT model actually makes: Chroma and friends
        // reject sizes outside their list (a portrait that fails to draw).
        const size = await drawSize(parsePortraitSize(settings().portraitSize));
        const record = portraitStyleRecord(settings().portraitStyle);
        const drawn = await imagine({
            prompt: compilePortraitPrompt(phrasing, settings().portraitStyle, { cutout, scene: record.scene, ground: settings().portraitGround, frame: settings().portraitFrame }),
            negative: [settings().portraitNegative, cutout ? PORTRAIT_NEGATIVE_CUTOUT : '']
                .filter(Boolean).join(', '),
            width: size.width,
            height: size.height,
            signal: controller.signal,
        });

        if (controller.signal.aborted || drawn.aborted) {
            notify('The drawing was cancelled.', 'info');
            return;
        }
        if (!drawn.ok) {
            notify(drawn.error || `Could not draw a portrait for ${name}.`, 'error');
            return;
        }

        const path = await filePortrait(drawn.path, name, record);
        if (controller.signal.aborted) return;
        if (currentChatId() !== chat) {
            notify('The chat changed before the portrait was added.', 'warning');
            return;
        }
        if (!path) throw new Error('no path returned');

        announceAdded(name, setCastImage(name, path));
    } catch (error) {
        console.warn('[Meziverse] could not draw the portrait', error);
        notify(`Could not draw a portrait for ${name}.`, 'error');
    } finally {
        drawController = null;
        busyName = '';
        busyChat = null;
        busyKind = '';
        lastSignature = '';
        renderCast(lastScene);
    }
}

/**
 * The one ask: the character's look from the Portrait agent. Two attempts
 * at most - the second only when the first came back empty or refused -
 * then the failure is announced here and the draw bows out.
 */
async function askLook(name, signal) {
    const request = await portraitContext(name);
    lastPortraitRequest = request;

    let reply = await generateOn('portraitAgent', { ...request, signal });
    if (!reply.ok && !signal?.aborted) reply = await generateOn('portraitAgent', { ...request, signal });

    if (signal?.aborted) return null;
    if (!reply.ok) {
        notify(`The portrait agent did not answer: ${reply.error || 'no reason given'}`, 'error');
        return null;
    }

    const parsed = parsePortraitReply(reply.text);
    if (!parsed.ok) {
        notify('The portrait answer did not come back readable.', 'error');
        return null;
    }

    // The one line is both things: the look the chat keeps and the image
    // prompt's heart. The style carries the framing.
    return { look: parsed.look, prompt: parsed.look };
}

/**
 * The request behind the ask: the story context gathered once
 * (`storycontext.js` - the subject's own lore found by name, the card, the
 * activated lore and the whole story) with the look writer's own task on
 * top. The gathering is shared; only the task is the portrait's.
 */
async function portraitContext(name) {
    const context = await storyContext(name);
    return buildPortraitRequest({ ...context, task: settings().portraitPrompt });
}

/**
 * Files a drawn picture where chat portraits live. The generator's own
 * save is only the staging room: the bytes are fetched, shaped for the
 * poster when the generator answered with the wrong aspect, and filed
 * under `Meziverse/Chat Characters` with their own timestamped name.
 */
async function filePortrait(source, name, record = null) {
    const response = await fetch(imageSource(source));
    if (!response.ok) throw new Error(`the drawn portrait could not be read (${response.status})`);

    const blob = await response.blob();

    // The debug period's raw copy: the unprocessed drawing beside its
    // cutout, byte-for-byte as the generator left it - the samples every
    // future tuning would need.
    if (settings().keepRawPortraits) {
        const raw = await blobToBase64(blob);
        await uploadChatPortrait({
            image: raw.image,
            format: raw.format,
            filename: imageFileName(`${name}-raw`, raw.format),
        });
    }

    // The cutout: the key machinery on its own - no downloads, no packs.
    const prepared = await preparePortrait(blob, {
        cutout: cutoutOn(),
        tolerance: record?.cutoutTolerance ?? undefined,
    });
    return uploadChatPortrait({
        image: prepared.image,
        format: prepared.format,
        filename: imageFileName(name, prepared.format),
    });
}

/* ---------- the saved look (see, mend, redraw) ---------- */

function closeLookPanel() {
    lookPanel?.remove();
    lookPanel = null;
    document.removeEventListener('pointerdown', lookPanelOutside, true);
    document.removeEventListener('keydown', lookPanelKeys);
}

function lookPanelOutside(event) {
    if (lookPanel?.contains(event.target)) return;
    if (event.target.closest?.('[data-mz-cast-draw]')) return;
    closeLookPanel();
}

function lookPanelKeys(event) {
    if (event.key === 'Escape') closeLookPanel();
}

/**
 * The saved look laid out for a second opinion: read it, mend it, then
 * redraw from it or ask the portrait maker anew. An edited look is saved
 * and drawn from as it now reads - the look IS the description, and the
 * style carries the framing.
 */
function openLookPanel(name, anchor) {
    closeLookPanel();
    closeThought();
    closeChooser();

    const saved = castLooks()[castKey(name)] || {};
    const original = String(saved.look || '').trim();

    const card = document.createElement('div');
    card.className = 'mz-lookwin';

    const title = document.createElement('div');
    title.className = 'mz-lookwin-title';
    title.textContent = `${name}'s look`;

    const text = document.createElement('textarea');
    text.className = 'mz-lookwin-text';
    text.rows = 5;
    text.value = original;
    text.setAttribute('aria-label', `${name}'s saved look`);

    const again = document.createElement('button');
    again.type = 'button';
    again.className = 'mz-btn-ghost';
    again.textContent = 'Redraw with this look';
    again.addEventListener('click', () => {
        closeLookPanel();
        drawPortrait(name);
    });

    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'mz-btn-ghost';
    save.textContent = 'Save & redraw';
    save.hidden = true;
    save.addEventListener('click', () => {
        const edited = text.value.trim();
        if (!edited) return;
        setCastLook(name, { look: edited, prompt: edited });
        closeLookPanel();
        drawPortrait(name);
    });

    const anew = document.createElement('button');
    anew.type = 'button';
    anew.className = 'mz-btn-ghost';
    anew.textContent = 'Describe anew';
    anew.addEventListener('click', () => {
        closeLookPanel();
        drawPortrait(name, { fresh: true });
    });

    text.addEventListener('input', () => {
        save.hidden = text.value.trim() === original;
    });

    const row = document.createElement('div');
    row.className = 'mz-lookwin-row';
    row.append(again, save, anew);

    card.append(title, text, row);
    (host.closest('.mz-frame') || host.parentElement).append(card);

    lookPanel = card;
    placeFloat(card, anchor);
    document.addEventListener('pointerdown', lookPanelOutside, true);
    document.addEventListener('keydown', lookPanelKeys);
    text.focus();
}

/* ---------- attaching a portrait ---------- */

/* The two-Mikes chooser: which library character a one-word tag shows on
   this story's poster. One pick per chat, changeable any time. */

let chooser = null;

function closeChooser() {
    chooser?.remove();
    chooser = null;
    document.removeEventListener('pointerdown', chooserOutside, true);
    document.removeEventListener('keydown', chooserKeys);
}

function chooserOutside(event) {
    if (chooser?.contains(event.target)) return;
    closeChooser();
}

function chooserKeys(event) {
    if (event.key === 'Escape') closeChooser();
}

/** The menu's own actions: swap the showing character, or walk away. */
function onChooserClick(event) {
    const name = chooser?.dataset?.mzChooserName || '';
    const fallback = chooser?.dataset?.mzChooserDefault || '';

    const engage = event.target.closest('[data-mz-lib-engage]');
    if (engage) {
        event.preventDefault();
        const on = engage.dataset.mzLibEngage === 'on';
        closeChooser();
        if (!name) return;
        if (on) chooseLibraryFor(name, fallback || null);
        else disengageLibraryFor(name);
        redrawCast();
        return;
    }

    const pick = event.target.closest('[data-mz-chooser-pick]');
    if (pick) {
        event.preventDefault();
        const entry = pick.dataset.mzChooserPick || null;
        closeChooser();
        if (name) {
            chooseLibraryFor(name, entry);
            redrawCast();
        }
        return;
    }

    if (event.target.closest('[data-mz-chooser-add]')) {
        event.preventDefault();
        closeChooser();
        openLibraryNewFor(name);
        return;
    }

    if (event.target.closest('[data-mz-chooser-alias]')) {
        event.preventDefault();
        closeChooser();
        openLibraryForAlias(name);
        return;
    }

    const open = event.target.closest('[data-mz-chooser-open]');
    if (open) {
        event.preventDefault();
        const target = open.dataset.mzChooserOpen;
        closeChooser();
        if (target) openLibrary(target);
    }
}

function openChooser(button, name, match, candidates) {
    closeChooser();

    const off = posterStateFor(name) === 'off';
    const shown = match?.record || candidates[0] || null;

    const menu = document.createElement('div');
    menu.className = 'mz-chooser';
    menu.dataset.mzChooserName = name;
    menu.dataset.mzChooserDefault = shown?.name || '';

    const head = document.createElement('p');
    head.className = 'mz-chooser-head';
    head.textContent = off
        ? `"${name}" is not using the library:`
        : candidates.length
            ? `"${name}" shows:`
            : `"${name}" is not in the library:`;
    menu.append(head);

    for (const record of candidates) {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'mz-chooser-row' + (!off && record === match?.record ? ' is-on' : '');
        row.dataset.mzChooserPick = record.name;
        row.textContent = record.name;
        if (!off && record === match?.record) row.append(icon('mz-i-check'));
        menu.append(row);
    }

    // The library on/off for this one name, this one chat - only where
    // there is something to switch off or back on.
    if (off || candidates.length) {
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'mz-chooser-row is-quiet';
        toggle.dataset.mzLibEngage = off ? 'on' : 'off';
        toggle.append(icon(off ? 'mz-i-check' : 'mz-i-eye-off'), document.createTextNode(
            off ? 'Use the library for this one again' : 'Don\u2019t use the library for this one'));
        menu.append(toggle);
    }

    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'mz-chooser-row';
    add.dataset.mzChooserAdd = '';
    add.append(icon('mz-i-plus'), document.createTextNode('Add as new character\u2026'));
    menu.append(add);

    // The other save: this name answers to someone already saved.
    const alias = document.createElement('button');
    alias.type = 'button';
    alias.className = 'mz-chooser-row';
    alias.dataset.mzChooserAlias = '';
    alias.append(icon('mz-i-bond'), document.createTextNode('Use an existing character\u2026'));
    menu.append(alias);

    if (match?.record) {
        const page = document.createElement('button');
        page.type = 'button';
        page.className = 'mz-chooser-row';
        page.dataset.mzChooserOpen = match.record.name;
        page.append(icon('mz-i-library'), document.createTextNode('Open page'));
        menu.append(page);
    }

    // Inside the scene's frame, so the menu sits above the stage - the
    // scene root is its own high stack and would swallow a body-level one.
    (button.closest('.mz-frame') || document.body).append(menu);
    menu.addEventListener('click', onChooserClick);

    const rect = button.getBoundingClientRect();
    const left = Math.max(8, Math.min(rect.right - menu.offsetWidth, window.innerWidth - menu.offsetWidth - 8));
    const top = Math.min(rect.bottom + 6, window.innerHeight - menu.offsetHeight - 8);
    menu.style.left = `${left}px`;
    menu.style.top = `${Math.max(8, top)}px`;

    chooser = menu;
    document.addEventListener('pointerdown', chooserOutside, true);
    document.addEventListener('keydown', chooserKeys);
}

function onClick(event) {
    const toggle = event.target.closest('[data-mz-thought]');
    if (toggle) {
        const key = toggle.dataset.mzThought;
        if (thoughtKey === key) closeThought();
        else openThought(key);
        return;
    }

    const glyph = event.target.closest('[data-mz-cast-library]');
    if (glyph) {
        event.preventDefault();
        // The door toggles like the top-bar pill used to: the window's own
        // press-outside close leaves the door to open and shut it.
        if (isLibraryOpen()) closeLibrary();
        else openLibrary();
        return;
    }

    const mask = event.target.closest('[data-mz-cast-mask]');
    if (mask) {
        event.preventDefault();
        setCastVisible(!castVisibleOn());
        applyCastVisibility();
        return;
    }

    const frame = event.target.closest('[data-mz-cast-frame]');
    if (frame) {
        event.preventDefault();
        setCastFramed(!castFramedOn());
        applyCastFrame();
        return;
    }

    const arrow = event.target.closest('[data-mz-cast-arrow]');
    if (arrow) {
        event.preventDefault();
        walkCast(Number(arrow.dataset.mzCastArrow) || 0);
        return;
    }

    const draw = event.target.closest('[data-mz-cast-draw]');
    if (draw) {
        event.preventDefault();
        onDrawPressed(draw.dataset.mzCastDraw, draw);
        return;
    }

    const cancel = event.target.closest('[data-mz-cast-cancel]');
    if (cancel) {
        event.preventDefault();
        cancelDraw();
        return;
    }

    const library = event.target.closest('[data-mz-cast-lib-add]');
    if (library) {
        event.preventDefault();
        const name = library.dataset.mzCastLibAdd;
        const match = matchLibraryName(name);
        const candidates = libraryCandidatesFor(name)?.candidates || [];

        // The chooser always decides - swap, on/off, add as new, use an
        // existing character, or walk into the page. A fresh name gets
        // the same menu: its two saves deserve a choice. (Adding as new
        // promotes whatever portrait this chat carries, so the library
        // shows the face the user already picked.)
        openChooser(library, name, match, candidates);
        return;
    }

    const attach = event.target.closest('[data-mz-cast-attach]');
    if (attach) {
        event.preventDefault();
        choose(attach.dataset.mzCastAttach);
        return;
    }

    const remove = event.target.closest('[data-mz-cast-remove]');
    if (remove) {
        event.preventDefault();
        forget(remove.dataset.mzCastRemove);
    }
}

function choose(name) {
    if (!picker || busyName) return;
    pending = { name, chatId: currentChatId() };
    picker.value = '';
    picker.click();
}

async function onFileChosen() {
    const file = picker?.files?.[0] || null;
    const request = pending;

    pending = null;
    if (picker) picker.value = '';
    if (!file || !request) return;

    if (currentChatId() !== request.chatId) {
        notify('The chat changed before the portrait was added.', 'warning');
        return;
    }

    if (!file.type.startsWith('image/')) {
        notify('That file is not an image.', 'error');
        return;
    }

    busyName = request.name;
    busyChat = request.chatId;
    busyKind = 'upload';
    lastSignature = '';
    renderCast(lastScene);

    try {
        const prepared = await prepareImage(file);

        if (currentChatId() !== request.chatId) {
            notify('The chat changed before the portrait was added.', 'warning');
            return;
        }

        const path = await uploadChatPortrait({
            image: prepared.image,
            format: prepared.format,
            filename: imageFileName(request.name, prepared.format),
        });

        if (!path) throw new Error('no path returned');

        if (currentChatId() !== request.chatId) {
            notify('The chat changed before the portrait was added.', 'warning');
            return;
        }

        const status = setCastImage(request.name, path);
        announceAdded(request.name, status);
    } catch (error) {
        console.warn('[Meziverse] could not attach the portrait', error);
        notify(`Could not add a portrait for ${request.name}.`, 'error');
    } finally {
        busyName = '';
        busyChat = null;
        busyKind = '';
        lastSignature = '';
        renderCast(lastScene);
    }
}

function forget(name) {
    if (!name || busyName) return;

    const status = removeCastImage(name);
    if (status === 'failed') return;

    notify(`Portrait removed for ${name}.`, 'info');
    lastSignature = '';
    renderCast(lastScene);
}

/* ---------- small helpers ---------- */

/**
 * Says how attaching a portrait went. The one case worth calling out is a
 * portrait stored only in memory: it is on screen now, but SillyTavern could
 * not be asked to write the chat, so it will be gone on reload.
 */
function announceAdded(name, status) {
    if (status === 'saved') {
        notify(`Portrait added for ${name}.`, 'success');
        return;
    }

    if (status === 'memory-only') {
        notify(`Portrait added for ${name}, but it could not be saved and will be lost on reload.`, 'warning');
        return;
    }

    notify(`Could not add a portrait for ${name}.`, 'error');
}

/**
 * What the strip's DOM hangs on: the roster, each poster's portrait and
 * library state, the busy badge - everything but the FACE a poster wears.
 * A change here rebuilds the strip; a face-only change crossfades in
 * place (updateCastFaces).
 */
function castStructure() {
    const images = castImages();
    const chat = currentChatId() || '';
    const busy = busyName && busyChat === chat ? busyName : '';
    const cast = names
        .map(name => `${name}\u0002${resolvePosterPortrait(name, images)}\u0002${posterStateFor(name)}\u0002${posterFace(name) ? 1 : 0}`)
        .join('\u0001');

    return `${chat}\u0003${busy}\u0003${cast}`;
}

/**
 * Everything the strip shows, faces included - the gate that keeps a
 * speech tag from touching the DOM at all when it resolves to the picture
 * already on the poster (a character without sprites must not refresh
 * just because someone spoke).
 */
function castSignature() {
    const images = castImages();
    const chat = currentChatId() || '';
    const busy = busyName && busyChat === chat ? busyName : '';
    const cast = names
        .map(name => `${name}\u0002${resolvePosterPortrait(name, images)}\u0002${posterStateFor(name)}\u0002${posterFace(name)}`)
        .join('\u0001');

    return `${chat}\u0003${busy}\u0003${cast}`;
}

/* ---------- the posters' expressions ---------- */

// The shown reply's latest expression per speaker - what the posters wear.
let lastExpressions = new Map();

/**
 * Hands the strip the shown reply's speech expressions: each character
 * wears their latest line's (neutral when they have not spoken). Keys are
 * every name a speaker answers to, so an aliased voice finds its poster.
 */
export function setCastExpressions(speeches) {
    const map = new Map();
    for (const speech of speeches || []) {
        const key = castKey(speech.character || '');
        if (!key) continue;

        const expression = String(speech.expression || '').trim();
        map.set(key, expression);
        const match = matchLibraryName(speech.character);
        if (match?.record) map.set(castKey(match.record.name), expression);
    }
    lastExpressions = map;
}

/** The expression a poster wears right now, or '' for a silent one. */
function expressionFor(name) {
    if (!lastExpressions.size) return '';

    const match = matchLibraryName(name);
    const keys = [castKey(name)];
    if (match?.record) keys.push(castKey(match.record.name));

    for (const key of keys) {
        const hit = lastExpressions.get(key);
        if (hit) return hit;
    }
    return '';
}

/**
 * The image a poster shows: the speaker's latest expression through the
 * library chain, the chat face for a character the library does not own,
 * and the plain portrait when nothing resolves. The strip wears every
 * image the way main always did - cover, filling the frame - so the
 * poster's buttons always sit over the image.
 */
function posterFace(name) {
    const face = speechFaceFor(name, expressionFor(name));
    return face.src ? face.src : resolvePosterPortrait(name, castImages());
}

/* ---------- the posters' faces: swaps without a snap ---------- */

// One running swap per poster - figure -> { phase, queued, seq } - so a
// face arriving mid-swap never stacks two fades.
const faceSwaps = new WeakMap();

/* The crossfade length lives in CSS (like the background's) so the
   animation and the JS fallback timer cannot disagree. Reduced motion
   sets the token to 0 on #mz-root. */
function portXfadeMs() {
    const raw = host ? getComputedStyle(host).getPropertyValue('--mz-port-xfade') : '';
    const ms = Number.parseFloat(raw);
    return Number.isFinite(ms) ? ms : 400;
}

/* Decode before fading: an undecoded sprite can land after the fade has
   begun and pop into view. A broken picture answers false - the poster
   keeps the face it wears - and a stalled one must not hold the swap. */
function readyImage(src) {
    return new Promise(resolve => {
        const probe = new Image();
        let settled = false;
        const done = ok => {
            if (settled) return;
            settled = true;
            resolve(ok);
        };
        probe.addEventListener('load', () => {
            const decoded = typeof probe.decode === 'function' ? probe.decode() : Promise.resolve();
            decoded.catch(() => {}).then(() => done(true));
        });
        probe.addEventListener('error', () => done(false));
        probe.src = src;
        setTimeout(() => done(true), 4000);
    });
}

/**
 * Crossfades a poster to a new picture: the incoming layer fades in over
 * the still fully opaque outgoing one, so the blend never dips through the
 * poster's own colour - the background's crossfade in miniature. Rapid
 * speech tags queue only the newest face, and a face still decoding steps
 * aside for a newer one, so a turn shuffle never paints a stale picture.
 */
function swapPosterFace(figure, src) {
    if (!figure || figure.dataset.mzFace === src) return;

    const layers = figure.querySelectorAll('.mz-port-img');
    if (layers.length < 2) return; // an empty poster's furniture is the rebuild's to change

    figure.dataset.mzFace = src;

    let state = faceSwaps.get(figure);
    if (!state) {
        state = { phase: '', queued: '', seq: 0 };
        faceSwaps.set(figure, state);
    }

    // A fade on screen finishes before anything else lands on it; a face
    // still decoding is dropped for the newer one.
    if (state.phase === 'fade') {
        state.queued = src;
        return;
    }

    runPosterSwap(figure, src, state);
}

function runPosterSwap(figure, src, state) {
    const seq = ++state.seq;
    state.phase = 'decode';
    state.queued = '';

    readyImage(src).then(ok => {
        if (seq !== state.seq) return; // a newer face took over while decoding

        if (!ok) {
            state.phase = '';
            return;
        }

        const layers = figure.querySelectorAll('.mz-port-img');
        const shown = figure.querySelector('.mz-port-img.is-shown');
        const front = shown || layers[0];
        const back = front === layers[0] ? layers[1] : layers[0];

        back.src = src;
        back.hidden = false;

        // The incoming layer starts hidden and rises: forcing layout
        // commits opacity 0 with no transition; the .is-in class then lets
        // the crossfade run from 0 to 1 on the next style recalc.
        back.classList.remove('is-in', 'is-shown', 'is-out');
        back.style.transition = 'none';
        back.style.opacity = '0';
        void back.offsetWidth;
        back.style.transition = '';
        front.after(back);

        // A real picture stands the plate down (a first load that errored
        // left the monogram up).
        figure.classList.add('has-image', 'is-loaded');
        figure.classList.remove('is-empty');

        const duration = portXfadeMs();
        let timer = 0;
        let onEnd = null;
        let finished = false;

        const commit = () => {
            if (finished) return;
            finished = true;
            if (timer) clearTimeout(timer);
            if (onEnd) back.removeEventListener('transitionend', onEnd);

            back.classList.remove('is-in', 'is-out');
            back.style.transition = '';
            back.style.opacity = '';
            back.classList.add('is-shown');

            if (front !== back) {
                front.classList.remove('is-shown', 'is-in', 'is-out');
                front.style.transition = '';
                front.style.opacity = '0';
                front.removeAttribute('src');
            }

            // The newest queued face fades from here.
            state.phase = '';
            const next = state.queued;
            state.queued = '';
            if (next && next !== src) runPosterSwap(figure, next, state);
        };

        if (duration === 0) {
            commit();
            return;
        }

        state.phase = 'fade';

        back.classList.add('is-in');
        void back.offsetWidth;
        back.style.opacity = '1';

        // The outgoing layer leaves too - the sprites are transparent
        // cutouts, and holding the old silhouette opaque until commit
        // popped one frame of the pane wherever the poses differ. It
        // holds through the crossfade's first stretch, then fades out
        // over the tail, finishing with the incoming layer.
        if (front !== back) {
            front.classList.remove('is-shown');
            front.classList.add('is-out');
        }

        onEnd = event => {
            if (event.target === back && event.propertyName === 'opacity') commit();
        };
        back.addEventListener('transitionend', onEnd);
        timer = setTimeout(commit, duration + 200); // hidden tabs can skip transitionend
    });
}

/**
 * Faces changed and nothing else: swap each poster's picture in place,
 * with the crossfade, and never tear the strip down. False when the track
 * does not hold exactly this cast (a roster change), so the caller
 * rebuilds.
 */
function updateCastFaces() {
    const groups = groupCastLive(names);
    const posters = [...track.children];

    if (posters.length !== groups.length) return false;
    if (groups.some((group, index) => posters[index].dataset.name !== group.name)) return false;

    groups.forEach((group, index) => swapPosterFace(posters[index], imageSource(posterFace(group.name))));
    return true;
}

function number(value) {
    const parsed = parseFloat(value);
    return Number.isFinite(parsed) ? parsed : 0;
}

function length(token, fallback) {
    const raw = getComputedStyle(host).getPropertyValue(token).trim();
    const value = parseFloat(raw);
    return Number.isFinite(value) ? value : fallback;
}
