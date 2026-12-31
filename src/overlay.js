/**
 * The fullscreen scene: mounting, opening and closing it, the settings sheet,
 * and the reading pane's drag handle.
 *
 * The transcript itself lives in transcript.js and is wired in here; this file
 * only owns the chrome around it.
 */

import { chatMessages, currentChatId, errorText, imageGenerationStatus, on, sendUserMessage, stopGeneration, clickComposerControl, clickOptionsMenu, hasParentChat, stComposer, stDefaultBackground } from './st.js';
import { settings, saveSettings, avatarsOn, cutoutOn, entryOn, modeOn, bgAutoOn, bgImagesOn, weatherFxOn, indoorFxOn, weatherStrength, weatherDistortOn, skyBodiesOn, sceneHeaderStyle, speechFxOn, dialogueFaceMode, musicOn, musicAutoOn, musicDjOn, musicKey, musicPickMode, mapOn, mapMiniOn, mapMode, mapGroundChoice, MAP_GROUNDS, mapPromptOn, mapPromptDepth, mapPromptOrder, tagRulesText, DEFAULT_MAP_PROMPT_DEPTH, DEFAULT_MAP_PROMPT_ORDER, DEV_EXTRAS } from './settings.js';
import { weatherLabel } from './terrainweather.js';
import { getLastDjRequest } from './musicdj.js';
import {
    forceBackground,
    getLastWatcherRequest,
    pruneBranch,
    repaintBackground,
    repaintCandidate,
    setShownTurn,
    syncShownBackground,
    uiClosed,
    uiOpened,
} from './bgchain.js';
import { sceneUrl, isNoPicture } from './backgrounds.js';
import { BG_STYLE_PRESETS, DEFAULT_BG_PROMPT_ON, DEFAULT_BG_PROMPT_OFF, DEFAULT_BG_TRANSPORT_PROMPT, DEFAULT_PORTRAIT_FRAME, DEFAULT_PORTRAIT_PROMPT, DEFAULT_PORTRAIT_NEGATIVE, DEFAULT_PORTRAIT_STYLE, PORTRAIT_STYLE_PRESETS, DEFAULT_DJ_PROMPT, DEFAULT_TAG_RULES, DEFAULT_MAP_PROMPT, DEFAULT_MAP_TRAVEL_TEMPLATE, DEFAULT_MAP_RETURN_TEMPLATE } from './prompts.js';
import { getLastMapRequest } from './mapagent.js';
import { faHtml, injectSprite } from './icons.js';
import { createTranscript } from './transcript.js';
import { getLastPortraitRequest, mountCast, refreshCastSizing, renderCast, renderThoughts, renderTells, clearCascade, redrawCast, setCastExpressions } from './cast.js';
import { resolveLedger } from './ledger.js';
import { parseMessage } from './tags.js';
import { weatherPlan, indoorPlan, describeSpeeches, climatePlan, daypart, locationTagValue, moonShape, skyBody, skyStateOf, windowWeather } from './scene.js';
import { placeHtml } from './prose.js';
import { mountCues, closeMemory } from './cues.js';
import { closeFloats } from './floats.js';
import { mountMusic, musicUiClosed, musicUiOpened, refreshMusic } from './music.js';
import { mountConnections } from './connections.js';
import { nearestListedStyle } from './portraitdata.js';
import { mountMap, mapUiClosed, mapUiOpened, refreshMap, isMapWinOpen, openMapWin, closeMapWin, terrainRecordView, writeTerrainRecord, reseedTerrainRecord, rederiveTerrainRecord } from './map.js';
import { mapPromptTokenEstimate } from './mapinject.js';
import { closeLibrary, isLibraryOpen, libraryUiClosed, mountLibrary, primeSprites, refreshLibrary } from './library.js';
import {
    closeSceneReview,
    isSceneReviewOpen,
    mountSceneReview,
    openSceneReview,
    sceneReviewUiClosed,
    sceneReviewUiOpened,
} from './scenereview.js';
import { closeCard, closeDock, isCardOpen, isDockOpen, mountDock, renderDock } from './dock.js';
import { interceptToastr, notify } from './notify.js';

export const VERSION = '2.20.1';

const PANE_DEFAULT = 300;
const LOG_W_DEFAULT = 720;
const LOG_H_SHARE = 0.7;
const UI_STEPS = [0.9, 0.95, 1, 1.05, 1.1, 1.2];
const NARR_STEPS = [12, 13, 14, 15, 16, 17, 18, 18.5, 19, 20, 21, 22, 24];

/* The prose inks, as tokens on #mz-root and as keys in settings(). */
const PROSE_TOKENS = ['plain', 'q', 'em', 'strong'];
const PROSE_KEYS = { plain: 'prosePlain', q: 'proseQ', em: 'proseEm', strong: 'proseStrong' };

const THEMES = [
    { id: 'ink-jade', name: 'Jade', swatch: 'linear-gradient(90deg, #0a0e13 0 56%, #77c2aa 56%)' },
    { id: 'ink-amber', name: 'Amber', swatch: 'linear-gradient(90deg, #120d08 0 56%, #cfaa72 56%)' },
    { id: 'ink-rose', name: 'Rose', swatch: 'linear-gradient(90deg, #110b12 0 56%, #c8929c 56%)' },
];

/* "theme" leaves the face the theme chose; the rest override it. */
const NARR_FONTS = {
    theme: null,
    newsreader: '"Newsreader", Georgia, "Times New Roman", serif',
    spectral: '"Spectral", "Newsreader", Georgia, serif',
    lora: '"Lora", "Newsreader", Georgia, serif',
    'source-serif': '"Source Serif 4", Georgia, "Times New Roman", serif',
    inter: '"Inter", system-ui, -apple-system, "Segoe UI", sans-serif',
    system: 'Georgia, "Times New Roman", serif',
};

const svg = name => `<svg class="ico" aria-hidden="true"><use href="#mz-i-${name}"/></svg>`;

const FRAME_HTML = `
<div class="mz-frame" role="dialog" aria-modal="true" aria-label="Meziverse">
    <div class="mz-bgstack" aria-hidden="true">
        <div class="mz-bgstage is-top" data-slot="a"><div class="mz-bg"></div><div class="mz-bgsoft"></div></div>
        <div class="mz-bgstage" data-slot="b"><div class="mz-bg"></div><div class="mz-bgsoft"></div></div>
    </div>
    <div class="mz-weather" aria-hidden="true"></div>
    <div class="mz-lights" aria-hidden="true"></div>
    <svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false">
        <filter id="mz-haze" x="-3%" y="-3%" width="106%" height="106%" color-interpolation-filters="sRGB">
            <feTurbulence type="fractalNoise" baseFrequency="0.005 0.028" numOctaves="2" seed="4" result="n">
                <animate attributeName="baseFrequency" dur="16s" values="0.005 0.028;0.007 0.04;0.005 0.028" repeatCount="indefinite"/>
            </feTurbulence>
            <feDisplacementMap in="SourceGraphic" in2="n" scale="9" xChannelSelector="R" yChannelSelector="G"/>
        </filter>
        <filter id="mz-haze-heavy" x="-4%" y="-4%" width="108%" height="108%" color-interpolation-filters="sRGB">
            <feTurbulence type="fractalNoise" baseFrequency="0.006 0.034" numOctaves="2" seed="4" result="n">
                <animate attributeName="baseFrequency" dur="11s" values="0.006 0.034;0.009 0.05;0.006 0.034" repeatCount="indefinite"/>
            </feTurbulence>
            <feDisplacementMap in="SourceGraphic" in2="n" scale="20" xChannelSelector="R" yChannelSelector="G"/>
        </filter>
    </svg>
    <div class="mz-scrim" aria-hidden="true"></div>

    <header class="mz-header">
        <div class="mz-brand"><b>Meziverse</b><small class="mz-version">v${VERSION}</small><span class="mz-hair mz-quick-hair" aria-hidden="true"></span><div class="mz-autoquick" role="group" aria-label="Quick toggles"><button class="mz-qpill mz-bgauto" type="button" role="switch" aria-checked="false" title="Backgrounds follow the story" aria-label="Backgrounds follow the story" data-mz-action="bg-auto">${svg('image')}</button><button class="mz-qpill mz-musicdj" type="button" role="switch" aria-checked="false" title="Music DJ on/off" aria-label="Music DJ on/off" data-mz-action="music-dj">${svg('music')}</button><button class="mz-qpill" type="button" role="switch" aria-checked="true" title="Map on or off" aria-label="Map" data-mz-action="map">${svg('map')}</button></div><button class="mz-scenetop" type="button" title="Scene review" aria-label="Scene review" data-mz-action="scenes-open">${svg('scenes')}<span>Scenes</span><span class="mz-scenebadge" data-mz="scene-count" hidden></span></button></div>
        <div class="mz-chatname" data-mz="chatname"><b class="is-empty">No chat open</b></div>
        <div class="mz-header-tools">
            <div class="mz-music-slot" data-mz="music-slot"></div>
            <button class="mz-ibtn" type="button" title="Full screen" aria-label="Full screen" data-mz-action="fullscreen">${svg('expand')}</button>
            <button class="mz-ibtn" type="button" title="Settings" aria-label="Settings" data-mz-action="settings">${svg('gear')}</button>
            <button class="mz-ibtn mz-ibtn--exit" type="button" title="Back to SillyTavern" aria-label="Back to SillyTavern" data-mz-action="exit">${svg('door')}</button>
        </div>
    </header>

    <header class="mz-chatbar">
        <div class="mz-chatbar-left">
            <div class="mz-clock">
                <span class="mz-clock-date" data-mz="date">\u2014</span>
                <b class="mz-clock-time" data-mz="time">--:--</b>
            </div>
            <span class="mz-hair" aria-hidden="true"></span>
            <div class="mz-place">
                <span class="mz-label">Place</span>
                <b data-mz="place">\u2014</b>
            </div>
            <span class="mz-chip" data-mz="weather" hidden></span>
        </div>
        <div class="mz-railbtns" data-mz-railbtns></div>
    </header>

    <div class="mz-cast" role="group" aria-label="Cast"></div>

    <div class="mz-glance mz-glance--l" data-mz="glance-l"></div>
    <div class="mz-glance" data-mz="glance"></div>
    <section class="mz-fly mz-fly--r" data-mz="fly" role="dialog" aria-modal="false" aria-label="Ledger" hidden>
        <div class="mz-fly-head">
            <h2 data-mz="fly-title"></h2>
            <span data-mz="fly-sub"></span>
        </div>
        <div class="mz-fly-body" data-mz="fly-body"></div>
    </section>

    <section class="mz-dlg" aria-label="Reading pane">
        <div class="mz-grip" role="separator" aria-orientation="horizontal" aria-label="Resize reading pane" tabindex="0"></div>
        <header class="mz-dlg-head">
            <button class="mz-ibtn mz-reasonbtn" type="button" title="Hide reasoning from the pane" aria-label="Hide reasoning from the pane" aria-pressed="true" data-mz-action="toggle-reasoning">${svg('thought')}</button>
            <span class="mz-dlg-who">
                <span class="mz-speaker" data-mz="speaker"></span>
                <button class="mz-ibtn mz-aperture" type="button" title="Re-envision this place" aria-label="Re-envision this place" data-mz-action="bg-generate">${svg('aperture')}</button><button class="mz-ibtn mz-brush" type="button" title="Re-paint this place" aria-label="Re-paint this place" data-mz-action="bg-repaint">${faHtml('fa-solid fa-paintbrush')}</button>
            </span>
            <span class="mz-dlg-nav">
                <button class="mz-ibtn" type="button" title="Previous turn" aria-label="Previous turn" data-mz-action="prev">${svg('prev')}</button>
                <span class="mz-dlg-meta" data-mz="meta"></span>
                <button class="mz-ibtn" type="button" title="Next turn" aria-label="Next turn" data-mz-action="next">${svg('next')}</button>
                <button class="mz-ibtn" type="button" title="Latest turn" aria-label="Latest turn" data-mz-action="latest">${svg('latest')}</button>
            </span>
            <span class="mz-dlg-actions">
                <button class="mz-ibtn" type="button" title="Copy" aria-label="Copy" data-mz-action="copy">${faHtml('fa-solid fa-copy')}</button>
                <button class="mz-ibtn" type="button" title="Branch from this turn" aria-label="Branch from this turn" data-mz-action="branch">${faHtml('fa-regular fa-code-branch')}</button>
                <button class="mz-ibtn" type="button" title="Exclude message from prompts" aria-label="Exclude message from prompts" data-mz-action="toggle-prompt">${faHtml('fa-solid fa-eye')}</button>
                <button class="mz-ibtn" type="button" title="Edit this turn" aria-label="Edit this turn" data-mz-action="edit">${faHtml('fa-solid fa-pencil')}</button>
            </span>
            <span class="mz-dlg-actions mz-dlg-editbar" hidden>
                <button class="mz-ibtn" type="button" title="Accept changes" aria-label="Accept changes" data-mz-action="edit-accept">${faHtml('fa-solid fa-check')}</button>
                <button class="mz-ibtn" type="button" title="Delete message" aria-label="Delete message" data-mz-action="edit-delete">${faHtml('fa-solid fa-trash-can')}</button>
                <button class="mz-ibtn" type="button" title="Discard changes" aria-label="Discard changes" data-mz-action="edit-cancel">${faHtml('fa-solid fa-xmark')}</button>
            </span>
        </header>
        <div class="mz-prose" data-mz="prose">
            <p class="mz-prose-empty">The scene begins when you write.</p>
        </div>
        <textarea class="mz-edit" data-mz="edit" hidden spellcheck="true" aria-label="Edit this turn"></textarea>
        <div class="mz-swipebar" data-mz="swipebar" hidden>
            <button class="mz-swipebtn" type="button" title="Previous swipe" aria-label="Previous swipe" data-mz-action="swipe-prev">${faHtml('fa-solid fa-chevron-left')}</button>
            <span class="mz-swipe-count" data-mz="swipe-count"></span>
            <button class="mz-swipebtn" type="button" title="Next swipe" aria-label="Next swipe" data-mz-action="swipe-next">${faHtml('fa-solid fa-chevron-right')}</button>
        </div>
        <div class="mz-composer">
            <div class="mz-composer-box">
                <button class="mz-ibtn mz-menu-btn" type="button" title="Chat options" aria-label="Chat options" aria-haspopup="true" aria-expanded="false" data-mz-action="menu">${faHtml('fa-solid fa-bars')}</button>
                <div class="mz-menu" role="menu" aria-label="Chat options" hidden>
                    <button class="mz-menu-item" type="button" role="menuitem" data-mz-action="new-chat">${faHtml('fa-solid fa-comments')}<span>Start new chat</span></button>
                    <button class="mz-menu-item" type="button" role="menuitem" data-mz-action="back-to-parent">${faHtml('fa-solid fa-left-long')}<span>Back to parent chat</span></button>
                </div>
                <textarea class="mz-input" data-mz="input" rows="1" placeholder="Write your line\u2026" autocomplete="off" spellcheck="true" aria-label="Your line"></textarea>
            </div>
            <span class="mz-composer-tools">
                <button class="mz-ibtn mz-sendbtn" type="button" title="Impersonate" aria-label="Impersonate" data-mz-action="impersonate">${faHtml('fa-solid fa-user-secret')}</button>
                <button class="mz-ibtn mz-sendbtn" type="button" title="Continue" aria-label="Continue" data-mz-action="continue">${faHtml('fa-solid fa-arrow-right')}</button>
                <button class="mz-ibtn mz-sendbtn" type="button" title="Send" aria-label="Send" data-mz-action="send">${faHtml('fa-solid fa-paper-plane')}</button>
            </span>
        </div>
    </section>

    <div class="mz-veil" data-mz-action="dismiss"></div>

    <!-- the one popover shared by the inline cues -->
    <div class="mz-pop" role="status"></div>

    <!-- the mindscape a memory opens: built once, filled per memory -->
    <section class="mz-mind" role="dialog" aria-label="Memory" hidden>
        <div class="mz-mind-haze" aria-hidden="true"></div>
        <span class="mz-mind-ring" aria-hidden="true"></span>
        <span class="mz-mind-ring" aria-hidden="true"></span>
        <span class="mz-mind-ring" aria-hidden="true"></span>
        <div class="mz-mind-motes" aria-hidden="true"></div>
        <button class="mz-btn mz-mind-back" type="button" data-mz-mem-close>${svg('return')}<span>Return</span><kbd>Esc</kbd></button>
        <div class="mz-mind-scroll">
            <header class="mz-mind-head">
                <span class="mz-mind-who" data-mz="mem-who"></span>
                <b class="mz-mind-when" data-mz="mem-when"></b>
                <span class="mz-mind-trigger" data-mz="mem-trigger"></span>
            </header>
            <div class="mz-mind-body" data-mz="mem-body"></div>
            <footer class="mz-mind-foot" data-mz="mem-foot" hidden>
                <p class="mz-mind-cascade"><b>And now</b><span data-mz="mem-cascade"></span></p>
            </footer>
        </div>
    </section>

    <section class="mz-card" data-mz="card" role="dialog" aria-modal="true" aria-label="Full profile" aria-hidden="true">
        <div class="mz-card-frame" data-mz="card-body"></div>
    </section>

    <section class="mz-sheet" role="dialog" aria-modal="false" aria-labelledby="mz-sheet-title" aria-hidden="true">
        <header class="mz-sheet-head">
            <h2 id="mz-sheet-title">Settings</h2>
            <button class="mz-ibtn" type="button" title="Close settings" aria-label="Close settings" data-mz-action="close-settings">${svg('close')}</button>
        </header>

        <div class="mz-seg mz-set-tabs" role="tablist" aria-label="Settings sections">
            <button class="is-on" type="button" role="tab" aria-selected="true" data-mz-tab="general">${svg('gear')}<span>General</span></button>
            <button type="button" role="tab" aria-selected="false" data-mz-tab="image">${svg('spark')}<span>Features</span></button>
            <button type="button" role="tab" aria-selected="false" data-mz-tab="connections">${svg('plug')}<span>Connections</span></button>
            <button type="button" role="tab" aria-selected="false" data-mz-tab="mode">${svg('layers')}<span>Mode</span></button>
        </div>

        <div class="mz-set-scroll">
        <div class="mz-set-group" data-mz-pane="general" data-mz-section="look">
            <div class="mz-set-title"><button class="mz-set-fold" type="button" data-mz-setfold aria-expanded="false">${svg('palette')}<h3>Look</h3>${svg('chevdown')}</button></div>
            <div class="mz-set-card">
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Theme</b></span>
                    <div class="mz-theme-picks" role="group" aria-label="Theme">
                        ${THEMES.map(theme => `<button class="mz-theme-pick" type="button" data-mz-pick-theme="${theme.id}"><i style="background:${theme.swatch}"></i><span>${theme.name}</span></button>`).join('\n')}
                    </div>
                </div>
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Background</b></span>
                    <div class="mz-seg" role="group" aria-label="Background">
                        <button type="button" data-mz-pick-bg="none">None</button>
                        <button type="button" data-mz-pick-bg="st">SillyTavern</button>
                    </div>
                </div>
            </div>
        </div>

        <div class="mz-set-group" data-mz-pane="general" data-mz-section="reading-pane">
            <div class="mz-set-title"><button class="mz-set-fold" type="button" data-mz-setfold aria-expanded="false">${svg('type')}<h3>Reading pane</h3>${svg('chevdown')}</button></div>
            <div class="mz-set-card">
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Transparency</b></span>
                    <div class="mz-range">
                        <input type="range" min="20" max="100" step="5" data-mz="pane-opacity" aria-label="Pane transparency">
                        <span data-mz="pane-opacity-value">90%</span>
                    </div>
                </div>
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Blur</b></span>
                    <div class="mz-range">
                        <input type="range" min="0" max="24" step="2" data-mz="pane-blur" aria-label="Pane blur">
                        <span data-mz="pane-blur-value">16 px</span>
                    </div>
                </div>
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Text size</b></span>
                    <div class="mz-step">
                        <button type="button" data-mz-step="narr" data-dir="-1" aria-label="Smaller narration">\u2212</button>
                        <span data-mz="narr-value">18.5 px</span>
                        <button type="button" data-mz-step="narr" data-dir="1" aria-label="Larger narration">+</button>
                    </div>
                </div>
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Font</b></span>
                    <select class="mz-select" data-mz="font" aria-label="Narration font">
                        <option value="theme">Theme default</option>
                        <option value="newsreader">Newsreader</option>
                        <option value="spectral">Spectral</option>
                        <option value="lora">Lora</option>
                        <option value="source-serif">Source Serif 4</option>
                        <option value="inter">Inter</option>
                        <option value="system">System serif</option>
                    </select>
                </div>
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Prose colors</b></span>
                    <div class="mz-seg" role="group" aria-label="Prose colors">
                        <button type="button" data-mz-pick-prose="theme">Theme</button>
                        <button type="button" data-mz-pick-prose="st">SillyTavern</button>
                        <button type="button" data-mz-pick-prose="custom">Custom</button>
                    </div>
                </div>
                <div class="mz-set-row mz-set-row--colors" data-mz="prose-pickers" hidden>
                    <div class="mz-colors">
                        <label class="mz-color"><input type="color" data-mz-color="plain" aria-label="Plain color"><span>Plain</span></label>
                        <label class="mz-color"><input type="color" data-mz-color="q" aria-label="Speech color"><span>Speech</span></label>
                        <label class="mz-color"><input type="color" data-mz-color="em" aria-label="Emphasis color"><span>Emphasis</span></label>
                        <label class="mz-color"><input type="color" data-mz-color="strong" aria-label="Strong color"><span>Strong</span></label>
                    </div>
                </div>
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Scene header</b></span>
                    <div class="mz-seg" role="group" aria-label="Scene header style">
                        <button type="button" data-mz-pick-scenehead="quiet">Quiet</button>
                        <button type="button" data-mz-pick-scenehead="rule">Rule</button>
                        <button type="button" data-mz-pick-scenehead="date">Date</button>
                        <button type="button" data-mz-pick-scenehead="simple">Simple</button>
                    </div>
                </div>
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Pane height</b></span>
                    <button class="mz-btn-ghost" type="button" data-mz-action="reset-pane">Reset</button>
                </div>
            </div>
        </div>

        <div class="mz-set-group" data-mz-pane="general" data-mz-section="interface">
            <div class="mz-set-title"><button class="mz-set-fold" type="button" data-mz-setfold aria-expanded="false">${svg('sliders')}<h3>Interface</h3>${svg('chevdown')}</button></div>
            <div class="mz-set-card">
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Scale</b></span>
                    <div class="mz-step">
                        <button type="button" data-mz-step="ui" data-dir="-1" aria-label="Smaller interface">\u2212</button>
                        <span data-mz="ui-value">100%</span>
                        <button type="button" data-mz-step="ui" data-dir="1" aria-label="Larger interface">+</button>
                    </div>
                </div>
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Reduced motion</b></span>
                    <button class="mz-switch" type="button" role="switch" aria-checked="false" aria-label="Reduced motion" data-mz-action="motion"><i></i></button>
                </div>
            </div>
        </div>

        <div class="mz-set-group" data-mz-pane="image" data-mz-section="avatars">
            <div class="mz-set-title"><button class="mz-set-fold" type="button" data-mz-setfold aria-expanded="false">${svg('face')}<h3>Avatars</h3>${svg('chevdown')}</button><button class="mz-switch" type="button" role="switch" aria-checked="true" aria-label="Avatars" data-mz-action="avatars" data-mz-avatars-master><i></i></button></div>
            <div class="mz-set-card">
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Dialogue faces</b><button type="button" class="mz-hint" data-tip="How spoken lines wear faces: none, a round face by the bubble, or a dialogue band per line - A hugs the words on the speaker's side, B is one centred measure. Avatars off turns every face off." aria-label="How spoken lines wear faces: none, a round face by the bubble, or a dialogue band per line - A hugs the words on the speaker's side, B is one centred measure. Avatars off turns every face off.">i</button></span>
                    <div class="mz-seg" role="group" aria-label="Dialogue faces">
                        <button type="button" data-mz-pick-faces="off">Off</button>
                        <button type="button" data-mz-pick-faces="simple">Simple</button>
                        <button type="button" data-mz-pick-faces="immersiveA">Immersive A</button>
                        <button type="button" data-mz-pick-faces="immersiveB">Immersive B</button>
                    </div>
                </div>
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Speech bubbles</b></span>
                    <button class="mz-switch" type="button" role="switch" aria-checked="true" aria-label="Speech bubbles" data-mz-action="speech-fx"><i></i></button>
                </div>
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Cutout portraits</b><button type="button" class="mz-hint" data-tip="Drawn portraits get their flat backdrop cut away, so the figure stands alone on the poster. The styles request the flat white backdrop it keys on. New draws only." aria-label="Drawn portraits get their flat backdrop cut away, so the figure stands alone on the poster. The styles request the flat white backdrop it keys on. New draws only.">i</button></span>
                    <button class="mz-switch" type="button" role="switch" aria-checked="true" aria-label="Cutout portraits" data-mz-action="cutout-portraits"><i></i></button>
                </div>
                <div class="mz-adv">
                    <button type="button" class="mz-adv-head" data-mz-adv aria-expanded="false">Prompts ${svg('chevdown')}</button>
                    <div class="mz-adv-inner">
                        <div class="mz-adv-field">
                            <div class="mz-adv-label"><span>Style</span></div>
                            <select class="mz-select" data-mz="portrait-style-preset" aria-label="Portrait style preset"></select>
                            <input class="mz-select" data-mz="portrait-style" aria-label="Portrait style">
                        </div>
                        <div class="mz-adv-field">
                            <div class="mz-adv-label"><span>Negative</span></div>
                            <input class="mz-select" data-mz="portrait-negative" aria-label="Portrait negative prompt">
                        </div>${DEV_EXTRAS ? `
                        <div class="mz-adv-debug">
                            <div class="mz-adv-field">
                                <div class="mz-adv-label"><span>Appearance task <button type="button" class="mz-hint" data-tip="The task the look writer answers, sent last after the wrapped context. {{subject}} stands for the character's name." aria-label="The task the look writer answers, sent last after the wrapped context. {{subject}} stands for the character's name.">i</button></span><button class="mz-btn-ghost mz-btn-mini" type="button" data-mz-action="portrait-prompt-reset">Restore default</button></div>
                                <textarea class="mz-textarea" rows="5" data-mz="portrait-prompt" aria-label="Portrait appearance task"></textarea>
                            </div>
                            <div class="mz-adv-field">
                                <div class="mz-adv-label"><span>Frame <button type="button" class="mz-hint" data-tip="The framing and crop words that close every portrait prompt - crop, anchor, facing, arms. The flat ground sentence is composed separately." aria-label="The framing and crop words that close every portrait prompt - crop, anchor, facing, arms. The flat ground sentence is composed separately.">i</button></span><button class="mz-btn-ghost mz-btn-mini" type="button" data-mz-action="portrait-frame-reset">Restore default</button></div>
                                <textarea class="mz-textarea" rows="3" data-mz="portrait-frame" aria-label="Portrait frame"></textarea>
                            </div>
                            <div class="mz-adv-field">
                                <div class="mz-adv-label"><span>Last request</span><button class="mz-btn-ghost mz-btn-mini" type="button" data-mz-action="portrait-show-request">Show</button></div>
                                <pre class="mz-bg-request" data-mz="portrait-request" hidden></pre>
                            </div>
                        </div>` : ''}
                    </div>
                </div>
            </div>
        </div>

        <div class="mz-set-group" data-mz-pane="image" data-mz-section="stage">
            <div class="mz-set-title"><button class="mz-set-fold" type="button" data-mz-setfold aria-expanded="false">${svg('spark')}<h3>Stage Effects</h3>${svg('chevdown')}</button></div>
            <div class="mz-set-card">
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Weather effects</b><button type="button" class="mz-hint" data-tip="Outdoor scenes only." aria-label="Outdoor scenes only.">i</button></span>
                    <button class="mz-switch" type="button" role="switch" aria-checked="true" aria-label="Weather effects" data-mz-action="weather-fx"><i></i></button>
                </div>
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Indoor effects</b><button type="button" class="mz-hint" data-tip="Candlelight, hearth, window light. Indoor scenes only." aria-label="Candlelight, hearth, window light. Indoor scenes only.">i</button></span>
                    <button class="mz-switch" type="button" role="switch" aria-checked="true" aria-label="Indoor effects" data-mz-action="indoor-fx"><i></i></button>
                </div>
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Weather strength</b><button type="button" class="mz-hint" data-tip="How hard the weather reads. Scales the effects only - the picture is never dimmed." aria-label="How hard the weather reads. Scales the effects only - the picture is never dimmed.">i</button></span>
                    <div class="mz-seg" role="group" aria-label="Weather strength">
                        <button type="button" data-mz-pick-wxgain="subtle">Subtle</button>
                        <button type="button" data-mz-pick-wxgain="normal">Normal</button>
                        <button type="button" data-mz-pick-wxgain="dramatic">Dramatic</button>
                    </div>
                </div>
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Heat haze and frost glass</b><button type="button" class="mz-hint" data-tip="True heat shimmer and frosted edges in hot and cold scenes. Uses more GPU." aria-label="True heat shimmer and frosted edges in hot and cold scenes. Uses more GPU.">i</button></span>
                    <button class="mz-switch" type="button" role="switch" aria-checked="true" aria-label="Heat haze and frost glass" data-mz-action="wx-distort"><i></i></button>
                </div>
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Sun and moon</b><button type="button" class="mz-hint" data-tip="A drawn sun and moon follow the clock on clear skies. Turn off if a background already paints its own." aria-label="A drawn sun and moon follow the clock on clear skies. Turn off if a background already paints its own.">i</button></span>
                    <button class="mz-switch" type="button" role="switch" aria-checked="true" aria-label="Sun and moon" data-mz-action="wx-skybodies"><i></i></button>
                </div>
            </div>
        </div>

        <div class="mz-set-group" data-mz-pane="image" data-mz-section="backgrounds">
            <div class="mz-set-title"><button class="mz-set-fold" type="button" data-mz-setfold aria-expanded="false">${svg('image')}<h3>Backgrounds</h3>${svg('chevdown')}</button><button class="mz-switch" type="button" role="switch" aria-checked="true" aria-label="Background images" data-mz-action="bg-images" data-mz-bg-master><i></i></button></div>
            <div class="mz-set-card">
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Follow the story</b><button type="button" class="mz-hint" data-tip="A new picture when the place changes." aria-label="A new picture when the place changes.">i</button></span>
                    <button class="mz-switch" type="button" role="switch" aria-checked="false" aria-label="Automatic location backgrounds" data-mz-action="bg-auto"><i></i></button>
                </div>
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Draw every</b><button type="button" class="mz-hint" data-tip="At most one picture every N AI replies." aria-label="At most one picture every N AI replies.">i</button></span>
                    <div class="mz-step">
                        <button type="button" data-mz-step="bg-every" data-dir="-1" aria-label="Draw less often">\u2212</button>
                        <span data-mz="bg-every-value">1 reply</span>
                        <button type="button" data-mz-step="bg-every" data-dir="1" aria-label="Draw more often">+</button>
                    </div>
                </div>
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Size</b></span>
                    <div class="mz-seg" role="group" aria-label="Image size">
                        <button type="button" data-mz-pick-bgsize="landscape">Landscape</button>
                        <button type="button" data-mz-pick-bgsize="st">Image Generation</button>
                    </div>
                </div>
                <div class="mz-adv">
                    <button type="button" class="mz-adv-head" data-mz-adv aria-expanded="false">Prompts ${svg('chevdown')}</button>
                    <div class="mz-adv-inner">
                        <div class="mz-adv-field">
                            <div class="mz-adv-label"><span>Style</span></div>
                            <select class="mz-select" data-mz="bg-style-preset" aria-label="Background style preset">${BG_STYLE_PRESETS.map(item => `<option value="${item.id}">${item.name}</option>`).join('')}<option value="custom">Custom</option></select>
                            <input class="mz-select" data-mz="bg-style" aria-label="Background style suffix">
                        </div>
                        <div class="mz-adv-field">
                            <div class="mz-adv-label"><span>Negative</span></div>
                            <input class="mz-select" data-mz="bg-negative" aria-label="Background negative prompt">
                        </div>${DEV_EXTRAS ? `
                        <div class="mz-adv-debug">
                            <div class="mz-adv-field">
                                <div class="mz-adv-label"><span>Scene-tag prompt</span><button class="mz-btn-ghost mz-btn-mini" type="button" data-mz-action="bg-prompt-on-reset">Restore default</button></div>
                                <textarea class="mz-textarea" rows="5" data-mz="bg-prompt-on" aria-label="Watcher prompt, scene tags"></textarea>
                            </div>
                            <div class="mz-adv-field">
                                <div class="mz-adv-label"><span>Transport-interior prompt</span><button class="mz-btn-ghost mz-btn-mini" type="button" data-mz-action="bg-prompt-transport-reset">Restore default</button></div>
                                <textarea class="mz-textarea" rows="5" data-mz="bg-prompt-transport" aria-label="Watcher prompt, transport interior"></textarea>
                            </div>
                            <div class="mz-adv-field">
                                <div class="mz-adv-label"><span>Plain-prose prompt</span><button class="mz-btn-ghost mz-btn-mini" type="button" data-mz-action="bg-prompt-off-reset">Restore default</button></div>
                                <textarea class="mz-textarea" rows="5" data-mz="bg-prompt-off" aria-label="Watcher prompt, plain prose"></textarea>
                            </div>
                            <div class="mz-adv-field">
                                <div class="mz-adv-label"><span>Last request</span><button class="mz-btn-ghost mz-btn-mini" type="button" data-mz-action="bg-show-request">Show</button></div>
                                <pre class="mz-bg-request" data-mz="bg-request" hidden></pre>
                            </div>
                        </div>` : ''}
                    </div>
                </div>
                <div class="mz-set-foot">
                    <button class="mz-btn-ghost" type="button" data-mz-action="bg-test">Draw one now</button>
                </div>
            </div>
        </div>

        <div class="mz-set-group" data-mz-pane="image" data-mz-section="music">
            <div class="mz-set-title"><button class="mz-set-fold" type="button" data-mz-setfold aria-expanded="false">${svg('music')}<h3>Music</h3>${svg('chevdown')}</button><button class="mz-switch" type="button" role="switch" aria-checked="true" aria-label="Music player" data-mz-action="music" data-mz-music-master><i></i></button></div>
            <div class="mz-set-card">
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Story requests</b><button type="button" class="mz-hint" data-tip="A &lt;music&gt; tag in a reply starts playback." aria-label="A music tag in a reply starts playback.">i</button></span>
                    <button class="mz-switch" type="button" role="switch" aria-checked="true" aria-label="Story requests" data-mz-action="music-auto"><i></i></button>
                </div>
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Music DJ</b><button type="button" class="mz-hint" data-tip="Picks music to match each new reply. Needs the API key." aria-label="Picks music to match each new reply. Needs the API key.">i</button></span>
                    <button class="mz-switch" type="button" role="switch" aria-checked="false" aria-label="Music DJ" data-mz-action="music-dj"><i></i></button>
                </div>
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>DJ pace</b></span>
                    <div class="mz-step">
                        <button type="button" data-mz-step="music-dj-every" data-dir="-1" aria-label="Ask less often">\u2212</button>
                        <span data-mz="music-dj-every-value">1 reply</span>
                        <button type="button" data-mz-step="music-dj-every" data-dir="1" aria-label="Ask more often">+</button>
                    </div>
                </div>
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Pick style</b></span>
                    <div class="mz-seg" role="group" aria-label="Pick style">
                        <button type="button" data-mz-pick-musicpick="orchestra">Orchestra</button>
                        <button type="button" data-mz-pick-musicpick="songs">Songs</button>
                    </div>
                </div>
                <div class="mz-adv">
                    <button type="button" class="mz-adv-head" data-mz-adv aria-expanded="false">Key &amp; prompt ${svg('chevdown')}</button>
                    <div class="mz-adv-inner">
                        <div class="mz-adv-field">
                            <div class="mz-adv-label"><span>YouTube Data API key <button type="button" class="mz-hint" data-tip="Free Google key. Restrict it by HTTP referrer to this address, or by your IP." aria-label="Free Google key. Restrict it by HTTP referrer to this address, or by your IP.">i</button></span></div>
                            <input class="mz-select" type="password" data-mz="music-key" aria-label="YouTube Data API key" placeholder="AIza..." autocomplete="off">
                            <div class="mz-adv-actions">
                                <button class="mz-btn-ghost mz-btn-mini" type="button" data-mz-action="music-key-save">Save</button>
                                <button class="mz-btn-ghost mz-btn-mini" type="button" data-mz-action="music-key-remove">Remove</button>
                                <span class="mz-music-keystate" data-mz="music-key-state"></span>
                            </div>
                        </div>${DEV_EXTRAS ? `
                        <div class="mz-adv-debug">
                            <div class="mz-adv-field">
                                <div class="mz-adv-label"><span>DJ prompt</span><button class="mz-btn-ghost mz-btn-mini" type="button" data-mz-action="music-dj-prompt-reset">Restore default</button></div>
                                <textarea class="mz-textarea" rows="5" data-mz="music-dj-prompt" aria-label="Music DJ prompt"></textarea>
                            </div>
                            <div class="mz-adv-field">
                                <div class="mz-adv-label"><span>Last request</span><button class="mz-btn-ghost mz-btn-mini" type="button" data-mz-action="music-dj-show-request">Show</button></div>
                                <pre class="mz-bg-request" data-mz="music-dj-request" hidden></pre>
                            </div>
                        </div>` : ''}
                    </div>
                </div>
            </div>
        </div>

        <div class="mz-set-group" data-mz-pane="image" data-mz-section="map">
            <div class="mz-set-title"><button class="mz-set-fold" type="button" data-mz-setfold aria-expanded="false">${svg('map')}<h3>Map</h3>${svg('chevdown')}</button><button class="mz-switch" type="button" role="switch" aria-checked="true" aria-label="Map" data-mz-action="map" data-mz-map-master><i></i></button></div>
            <div class="mz-set-card">
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Minimap</b><button type="button" class="mz-hint" data-tip="Off leaves a small map button." aria-label="Off leaves a small map button.">i</button></span>
                    <button class="mz-switch" type="button" role="switch" aria-checked="true" aria-label="Minimap" data-mz-action="map-mini"><i></i></button>
                </div>
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Send map data</b><button type="button" class="mz-hint" data-tip="Adds the known locations list and the Current location line to the chat prompt while Map is on." aria-label="Adds the known locations list and the Current location line to the chat prompt while Map is on.">i</button></span>
                    <button class="mz-switch" type="button" role="switch" aria-checked="true" aria-label="Send map data" data-mz-action="map-prompt"><i></i></button>
                </div>
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Map prompt cost</b></span>
                    <span class="mz-set-note" data-mz="map-prompt-tokens">~0 tokens</span>
                </div>
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Depth</b><button type="button" class="mz-hint" data-tip="Deeper spots fold into their place." aria-label="Deeper spots fold into their place.">i</button></span>
                    <div class="mz-step">
                        <button type="button" data-mz-step="map-depth" data-dir="-1" aria-label="Show fewer levels">\u2212</button>
                        <span data-mz="map-depth-value">All</span>
                        <button type="button" data-mz-step="map-depth" data-dir="1" aria-label="Show more levels">+</button>
                    </div>
                </div>
                <!-- the map mode - Node, Floorplan, Diorama or World3D (lab) -->
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Map mode</b><button type="button" class="mz-hint" data-tip="MAP MODE: Node is the classic pin map. Floorplan draws indoor places as rooms on a grid. Diorama tilts the Floorplan world into a rotatable tabletop model. World3D (lab) builds a real 3D place driven by the Map Agent." aria-label="MAP MODE: Node is the classic pin map. Floorplan draws indoor places as rooms on a grid. Diorama tilts the Floorplan world into a rotatable tabletop model. World3D (lab) builds a real 3D place driven by the Map Agent.">i</button></span>
                    <div class="mz-seg mz-seg--wrap" role="group" aria-label="Map mode">
                        <button type="button" data-mz-pick-mapmode="node">Node</button>
                        <button type="button" data-mz-pick-mapmode="floorplan">Floorplan</button>
                        <button type="button" data-mz-pick-mapmode="diorama">Diorama</button>
                        <button type="button" data-mz-pick-mapmode="world3d">World3D</button>
                    </div>
                </div>
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Ground weather</b><button type="button" class="mz-hint" data-tip="The weather preset painted on the land. Auto follows the scene's latest weatherTag." aria-label="The weather preset painted on the land. Auto follows the scene's latest weatherTag.">i</button></span>
                    <select class="mz-select" data-mz="map-ground" aria-label="Ground weather">
                        ${MAP_GROUNDS.map(value => `<option value="${value}">${weatherLabel(value)}</option>`).join('')}
                    </select>
                </div>
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Weather on the land</b><button type="button" class="mz-hint" data-tip="Rain, snow, fog and sun change the ground material and moving light. Off leaves the plain terrain look." aria-label="Rain, snow, fog and sun change the ground material and moving light. Off leaves the plain terrain look.">i</button></span>
                    <button class="mz-switch" type="button" role="switch" aria-checked="true" aria-label="Weather on the land" data-mz-action="map-terrain-weather"><i></i></button>
                </div>
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Land</b><button type="button" class="mz-hint" data-tip="Terrain paints the story's land under the map; Flat is the plain chart." aria-label="Terrain paints the story's land under the map; Flat is the plain chart.">i</button></span>
                    <div class="mz-seg" role="group" aria-label="Map land">
                        <button type="button" data-mz-pick-mapland="ink">Terrain</button>
                        <button type="button" data-mz-pick-mapland="flat">Flat</button>
                    </div>
                </div>
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Terrain quality</b><button type="button" class="mz-hint" data-tip="A slow GPU steps itself down and remembers." aria-label="A slow GPU steps itself down and remembers.">i</button></span>
                    <div class="mz-seg" role="group" aria-label="Terrain quality">
                        <button type="button" data-mz-pick-mapq="0">Low</button>
                        <button type="button" data-mz-pick-mapq="1">Medium</button>
                        <button type="button" data-mz-pick-mapq="2">High</button>
                    </div>
                </div>
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Drifting fog and water</b><button type="button" class="mz-hint" data-tip="The fog drifts and the water shimmers while the map is open. Off draws one still frame." aria-label="The fog drifts and the water shimmers while the map is open. Off draws one still frame.">i</button></span>
                    <button class="mz-switch" type="button" role="switch" aria-checked="false" aria-label="Drifting fog and water" data-mz-action="map-terrain-anim"><i></i></button>
                </div>
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Fog of war</b><button type="button" class="mz-hint" data-tip="Clouds part along the journey trail and around the places the story stood still in." aria-label="Clouds part along the journey trail and around the places the story stood still in.">i</button></span>
                    <button class="mz-switch" type="button" role="switch" aria-checked="false" aria-label="Fog of war" data-mz-action="map-terrain-fog"><i></i></button>
                </div>
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Day / night sky</b><button type="button" class="mz-hint" data-tip="The land follows the scene's hour - dawn, day, dusk and night tint." aria-label="The land follows the scene's hour - dawn, day, dusk and night tint.">i</button></span>
                    <button class="mz-switch" type="button" role="switch" aria-checked="true" aria-label="Day / night sky" data-mz-action="map-terrain-sky"><i></i></button>
                </div>
                <div class="mz-adv-field">
                    <div class="mz-adv-label"><span>Terrain record</span><button class="mz-btn-ghost mz-btn-mini" type="button" data-mz-action="terrain-reseed">Reseed noise</button><button class="mz-btn-ghost mz-btn-mini" type="button" data-mz-action="terrain-rederive">Re-derive</button></div>
                    <textarea class="mz-textarea" rows="6" data-mz="terrain-record" aria-label="Terrain record" spellcheck="false"></textarea>
                    <div class="mz-adv-label"><span data-mz="terrain-record-note"></span></div>
                </div>
                <!-- World3D lab: the Map Agent that writes the 3D world's look -->
                <div class="mz-adv-field" data-mz="map-agent-box">
                    <div class="mz-adv-label"><span>World3D Map Agent</span><button class="mz-btn-ghost mz-btn-mini" type="button" data-mz-action="map-agent-rebuild">Rebuild now</button></div>
                    <div class="mz-set-row">
                        <span class="mz-set-label"><b>New stop updates</b><button type="button" class="mz-hint" data-tip="In World3D, request neighbours only when a reply ends at a new destination." aria-label="In World3D, request neighbours only when a reply ends at a new destination.">i</button></span>
                        <button class="mz-switch" type="button" role="switch" aria-checked="true" aria-label="New stop updates" data-mz-action="map-agent-auto"><i></i></button>
                    </div>
                    <label class="mz-set-row"><span class="mz-set-label">Prior messages (plus latest reply)</span>
                        <input type="number" min="0" max="100" step="1" data-mz="map-agent-history" style="width:5em">
                    </label>
                    <div class="mz-adv-label"><span>Travel to a known place</span><button type="button" class="mz-btn-ghost mz-btn-mini" data-mz-action="map-return-reset">Restore default</button></div>
                    <textarea class="mz-textarea" rows="5" data-mz="map-return" aria-label="Known place travel template" spellcheck="false"></textarea>
                    <div class="mz-adv-label"><span>Travel to a suggested place</span><button type="button" class="mz-btn-ghost mz-btn-mini" data-mz-action="map-travel-reset">Restore default</button></div>
                    <textarea class="mz-textarea" rows="6" data-mz="map-travel" aria-label="Suggested place travel template" spellcheck="false"></textarea>
                    <small>Use {{user}} in third person and plain text without scene tags. Both templates support {from}, {name}, {location}, {lot} and {locationTag}. Suggestions also support {near} and {description}.</small>
                    <div class="mz-adv-label"><span>Agent prompt</span><button class="mz-btn-ghost mz-btn-mini" type="button" data-mz-action="map-agent-prompt-reset">Restore default</button></div>
                    <textarea class="mz-textarea" rows="5" data-mz="map-agent-prompt" aria-label="Map Agent prompt"></textarea>
                    <div class="mz-adv-label"><span></span><button class="mz-btn-ghost mz-btn-mini" type="button" data-mz-action="map-agent-show-request">Last request</button></div>
                    <pre class="mz-bg-request" data-mz="map-agent-request" hidden></pre>
                </div>
                <div class="mz-set-foot">
                    <button class="mz-btn-ghost" type="button" data-mz-action="map-open">Open map</button>
                </div>
            </div>
        </div>
        ${DEV_EXTRAS ? `
        <div class="mz-set-group" data-mz-pane="image" data-mz-section="chat-prompt">
            <div class="mz-set-title"><button class="mz-set-fold" type="button" data-mz-setfold aria-expanded="false">${svg('sliders')}<h3>Chat prompt (dev)</h3>${svg('chevdown')}</button></div>
            <div class="mz-set-card">
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Injection depth</b><button type="button" class="mz-hint" data-tip="SillyTavern extension-prompt depth. 0 places the block after the last chat message." aria-label="SillyTavern extension-prompt depth. 0 places the block after the last chat message.">i</button></span>
                    <input class="mz-select" type="number" min="0" max="100" step="1" data-mz="map-prompt-depth" aria-label="Injection depth">
                </div>
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Order</b><button type="button" class="mz-hint" data-tip="Sort key for extension prompts at the same depth and role (0-99). 90 sorts after ST's Author's Note; lower values sort earlier." aria-label="Sort key for extension prompts at the same depth and role (0-99). 90 sorts after ST's Author's Note; lower values sort earlier.">i</button></span>
                    <input class="mz-select" type="number" min="0" max="99" step="1" data-mz="map-prompt-order" aria-label="Injection order key">
                </div>
                <div class="mz-adv-field">
                    <div class="mz-adv-label"><span>Tag rules <button type="button" class="mz-hint" data-tip="The scene and speech tag instructions sent with every story reply while Meziverse is open. Remove the copy from your Author's Note when using this." aria-label="The scene and speech tag instructions sent with every story reply while Meziverse is open. Remove the copy from your Author's Note when using this.">i</button></span><button class="mz-btn-ghost mz-btn-mini" type="button" data-mz-action="tag-rules-reset">Restore default</button></div>
                    <textarea class="mz-textarea" rows="8" data-mz="tag-rules" aria-label="Tag rules"></textarea>
                </div>
            </div>
        </div>` : ''}

        <div class="mz-set-group" data-mz-pane="mode" data-mz-section="mode-main">
            <div class="mz-set-title"><button class="mz-set-fold" type="button" data-mz-setfold aria-expanded="false">${svg('layers')}<h3>Meziverse mode</h3>${svg('chevdown')}</button><button class="mz-switch" type="button" role="switch" aria-checked="true" aria-label="Meziverse mode" data-mz-action="mode"><i></i></button></div>
            <div class="mz-set-card">
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Ledger, cues, mindscape, thought bubbles</b></span>
                    <span class="mz-set-note">Set before the chat starts</span>
                </div>
            </div>
        </div>

        <div class="mz-set-group" data-mz-pane="mode" data-mz-section="entries">
            <div class="mz-set-title"><button class="mz-set-fold" type="button" data-mz-setfold aria-expanded="false">${svg('sliders')}<h3>Tracker</h3>${svg('chevdown')}</button></div>
            <div class="mz-set-card">
                <div class="mz-set-tiles">
                    <div class="mz-set-tile"><span class="mz-set-label"><b>Standing</b></span><button class="mz-switch" type="button" role="switch" aria-checked="true" aria-label="Standing" data-mz-entry="standing"><i></i></button></div>
                    <div class="mz-set-tile"><span class="mz-set-label"><b>Profiles</b></span><button class="mz-switch" type="button" role="switch" aria-checked="true" aria-label="Profiles" data-mz-entry="profiles"><i></i></button></div>
                    <div class="mz-set-tile"><span class="mz-set-label"><b>Shifts</b></span><button class="mz-switch" type="button" role="switch" aria-checked="true" aria-label="Shifts" data-mz-entry="shifts"><i></i></button></div>
                    <div class="mz-set-tile"><span class="mz-set-label"><b>Threads</b></span><button class="mz-switch" type="button" role="switch" aria-checked="true" aria-label="Threads" data-mz-entry="threads"><i></i></button></div>
                    <div class="mz-set-tile"><span class="mz-set-label"><b>Plans</b></span><button class="mz-switch" type="button" role="switch" aria-checked="true" aria-label="Plans" data-mz-entry="plans"><i></i></button></div>
                    <div class="mz-set-tile"><span class="mz-set-label"><b>Hooks</b></span><button class="mz-switch" type="button" role="switch" aria-checked="true" aria-label="Hooks" data-mz-entry="hooks"><i></i></button></div>
                    <div class="mz-set-tile"><span class="mz-set-label"><b>Lore</b></span><button class="mz-switch" type="button" role="switch" aria-checked="true" aria-label="Lore" data-mz-entry="lore"><i></i></button></div>
                    <div class="mz-set-tile"><span class="mz-set-label"><b>Story so far</b></span><button class="mz-switch" type="button" role="switch" aria-checked="true" aria-label="Story so far" data-mz-entry="recap"><i></i></button></div>
                </div>
            </div>
        </div>

        <div class="mz-set-group" data-mz-pane="mode" data-mz-section="cues">
            <div class="mz-set-title"><button class="mz-set-fold" type="button" data-mz-setfold aria-expanded="false">${svg('bolt')}<h3>Cues</h3>${svg('chevdown')}</button></div>
            <div class="mz-set-card">
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Popovers</b></span>
                    <div class="mz-seg" role="group" aria-label="Popovers">
                        <button type="button" data-mz-pick-cuepop="both">Hover &amp; tap</button>
                        <button type="button" data-mz-pick-cuepop="tap">Tap</button>
                    </div>
                </div>
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Memories</b></span>
                    <div class="mz-seg" role="group" aria-label="Memories">
                        <button type="button" data-mz-pick-cuemem="pill">Pill</button>
                        <button type="button" data-mz-pick-cuemem="open">Open</button>
                    </div>
                </div>
                <div class="mz-set-row">
                    <span class="mz-set-label"><b>Meanwhile</b></span>
                    <div class="mz-seg" role="group" aria-label="Meanwhile">
                        <button type="button" data-mz-pick-cuemw="closed">Closed</button>
                        <button type="button" data-mz-pick-cuemw="open">Latest open</button>
                    </div>
                </div>
            </div>
        </div>

        <div data-mz="connections-host"></div>
        </div>

    </section>

    <aside class="mz-log" aria-hidden="true" aria-label="Chat log">
        <div class="mz-log-grip mz-log-grip-h" role="separator" aria-orientation="horizontal" aria-label="Resize chat log height" tabindex="0"></div>
        <div class="mz-log-grip mz-log-grip-w" role="separator" aria-orientation="vertical" aria-label="Resize chat log width" tabindex="0"></div>
        <header class="mz-log-head">
            <h2>Chat log</h2>
            <button class="mz-ibtn" type="button" title="Close log" aria-label="Close log" data-mz-action="close-log">${svg('close')}</button>
        </header>
        <ol class="mz-log-list" data-mz="log-list"></ol>
    </aside>
</div>`;

let root = null;
let frame = null;
let els = {};
let transcript = null;
let lastFocus = null;
let previousOverflow = null;
let restoreToastr = null;
let desiredPane = PANE_DEFAULT;
let dragStart = null;
let resizeQueued = false;
let bgStages = [];
let bgFront = 0;
let bgRunning = false;
let bgQueued = null;
let bgFadeSeq = 0;
let bgFadeTimer = 0;
let bgFadeEndHandler = null;
let bgFadeStage = null;
let bgFadeTarget = null;
let bgShownUrl = '';
let bgStPainted = false;

/**
 * The log has more than one door now — the left menu and the small-screen
 * strip — and the strip's buttons are drawn as the rails render. This
 * stands in for the single button transcript expects and speaks to
 * whichever log buttons exist at the moment.
 */
function logButtonAdapter() {
    return {
        setAttribute(name, value) {
            for (const button of root.querySelectorAll('[data-mz-action="log"]')) {
                button.setAttribute(name, value);
            }
        },
        focus(options) {
            root.querySelector('[data-mz-action="log"]')?.focus(options);
        },
    };
}

/** Builds the hidden root and wires everything that does not need the chat. */
export function mount() {
    if (document.getElementById('mz-root')) return;

    root = document.createElement('div');
    root.id = 'mz-root';
    root.setAttribute('aria-hidden', 'true');
    document.body.appendChild(root);

    injectSprite(root);
    root.insertAdjacentHTML('beforeend', FRAME_HTML);

    // A release build (DEV_EXTRAS off) has no Meziverse mode to configure:
    // the tab and its panes come out whole - and modeOn() keeps the extras
    // inert whatever the stored setting says.
    if (!DEV_EXTRAS) {
        root.querySelectorAll('[data-mz-tab="mode"], [data-mz-pane="mode"]').forEach(element => element.remove());
    }

    // The Connections tab: one section per watcher agent, from the one
    // factory (connections.js). The sections replace their host in place.
    mountConnections(root.querySelector('[data-mz="connections-host"]'));

    frame = root.querySelector('.mz-frame');
    bgStages = [...root.querySelectorAll('.mz-bgstage')];
    bgFront = 0;
    els = {
        chatName: root.querySelector('[data-mz="chatname"]'),
        chatNameText: root.querySelector('[data-mz="chatname"] b'),
        bgChainButton: root.querySelector('[data-mz-action="bg-generate"]'),
        bgBrushButton: root.querySelector('[data-mz-action="bg-repaint"]'),
        bgEveryValue: root.querySelector('[data-mz="bg-every-value"]'),
        bgStyle: root.querySelector('[data-mz="bg-style"]'),
        bgStylePreset: root.querySelector('[data-mz="bg-style-preset"]'),
        bgNegative: root.querySelector('[data-mz="bg-negative"]'),
        portraitStyle: root.querySelector('[data-mz="portrait-style"]'),
        portraitStylePreset: root.querySelector('[data-mz="portrait-style-preset"]'),
        portraitNegative: root.querySelector('[data-mz="portrait-negative"]'),
        portraitPrompt: root.querySelector('[data-mz="portrait-prompt"]'),
        portraitFrame: root.querySelector('[data-mz="portrait-frame"]'),
        portraitRequest: root.querySelector('[data-mz="portrait-request"]'),
        bgPromptOn: root.querySelector('[data-mz="bg-prompt-on"]'),
        bgPromptOff: root.querySelector('[data-mz="bg-prompt-off"]'),
        bgPromptTransport: root.querySelector('[data-mz="bg-prompt-transport"]'),
        terrainRecord: root.querySelector('[data-mz="terrain-record"]'),
        terrainRecordNote: root.querySelector('[data-mz="terrain-record-note"]'),
        bgRequest: root.querySelector('[data-mz="bg-request"]'),
        musicKey: root.querySelector('[data-mz="music-key"]'),
        musicKeyState: root.querySelector('[data-mz="music-key-state"]'),
        musicDjValue: root.querySelector('[data-mz="music-dj-every-value"]'),
        musicDjPrompt: root.querySelector('[data-mz="music-dj-prompt"]'),
        musicDjRequest: root.querySelector('[data-mz="music-dj-request"]'),
        mapAgentHistory: root.querySelector('[data-mz="map-agent-history"]'),
        mapAgentPrompt: root.querySelector('[data-mz="map-agent-prompt"]'),
        mapReturn: root.querySelector('[data-mz="map-return"]'),
        mapTravel: root.querySelector('[data-mz="map-travel"]'),
        mapAgentRequest: root.querySelector('[data-mz="map-agent-request"]'),
        sceneCluster: root.querySelector('.mz-chatbar-left'),
        date: root.querySelector('[data-mz="date"]'),
        time: root.querySelector('[data-mz="time"]'),
        place: root.querySelector('[data-mz="place"]'),
        weather: root.querySelector('[data-mz="weather"]'),
        weatherLayer: root.querySelector('.mz-weather'),
        lightLayer: root.querySelector('.mz-lights'),
        cast: root.querySelector('.mz-cast'),
        prose: root.querySelector('[data-mz="prose"]'),
        speaker: root.querySelector('[data-mz="speaker"]'),
        meta: root.querySelector('[data-mz="meta"]'),
        input: root.querySelector('[data-mz="input"]'),
        sendButton: root.querySelector('[data-mz-action="send"]'),
        impersonateButton: root.querySelector('[data-mz-action="impersonate"]'),
        continueButton: root.querySelector('[data-mz-action="continue"]'),
        menuButton: root.querySelector('[data-mz-action="menu"]'),
        menu: root.querySelector('.mz-menu'),
        menuNewChat: root.querySelector('[data-mz-action="new-chat"]'),
        menuBackToParent: root.querySelector('[data-mz-action="back-to-parent"]'),
        grip: root.querySelector('.mz-grip'),
        sheet: root.querySelector('.mz-sheet'),
        motion: root.querySelector('[data-mz-action="motion"]'),
        uiValue: root.querySelector('[data-mz="ui-value"]'),
        narrValue: root.querySelector('[data-mz="narr-value"]'),
        fontSelect: root.querySelector('[data-mz="font"]'),
        mapGround: root.querySelector('[data-mz="map-ground"]'),
        mapPromptTokens: root.querySelector('[data-mz="map-prompt-tokens"]'),
        tagRules: root.querySelector('[data-mz="tag-rules"]'),
        mapPromptDepth: root.querySelector('[data-mz="map-prompt-depth"]'),
        mapPromptOrder: root.querySelector('[data-mz="map-prompt-order"]'),
        paneOpacity: root.querySelector('[data-mz="pane-opacity"]'),
        paneOpacityValue: root.querySelector('[data-mz="pane-opacity-value"]'),
        paneBlur: root.querySelector('[data-mz="pane-blur"]'),
        paneBlurValue: root.querySelector('[data-mz="pane-blur-value"]'),
        prosePickers: root.querySelector('[data-mz="prose-pickers"]'),
        colorInputs: [...root.querySelectorAll('[data-mz-color]')],
        fullscreenButton: root.querySelector('[data-mz-action="fullscreen"]'),
        prevButton: root.querySelector('[data-mz-action="prev"]'),
        nextButton: root.querySelector('[data-mz-action="next"]'),
        latestButton: root.querySelector('[data-mz-action="latest"]'),
        branchButton: root.querySelector('[data-mz-action="branch"]'),
        copyButton: root.querySelector('[data-mz-action="copy"]'),
        togglePromptButton: root.querySelector('[data-mz-action="toggle-prompt"]'),
        reasonButton: root.querySelector('[data-mz-action="toggle-reasoning"]'),
        editButton: root.querySelector('[data-mz-action="edit"]'),
        actionsRow: root.querySelector('.mz-dlg-actions:not(.mz-dlg-editbar)'),
        editBar: root.querySelector('.mz-dlg-editbar'),
        editAccept: root.querySelector('[data-mz-action="edit-accept"]'),
        editDelete: root.querySelector('[data-mz-action="edit-delete"]'),
        editCancel: root.querySelector('[data-mz-action="edit-cancel"]'),
        edit: root.querySelector('[data-mz="edit"]'),
        swipeBar: root.querySelector('[data-mz="swipebar"]'),
        swipePrev: root.querySelector('[data-mz-action="swipe-prev"]'),
        swipeNext: root.querySelector('[data-mz-action="swipe-next"]'),
        swipeCount: root.querySelector('[data-mz="swipe-count"]'),
        logPanel: root.querySelector('.mz-log'),
        logGripH: root.querySelector('.mz-log-grip-h'),
        logGripW: root.querySelector('.mz-log-grip-w'),
        logList: root.querySelector('[data-mz="log-list"]'),
        logButton: logButtonAdapter(),
        logClose: root.querySelector('[data-mz-action="close-log"]'),
    };

    mountCast(els.cast);
    mountDock(root);
    mountMusic({ slot: root.querySelector('[data-mz="music-slot"]'), frame });
    mountMap({ frame, goto: index => transcript?.show(index) });
    mountLibrary({ frame, presentNames: () => lastShown?.scene?.present || [] });
    mountSceneReview({ frame, goto: index => transcript?.show(index) });

    transcript = createTranscript({
        frame,
        isOpen,
        speaker: els.speaker,
        meta: els.meta,
        prose: els.prose,
        logPanel: els.logPanel,
        logList: els.logList,
        logButton: els.logButton,
        logClose: els.logClose,
        prevButton: els.prevButton,
        nextButton: els.nextButton,
        latestButton: els.latestButton,
        branchButton: els.branchButton,
        copyButton: els.copyButton,
        togglePromptButton: els.togglePromptButton,
        reasonButton: els.reasonButton,
        editButton: els.editButton,
        actionsRow: els.actionsRow,
        editBar: els.editBar,
        editAccept: els.editAccept,
        editDelete: els.editDelete,
        editCancel: els.editCancel,
        edit: els.edit,
        swipeBar: els.swipeBar,
        swipePrev: els.swipePrev,
        swipeNext: els.swipeNext,
        swipeCount: els.swipeCount,
        onShown: ({ entry, scene }) => {
            setShownTurn(entry?.index ?? null);
            applyScene(scene);
            applyLedger(entry);
            applyTells(entry);
            applyBrush();
        },
        onBranched: () => pruneBranch(),
    });

    desiredPane = Number(settings().paneHeight) || PANE_DEFAULT;

    applyTheme();
    applyMotion();
    applyMode();
    applyAvatars();
    applyCutoutPortraits();
    applyPortraitControls();
    applyBgAuto();
    applyBgImages();
    applyBgControls();
    buildWeather();
    applyWeatherFx();
    applyIndoorFx();
    applyWeatherStrength();
    applyWeatherDistort();
    applySkyBodies();
    applySpeechFx();
    applyDialogueFaces();
    applySceneHeader();
    applyMusic();
    applyMap();
    applyEntries();
    setSettingsTab('general');
    applyBrush();
    applyScale();
    applyNarration();
    applyNarrationFont();
    applyProseColors();
    applyCuePopovers();
    applyCueMemories();
    applyCueMeanwhile();
    applyPaneOpacity();
    applyPaneBlur();
    applyLogWidth(Number(settings().logWidth) || LOG_W_DEFAULT);

    wireActions();
    wireMenu();
    wireComposer();
    wirePane();
    wireLog();
    wireFullscreen();
    wireKeys();
    wireEvents();
    mountCues(frame);

    window.addEventListener('resize', () => {
        if (!isOpen() || resizeQueued) return;
        resizeQueued = true;
        requestAnimationFrame(() => {
            resizeQueued = false;
            applyPaneHeight(desiredPane);
            applyLogWidth(Number(settings().logWidth) || LOG_W_DEFAULT);
            if (Number(settings().logHeight) > 0) applyLogHeight(settings().logHeight);
        });
    });
}

/** Shows the scene. Safe to call more than once. */
export function open() {
    if (!root) mount();
    if (isOpen()) return;

    lastFocus = document.activeElement;
    previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    root.classList.add('is-open');
    root.setAttribute('aria-hidden', 'false');
    // SillyTavern's own popups are dialogs and climb above the scene, but its
    // toastr notices do not; while the scene is open they are re-rendered
    // as Meziverse notices instead.
    restoreToastr = interceptToastr();
    frame.classList.remove('is-settings-open', 'is-log-open', 'is-dragging');
    els.sheet.setAttribute('aria-hidden', 'true');
    els.logPanel.setAttribute('aria-hidden', 'true');
    els.logButton.setAttribute('aria-expanded', 'false');

    refreshChatName();
    applyBackground(undefined, true);
    applyProseColors();
    applyPaneOpacity();
    applyPaneBlur();
    applyLogWidth(Number(settings().logWidth) || LOG_W_DEFAULT);
    if (Number(settings().logHeight) > 0) applyLogHeight(settings().logHeight);
    setGenerating(stGenerating(), { force: true });
    if (stGenerating()) startWatch();
    enterFullscreen();
    // The master switch turns on: the chain catches the chat up - the shown
    // turn's recorded picture re-asserted (swap-only, free). Nothing is
    // asked or drawn on opening: the watcher is for new turns, and an
    // opening that wants a picture presses the brush.
    uiOpened().finally(() => applyBackground(undefined, true));
    musicUiOpened();
    mapUiOpened();
    sceneReviewUiOpened();
    transcript.refresh({ followLatest: true });
    desiredPane = Number(settings().paneHeight) || PANE_DEFAULT;
    applyPaneHeight(desiredPane);
    measureChatbar();
    requestAnimationFrame(refreshCastSizing);

    els.input?.focus({ preventScroll: true });
    syncFromSt();
    refreshMenu();
    closeMenu();
}

/** Hides the scene and hands the page back to SillyTavern. */
export function close() {
    if (!isOpen()) return;

    // The chain follows the chat's end again: the shown turn only governs
    // while the scene is showing one. And the master switch turns off: work in
    // flight dies, the pace clock resets, and the chat's background goes back
    // to what the chain found before it took over.
    setShownTurn(null);
    uiClosed();
    // The music stops with the scene: the master switch governs sound too.
    musicUiClosed();
    // The map window goes away with the scene as well.
    mapUiClosed();
    libraryUiClosed();
    sceneReviewUiClosed();

    if (frame.contains(document.activeElement)) document.activeElement.blur();

    leaveFullscreen();

    root.classList.remove('is-open', 'is-settings-open');
    root.setAttribute('aria-hidden', 'true');
    restoreToastr?.();
    restoreToastr = null;
    els.sheet.setAttribute('aria-hidden', 'true');
    frame.classList.remove('is-dragging', 'is-log-open');
    els.logPanel.setAttribute('aria-hidden', 'true');
    els.logButton.setAttribute('aria-expanded', 'false');
    closeCard();
    closeDock();

    document.body.style.overflow = previousOverflow ?? '';

    if (lastFocus instanceof HTMLElement) lastFocus.focus({ preventScroll: true });
    lastFocus = null;
}

function isOpen() {
    return !!root && root.classList.contains('is-open');
}

// The scene's open state, shared as the extension's master switch: the chain
// (and the injection to come) runs only while this says on.
export { isOpen };

/* ---------- settings ---------- */

function applyTheme() {
    const theme = THEMES.some(t => t.id === settings().theme) ? settings().theme : THEMES[0].id;
    root.dataset.mzTheme = theme;

    root.querySelectorAll('[data-mz-pick-theme]').forEach(button => {
        const isOn = button.dataset.mzPickTheme === theme;
        button.classList.toggle('is-on', isOn);
        button.setAttribute('aria-pressed', String(isOn));
    });
}

function applyMotion() {
    const reduced = !!settings().reducedMotion;
    root.dataset.mzMotion = reduced ? 'reduced' : 'normal';
    els.motion.classList.toggle('is-on', reduced);
    els.motion.setAttribute('aria-checked', String(reduced));
}

/** Syncs the mode switch - the Meziverse mode tab's header row - with the setting. */
function applyMode() {
    const on = modeOn();
    for (const button of root.querySelectorAll('[data-mz-action="mode"]')) {
        button.classList.toggle('is-on', on);
        button.setAttribute('aria-checked', String(on));
    }
}

/** Syncs the avatars switch with the setting. */
function applyAvatars() {
    const on = avatarsOn();
    for (const button of root.querySelectorAll('[data-mz-action="avatars"]')) {
        button.classList.toggle('is-on', on);
        button.setAttribute('aria-checked', String(on));
    }
}

/** Syncs the cutout switch with the setting. */
function applyCutoutPortraits() {
    const on = cutoutOn();
    for (const button of root.querySelectorAll('[data-mz-action="cutout-portraits"]')) {
        button.classList.toggle('is-on', on);
        button.setAttribute('aria-checked', String(on));
    }
}

/** Syncs the follow-the-story switch - header pill and settings row - with the setting. */
function applyBgAuto() {
    const on = bgAutoOn();
    for (const button of root.querySelectorAll('[data-mz-action="bg-auto"]')) {
        button.classList.toggle('is-on', on);
        button.setAttribute('aria-checked', String(on));
    }
}

/** "1 reply", "3 replies" - the stepper values wear their unit. */
const replyCount = n => `${n} ${n === 1 ? 'reply' : 'replies'}`;

/**
 * Syncs the background master switch. Off: the whole generation side steps
 * aside - the pill, the brush and the settings card - and the stage keeps
 * showing what it shows. The weather plays on regardless.
 */
function applyBgImages() {
    const on = bgImagesOn();
    for (const button of root.querySelectorAll('[data-mz-action="bg-images"]')) {
        button.classList.toggle('is-on', on);
        button.setAttribute('aria-checked', String(on));
    }

    const group = root.querySelector('[data-mz-section="backgrounds"]')?.closest('.mz-set-group');
    const card = group?.querySelector('.mz-set-card');
    if (card) card.hidden = !on;

    root.querySelectorAll('[data-mz-action="bg-generate"], [data-mz-action="bg-repaint"], .mz-bgauto').forEach(element => {
        element.hidden = !on;
    });
}

/**
 * Which preset the stored style string is - a preset id when the field holds
 * that preset's text verbatim, 'custom' once the user made it their own.
 */
function presetIdFor(value, presets = BG_STYLE_PRESETS) {
    const text = String(value ?? '').trim();
    return presets.find(item => item.text.trim() === text)?.id ?? 'custom';
}

/** Syncs the background settings rows with the settings they edit. */
function applyBgControls() {
    if (els.bgEveryValue) els.bgEveryValue.textContent = replyCount(Math.max(1, Number(settings().bgEveryN) || 1));
    if (els.bgStyle) els.bgStyle.value = settings().bgStyle ?? '';
    if (els.bgStylePreset) els.bgStylePreset.value = presetIdFor(settings().bgStyle);
    if (els.bgNegative) els.bgNegative.value = settings().bgNegative ?? '';
    if (els.bgPromptOn) els.bgPromptOn.value = settings().bgPromptOn ?? DEFAULT_BG_PROMPT_ON;
    if (els.bgPromptOff) els.bgPromptOff.value = settings().bgPromptOff ?? DEFAULT_BG_PROMPT_OFF;
    if (els.bgPromptTransport) els.bgPromptTransport.value = settings().bgPromptTransport ?? DEFAULT_BG_TRANSPORT_PROMPT;

    root.querySelectorAll('[data-mz-pick-bgsize]').forEach(button => {
        const isOn = button.dataset.mzPickBgsize === (settings().bgSize === 'st' ? 'st' : 'landscape');
        button.classList.toggle('is-on', isOn);
        button.setAttribute('aria-pressed', String(isOn));
    });
}

/** The styles the current mode lists: the cutout's shelf, or the whole wardrobe. */
function listedStyles() {
    return PORTRAIT_STYLE_PRESETS.filter(item => (cutoutOn() ? item.cutout : true));
}

/** Syncs the portrait maker's rows with the settings they edit. */
function applyPortraitControls() {
    const listed = listedStyles();
    if (els.portraitStylePreset) {
        const options = listed.map(item => {
            const option = document.createElement('option');
            option.value = item.id;
            option.textContent = item.name;
            return option;
        });
        const custom = document.createElement('option');
        custom.value = 'custom';
        custom.textContent = 'Custom';
        options.push(custom);

        els.portraitStylePreset.replaceChildren(...options);
        els.portraitStylePreset.value = presetIdFor(settings().portraitStyle, listed);
    }
    if (els.portraitStyle) els.portraitStyle.value = settings().portraitStyle ?? '';
    if (els.portraitNegative) els.portraitNegative.value = settings().portraitNegative ?? '';
    if (els.portraitPrompt) els.portraitPrompt.value = settings().portraitPrompt ?? DEFAULT_PORTRAIT_PROMPT;
    if (els.portraitFrame) els.portraitFrame.value = settings().portraitFrame ?? DEFAULT_PORTRAIT_FRAME;
}

/* ---------- weather on the background stage ---------- */

const wxRand = (min, max) => min + Math.random() * (max - min);

/**
 * Builds the weather layer's effects once. They are scenery, not a script:
 * every particle is spawned here with its own desynced clock and never
 * touched again - states only fade the effects in and out.
 */
function buildWeather() {
    const layer = els.weatherLayer;
    const lights = els.lightLayer;
    if (!layer || !lights || layer.childElementCount) return;

    const effect = (className, count, dress, target = layer) => {
        const wrap = document.createElement('div');
        wrap.className = `mz-wx ${className}`;
        for (let i = 0; i < count; i += 1) {
            const particle = document.createElement('i');
            dress(particle);
            wrap.appendChild(particle);
        }
        target.appendChild(wrap);
    };

    // rain: a leaning curtain of streaks in two depths - a far pass of thin
    // slow drops behind a near pass of thick fast ones, so the fall reads
    // deep. Intensity swells each pass in and out (see the css tiers)
    effect('mz-wx-rain mz-wx-far', 60, particle => {
        particle.style.left = `${wxRand(-4, 104).toFixed(1)}%`;
        particle.style.setProperty('--w', `${wxRand(1.1, 1.9).toFixed(1)}px`);
        particle.style.setProperty('--len', `${wxRand(30, 60).toFixed(0)}px`);
        particle.style.setProperty('--dur', `${wxRand(1.4, 2.4).toFixed(2)}s`);
        particle.style.setProperty('--delay', `-${wxRand(0, 2.4).toFixed(2)}s`);
        particle.style.setProperty('--o', wxRand(0.3, 0.55).toFixed(2));
    });
    effect('mz-wx-rain mz-wx-near', 40, particle => {
        particle.style.left = `${wxRand(-4, 104).toFixed(1)}%`;
        particle.style.setProperty('--w', `${wxRand(1.8, 3).toFixed(1)}px`);
        particle.style.setProperty('--len', `${wxRand(55, 100).toFixed(0)}px`);
        particle.style.setProperty('--dur', `${wxRand(0.85, 1.5).toFixed(2)}s`);
        particle.style.setProperty('--delay', `-${wxRand(0, 2).toFixed(2)}s`);
        particle.style.setProperty('--o', wxRand(0.45, 0.8).toFixed(2));
    });

    // snow: flakes in two depths, each on its own sway - big slow flakes
    // near the eye, small ones drifting far behind
    effect('mz-wx-snow mz-wx-far', 30, particle => {
        particle.style.left = `${wxRand(-2, 102).toFixed(1)}%`;
        particle.style.setProperty('--size', `${wxRand(2, 3.5).toFixed(1)}px`);
        particle.style.setProperty('--dur', `${wxRand(11, 18).toFixed(1)}s`);
        particle.style.setProperty('--delay', `-${wxRand(0, 14).toFixed(1)}s`);
        particle.style.setProperty('--o', wxRand(0.3, 0.6).toFixed(2));
    });
    effect('mz-wx-snow mz-wx-near', 24, particle => {
        particle.style.left = `${wxRand(-2, 102).toFixed(1)}%`;
        particle.style.setProperty('--size', `${wxRand(4.5, 7).toFixed(1)}px`);
        particle.style.setProperty('--dur', `${wxRand(7, 11).toFixed(1)}s`);
        particle.style.setProperty('--delay', `-${wxRand(0, 10).toFixed(1)}s`);
        particle.style.setProperty('--o', wxRand(0.4, 0.8).toFixed(2));
    });

    // storm: two lightning sheets, their beat shaped in css
    effect('mz-wx-storm', 2, () => {});

    // fog: three soft banks
    effect('mz-wx-fog', 3, () => {});

    // sunny: beams out of the sun's place, a warm wash, dust and soft orbs
    const sun = document.createElement('div');
    sun.className = 'mz-wx mz-wx-sun';
    for (const name of ['wash', 'glow']) {
        const part = document.createElement('div');
        part.className = `mz-wx-sun-${name}`;
        sun.appendChild(part);
    }

    const beams = document.createElement('div');
    beams.className = 'mz-wx-sun-beams';
    for (const [tilt, width, dur, delay] of [[4, 13, 9, 0], [11, 21, 12, -3], [19, 27, 10, -6], [27, 19, 13, -9], [35, 12, 11, -12]]) {
        const beam = document.createElement('i');
        beam.style.setProperty('--tilt', `${tilt}deg`);
        beam.style.setProperty('--w', `${width}vw`);
        beam.style.setProperty('--dur', `${dur}s`);
        beam.style.setProperty('--delay', `${delay}s`);
        beams.appendChild(beam);
    }
    sun.appendChild(beams);

    const motes = document.createElement('div');
    motes.className = 'mz-wx-sun-motes';
    for (let i = 0; i < 10; i += 1) {
        const mote = document.createElement('i');
        mote.style.setProperty('--x', `${wxRand(8, 92).toFixed(1)}%`);
        mote.style.setProperty('--y', `${wxRand(25, 85).toFixed(1)}%`);
        mote.style.setProperty('--size', `${wxRand(2, 4.5).toFixed(1)}px`);
        mote.style.setProperty('--dur', `${wxRand(9, 17).toFixed(1)}s`);
        mote.style.setProperty('--delay', `-${wxRand(0, 12).toFixed(1)}s`);
        motes.appendChild(mote);
    }
    sun.appendChild(motes);

    const orbs = document.createElement('div');
    orbs.className = 'mz-wx-sun-orbs';
    for (const [x, y, size, dur, delay] of [[26, 38, 150, 24, -6], [68, 62, 110, 30, -17]]) {
        const orb = document.createElement('i');
        orb.style.setProperty('--x', `${x}%`);
        orb.style.setProperty('--y', `${y}%`);
        orb.style.setProperty('--size', `${size}px`);
        orb.style.setProperty('--dur', `${dur}s`);
        orb.style.setProperty('--delay', `${delay}s`);
        orbs.appendChild(orb);
    }
    sun.appendChild(orbs);
    lights.appendChild(sun);

    // overcast: three cloud banks, their drift shaped in css
    effect('mz-wx-overcast', 3, () => {});

    // wind: streaks, leaves tumbling, dust carried along
    const wind = document.createElement('div');
    wind.className = 'mz-wx mz-wx-wind';
    const drift = (className, count, dress) => {
        for (let i = 0; i < count; i += 1) {
            const particle = document.createElement('i');
            particle.className = className;
            dress(particle);
            wind.appendChild(particle);
        }
    };
    drift('mz-wx-streak', 8, particle => {
        particle.style.setProperty('--y', `${wxRand(6, 94).toFixed(1)}%`);
        particle.style.setProperty('--len', `${wxRand(60, 130).toFixed(0)}px`);
        particle.style.setProperty('--dur', `${wxRand(2, 3.6).toFixed(2)}s`);
        particle.style.setProperty('--delay', `-${wxRand(0, 3.6).toFixed(2)}s`);
    });
    drift('mz-wx-leaf', 4, particle => {
        particle.style.setProperty('--y', `${wxRand(15, 85).toFixed(1)}%`);
        particle.style.setProperty('--size', `${wxRand(8, 13).toFixed(1)}px`);
        particle.style.setProperty('--dur', `${wxRand(5, 9).toFixed(1)}s`);
        particle.style.setProperty('--delay', `-${wxRand(0, 9).toFixed(1)}s`);
    });
    drift('mz-wx-mote', 6, particle => {
        particle.style.setProperty('--y', `${wxRand(10, 90).toFixed(1)}%`);
        particle.style.setProperty('--size', `${wxRand(2, 4).toFixed(1)}px`);
        particle.style.setProperty('--dur', `${wxRand(4, 7).toFixed(1)}s`);
        particle.style.setProperty('--delay', `-${wxRand(0, 7).toFixed(1)}s`);
    });
    layer.appendChild(wind);

    // candlelight: two warm glows breathing on their own beats
    effect('mz-wx-candle', 2, () => {}, lights);

    // fireplace: the hearth's pulse and a handful of embers rising
    const hearth = document.createElement('div');
    hearth.className = 'mz-wx mz-wx-fireplace';
    for (let i = 0; i < 2; i += 1) {
        const glow = document.createElement('i');
        glow.className = 'mz-wx-fglow';
        hearth.appendChild(glow);
    }
    for (let i = 0; i < 6; i += 1) {
        const ember = document.createElement('i');
        ember.className = 'mz-wx-ember';
        ember.style.setProperty('--x', `${wxRand(-30, 30).toFixed(0)}px`);
        ember.style.setProperty('--y', `${wxRand(52, 78).toFixed(1)}%`);
        ember.style.setProperty('--size', `${wxRand(2, 4).toFixed(1)}px`);
        ember.style.setProperty('--dur', `${wxRand(5, 9).toFixed(1)}s`);
        ember.style.setProperty('--delay', `-${wxRand(0, 9).toFixed(1)}s`);
        hearth.appendChild(ember);
    }
    lights.appendChild(hearth);

    // window light: one shaft and the dust turning slowly inside it
    const windowLight = document.createElement('div');
    windowLight.className = 'mz-wx mz-wx-window';
    const shaft = document.createElement('i');
    shaft.className = 'mz-wx-shaft';
    windowLight.appendChild(shaft);
    for (let i = 0; i < 10; i += 1) {
        const mote = document.createElement('i');
        mote.className = 'mz-wx-mote';
        mote.style.setProperty('--x', `${wxRand(30, 75).toFixed(1)}%`);
        mote.style.setProperty('--y', `${wxRand(25, 85).toFixed(1)}%`);
        mote.style.setProperty('--size', `${wxRand(2, 4.5).toFixed(1)}px`);
        mote.style.setProperty('--dur', `${wxRand(11, 19).toFixed(1)}s`);
        mote.style.setProperty('--delay', `-${wxRand(0, 14).toFixed(1)}s`);
        windowLight.appendChild(mote);
    }
    lights.appendChild(windowLight);

    // still dust: plain motes in the air
    effect('mz-wx-dust', 14, particle => {
        particle.style.setProperty('--x', `${wxRand(6, 94).toFixed(1)}%`);
        particle.style.setProperty('--y', `${wxRand(15, 90).toFixed(1)}%`);
        particle.style.setProperty('--size', `${wxRand(2, 4).toFixed(1)}px`);
        particle.style.setProperty('--dur', `${wxRand(12, 22).toFixed(1)}s`);
        particle.style.setProperty('--delay', `-${wxRand(0, 18).toFixed(1)}s`);
    });

    // lamp glow: a steady pool of warm light
    effect('mz-wx-lamp', 2, () => {}, lights);

    // the v2 scenery: splashes, stars, horizon glow, heat, frost, the window
    // pane and the sun/moon orb - see buildWeatherV2 below
    buildWeatherV2(layer, lights);
}

/**
 * The v2 scenery, built once beside the older effects: splashes where the
 * rain lands, stars and a horizon glow for clear skies, heat and frost for
 * the climate tags, weather on the window pane, and the sun/moon orb. The
 * light half builds into the screen-blend layer so it ADDS light; the rest
 * stays in the normal weather layer. Scenery, like everything else here:
 * spawned once with desynced clocks and never touched again.
 */
function buildWeatherV2(layer, lights) {
    if (!layer || !lights || layer.dataset.v2) return;
    layer.dataset.v2 = '1';

    const R = (a, b) => a + Math.random() * (b - a);
    const set = (el, vars) => { for (const k in vars) el.style.setProperty('--' + k, vars[k]); return el; };
    const el = (cls, kids = []) => {
        const d = document.createElement('div');
        d.className = cls;
        kids.forEach(k => d.appendChild(k));
        return d;
    };
    const many = (n, dress) => Array.from({ length: n }, () => dress(document.createElement('i')));

    // splashes where the rain lands
    layer.appendChild(el('mz-wx mz-wx-splash', many(12, i => set(i, { x: `${R(4, 96).toFixed(1)}%`, y: `${R(76, 96).toFixed(1)}%`, w: `${R(18, 44).toFixed(0)}px`, dur: `${R(.8, 1.4).toFixed(2)}s`, delay: `-${R(0, 1.4).toFixed(2)}s` }))));

    // clear sky: stars and a horizon glow
    lights.appendChild(el('mz-wx mz-wx-stars', many(46, i => set(i, { x: `${R(2, 98).toFixed(1)}%`, y: `${R(2, 52).toFixed(1)}%`, size: `${R(1.2, 2.8).toFixed(1)}px`, dur: `${R(2.5, 6).toFixed(1)}s`, delay: `-${R(0, 6).toFixed(1)}s` }))));
    lights.appendChild(el('mz-wx mz-wx-horizon', [document.createElement('i')]));

    // heat: the wash adds light, the rest sits in the normal layer
    lights.appendChild(el('mz-wx mz-wx-heat', [el('mz-wx-heat-wash')]));
    layer.appendChild(el('mz-wx mz-wx-heat', [
        el('mz-wx-heat-ripples', many(8, i => set(i, { y: `${R(56, 94).toFixed(1)}%`, h: `${R(6, 14).toFixed(0)}px`, dur: `${R(2.6, 5).toFixed(1)}s`, delay: `-${R(0, 5).toFixed(1)}s` }))),
        el('mz-wx-heat-motes', many(14, i => set(i, { x: `${R(4, 96).toFixed(1)}%`, y: `${R(62, 96).toFixed(1)}%`, size: `${R(2, 4.5).toFixed(1)}px`, dur: `${R(7, 13).toFixed(1)}s`, delay: `-${R(0, 12).toFixed(1)}s` }))),
    ]));

    // freeze: crystals grow in from the four edges
    const nearEdge = () => {
        const t = R(0, 100), d = R(0, 14);
        return [[t, d], [t, 100 - d], [d, t], [100 - d, t]][Math.floor(Math.random() * 4)];
    };
    layer.appendChild(el('mz-wx mz-wx-freeze', [
        el('mz-wx-frost-rim'),
        el('mz-wx-frost', many(18, i => { const [x, y] = nearEdge(); return set(i, { x: `${x.toFixed(1)}%`, y: `${y.toFixed(1)}%`, size: `${R(70, 190).toFixed(0)}px`, rot: `${R(0, 60).toFixed(0)}deg`, turn: `${R(-14, 14).toFixed(0)}deg`, grow: `${R(0, 3).toFixed(1)}s` }); })),
        el('mz-wx-breath', many(3, i => set(i, { x: `${R(38, 62).toFixed(0)}%`, delay: `-${R(0, 6).toFixed(1)}s`, drift: `${R(-30, 40).toFixed(0)}px` }))),
        el('mz-wx-glints', many(12, i => set(i, { x: `${R(4, 96).toFixed(1)}%`, y: `${R(8, 92).toFixed(1)}%`, size: `${R(6, 12).toFixed(0)}px`, dur: `${R(2.6, 5).toFixed(1)}s`, delay: `-${R(0, 5).toFixed(1)}s` }))),
    ]));

    // the condensation haze: a glass effect, so it is a direct child of the
    // weather layer (an opacity-carrying ancestor would stop the backdrop
    // filter from seeing the picture, like the frost glass) - and it paints
    // BEFORE the beads: the blur softens the picture, the beads sit crisp on
    // the glass above it (the design file keeps the droplets inside the glass
    // layer for the same reason)
    layer.appendChild(el('mz-wx-condense'));

    // weather through the window (indoors): static condensation beads on the
    // glass - tiny micro droplets, no animation (calibrated in the design file)
    // - and, in a storm only, water drops running down the glass (see the css).
    // A storm's glass runs denser than rain's: all the beads show there, with
    // a handful of big stuck drops among them; rain keeps the lighter set
    lights.appendChild(el('mz-wx mz-wx-pane', [el('mz-wx-pane-flash')]));
    let bead = 0;
    layer.appendChild(el('mz-wx mz-wx-pane', [
        el('mz-wx-pane-drops', many(180, i => {
            bead += 1;
            const size = bead > 174 ? R(9, 13) : Math.pow(Math.random(), 1.6) * 6.5 + 2;
            i.style.width = `${size.toFixed(1)}px`;
            i.style.height = `${(size * R(.95, 1.12)).toFixed(1)}px`;
            i.style.left = `${R(.5, 99).toFixed(2)}%`;
            i.style.top = `${R(.5, 99).toFixed(2)}%`;
            i.style.opacity = R(.55, .95).toFixed(2);
            return i;
        })),
        el('mz-wx-pane-rivulets', many(10, i => set(i, {
            x: `${R(6, 94).toFixed(1)}%`,
            w: `${R(4, 7).toFixed(1)}px`,
            dur: `${R(12, 22).toFixed(1)}s`,
            delay: `-${R(0, 14).toFixed(1)}s`,
            sway: `${R(-3, 3).toFixed(1)}px`,
            o: R(.85, .98).toFixed(2),
        }))),
    ]));

    // sun / moon / haze: one set of parts, shown by data-mz-body
    const flare = el('mz-orb-flare');
    [[.55, 1.1], [1.15, 2.4], [1.7, .8]].forEach(([t, s]) => { const i = document.createElement('i'); set(i, { t, s }); flare.appendChild(i); });
    lights.appendChild(el('mz-wx-orb', [el('mz-orb-glow'), el('mz-orb-halo'), el('mz-orb-earth'), el('mz-orb-moon'), el('mz-orb-sun'), flare]));

    // frost glass: a direct child of the weather layer on purpose - an element
    // with its own opacity would not let a backdrop-filter see the picture
    layer.appendChild(el('mz-wx-frostglass'));
}

/** Syncs the weather switch with the setting. */
function applyWeatherFx() {
    const on = weatherFxOn();
    for (const button of root.querySelectorAll('[data-mz-action="weather-fx"]')) {
        button.classList.toggle('is-on', on);
        button.setAttribute('aria-checked', String(on));
    }
}

/** Syncs the indoor effects switch with the setting. */
function applyIndoorFx() {
    const on = indoorFxOn();
    for (const button of root.querySelectorAll('[data-mz-action="indoor-fx"]')) {
        button.classList.toggle('is-on', on);
        button.setAttribute('aria-checked', String(on));
    }
}

/** Weather strength: the gain knob on #mz-root, and its segment's marks. */
function applyWeatherStrength() {
    const value = weatherStrength();
    root.dataset.mzWxGain = value;

    root.querySelectorAll('[data-mz-pick-wxgain]').forEach(button => {
        const isOn = button.dataset.mzPickWxgain === value;
        button.classList.toggle('is-on', isOn);
        button.setAttribute('aria-pressed', String(isOn));
    });
}

/** Syncs the distortion switch - and its flag on #mz-root - with the setting. */
function applyWeatherDistort() {
    const on = weatherDistortOn();
    if (on) root.dataset.mzDistort = '1';
    else delete root.dataset.mzDistort;

    for (const button of root.querySelectorAll('[data-mz-action="wx-distort"]')) {
        button.classList.toggle('is-on', on);
        button.setAttribute('aria-checked', String(on));
    }
}

/** Syncs the sun-and-moon switch with the setting. */
function applySkyBodies() {
    const on = skyBodiesOn();
    for (const button of root.querySelectorAll('[data-mz-action="wx-skybodies"]')) {
        button.classList.toggle('is-on', on);
        button.setAttribute('aria-checked', String(on));
    }
}

/** Syncs the speech bubbles switch with the setting. */
function applySpeechFx() {
    const on = speechFxOn();
    for (const button of root.querySelectorAll('[data-mz-action="speech-fx"]')) {
        button.classList.toggle('is-on', on);
        button.setAttribute('aria-checked', String(on));
    }
}

/** Marks the dialogue faces segment's pressed button. */
function applyDialogueFaces() {
    const mode = dialogueFaceMode();

    root.querySelectorAll('[data-mz-pick-faces]').forEach(button => {
        const isOn = button.dataset.mzPickFaces === mode;
        button.classList.toggle('is-on', isOn);
        button.setAttribute('aria-pressed', String(isOn));
    });
}

/**
 * A watcher request as the settings panel shows it: the system prompt, and
 * exactly what rode the question - message turns labelled with their role.
 */
function requestText(request) {
    const prompt = Array.isArray(request?.prompt)
        ? request.prompt.map(message => `[${message.role}]\n${message.content}`).join('\n\n')
        : String(request?.prompt ?? '');
    return `${request.systemPrompt}\n\n\u2014\u2014 sent as \u2014\u2014\n\n${prompt}`;
}

/**
 * Syncs the music switches - the player master and story requests - with the
 * settings, and hands the player its own re-read. Off: the widget hides and
 * whatever was playing stops.
 */
/** Marks the scene header style segment's pressed button. */
function applySceneHeader() {
    const style = sceneHeaderStyle();

    root.querySelectorAll('[data-mz-pick-scenehead]').forEach(button => {
        const isOn = button.dataset.mzPickScenehead === style;
        button.classList.toggle('is-on', isOn);
        button.setAttribute('aria-pressed', String(isOn));
    });
}

export function applyMusic() {
    for (const button of root.querySelectorAll('[data-mz-action="music"]')) {
        button.classList.toggle('is-on', musicOn());
        button.setAttribute('aria-checked', String(musicOn()));
    }
    for (const button of root.querySelectorAll('[data-mz-action="music-auto"]')) {
        button.classList.toggle('is-on', musicAutoOn());
        button.setAttribute('aria-checked', String(musicAutoOn()));
    }
    for (const button of root.querySelectorAll('[data-mz-action="music-dj"]')) {
        button.classList.toggle('is-on', musicDjOn());
        button.setAttribute('aria-checked', String(musicDjOn()));
    }
    if (els.musicDjValue) {
        els.musicDjValue.textContent = replyCount(Math.max(1, Number(settings().musicDjEveryN) || 1));
    }
    root.querySelectorAll('[data-mz-pick-musicpick]').forEach(button => {
        const isOn = button.dataset.mzPickMusicpick === musicPickMode();
        button.classList.toggle('is-on', isOn);
        button.setAttribute('aria-pressed', String(isOn));
    });
    if (els.musicDjPrompt && document.activeElement !== els.musicDjPrompt) {
        els.musicDjPrompt.value = settings().musicDjPrompt ?? DEFAULT_DJ_PROMPT;
    }

    // The player's own card steps aside with the master switch.
    const group = root.querySelector('[data-mz-section="music"]')?.closest('.mz-set-group');
    const card = group?.querySelector('.mz-set-card');
    if (card) card.hidden = !musicOn();

    // The DJ has nothing to govern while the player is off, so the quick
    // pill steps aside the way the backgrounds pill does.
    root.querySelectorAll('.mz-musicdj').forEach(element => {
        element.hidden = !musicOn();
    });

    // The key: shown as saved, never clobbered mid-typing.
    if (els.musicKey && document.activeElement !== els.musicKey) {
        els.musicKey.value = settings().musicApiKey ?? '';
    }
    if (els.musicKeyState) {
        els.musicKeyState.textContent = musicKey() ? 'Key configured' : 'No key saved';
    }

    refreshMusic();
}

/** Refreshes the Send map data readout without rebuilding the whole Map sync. */
function refreshMapPromptCost() {
    if (!els.mapPromptTokens) return;
    const on = mapOn() && mapPromptOn();
    els.mapPromptTokens.textContent = on ? `~${mapPromptTokenEstimate().toLocaleString('en-US')} tokens` : 'Off';
}

/** Syncs the Map settings rows with the settings, then refreshes the map. */
function applyMap() {
    for (const button of root.querySelectorAll('[data-mz-action="map"]')) {
        button.classList.toggle('is-on', mapOn());
        button.setAttribute('aria-checked', String(mapOn()));
    }
    for (const button of root.querySelectorAll('[data-mz-action="map-mini"]')) {
        button.classList.toggle('is-on', mapMiniOn());
        button.setAttribute('aria-checked', String(mapMiniOn()));
    }
    for (const button of root.querySelectorAll('[data-mz-action="map-prompt"]')) {
        button.classList.toggle('is-on', mapPromptOn());
        button.setAttribute('aria-checked', String(mapPromptOn()));
    }
    refreshMapPromptCost();
    if (els.tagRules && document.activeElement !== els.tagRules) els.tagRules.value = tagRulesText();
    if (els.mapPromptDepth && document.activeElement !== els.mapPromptDepth) els.mapPromptDepth.value = String(mapPromptDepth());
    if (els.mapPromptOrder && document.activeElement !== els.mapPromptOrder) els.mapPromptOrder.value = String(mapPromptOrder());

    const depthValue = root.querySelector('[data-mz="map-depth-value"]');
    if (depthValue) {
        const depth = Number(settings().mapDepth);
        depthValue.textContent = depth === 99 ? 'All' : String(depth);
    }

    const land = settings().mapTerrain === 'flat' ? 'flat' : 'ink';
    for (const button of root.querySelectorAll('[data-mz-pick-mapland]')) {
        const isOn = button.dataset.mzPickMapland === land;
        button.classList.toggle('is-on', isOn);
        button.setAttribute('aria-pressed', String(isOn));
    }
    for (const button of root.querySelectorAll('[data-mz-pick-mapq]')) {
        const isOn = Number(button.dataset.mzPickMapq) === (Number(settings().mapTerrainQ) || 0);
        button.classList.toggle('is-on', isOn);
        button.setAttribute('aria-pressed', String(isOn));
    }
    for (const button of root.querySelectorAll('[data-mz-action="map-terrain-anim"]')) {
        const isOn = !!settings().mapTerrainAnim;
        button.classList.toggle('is-on', isOn);
        button.setAttribute('aria-checked', String(isOn));
    }
    for (const button of root.querySelectorAll('[data-mz-action="map-terrain-fog"]')) {
        /* there is no fog in Flat - the veil needs the land to ride over */
        const flat = settings().mapTerrain === 'flat';
        const isOn = !flat && !!settings().mapTerrainFog;
        button.classList.toggle('is-on', isOn);
        button.setAttribute('aria-checked', String(isOn));
        button.disabled = flat;
        button.setAttribute('aria-disabled', String(flat));
    }
    for (const button of root.querySelectorAll('[data-mz-action="map-terrain-sky"]')) {
        const isOn = settings().mapTerrainSky !== false;
        button.classList.toggle('is-on', isOn);
        button.setAttribute('aria-checked', String(isOn));
    }
    for (const button of root.querySelectorAll('[data-mz-action="map-terrain-weather"]')) {
        const isOn = settings().mapTerrainWeather !== false;
        button.classList.toggle('is-on', isOn);
        button.setAttribute('aria-checked', String(isOn));
    }
    if (els.mapGround) els.mapGround.value = mapGroundChoice();
    // the map mode chips (Node / Floorplan / Diorama)
    const mode = mapMode();
    for (const button of root.querySelectorAll('[data-mz-pick-mapmode]')) {
        const isOn = button.dataset.mzPickMapmode === mode;
        button.classList.toggle('is-on', isOn);
        button.setAttribute('aria-pressed', String(isOn));
    }
    const recordEl = root.querySelector('[data-mz="terrain-record"]');
    if (recordEl && document.activeElement !== recordEl) {
        const record = terrainRecordView();
        recordEl.value = record ? JSON.stringify(record, null, 2) : '';
    }
    for (const button of root.querySelectorAll('[data-mz-action="map-agent-auto"]')) {
        const isOn = settings().mapAgentAuto !== false;
        button.classList.toggle('is-on', isOn);
        button.setAttribute('aria-checked', String(isOn));
    }
    if (els.mapAgentHistory && document.activeElement !== els.mapAgentHistory) els.mapAgentHistory.value = settings().mapAgentHistory;
    const agentPromptEl = root.querySelector('[data-mz="map-agent-prompt"]');
    if (agentPromptEl && document.activeElement !== agentPromptEl) {
        const want = settings().mapAgentPrompt ?? DEFAULT_MAP_PROMPT;
        if (agentPromptEl.value !== want) agentPromptEl.value = want;
    }
    if (els.mapReturn && document.activeElement !== els.mapReturn) els.mapReturn.value = settings().mapReturnTemplate ?? DEFAULT_MAP_RETURN_TEMPLATE;
    const travelEl = root.querySelector('[data-mz="map-travel"]');
    if (travelEl && document.activeElement !== travelEl) {
        const want = settings().mapTravelTemplate ?? DEFAULT_MAP_TRAVEL_TEMPLATE;
        if (travelEl.value !== want) travelEl.value = want;
    }

    // The map's own card steps aside with the master switch.
    const group = root.querySelector('[data-mz-section="map"]')?.closest('.mz-set-group');
    const card = group?.querySelector('.mz-set-card');
    if (card) card.hidden = !mapOn();

    refreshMap();
}

/**
 * Puts the governing scene's weather - or the room's quiet mood - on the
 * background stage, or takes it off. Outdoors the weatherTag decides;
 * indoors the place itself is born with its effect. The plan decides the
 * state and its strength; the layer only fades between what is already built.
 *
 * The same scene clock also drives what the v2 scenery reads: `mz-part` (the
 * hour band), `mz-clim` (heat and freeze from the climate tags), `mz-win`
 * (weather seen through an indoor window) and `mz-body` (the sun or moon on
 * its arc, with its CSS variables).
 */
function applyWeather(record) {
    const scene = record?.scene || null;
    const plan = weatherFxOn() ? weatherPlan(scene) : null;
    const room = !plan && indoorFxOn() ? indoorPlan(scene) : null;
    if (!frame) return;

    if (plan) {
        frame.dataset.mzWx = plan.state;
        frame.dataset.mzWxInt = plan.intensity;
    } else if (room) {
        frame.dataset.mzWx = room.state;
        frame.dataset.mzWxInt = 'med';
    } else {
        delete frame.dataset.mzWx;
        delete frame.dataset.mzWxInt;
    }

    if (room) {
        frame.dataset.mzWxSide = room.side;
        frame.dataset.mzWxLight = room.light;
    } else {
        delete frame.dataset.mzWxSide;
        delete frame.dataset.mzWxLight;
    }

    const hour = Number.isFinite(scene?.hour) ? scene.hour : null;
    const loc = locationTagValue(scene?.locationTag);
    const sky = skyStateOf(scene);                    // weatherTag already normalised

    if (hour !== null) frame.dataset.mzPart = daypart(hour);
    else delete frame.dataset.mzPart;

    // the wind's lean on the fall: extra curtain rotation, in the curtain's
    // own terms (positive leans the fall further down-left)
    if (plan && plan.lean) frame.style.setProperty('--mz-wx-lean', `${plan.lean.toFixed(1)}deg`);
    else frame.style.removeProperty('--mz-wx-lean');

    // heat and freeze: climate, so they compose with any weather - felt in a
    // room at 55% (data-mz-clim-room), blasted outdoors
    const clim = weatherFxOn() ? climatePlan(scene, loc) : null;
    if (clim) {
        frame.dataset.mzClim = clim.kind;
        frame.dataset.mzClimInt = clim.intensity;
    } else {
        delete frame.dataset.mzClim;
        delete frame.dataset.mzClimInt;
    }
    if (clim?.room) frame.dataset.mzClimRoom = '1';
    else delete frame.dataset.mzClimRoom;

    // the weather outside is still the weather - drops running on the glass.
    // A buried room has no glass: no pane ever shows there
    const win = indoorFxOn() ? windowWeather(sky, loc, scene?.placeFull || scene?.place) : '';
    if (win) frame.dataset.mzWin = win;
    else delete frame.dataset.mzWin;

    const body = skyBodiesOn() && loc === 'outdoor' ? skyBody({ hour, sky, date: scene?.date }) : null;
    if (body) {
        frame.dataset.mzBody = body.kind;
        const st = frame.style;
        st.setProperty('--mz-body-x', `${body.x.toFixed(1)}%`);
        st.setProperty('--mz-body-y', `${body.y.toFixed(1)}%`);
        st.setProperty('--mz-body-rgb', body.rgb);
        st.setProperty('--mz-body-d', `${body.d.toFixed(2)}vmin`);
        if (body.kind === 'moon') {
            // the terminator: shape, the ellipse's width (|1 - 2k|) and side
            frame.dataset.mzMoonShape = moonShape(body.k);
            st.setProperty('--mz-moon-ex', Math.abs(1 - 2 * body.k).toFixed(3));
            st.setProperty('--mz-moon-side', body.dir === -1 ? '90deg' : '270deg'); // waxing lit on the right
        } else {
            delete frame.dataset.mzMoonShape;
        }
        st.setProperty('--mz-flare', String(Math.max(0, Math.min(1, (body.elev - 0.4) / 0.35)) * 0.9));
    } else {
        delete frame.dataset.mzBody;
        delete frame.dataset.mzMoonShape;
    }

    applySun(plan);
}

/**
 * The sun's place in the sky, from the scene's clock - the same clock that
 * lit the painted backdrop, so the light and the picture agree. No clock, no
 * claim: the light stays where it is. Night hours keep the set, dimmed to a
 * faint cool whisper.
 */
function applySun(plan) {
    const night = !!plan && Number.isFinite(plan.hour) && (plan.hour >= 20 || plan.hour < 6);

    if (night) frame.dataset.mzWxNight = '1';
    else delete frame.dataset.mzWxNight;

    const sun = els.lightLayer?.querySelector('.mz-wx-sun');
    if (!sun || plan?.state !== 'sunny' || !Number.isFinite(plan.hour)) return;

    const progress = Math.min(1, Math.max(0, (plan.hour - 6) / 14));
    const x = 8 + progress * 84;
    const arc = (progress - 0.5) * 2;

    sun.style.setProperty('--mz-sun-x', `${x.toFixed(1)}%`);
    sun.style.setProperty('--mz-sun-y', `${(10 + 26 * arc * arc).toFixed(1)}%`);
    sun.style.setProperty('--mz-sun-dir', String(x > 50 ? -1 : 1));
}

/**
 * The settings sheet's sections: one tab's groups on stage at a time. The
 * groups carry their tab's name in `data-mz-pane`; hidden groups take no
 * room, so the sheet's own gap spaces the visible ones. The open tab sticks
 * for the session - the sheet is built once and never rebuilt.
 */
function setSettingsTab(name) {
    for (const button of root.querySelectorAll('[data-mz-tab]')) {
        const on = button.dataset.mzTab === name;
        button.classList.toggle('is-on', on);
        button.setAttribute('aria-selected', String(on));
    }
    for (const group of root.querySelectorAll('[data-mz-pane]')) {
        group.hidden = group.dataset.mzPane !== name;
    }
}

/**
 * The settings sheet is an accordion: every section starts folded and
 * opening one folds every other (the sheet shows one tab's groups at a
 * time, so this reads as one open section per tab). The master switches
 * live on the title line but outside the fold button - they never fold.
 */
function toggleSetGroup(group) {
    if (!group) return;
    const open = !group.classList.contains('is-open');
    for (const other of root.querySelectorAll('.mz-set-group.is-open')) {
        if (other === group) continue;
        other.classList.remove('is-open');
        other.querySelector('[data-mz-setfold]')?.setAttribute('aria-expanded', 'false');
    }
    group.classList.toggle('is-open', open);
    group.querySelector('[data-mz-setfold]')?.setAttribute('aria-expanded', String(open));
}

/** Every section folded - the state the sheet opens in, every time. */
function collapseSetGroups() {
    for (const group of root.querySelectorAll('.mz-set-group')) {
        group.classList.remove('is-open');
        group.querySelector('[data-mz-setfold]')?.setAttribute('aria-expanded', 'false');
    }
}

/** Syncs the tracker entry switches with their switches in `settings().entries`. */
function applyEntries() {
    for (const button of root.querySelectorAll('[data-mz-entry]')) {
        const on = entryOn(button.dataset.mzEntry);
        button.classList.toggle('is-on', on);
        button.setAttribute('aria-checked', String(on));
    }
}

/** The two draw buttons stand aside - with the reason in their titles - when Image Generation cannot draw, and the brush also when this place has no saved prompt to paint from. */
function applyBrush() {
    const ready = imageGenerationStatus();
    const candidate = ready.ok ? repaintCandidate(transcript?.shownIndex?.() ?? null) : null;

    els.bgChainButton?.classList.toggle('is-off', !ready.ok);
    if (els.bgChainButton) {
        els.bgChainButton.title = ready.ok ? 'Re-envision this place' : ready.text;
    }

    els.bgBrushButton?.classList.toggle('is-off', !ready.ok || !candidate);
    if (els.bgBrushButton) {
        els.bgBrushButton.title = !ready.ok
            ? ready.text
            : candidate ? 'Re-paint this place' : 'No saved prompt for this place yet';
    }
}

/** One image at a time: both buttons paint together or neither does. */
function setPainting(on) {
    els.bgChainButton?.classList.toggle('is-busy', on);
    els.bgBrushButton?.classList.toggle('is-busy', on);
}

/**
 * The aperture and the settings test button: one fresh background for the
 * place the shown turn carries, whatever the watcher thinks of it - and the
 * reply keeps it, replacing the picture it had. Silent when it works - the
 * background changing is the notice - and honest when it cannot.
 */
async function drawBackgroundNow() {
    if (els.bgChainButton?.classList.contains('is-busy')) return;

    const ready = imageGenerationStatus();
    if (!ready.ok) {
        globalThis.toastr?.error?.(ready.text);
        applyBrush();
        return;
    }

    setPainting(true);
    try {
        // The pane says which turn is on screen AT THE CLICK - the chain
        // redraws the response it was clicked on, never the chat's end.
        const result = await forceBackground(transcript?.shownIndex?.() ?? null);
        if (result.status === 'error' || result.status === 'unavailable') {
            globalThis.toastr?.error?.(result.error || 'The background could not be drawn.');
        }
    } catch (error) {
        globalThis.toastr?.error?.(`The background could not be drawn: ${errorText(error)}`);
    } finally {
        setPainting(false);
        applyBrush();
    }
}

/**
 * The brush: one fresh picture painted from the prompt the library already
 * saved for this place - the image API alone, no watcher and no prompt ask,
 * rebuilt with the CURRENT style and negatives. Silent when it works and
 * honest when it cannot.
 */
async function repaintBackgroundNow() {
    if (els.bgChainButton?.classList.contains('is-busy')) return;

    const ready = imageGenerationStatus();
    if (!ready.ok) {
        globalThis.toastr?.error?.(ready.text);
        applyBrush();
        return;
    }

    setPainting(true);
    try {
        const result = await repaintBackground(transcript?.shownIndex?.() ?? null);
        if (result.status === 'error' || result.status === 'unavailable') {
            globalThis.toastr?.error?.(result.error || 'The background could not be painted.');
        }
    } catch (error) {
        globalThis.toastr?.error?.(`The background could not be painted: ${errorText(error)}`);
    } finally {
        setPainting(false);
        applyBrush();
    }
}

/* Scrolling into another turn brings that turn's own picture back - from the
   history the replies carry, swap-only; nothing is drawn or asked while
   reading. Debounced, so a fast scroll through many turns settles on the
   last one. */
let bgSwapTimer = null;

function queueBackgroundSwap() {
    clearTimeout(bgSwapTimer);
    bgSwapTimer = setTimeout(() => {
        // The mirror re-reads the screen after the swap settles: the paint
        // path may have skipped the event (the picture was already up), and
        // the inline probe is safe at any moment.
        syncShownBackground().then?.(() => applyBackground()).catch?.(error => {
            console.warn('[Meziverse] bg swap failed', error);
        });
    }, 200);
}

/** A stepped number with a floor and a ceiling. */
function stepNumber(value, dir, min, max) {
    return Math.min(max, Math.max(min, value + (dir > 0 ? 1 : -1)));
}

function applyScale() {
    const scale = Number(settings().uiScale) || 1;
    root.style.setProperty('--mz-ui-scale', String(scale));
    els.uiValue.textContent = `${Math.round(scale * 100)}%`;
}

function applyNarration() {
    const size = Number(settings().narrSize) || 18.5;
    root.style.setProperty('--mz-narr-size', `${size}px`);
    els.narrValue.textContent = `${size} px`;
}

function applyNarrationFont() {
    const stored = settings().narrFont;
    const key = Object.prototype.hasOwnProperty.call(NARR_FONTS, stored) ? stored : 'theme';
    const stack = NARR_FONTS[key];

    // No inline value means the theme's own face, from 10-semantics.css.
    if (stack) root.style.setProperty('--mz-font-prose', stack);
    else root.style.removeProperty('--mz-font-prose');

    if (els.fontSelect) els.fontSelect.value = key;
}

/* The reading pane's own see-through-ness, as a fraction the CSS multiplies
   into both of its background stops. Only the pane; the scene behind it is
   never touched. */
function applyPaneOpacity() {
    const raw = Number(settings().paneOpacity);
    const percent = Number.isFinite(raw) ? Math.min(100, Math.max(20, raw)) : 90;

    root.style.setProperty('--mz-pane-alpha', String(percent / 100));

    if (els.paneOpacity) els.paneOpacity.value = String(percent);
    if (els.paneOpacityValue) els.paneOpacityValue.textContent = `${percent}%`;
}

/* The scene's soft read, in pixels of blur on the base layer behind the
   glass. Only that layer; the sharp stage band keeps its edge. None makes
   the whole scene read sharp. */
function applyPaneBlur() {
    const raw = Number(settings().paneBlur);
    const amount = Number.isFinite(raw) ? Math.min(24, Math.max(0, Math.round(raw / 2) * 2)) : 16;

    root.style.setProperty('--mz-pane-blur', `${amount}px`);

    if (els.paneBlur) els.paneBlur.value = String(amount);
    if (els.paneBlurValue) els.paneBlurValue.textContent = `${amount} px`;
}

/* Reads the prose inks SillyTavern's chat has right now. A hidden probe
   rides inside #chat for one tick — long enough for getComputedStyle to see
   what .mes_text would show — and is removed before anything can observe it. */
function sampleStProse() {
    const chat = document.getElementById('chat');
    if (!chat) return null;

    const probe = document.createElement('div');
    probe.className = 'mes';
    probe.style.display = 'none';
    probe.innerHTML = '<div class="mes_text">plain<q>speech</q><em>em</em><strong>strong</strong></div>';
    chat.append(probe);

    const text = probe.querySelector('.mes_text');
    const inks = {
        plain: getComputedStyle(text).color,
        q: getComputedStyle(text.querySelector('q')).color,
        em: getComputedStyle(text.querySelector('em')).color,
        strong: getComputedStyle(text.querySelector('strong')).color,
    };

    probe.remove();
    return inks;
}

function applyProseColors() {
    const mode = settings().proseColors;

    // The segmented control mirrors the chosen mode.
    root.querySelectorAll('[data-mz-pick-prose]').forEach(button => {
        const isOn = button.dataset.mzPickProse === mode;
        button.classList.toggle('is-on', isOn);
        button.setAttribute('aria-pressed', String(isOn));
    });

    // Custom pickers only make sense in Custom mode.
    if (els.prosePickers) els.prosePickers.hidden = mode !== 'custom';
    els.colorInputs.forEach(input => { input.value = settings()[PROSE_KEYS[input.dataset.mzColor]] || '#000000'; });

    // Theme mode: drop every override so the theme tokens cascade.
    if (mode === 'theme') {
        PROSE_TOKENS.forEach(token => root.style.removeProperty(`--mz-prose-${token}`));
        root.style.removeProperty('--mz-prose-log-plain');
        return;
    }

    // Both other modes set the four inks inline; only the source differs.
    const inks = mode === 'st'
        ? sampleStProse()
        : PROSE_TOKENS.reduce((carry, token) => {
            carry[token] = settings()[PROSE_KEYS[token]];
            return carry;
        }, {});

    const applied = {};
    for (const token of PROSE_TOKENS) {
        const value = typeof inks[token] === 'string' ? inks[token].trim() : '';
        if (value) {
            root.style.setProperty(`--mz-prose-${token}`, value);
            applied[token] = value;
        } else {
            root.style.removeProperty(`--mz-prose-${token}`);
        }
    }

    // The log keeps its muted recap tint in Theme mode; elsewhere it follows
    // the chosen plain ink.
    if (applied.plain) root.style.setProperty('--mz-prose-log-plain', applied.plain);
    else root.style.removeProperty('--mz-prose-log-plain');
}

function stepValue(steps, current, dir) {
    const index = steps.reduce((best, value, at) =>
        Math.abs(value - current) < Math.abs(steps[best] - current) ? at : best, 0);
    return steps[Math.max(0, Math.min(steps.length - 1, index + dir))];
}

/** Lights the chosen way the cue popovers open. */
function applyCuePopovers() {
    const pick = settings().cuePopovers === 'tap' ? 'tap' : 'both';

    root.querySelectorAll('[data-mz-pick-cuepop]').forEach(button => {
        const isOn = button.dataset.mzPickCuepop === pick;
        button.classList.toggle('is-on', isOn);
        button.setAttribute('aria-pressed', String(isOn));
    });
}

/** Lights the chosen way a memory arrives. */
function applyCueMemories() {
    const pick = settings().cueMemories === 'open' ? 'open' : 'pill';

    root.querySelectorAll('[data-mz-pick-cuemem]').forEach(button => {
        const isOn = button.dataset.mzPickCuemem === pick;
        button.classList.toggle('is-on', isOn);
        button.setAttribute('aria-pressed', String(isOn));
    });
}

/** Lights the chosen way the meanwhile boxes arrive. */
function applyCueMeanwhile() {
    const pick = settings().cueMeanwhile === 'open' ? 'open' : 'closed';

    root.querySelectorAll('[data-mz-pick-cuemw]').forEach(button => {
        const isOn = button.dataset.mzPickCuemw === pick;
        button.classList.toggle('is-on', isOn);
        button.setAttribute('aria-pressed', String(isOn));
    });
}

/* The crossfade length lives in CSS so the animation and the JS fallback
   timer cannot disagree. Reduced motion sets the token to 0 on #mz-root. */
function bgXfadeMs() {
    const raw = frame ? getComputedStyle(frame).getPropertyValue('--mz-bg-xfade') : '';
    const ms = Number.parseFloat(raw);
    return Number.isFinite(ms) ? ms : 800;
}

/* Decode before fading: an undecoded image can land after the fade has begun
   and pop into view. A broken or stalled picture must not hold the swap. */
function decodeCssUrl(css) {
    const match = /^url\(\s*(['"]?)(.*?)\1\s*\)$/i.exec(css || '');
    if (!match) return Promise.resolve();
    const image = new Image();
    image.src = match[2];
    const decoded = typeof image.decode === 'function' ? image.decode() : Promise.resolve();
    return Promise.race([
        decoded.catch(() => {}),
        new Promise(resolve => setTimeout(resolve, 4000)),
    ]);
}

/* The picture now lives on the stage, so each slot carries its own variable.
   The frame keeps only its own gradient as the final base. */
function paintStage(stage, url, useSt) {
    if (!stage) return;
    if (useSt && url) {
        stage.style.setProperty('--mz-st-bg', url);
        stage.classList.add('is-bg-st');
    } else {
        stage.style.removeProperty('--mz-st-bg');
        stage.classList.remove('is-bg-st');
    }
}

/* Retires a running fade (including one still decoding) so an authoritative
   repaint can paint the front stage directly. */
function retireBackgroundFade() {
    bgFadeSeq += 1;
    if (bgFadeTimer) clearTimeout(bgFadeTimer);
    bgFadeTimer = 0;
    if (bgFadeEndHandler && bgFadeStage) bgFadeStage.removeEventListener('transitionend', bgFadeEndHandler);
    bgFadeEndHandler = null;
    bgFadeStage = null;
    bgFadeTarget = null;
    bgRunning = false;
    bgQueued = null;
}

/* First paint, chat switch and setting changes show ST's current background
   at once - there is no previous picture to crossfade from. */
function setBackgroundImmediate(url, useSt) {
    if (!bgStages.length) return;

    const wasRunning = bgRunning;
    retireBackgroundFade();

    const front = bgStages[bgFront];
    if (!wasRunning && useSt === bgStPainted && url === bgShownUrl && front.classList.contains('is-top')) return;

    const back = bgStages[1 - bgFront];
    paintStage(front, url, useSt);
    front.classList.add('is-top');
    front.classList.remove('is-in');
    front.style.opacity = '';
    back.classList.remove('is-top', 'is-in');
    back.style.opacity = '0';
    paintStage(back, '', false);

    bgShownUrl = useSt && url ? url : '';
    bgStPainted = !!(useSt && url);
}

/**
 * Crossfades to a new picture: the incoming stage fades in over the still
 * fully opaque outgoing stage, so the blend never dips through the frame's
 * own colour. Rapid swaps queue only the latest, and decode before the fade
 * starts so the picture cannot pop in late.
 */
async function fadeBackgroundTo(url, useSt) {
    if (!frame || bgStages.length < 2) return;

    if (!bgQueued && !bgRunning && useSt === bgStPainted && url === bgShownUrl) return;

    // A swap during a fade waits its turn; only the newest one is kept, so a
    // turn shuffle never paints a stale picture or pops mid-fade.
    if (bgRunning) {
        // The deferred re-read after a forced event usually resolves to the
        // same picture this fade already carries; don't queue a second fade.
        if (bgFadeTarget && bgFadeTarget.url === url && bgFadeTarget.useSt === useSt) return;
        if (bgQueued && bgQueued.url === url && bgQueued.useSt === useSt) return;
        bgQueued = { url, useSt };
        return;
    }

    bgRunning = true;
    bgFadeTarget = { url, useSt };
    const seq = ++bgFadeSeq;

    if (useSt && url) await decodeCssUrl(url);
    if (seq !== bgFadeSeq) return; // an immediate repaint cancelled us

    const front = bgStages[bgFront];
    const back = bgStages[1 - bgFront];

    paintStage(back, url, useSt);

    // Hide the incoming slot before it takes the top layer. Forcing layout
    // commits opacity 0 with no transition; clearing the override then lets
    // the .is-in transition run from 0 to 1 on the next style recalc.
    back.classList.remove('is-in');
    back.style.transition = 'none';
    back.style.opacity = '0';
    void back.offsetWidth;
    back.style.transition = '';
    back.classList.add('is-top');
    front.classList.remove('is-top');

    const duration = bgXfadeMs();
    const finish = () => {
        if (!bgRunning || seq !== bgFadeSeq) return;

        if (bgFadeEndHandler && bgFadeStage) bgFadeStage.removeEventListener('transitionend', bgFadeEndHandler);
        bgFadeEndHandler = null;
        bgFadeStage = null;
        bgFadeTarget = null;
        if (bgFadeTimer) clearTimeout(bgFadeTimer);
        bgFadeTimer = 0;

        back.classList.remove('is-in');
        back.style.transition = '';
        back.style.opacity = '';
        front.classList.remove('is-top', 'is-in');
        front.style.opacity = '0';
        paintStage(front, '', false);

        bgFront = 1 - bgFront;
        bgShownUrl = useSt && url ? url : '';
        bgStPainted = !!(useSt && url);
        bgRunning = false;

        const next = bgQueued;
        bgQueued = null;
        if (next && !(next.useSt === bgStPainted && next.url === bgShownUrl)) {
            fadeBackgroundTo(next.url, next.useSt);
        }
    };
    const onEnd = event => {
        if (event.target === back && event.propertyName === 'opacity') finish();
    };
    bgFadeEndHandler = onEnd;
    bgFadeStage = back;
    back.addEventListener('transitionend', onEnd);
    bgFadeTimer = setTimeout(finish, duration + 200); // hidden tabs can skip transitionend

    if (duration === 0) {
        finish();
        return;
    }

    // The transition lives on .is-in, so commit that class while the incoming
    // slot is still at opacity 0. Changing opacity in the same style pass as
    // adding the class swaps instantly in Chromium; a layout read here gives
    // the fade a before-state that already has the transition.
    back.classList.add('is-in');
    void back.offsetWidth;
    back.style.opacity = '1';
}

/**
 * Mirrors the background SillyTavern has right now into the scene's backdrop.
 *
 * `forcedUrl` is the CSS url() from a FORCE_SET_BACKGROUND event, and taking
 * it from the payload matters: listeners run in registration order, and ours
 * may fire before SillyTavern's own handler has painted #bg1 - probing the
 * DOM at that moment would copy the previous background into the scene. The
 * probes read the INLINE value only: `getComputedStyle` reports a running
 * background-image transition as `cross-fade(...)` machine syntax - valid to
 * read, poison to put back into CSS, where one bad substitution blanks the
 * whole scene. `sceneUrl` vets every candidate.
 */
function applyBackground(forcedUrl, immediate = false) {
    const useSt = settings().background === 'st';
    root.querySelectorAll('[data-mz-pick-bg]').forEach(button => {
        const isOn = button.dataset.mzPickBg === (useSt ? 'st' : 'none');
        button.classList.toggle('is-on', isOn);
        button.setAttribute('aria-pressed', String(isOn));
    });

    if (!useSt) {
        if (immediate) setBackgroundImmediate('', false);
        else fadeBackgroundTo('', false);
        return;
    }

    const forced = typeof forcedUrl === 'string' ? forcedUrl.trim() : '';
    const inline = document.getElementById('bg1')?.style.backgroundImage?.trim() || '';
    const image = sceneUrl(forced, document.baseURI) || sceneUrl(inline, document.baseURI);

    // An unusable stranger is dropped and the last good picture stays.
    if (!image && !isNoPicture(forced) && !isNoPicture(inline)) return;

    // Nothing showing - empty, none, or SillyTavern's transparent placeholder -
    // falls through: SillyTavern's own default first, then the procedural
    // scene. The stage is never a black hole.
    const shown = image || sceneUrl(stDefaultBackground(), document.baseURI);
    if (immediate) setBackgroundImmediate(shown, true);
    else fadeBackgroundTo(shown, true);
}

/* ---------- full screen ---------- */

function enterFullscreen() {
    if (document.fullscreenElement || typeof root.requestFullscreen !== 'function') return;

    // The browser needs a gesture; opening the overlay from a click is one.
    try {
        root.requestFullscreen({ navigationUI: 'hide' })?.catch?.(() => {});
    } catch {
        // Refused: the overlay still fills the window, just with browser chrome.
    }
}

function leaveFullscreen() {
    if (document.fullscreenElement !== root || typeof document.exitFullscreen !== 'function') return;
    document.exitFullscreen()?.catch?.(() => {});
}

function syncFullscreen() {
    const on = document.fullscreenElement === root;

    els.fullscreenButton.innerHTML = svg(on ? 'collapse' : 'expand');
    const label = on ? 'Leave full screen' : 'Full screen';
    els.fullscreenButton.title = label;
    els.fullscreenButton.setAttribute('aria-label', label);
}

function wireFullscreen() {
    document.addEventListener('fullscreenchange', syncFullscreen);
    syncFullscreen();
}

/* ---------- chat name ---------- */

function refreshChatName() {
    const id = currentChatId();
    const label = id || 'No chat open';
    els.chatNameText.textContent = label;
    els.chatNameText.classList.toggle('is-empty', !id);
    els.chatName.title = label;
}

/* ---------- scene header and cast ---------- */

/** The turn on screen, kept so a mode flip can redraw the chrome at once. */
let lastShown = null;

/** The message on screen, kept for the same reason as `lastShown`. */
let lastEntry = null;

/**
 * Publishes the chat-bar's real height as `--mz-chatbar-real`. The bar grows
 * to two lines when a scene's place is long, and the cast stage anchors to its
 * underside, so the fixed design height is only a floor. Remeasure whenever
 * the header text changes or the window resizes.
 */
function measureChatbar() {
    const bar = root.querySelector('.mz-chatbar');
    if (!bar) return;

    const height = Math.round(bar.getBoundingClientRect().height);
    if (height > 0) root.style.setProperty('--mz-chatbar-real', `${height}px`);
}

/**
 * Puts the governing scene into the chrome: the clock, the place, the weather
 * chip and the cast strip. `record` is transcript's `{tag, index, scene}` for
 * the turn on screen, or null when the chat has no usable scene yet.
 */
function applyScene(record) {
    lastShown = record || null;

    // The cluster is scene-tag UI: it shows the governing scene wherever a
    // preset carries one, and steps aside when the story has none -
    // placeholders would only promise scene info that can never arrive.
    const scene = lastShown?.scene || null;
    if (els.sceneCluster) els.sceneCluster.hidden = !scene;

    els.date.textContent = scene?.date || '\u2014';
    els.date.title = scene?.dateRaw || '';
    els.time.textContent = scene ? scene.time : '--:--';
    els.time.title = scene?.time || '';
    els.place.innerHTML = scene?.placeFull ? placeHtml(scene.placeFull) : '\u2014';
    els.place.title = scene?.placeFull || '';

    if (scene?.weather) {
        els.weather.textContent = scene.weather;
        els.weather.hidden = false;
    } else {
        els.weather.textContent = '';
        els.weather.hidden = true;
    }

    measureChatbar();

    // The posters wear the shown reply's latest expressions; faces read
    // sprites synchronously, so warm the rows for everyone the turn names
    // and redraw once when they land.
    const message = record?.index != null ? chatMessages()[record.index] : null;
    const speeches = message ? describeSpeeches(message) : [];
    setCastExpressions(speeches);

    renderCast(scene);
    refreshLibrary();
    queueBackgroundSwap();
    applyWeather(record);

    primeSprites([...(scene?.present || []), ...speeches.map(speech => speech.character)]).then(changed => {
        if (!changed) return;
        redrawCast();
        if (transcript) transcript.refresh({ stick: true });
    });
}

/**
 * Puts the governing ledger into the tracker rail: the shown message's last
 * complete `LEDGER` block, or the latest earlier one when it has none. The
 * rail decides what of it is on screen; mode and the entry switches live
 * there too.
 */
function applyLedger(entry) {
    lastEntry = entry || null;
    const ledger = lastEntry ? resolveLedger(chatMessages(), lastEntry.index) : null;
    renderDock(ledger);
    renderThoughts(ledger ? ledger.profiles : []);
}

/**
 * Cracks the portraits of everyone the shown turn caught in a lie. The
 * marks in the prose carry the tell on their own; this is the stage echo.
 * A turn change also finishes the last memory's lingering cascade, and
 * lets a memory — or the latest meanwhile box — open itself on arrival
 * when that is how they are set.
 */
let shownIndex = null;
let arrivedMemory = null;
let arrivedBox = null;

function applyTells(entry) {
    const index = entry?.index ?? null;
    const turned = index !== shownIndex;
    shownIndex = index;

    const { tags } = entry?.message ? parseMessage(entry.message) : { tags: [] };
    const liars = [];

    for (const tag of tags) {
        if (tag.name !== 'lie' || !tag.closed) continue;
        const who = String(tag.attrs.character || '').trim();
        if (who && !liars.includes(who)) liars.push(who);
    }

    renderTells(liars);

    if (turned) clearCascade();

    if (settings().cueMemories === 'open'
        && index === chatMessages().length - 1
        && arrivedMemory !== index
        && !frame.classList.contains('is-generating')
        && els.prose.querySelector('.mz-dream')) {
        arrivedMemory = index;
        els.prose.querySelector('.mz-dream').click();
    }

    if (settings().cueMeanwhile === 'open'
        && index === chatMessages().length - 1
        && arrivedBox !== index
        && !frame.classList.contains('is-generating')
        && els.prose.querySelector('.mz-meanwhile')) {
        arrivedBox = index;
        const boxes = els.prose.querySelectorAll('.mz-meanwhile');
        boxes[boxes.length - 1].querySelector('.mz-mw-head')?.click();
    }
}

/* ---------- reading pane ---------- */

function cssPx(name, fallback) {
    const raw = getComputedStyle(root).getPropertyValue(name).trim();
    if (!raw) return fallback;
    if (raw.endsWith('px')) return parseFloat(raw);
    if (raw.startsWith('var(')) return cssPx(raw.slice(4, -1).trim(), fallback);
    const value = parseFloat(raw);
    return Number.isFinite(value) ? value : fallback;
}

function paneLimits() {
    const min = cssPx('--mz-pane-h-min', 220);
    const portMin = cssPx('--mz-port-min-h', 180);
    const header = root.querySelector('.mz-header')?.offsetHeight || 34;
    const chatbar = root.querySelector('.mz-chatbar')?.offsetHeight || 48;
    const max = Math.max(min, frame.clientHeight - header - chatbar - portMin - 28);
    return { min, max };
}

function shownPane() {
    return parseFloat(frame.style.getPropertyValue('--mz-pane-h')) || PANE_DEFAULT;
}

function applyPaneHeight(height, persist = false) {
    if (!frame.clientHeight) return;

    desiredPane = Number(height) || PANE_DEFAULT;
    const { min, max } = paneLimits();
    const clamped = Math.round(Math.min(max, Math.max(min, desiredPane)));

    frame.style.setProperty('--mz-pane-h', `${clamped}px`);
    els.grip.setAttribute('aria-valuemin', String(Math.round(min)));
    els.grip.setAttribute('aria-valuemax', String(Math.round(max)));
    els.grip.setAttribute('aria-valuenow', String(clamped));

    if (persist) {
        desiredPane = clamped;
        settings().paneHeight = clamped;
        saveSettings();
    }

    refreshCastSizing();
}

function wirePane() {
    els.grip.addEventListener('pointerdown', event => {
        if (event.button !== 0 && event.pointerType === 'mouse') return;
        event.preventDefault();
        dragStart = { y: event.clientY, height: shownPane() };
        frame.classList.add('is-dragging');
        try { els.grip.setPointerCapture(event.pointerId); } catch { /* synthetic event */ }
    });

    els.grip.addEventListener('pointermove', event => {
        if (!dragStart) return;
        applyPaneHeight(dragStart.height + (dragStart.y - event.clientY));
    });

    const endDrag = event => {
        if (!dragStart) return;
        dragStart = null;
        frame.classList.remove('is-dragging');
        try { els.grip.releasePointerCapture(event.pointerId); } catch { /* already released */ }
        applyPaneHeight(shownPane(), true);
    };

    els.grip.addEventListener('pointerup', endDrag);
    els.grip.addEventListener('pointercancel', endDrag);

    els.grip.addEventListener('keydown', event => {
        const { max } = paneLimits();
        if (event.key === 'ArrowUp') {
            event.preventDefault();
            applyPaneHeight(shownPane() + 24, true);
        } else if (event.key === 'ArrowDown') {
            event.preventDefault();
            applyPaneHeight(shownPane() - 24, true);
        } else if (event.key === 'Home') {
            event.preventDefault();
            applyPaneHeight(PANE_DEFAULT, true);
        } else if (event.key === 'End') {
            event.preventDefault();
            applyPaneHeight(max, true);
        }
    });
}

/* ---------- sending ---------- */

/**
 * SillyTavern's own generating state: it shows the stop button only for real
 * generations. Dry runs (another extension assembling a prompt) and finished
 * runs never show it, so this is the truth our UI must agree with.
 */
function stGenerating() {
    const stop = document.getElementById('mes_stop');
    return !!stop && getComputedStyle(stop).display !== 'none';
}

let generating = false;
let generatingDirty = false;
let watchTimer = null;

/**
 * Brings the UI to the state asked for, skipping the DOM writes when nothing
 * changed: the composer must never miss the flip back to "send".
 *
 * @param {boolean} on
 * @param {{ force?: boolean }} [options]
 */
function setGenerating(on, { force = false } = {}) {
    const busy = !!on;
    generating = busy;
    if (busy === frame.classList.contains('is-generating') && !force) return;

    frame.classList.toggle('is-generating', busy);
    els.sendButton.innerHTML = faHtml(busy ? 'fa-solid fa-circle-stop' : 'fa-solid fa-paper-plane');

    const label = busy ? 'Stop generating' : 'Send';
    els.sendButton.title = label;
    els.sendButton.setAttribute('aria-label', label);

    els.input.readOnly = busy;
    els.input.placeholder = busy ? 'Generating\u2026' : 'Write your line\u2026';

    // impersonate and continue sit beside send; SillyTavern gates them with
    // is_send_press, so grey them for exactly as long as the send flips.
    els.impersonateButton.disabled = busy;
    els.continueButton.disabled = busy;

    generatingDirty = busy;

    // the swipe footer lives and dies with this state; redraw once it flips
    transcript?.refresh();
}

/**
 * While we believe a generation runs, keep asking SillyTavern. Extensions can
 * start dry-run generations that never emit GENERATION_ENDED, and any missed
 * event would leave the composer locked; this heals the state within a beat.
 */
function startWatch() {
    if (watchTimer !== null) return;

    watchTimer = setInterval(() => {
        if (!generating) {
            clearInterval(watchTimer);
            watchTimer = null;
            return;
        }

        if (!stGenerating()) {
            setGenerating(false);
        }
    }, 500);
}

/* ---------- log geometry ---------- */

function applyLogWidth(width, persist = false) {
    if (!frame.clientWidth) return;

    const min = cssPx('--mz-log-w-min', 320);
    const max = Math.max(min, frame.clientWidth - 24);
    const clamped = Math.round(Math.min(max, Math.max(min, Number(width) || LOG_W_DEFAULT)));

    frame.style.setProperty('--mz-log-w', `${clamped}px`);
    els.logGripW.setAttribute('aria-valuemin', String(Math.round(min)));
    els.logGripW.setAttribute('aria-valuemax', String(max));
    els.logGripW.setAttribute('aria-valuenow', String(clamped));

    if (persist) {
        settings().logWidth = clamped;
        saveSettings();
    }
}

function applyLogHeight(height, persist = false) {
    if (!frame.clientHeight) return;

    const min = Math.round(frame.clientHeight * 0.35);
    const max = Math.max(min, frame.clientHeight - 44);
    const clamped = Math.round(Math.min(max, Math.max(min, Number(height) || min)));

    frame.style.setProperty('--mz-log-h', `${clamped}px`);
    els.logGripH.setAttribute('aria-valuemin', String(min));
    els.logGripH.setAttribute('aria-valuemax', String(max));
    els.logGripH.setAttribute('aria-valuenow', String(clamped));

    if (persist) {
        settings().logHeight = clamped;
        saveSettings();
    }
}

/**
 * Wires one resizing grip. The window stays centered while it resizes, so a
 * dragged edge must travel twice the pointer's distance to keep tracking it.
 */
function wireGrip(grip, apply, measure, { axis, resetTo }) {
    let start = null;

    grip.addEventListener('pointerdown', event => {
        if (event.button !== 0 && event.pointerType === 'mouse') return;
        event.preventDefault();
        start = { from: event[axis], size: measure() };
        frame.classList.add('is-log-resizing');
        try { grip.setPointerCapture(event.pointerId); } catch { /* synthetic event */ }
    });

    grip.addEventListener('pointermove', event => {
        if (!start) return;
        apply(start.size + (start.from - event[axis]) * 2);
    });

    const endDrag = event => {
        if (!start) return;
        start = null;
        frame.classList.remove('is-log-resizing');
        try { grip.releasePointerCapture(event.pointerId); } catch { /* already released */ }
        apply(measure(), true);
    };

    grip.addEventListener('pointerup', endDrag);
    grip.addEventListener('pointercancel', endDrag);

    grip.addEventListener('keydown', event => {
        const growKey = axis === 'y' ? 'ArrowUp' : 'ArrowLeft';
        const shrinkKey = axis === 'y' ? 'ArrowDown' : 'ArrowRight';
        const step = axis === 'y' ? 24 : 48;

        if (event.key === growKey) {
            event.preventDefault();
            apply(measure() + step, true);
        } else if (event.key === shrinkKey) {
            event.preventDefault();
            apply(measure() - step, true);
        } else if (event.key === 'Home') {
            event.preventDefault();
            apply(resetTo(), true);
        }
    });
}

function wireLog() {
    wireGrip(els.logGripH, applyLogHeight, () => els.logPanel.offsetHeight, {
        axis: 'y',
        resetTo: () => Math.round(frame.clientHeight * LOG_H_SHARE),
    });
    wireGrip(els.logGripW, applyLogWidth, () => els.logPanel.offsetWidth, {
        axis: 'x',
        resetTo: () => LOG_W_DEFAULT,
    });
}

/* ---------- three-lines menu ---------- */

/** Brings the menu's items in line with what SillyTavern allows right now. */
function refreshMenu() {
    const hasParent = hasParentChat();
    els.menuBackToParent.hidden = !hasParent;
    els.menuBackToParent.disabled = !hasParent;
}

function openMenu() {
    refreshMenu();
    els.menu.hidden = false;
    els.menuButton.setAttribute('aria-expanded', 'true');
    els.menuButton.classList.add('is-on');
}

function closeMenu() {
    if (els.menu.hidden) return;
    els.menu.hidden = true;
    els.menuButton.setAttribute('aria-expanded', 'false');
    els.menuButton.classList.remove('is-on');
}

function toggleMenu() {
    if (els.menu.hidden) openMenu();
    else closeMenu();
}

/**
 * Both items ride SillyTavern's own menu options: the new-chat confirm
 * dialog and the parent-chat switch are its, and CHAT_CHANGED carries the
 * transcript across.
 */
function runMenuOption(optionId) {
    const fired = clickOptionsMenu(optionId);
    closeMenu();
    if (!fired) els.input.focus({ preventScroll: true });
}

function wireMenu() {
    els.menuButton.addEventListener('click', event => {
        event.stopPropagation();
        toggleMenu();
    });

    els.menu.addEventListener('click', event => {
        const item = event.target.closest('[data-mz-action]');
        if (!item || !els.menu.contains(item)) return;

        event.stopPropagation();
        switch (item.dataset.mzAction) {
            case 'new-chat':
                runMenuOption('option_start_new_chat');
                break;
            case 'back-to-parent':
                runMenuOption('option_back_to_main');
                break;
            default:
                break;
        }
    });

    // a click anywhere else, or leaving the pane, puts the menu away
    frame.addEventListener('click', event => {
        if (els.menu.hidden) return;
        if (event.target.closest('.mz-composer-box')) return;
        closeMenu();
    });

    frame.addEventListener('focusin', event => {
        if (els.menu.hidden) return;
        if (event.target.closest('.mz-composer-box')) return;
        closeMenu();
    });

    els.menu.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        closeMenu();
        els.menuButton.focus({ preventScroll: true });
    });
}

/* ---------- composer ---------- */

/**
 * Keeps our box and SillyTavern's in step while the scene is open.
 * SillyTavern's textarea is the one its send handler reads, and the one
 * impersonation drops its draft into; ours is the face the user sees.
 */
function syncFromSt() {
    const st = stComposer();
    if (!st || !isOpen()) return;
    if (st.value === els.input.value) return;

    els.input.value = st.value;
    // impersonate drafts can be long; make sure the grown box is visible
    if (document.activeElement !== els.input && st.value) {
        els.input.setSelectionRange(st.value.length, st.value.length);
    }
}

function wireComposer() {
    // SillyTavern writes impersonation drafts into its own box; mirror them.
    const st = stComposer();
    st?.addEventListener('input', syncFromSt);

    els.input.addEventListener('input', () => {
        const box = stComposer();
        if (!box || box.value === els.input.value) return;
        box.value = els.input.value;
        box.dispatchEvent(new Event('input', { bubbles: true }));
    });

    els.input.addEventListener('keydown', event => {
        if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
            event.preventDefault();
            if (!frame.classList.contains('is-generating')) submitLine();
        }
    });
}

/* ---------- actions ---------- */

function openSettings() {
    closeCard();
    transcript.closeLog(false);
    collapseSetGroups();
    frame.classList.add('is-settings-open');
    els.sheet.setAttribute('aria-hidden', 'false');
    applyBackground(undefined, true);
    applyMap();
    // The record may never have been derived (the map has not drawn yet):
    // ask for it now so the sheet never shows an empty room.
    if (els.terrainRecord && !els.terrainRecord.value) {
        Promise.resolve(rederiveTerrainRecord()).then(record => {
            if (record) applyMap();
        });
    }
    root.querySelector('[data-mz-action="close-settings"]')?.focus({ preventScroll: true });
}

function closeSettings() {
    frame.classList.remove('is-settings-open');
    els.sheet.setAttribute('aria-hidden', 'true');
    root.querySelector('[data-mz-action="settings"]')?.focus({ preventScroll: true });
}

function submitLine() {
    if (frame.classList.contains('is-generating')) {
        stopGeneration();
        return;
    }

    const text = els.input.value.trim();

    // An empty box sends exactly as SillyTavern's own: with "Continue on
    // send" on it continues the last reply, otherwise the AI simply responds.
    if (!text) {
        // keep SillyTavern's own box empty so its semantics decide
        const st = stComposer();
        if (st) {
            st.value = '';
            st.dispatchEvent(new Event('input', { bubbles: true }));
        }
        clickComposerControl('send_but');
        return;
    }

    // ST's own composer does the sending, so the native pipeline runs.
    if (!sendUserMessage(text)) {
        els.input.focus();
        return;
    }

    els.input.value = '';
}

function wireActions() {
    frame.addEventListener('click', event => {
        // The hint dots open their bubble on tap as well as hover (a touch
        // has no hover, and iOS never focuses a tapped button): one dot open
        // at a time, and any other tap closes it again.
        const hint = event.target.closest('.mz-hint');
        root.querySelectorAll('.mz-hint.is-open').forEach(dot => {
            if (dot !== hint) dot.classList.remove('is-open');
        });
        if (hint) {
            hint.classList.toggle('is-open');
            return;
        }

        const themePick = event.target.closest('[data-mz-pick-theme]');
        if (themePick) {
            settings().theme = themePick.dataset.mzPickTheme;
            applyTheme();
            saveSettings();
            return;
        }

        const background = event.target.closest('[data-mz-pick-bg]');
        if (background) {
            settings().background = background.dataset.mzPickBg;
            applyBackground(undefined, true);
            saveSettings();
            return;
        }

        const bgSize = event.target.closest('[data-mz-pick-bgsize]');
        if (bgSize) {
            settings().bgSize = bgSize.dataset.mzPickBgsize;
            applyBgControls();
            saveSettings();
            return;
        }

        const musicPick = event.target.closest('[data-mz-pick-musicpick]');
        if (musicPick) {
            settings().musicPick = musicPick.dataset.mzPickMusicpick;
            applyMusic();
            saveSettings();
            return;
        }

        const sceneHead = event.target.closest('[data-mz-pick-scenehead]');
        if (sceneHead) {
            settings().sceneHeaderStyle = sceneHead.dataset.mzPickScenehead;
            saveSettings();
            applySceneHeader();
            transcript?.refresh();
            return;
        }

        const facePick = event.target.closest('[data-mz-pick-faces]');
        if (facePick) {
            settings().dialogueFaces = facePick.dataset.mzPickFaces;
            saveSettings();
            applyDialogueFaces();
            transcript?.refresh();
            return;
        }

        const wxGain = event.target.closest('[data-mz-pick-wxgain]');
        if (wxGain) {
            settings().weatherStrength = wxGain.dataset.mzPickWxgain;
            saveSettings();
            applyWeatherStrength();
            return;
        }

        const landPick = event.target.closest('[data-mz-pick-mapland]');
        if (landPick) {
            settings().mapTerrain = landPick.dataset.mzPickMapland;
            saveSettings();
            applyMap();
            return;
        }

        // the map mode chips (Node / Floorplan / Diorama / World3D)
        const modePick = event.target.closest('[data-mz-pick-mapmode]');
        if (modePick && ['node', 'floorplan', 'diorama', 'world3d'].includes(modePick.dataset.mzPickMapmode)) {
            settings().mapMode = modePick.dataset.mzPickMapmode;
            saveSettings();
            applyMap();
            return;
        }

        const qualityPick = event.target.closest('[data-mz-pick-mapq]');
        if (qualityPick) {
            settings().mapTerrainQ = Number(qualityPick.dataset.mzPickMapq);
            saveSettings();
            applyMap();
            return;
        }

        const cuePop = event.target.closest('[data-mz-pick-cuepop]');
        if (cuePop) {
            settings().cuePopovers = cuePop.dataset.mzPickCuepop;
            applyCuePopovers();
            saveSettings();
            return;
        }

        const cueMem = event.target.closest('[data-mz-pick-cuemem]');
        if (cueMem) {
            settings().cueMemories = cueMem.dataset.mzPickCuemem;
            applyCueMemories();
            saveSettings();
            return;
        }

        const cueMw = event.target.closest('[data-mz-pick-cuemw]');
        if (cueMw) {
            settings().cueMeanwhile = cueMw.dataset.mzPickCuemw;
            applyCueMeanwhile();
            saveSettings();
            return;
        }

        const prosePick = event.target.closest('[data-mz-pick-prose]');
        if (prosePick) {
            settings().proseColors = prosePick.dataset.mzPickProse;
            applyProseColors();
            saveSettings();
            return;
        }

        const tab = event.target.closest('[data-mz-tab]');
        if (tab) {
            setSettingsTab(tab.dataset.mzTab);
            return;
        }

        const setfold = event.target.closest('[data-mz-setfold]');
        if (setfold) {
            toggleSetGroup(setfold.closest('.mz-set-group'));
            return;
        }

        const adv = event.target.closest('[data-mz-adv]');
        if (adv) {
            // The quiet folds at the cards' feet (prompts, keys, last request)
            // open and close their own field block. Each fold stands alone, so
            // two sets of prompts can be compared on screen. The sheet is built
            // once, so the state sticks for the session.
            const fold = adv.closest('.mz-adv');
            const open = fold ? !fold.classList.contains('is-open') : true;

            fold?.classList.toggle('is-open', open);
            adv.setAttribute('aria-expanded', String(open));
            return;
        }

        const entry = event.target.closest('[data-mz-entry]');
        if (entry) {
            const name = entry.dataset.mzEntry;
            settings().entries[name] = !entryOn(name);
            applyEntries();
            // The rails obey at once: whatever the ledger carries re-renders
            // with the entry's menu, cards and popups on or off.
            applyLedger(lastEntry);
            saveSettings();
            return;
        }

        const step = event.target.closest('[data-mz-step]');
        if (step) {
            const dir = Number(step.dataset.dir) || 0;
            const which = step.dataset.mzStep;
            if (which === 'ui') {
                settings().uiScale = stepValue(UI_STEPS, Number(settings().uiScale) || 1, dir);
                applyScale();
            } else if (which === 'bg-every') {
                settings().bgEveryN = stepNumber(Number(settings().bgEveryN) || 1, dir, 1, 60);
                applyBgControls();
            } else if (which === 'music-dj-every') {
                settings().musicDjEveryN = stepNumber(Number(settings().musicDjEveryN) || 1, dir, 1, 60);
                applyMusic();
            } else if (which === 'map-depth') {
                settings().mapDepth = stepValue([2, 3, 4, 99], Number(settings().mapDepth) || 4, dir);
                applyMap();
            } else {
                settings().narrSize = stepValue(NARR_STEPS, Number(settings().narrSize) || 18.5, dir);
                applyNarration();
            }
            saveSettings();
            return;
        }

        const action = event.target.closest('[data-mz-action]')?.dataset.mzAction;
        switch (action) {
            case 'settings':
                openSettings();
                break;
            case 'close-settings':
                closeSettings();
                break;
            case 'log':
                closeCard();
                if (frame.classList.contains('is-settings-open')) closeSettings();
                transcript.openLog();
                break;
            case 'close-log':
                transcript.closeLog();
                break;
            case 'prev':
                transcript.step(-1);
                break;
            case 'next':
                transcript.step(1);
                break;
            case 'latest':
                transcript.latest();
                break;
            case 'swipe-prev':
                transcript.swipeShownTurn('left');
                break;
            case 'swipe-next':
                transcript.swipeShownTurn('right');
                break;
            case 'copy':
                transcript.copyShownTurn();
                break;
            case 'toggle-prompt':
                transcript.togglePromptHidden();
                break;
            case 'toggle-reasoning':
                settings().showReasoning = !settings().showReasoning;
                transcript?.refresh();
                saveSettings();
                break;
            case 'edit':
                transcript.editShownTurn();
                break;
            case 'edit-accept':
                transcript.acceptShownEdit();
                break;
            case 'edit-delete':
                transcript.deleteShownEdit();
                break;
            case 'edit-cancel':
                transcript.cancelShownEdit();
                break;
            case 'branch':
                transcript.branchHere();
                break;
            case 'fullscreen':
                if (document.fullscreenElement === root) leaveFullscreen();
                else enterFullscreen();
                break;
            case 'dismiss':
                if (isSceneReviewOpen()) closeSceneReview();
                else if (isMapWinOpen()) closeMapWin();
                else if (isLibraryOpen()) closeLibrary();
                else if (isCardOpen()) closeCard();
                else if (isDockOpen()) closeDock();
                else if (transcript.isLogOpen()) transcript.closeLog();
                else closeSettings();
                break;
            case 'motion':
                settings().reducedMotion = !settings().reducedMotion;
                applyMotion();
                saveSettings();
                break;
            case 'avatars':
                settings().avatars = !settings().avatars;
                applyAvatars();
                redrawCast();
                saveSettings();
                // Faces ride the same gate: the pane re-draws without them.
                transcript.refresh({ stick: true });
                break;
            case 'mode':
                settings().mode = !settings().mode;
                applyMode();
                saveSettings();
                // Redraw the turn so scene rows appear or vanish under the
                // new mode, then settle the chrome to match.
                transcript.refresh({ stick: true });
                applyScene(lastShown);
                applyLedger(lastEntry);
                break;
            case 'weather-fx':
                settings().weatherFx = !settings().weatherFx;
                applyWeatherFx();
                applyWeather(lastShown);
                saveSettings();
                break;
            case 'indoor-fx':
                settings().indoorFx = !settings().indoorFx;
                applyIndoorFx();
                applyWeather(lastShown);
                saveSettings();
                break;
            case 'wx-distort':
                settings().weatherDistort = !settings().weatherDistort;
                applyWeatherDistort();
                saveSettings();
                break;
            case 'wx-skybodies':
                settings().skyBodies = !settings().skyBodies;
                applySkyBodies();
                applyWeather(lastShown);
                saveSettings();
                break;
            case 'speech-fx':
                settings().speechFx = !settings().speechFx;
                applySpeechFx();
                transcript?.refresh();
                saveSettings();
                break;
            case 'cutout-portraits': {
                settings().cutoutPortraits = !settings().cutoutPortraits;
                // The mode keeps its own shelf: a style the new mode does
                // not list moves to the nearest listed one and says so.
                const moved = nearestListedStyle(settings().portraitStyle, settings().cutoutPortraits);
                if (moved !== settings().portraitStyle) {
                    settings().portraitStyle = moved;
                    const record = PORTRAIT_STYLE_PRESETS.find(item => item.text === moved);
                    notify(`The style moved to ${record?.name ?? 'the wardrobe'} for this mode.`, 'info');
                }
                applyCutoutPortraits();
                applyPortraitControls();
                saveSettings();
                break;
            }
            case 'music':
                settings().music = !settings().music;
                applyMusic();
                saveSettings();
                break;
            case 'music-auto':
                settings().musicAuto = !settings().musicAuto;
                applyMusic();
                saveSettings();
                break;
            case 'music-key-save': {
                const value = (els.musicKey?.value ?? '').trim();
                settings().musicApiKey = value;
                applyMusic();
                saveSettings();
                notify(value ? 'YouTube search key saved.' : 'The key field is empty - nothing saved.', value ? 'success' : 'info');
                break;
            }
            case 'music-key-remove':
                settings().musicApiKey = '';
                applyMusic();
                saveSettings();
                notify('YouTube search key removed.', 'info');
                break;
            case 'music-dj':
                settings().musicDj = !settings().musicDj;
                applyMusic();
                saveSettings();
                break;
            case 'music-dj-prompt-reset':
                settings().musicDjPrompt = DEFAULT_DJ_PROMPT;
                applyMusic();
                saveSettings();
                break;
            case 'music-dj-show-request':
                if (els.musicDjRequest) {
                    const request = getLastDjRequest();
                    els.musicDjRequest.textContent = request
                        ? requestText(request)
                        : 'Nothing has been asked yet in this session.';
                    els.musicDjRequest.hidden = !els.musicDjRequest.hidden;
                }
                break;
            case 'map-agent-auto':
                settings().mapAgentAuto = settings().mapAgentAuto === false;
                applyMap();
                saveSettings();
                break;
            case 'map-agent-rebuild':
                window.dispatchEvent(new CustomEvent('meziverse-map-agent', { detail: { action: 'rebuild' } }));
                break;
            case 'map-return-reset':
            case 'map-travel-reset': {
                const known = action === 'map-return-reset';
                const value = known ? DEFAULT_MAP_RETURN_TEMPLATE : DEFAULT_MAP_TRAVEL_TEMPLATE;
                settings()[known ? 'mapReturnTemplate' : 'mapTravelTemplate'] = value;
                (known ? els.mapReturn : els.mapTravel).value = value;
                saveSettings();
                break;
            }
            case 'map-agent-prompt-reset':
                settings().mapAgentPrompt = DEFAULT_MAP_PROMPT;
                applyMap();
                saveSettings();
                break;
            case 'map-agent-show-request':
                if (els.mapAgentRequest) {
                    const request = getLastMapRequest();
                    els.mapAgentRequest.textContent = request
                        ? requestText(request)
                        : 'Nothing has been asked yet in this session.';
                    els.mapAgentRequest.hidden = !els.mapAgentRequest.hidden;
                }
                break;
            case 'map':
                settings().map = !settings().map;
                applyMap();
                saveSettings();
                break;
            case 'map-mini':
                settings().mapMini = !settings().mapMini;
                applyMap();
                saveSettings();
                break;
            case 'map-prompt':
                settings().mapPrompt = !settings().mapPrompt;
                applyMap();
                saveSettings();
                break;
            case 'tag-rules-reset':
                settings().tagRulesText = DEFAULT_TAG_RULES;
                applyMap();
                saveSettings();
                break;
            case 'scenes-open':
                // The top-bar Scenes pill works the same way as Library's.
                if (isSceneReviewOpen()) closeSceneReview();
                else openSceneReview();
                break;
            case 'scenes-close':
                closeSceneReview();
                break;
            case 'map-open':
                openMapWin();
                break;
            case 'map-close':
                closeMapWin();
                break;
            case 'map-terrain-anim':
                settings().mapTerrainAnim = !settings().mapTerrainAnim;
                applyMap();
                saveSettings();
                break;
            case 'map-terrain-fog':
                settings().mapTerrainFog = !settings().mapTerrainFog;
                applyMap();
                saveSettings();
                break;
            case 'map-plan':
                // superseded by the three map mode chips.
                break;
            case 'map-terrain-sky':
                settings().mapTerrainSky = settings().mapTerrainSky === false;
                applyMap();
                saveSettings();
                break;
            case 'map-terrain-weather':
                settings().mapTerrainWeather = settings().mapTerrainWeather === false;
                applyMap();
                saveSettings();
                break;
            case 'terrain-reseed':
                Promise.resolve(reseedTerrainRecord()).then(() => applyMap());
                break;
            case 'terrain-rederive':
                rederiveTerrainRecord().then(() => applyMap());
                break;
            case 'bg-images':
                settings().bgImages = !settings().bgImages;
                applyBgImages();
                saveSettings();
                break;
            case 'bg-auto':
                settings().bgAuto = !settings().bgAuto;
                applyBgAuto();
                saveSettings();
                break;
            case 'bg-generate':
            case 'bg-test':
                drawBackgroundNow();
                break;
            case 'bg-repaint':
                repaintBackgroundNow();
                break;
            case 'bg-prompt-on-reset':
                settings().bgPromptOn = DEFAULT_BG_PROMPT_ON;
                applyBgControls();
                saveSettings();
                break;
            case 'bg-prompt-off-reset':
                settings().bgPromptOff = DEFAULT_BG_PROMPT_OFF;
                applyBgControls();
                saveSettings();
                break;
            case 'bg-prompt-transport-reset':
                settings().bgPromptTransport = DEFAULT_BG_TRANSPORT_PROMPT;
                applyBgControls();
                saveSettings();
                break;
            case 'bg-show-request':
                if (els.bgRequest) {
                    const request = getLastWatcherRequest();
                    els.bgRequest.textContent = request
                        ? requestText(request)
                        : 'Nothing has been asked yet in this session.';
                    els.bgRequest.hidden = !els.bgRequest.hidden;
                }
                break;
            case 'portrait-prompt-reset':
                settings().portraitPrompt = DEFAULT_PORTRAIT_PROMPT;
                applyPortraitControls();
                saveSettings();
                break;
            case 'portrait-frame-reset':
                settings().portraitFrame = DEFAULT_PORTRAIT_FRAME;
                applyPortraitControls();
                saveSettings();
                break;
            case 'portrait-show-request':
                if (els.portraitRequest) {
                    const request = getLastPortraitRequest();
                    els.portraitRequest.textContent = request
                        ? requestText(request)
                        : 'Nothing has been asked yet in this session.';
                    els.portraitRequest.hidden = !els.portraitRequest.hidden;
                }
                break;
            case 'reset-pane':
                applyPaneHeight(PANE_DEFAULT, true);
                break;
            case 'send':
                submitLine();
                break;
            case 'impersonate':
                if (!frame.classList.contains('is-generating')) clickComposerControl('mes_impersonate');
                break;
            case 'continue':
                if (!frame.classList.contains('is-generating')) clickComposerControl('mes_continue');
                break;
            case 'menu':
                toggleMenu();
                break;
            case 'exit':
                close();
                break;
            default:
                break;
        }
    });

    els.fontSelect?.addEventListener('change', () => {
        settings().narrFont = els.fontSelect.value;
        applyNarrationFont();
        saveSettings();
    });

    els.mapGround?.addEventListener('change', () => {
        settings().mapGround = MAP_GROUNDS.includes(els.mapGround.value) ? els.mapGround.value : 'auto';
        applyMap();
        saveSettings();
    });

    els.tagRules?.addEventListener('input', () => {
        settings().tagRulesText = els.tagRules.value;
        saveSettings();
    });

    els.mapAgentHistory?.addEventListener('change', () => {
        const count = Math.trunc(els.mapAgentHistory.valueAsNumber);
        settings().mapAgentHistory = Number.isFinite(count) ? Math.min(100, Math.max(0, count)) : 3;
        els.mapAgentHistory.value = settings().mapAgentHistory;
        saveSettings();
    });

    els.mapAgentPrompt?.addEventListener('input', () => {
        settings().mapAgentPrompt = els.mapAgentPrompt.value;
        saveSettings();
    });

    els.mapReturn?.addEventListener('input', () => {
        settings().mapReturnTemplate = els.mapReturn.value;
        saveSettings();
    });

    els.mapTravel?.addEventListener('input', () => {
        settings().mapTravelTemplate = els.mapTravel.value;
        saveSettings();
    });

    els.mapPromptDepth?.addEventListener('change', () => {
        const raw = els.mapPromptDepth.value.trim();
        const n = Number(raw);
        settings().mapPromptDepth = raw !== '' && Number.isFinite(n)
            ? Math.max(0, Math.min(100, Math.trunc(n)))
            : DEFAULT_MAP_PROMPT_DEPTH;
        applyMap();
        saveSettings();
    });

    els.mapPromptOrder?.addEventListener('change', () => {
        const raw = els.mapPromptOrder.value.trim();
        const n = Number(raw);
        settings().mapPromptOrder = raw !== '' && Number.isFinite(n)
            ? Math.max(0, Math.min(99, Math.trunc(n)))
            : DEFAULT_MAP_PROMPT_ORDER;
        applyMap();
        saveSettings();
    });

    els.paneOpacity?.addEventListener('input', () => {
        settings().paneOpacity = Number(els.paneOpacity.value);
        applyPaneOpacity();
        saveSettings();
    });

    els.paneBlur?.addEventListener('input', () => {
        settings().paneBlur = Number(els.paneBlur.value);
        applyPaneBlur();
        saveSettings();
    });

    els.bgStyle?.addEventListener('change', () => {
        settings().bgStyle = els.bgStyle.value.trim();
        if (els.bgStylePreset) els.bgStylePreset.value = presetIdFor(settings().bgStyle);
        saveSettings();
    });

    // The dropdown is a lens on the one stored string: picking a preset fills
    // the field (the field stays the single truth), "Custom" only marks the
    // field as hand-made and changes nothing.
    els.bgStylePreset?.addEventListener('change', () => {
        const pick = BG_STYLE_PRESETS.find(item => item.id === els.bgStylePreset.value);
        if (!pick) return;
        settings().bgStyle = pick.text;
        if (els.bgStyle) els.bgStyle.value = pick.text;
        saveSettings();
    });

    els.bgNegative?.addEventListener('change', () => {
        settings().bgNegative = els.bgNegative.value.trim();
        saveSettings();
    });

    els.portraitStyle?.addEventListener('input', () => {
        settings().portraitStyle = els.portraitStyle.value.trim();
        if (els.portraitStylePreset) els.portraitStylePreset.value = presetIdFor(settings().portraitStyle, PORTRAIT_STYLE_PRESETS);
        saveSettings();
    });

    // The dropdown is a lens on the one stored string, the background's own
    // rule: picking a preset fills the field, "Custom" only marks it.
    els.portraitStylePreset?.addEventListener('change', () => {
        const pick = PORTRAIT_STYLE_PRESETS.find(item => item.id === els.portraitStylePreset.value);
        if (!pick) return;
        settings().portraitStyle = pick.text;
        if (els.portraitStyle) els.portraitStyle.value = pick.text;
        saveSettings();
    });

    els.portraitNegative?.addEventListener('input', () => {
        settings().portraitNegative = els.portraitNegative.value.trim();
        saveSettings();
    });

    els.portraitPrompt?.addEventListener('input', () => {
        settings().portraitPrompt = els.portraitPrompt.value;
        saveSettings();
    });

    els.portraitFrame?.addEventListener('input', () => {
        settings().portraitFrame = els.portraitFrame.value;
        saveSettings();
    });

    els.bgPromptOn?.addEventListener('input', () => {
        settings().bgPromptOn = els.bgPromptOn.value;
        saveSettings();
    });

    els.bgPromptOff?.addEventListener('input', () => {
        settings().bgPromptOff = els.bgPromptOff.value;
        saveSettings();
    });

    els.bgPromptTransport?.addEventListener('input', () => {
        settings().bgPromptTransport = els.bgPromptTransport.value;
        saveSettings();
    });

    /* The terrain record: valid JSON lands on the map at once, half-typed
       JSON waits quietly for its author to finish. */
    let terrainRecordTimer = 0;
    els.terrainRecord?.addEventListener('input', () => {
        clearTimeout(terrainRecordTimer);
        terrainRecordTimer = setTimeout(() => {
            const result = writeTerrainRecord(els.terrainRecord.value);
            if (els.terrainRecordNote) {
                els.terrainRecordNote.textContent = result.ok ? '' : `Not applied: ${result.error}`;
            }
        }, 350);
    });

    els.colorInputs.forEach(input => {
        input.addEventListener('input', () => {
            settings()[PROSE_KEYS[input.dataset.mzColor]] = input.value;
            applyProseColors();
            saveSettings();
        });
    });
}

/* ---------- keys ---------- */

function focusables() {
    return [...frame.querySelectorAll('button, input, textarea, select, [tabindex]:not([tabindex="-1"])')]
        .filter(element => !element.disabled && element.getClientRects().length > 0);
}

function wireKeys() {
    document.addEventListener('keydown', event => {
        if (!isOpen()) return;

        if (event.key === 'Escape') {
            // In full screen the first Esc belongs to the browser.
            if (document.fullscreenElement) return;

            // While SillyTavern's editor is open, Esc belongs to it: ST's own
            // handler accepts or cancels per its auto-save setting. Our watch
            // follows the editor closing either way.
            if (document.querySelector('#chat .mes .edit_textarea')) return;

            event.preventDefault();
            event.stopPropagation();
            // The floating overlays go first, then the memory, then the
            // rest of the scene.
            if (closeFloats()) return;
            if (closeMemory()) return;
            if (isSceneReviewOpen()) closeSceneReview();
            else if (isMapWinOpen()) closeMapWin();
            else if (isLibraryOpen()) closeLibrary();
            else if (isCardOpen()) closeCard();
            else if (isDockOpen()) closeDock();
            else if (transcript?.isLogOpen()) transcript.closeLog();
            else if (frame.classList.contains('is-settings-open')) closeSettings();
            else close();
            return;
        }

        if (event.key === 'Tab') {
            const items = focusables();
            if (!items.length) return;
            const first = items[0];
            const last = items[items.length - 1];
            if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first.focus();
            }
        }
    }, true);
}

/* ---------- SillyTavern events ---------- */

function wireEvents() {
    const refresh = (immediate = false) => {
        refreshChatName();
        applyBackground(undefined, immediate);
    };

    // A resize can wrap the place onto two lines, which moves the cast stage.
    window.addEventListener('resize', () => {
        measureChatbar();
        refreshCastSizing();
    });

    on('CHAT_CHANGED', () => {
        if (isOpen()) {
            refresh(true);
            refreshMenu();
            closeMenu();
            if (frame?.classList.contains('is-settings-open')) refreshMapPromptCost();
        }
    });
    on('CHAT_CREATED', () => {
        if (isOpen()) {
            refresh(true);
            refreshMenu();
            closeMenu();
            if (frame?.classList.contains('is-settings-open')) refreshMapPromptCost();
        }
    });
    on('CHAT_RENAMED', () => {
        if (isOpen()) refresh();
    });
    on('FORCE_SET_BACKGROUND', info => {
        if (!isOpen()) return;
        applyBackground(info?.url);
        // Insurance for listener order: one deferred re-read settles the
        // scene on whatever #bg1 holds once every handler has run.
        setTimeout(() => applyBackground(), 0);
    });

    // Dry runs (another extension assembling its prompt) never reach the chat:
    // following them would wedge the composer, since no GENERATION_ENDED comes.
    // Both directions are master-switch gated - the composer state re-syncs
    // from ST itself whenever the scene opens.
    on('GENERATION_STARTED', (type, _options, dryRun) => {
        if (dryRun || !isOpen()) return;
        setGenerating(true);
        startWatch();
    });
    on('GENERATION_ENDED', () => {
        if (isOpen()) setGenerating(false);
        if (frame?.classList.contains('is-settings-open')) refreshMapPromptCost();
    });
    on('GENERATION_STOPPED', () => {
        if (isOpen()) setGenerating(false);
        if (frame?.classList.contains('is-settings-open')) refreshMapPromptCost();
    });
    on('GROUP_WRAPPER_FINISHED', () => { if (isOpen()) setGenerating(false); });
}
