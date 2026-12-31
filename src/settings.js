/**
 * Global settings: they belong to the extension, not to a chat.
 *
 * SillyTavern persists extensionSettings for us, so there is no file of our
 * own to write and nothing to lose when the browser cache is cleared.
 */

import { castKey, ctx } from './st.js';
import { WEATHER_PRESETS } from './terrainweather.js';
import { DEFAULT_BG_PROMPT_ON, DEFAULT_BG_PROMPT_OFF, DEFAULT_BG_TRANSPORT_PROMPT, DEFAULT_PORTRAIT_FRAME, DEFAULT_PORTRAIT_PROMPT, DEFAULT_PORTRAIT_STYLE, DEFAULT_PORTRAIT_NEGATIVE, DEFAULT_DJ_PROMPT, DEFAULT_TAG_RULES, DEFAULT_MAP_PROMPT, LEGACY_MAP_PROMPT, DEFAULT_MAP_TRAVEL_TEMPLATE, DEFAULT_MAP_RETURN_TEMPLATE, LEGACY_MAP_TRAVEL_TEMPLATE } from './prompts.js';

const DEFAULTS = {
    // Meziverse mode: the master switch for the extras (see modeOn). Phase 5
    // binds it to the owned preset; until then it is flipped by hand.
    mode: true,
    // Per-entry feature switches for the ledger panels (scene info is always
    // on under mode and gets no switch). A later menu flips these by name;
    // a missing entry counts as on, so this list only grows.
    entries: {},
    theme: 'ink-jade',
    background: 'none',
    // The cast strip above the reading pane. Off draws no avatars at all -
    // no posters, no initials - and the background stays alone on stage.
    avatars: true,
    // The avatar strip's own visibility - the mask button beside its
    // library door. Off hides the avatars and every button riding them;
    // the door and the mask stay, and nothing underneath is switched off.
    // Not the Avatars master switch above - this one only hides faces.
    castVisible: true,
    // The frame button's press: every poster on the strip wears the
    // theme's border, or none of them do. The user's call, never
    // automatic and never per picture.
    castFramed: false,
    // The background master switch: the whole image-generation side. Off
    // means the watcher never runs - the brush included - and the stage
    // shows the chat's own pictures or SillyTavern's background. Weather
    // and indoor effects ride the scene tags and play regardless.
    bgImages: true,
    // Location backgrounds: an image generated from the story's place by
    // SillyTavern's Image Generation. Auto works everywhere - a `<scene>` tag
    // names the place outright (free outcomes run at any pace, new draws at
    // the pace below), and stories without tags get the plain-prose watcher
    // at the same pace - while the brush button always fires on demand. Names
    // start with bg so they never collide with the scene's own `background`
    // mirror above.
    bgAuto: false,
    // "Background generation pace": the watcher draws at most once every N AI
    // replies (swipes and edits count, user turns never do). 1 - the default -
    // renders every new place; higher values keep the last picture while new
    // places wait their turn.
    bgEveryN: 1,
    bgStyle: 'Anime visual novel background art, soft cinematic lighting',
    bgNegative: 'people, characters, crowd, portrait, text, watermark, logo, signature, blurry, low quality, silhouette, figure',
    bgSize: 'landscape',
    // The portrait maker behind the cast strip's draw button: the style
    // sets the picture's wardrobe (the presets end in "Character:"), the
    // negative keeps the junk out, and the prompt is the look writer's
    // creative core - tunable behind the debug gate like the background
    // watcher's. Not a watcher itself: it only speaks when a hand asks.
    portraitStyle: DEFAULT_PORTRAIT_STYLE,
    portraitNegative: DEFAULT_PORTRAIT_NEGATIVE,
    portraitPrompt: DEFAULT_PORTRAIT_PROMPT,
    // The cutout: drawn portraits get their flat backdrop keyed away so
    // the figure stands alone on the poster. On by default - the styles
    // all request the flat white backdrop it keys on. New draws only.
    cutoutPortraits: true,
    // The calibration matrix settled it and the amputation bug seconded
    // it: the exact 3:5 poster canvas. The less tall 896x1152 composed
    // beautifully and then the cover crop took hands off at the sides.
    keepRawPortraits: true,
    portraitSize: '768x1280',
    // The cutout ground colour: the flat colour the picture is drawn on.
    // Charcoal by default - the AI matte's soft ring then reads as a
    // natural dark rim, like lineart. A name overrides it; empty returns
    // to the look-aware chroma pick. A hidden knob like portraitSize -
    // per-style grounds are its natural next step.
    portraitGround: 'dark charcoal gray',
    // The frame's framing words - the crop, the anchor, the facing - the
    // part the owner tunes by hand under the avatar debug prompts. The
    // ground sentence stays with the code (it follows portraitGround).
    // Interim default: hips-cropped and bottom-anchored; the owner's
    // final wording replaces it when ready.
    portraitFrame: DEFAULT_PORTRAIT_FRAME,
    // Weather effects on the background stage: the scene tag's weatherTag
    // names the state, locationTag gates it to outdoors, and the free-text
    // weather's tone words tune its strength. Off leaves the scene still.
    weatherFx: true,
    // Indoor effects: the room's quiet mood, seeded per place. Independent
    // of the weather switch and of image generation.
    indoorFx: true,
    // Weather strength: how hard the effects read ('subtle' / 'normal' /
    // 'dramatic'). Scales effect alpha only - nothing is ever dimmed.
    weatherStrength: 'normal',
    // Heat haze and frost glass: true distortion in hot and cold scenes - an
    // SVG displacement filter on the background and a frost-glass rim. The
    // one effect here with a real GPU cost, so it gets its own switch.
    weatherDistort: true,
    // Sun and moon: a drawn body follows the clock on clear skies. Off leaves
    // the sky to a background that already paints its own.
    skyBodies: true,
    // Speech bubbles in the reading pane: the speaker's label, the words in
    // a quiet bubble, the tone said in after. Off leaves the prose plain.
    speechFx: true,
    // How a spoken line wears faces - behind the Avatars master switch and
    // the speech bubbles' own gate. 'off' is today's bubble with no face,
    // 'simple' a round face in the bubble's gutter (the default),
    // 'immersiveA' a dialogue band hugging its words on the speaker's side
    // and 'immersiveB' one centred measure per band. A later 'cinematic'
    // fits the same key; a stored 'immersive' migrates to 'immersiveA'.
    dialogueFaces: 'simple',
    // The reasoning block in the reading pane: the model's thinking as an
    // expandable block above the turn's prose. Off leaves the pane exactly
    // as it was - and the log drawer never shows reasoning either way.
    showReasoning: true,
    // The scene header's wardrobe in the reading pane: 'quiet' (the default),
    // 'rule' (chapter rule), 'date' (date-first, for fast-paced stories) or
    // 'simple' (the first band Meziverse ever drew). One ribbon, four
    // wardrobes; the log drawer keeps its own compact band whatever this says.
    sceneHeaderStyle: 'quiet',
    // The music player: the scene's soundtrack, a compact YouTube player in
    // the header. Off hides it whole and nothing plays.
    music: true,
    // The map: the story's places as a live atlas - a minimap window on
    // screen that opens the full map. Built from the scene tags; without
    // tags, from the places the chat's backgrounds already name. Off hides
    // the module whole.
    map: true,
    // The minimap window itself - the small one in the corner. Off leaves
    // the compact map button, which still opens the full map.
    mapMini: true,
    // How deep the atlas shows places: 2, 3 or 4 levels, or 99 for all.
    mapDepth: 4,
    // The minimap window's remembered spot. Null parks it bottom-left.
    mapPos: null,
    // The minimap's remembered size {w, h} and crop zoom. Null / 1 = built in.
    mapMiniSize: null,
    mapMiniZoom: 1,
    // The full map window's remembered spot and size. Null = centred default.
    mapWinPos: null,
    mapWinSize: null,
    // The Character Library window's remembered spot and size, the same way.
    // Null = centred default.
    libWinPos: null,
    libWinSize: null,
    // The Scene review window's remembered spot and size. Null = centred
    // default; a narrow screen always falls back to the full-frame layout.
    sceneWinPos: null,
    sceneWinSize: null,
    // The known-locations block fed into ST's outgoing chat prompt while Map
    // is on - an extra switch beside the Map master, on by default.
    mapPrompt: true,
    // Chat-prompt injection tuning (DEV_EXTRAS only; a release build ignores
    // stored values and uses the defaults). `tagRulesText` is the editable
    // copy of the scene/speech tag instructions, always sent while the scene
    // is open; depth and order move that one injection block in ST's prompt.
    tagRulesText: DEFAULT_TAG_RULES,
    mapPromptDepth: 0,
    mapPromptOrder: 90,
    // The map's land: 'ink' paints the story's terrain under the chart,
    // 'flat' is the plain chart. The map window's Land chips edit this.
    mapTerrain: 'ink',
    // Terrain quality tier: 0 low, 1 medium, 2 high - a pixel budget and
    // an octave count. A slow frame steps the tier down and remembers it.
    mapTerrainQ: 2,
    // Terrain motion: the fog drifts and the water shimmers while the map
    // is open - the mockup's living land, on out of the box. Off draws one
    // still frame; reduced motion is always still.
    mapTerrainAnim: true,
    // Fog of war: the clouds part along the journey trail and around the
    // places the story stood still in. Works on the terrain in all three
    // modes; Flat has no land (and no weather).
    mapTerrainFog: true,
    // Sky / day-night: the land follows the scene's own hour - dawn light,
    // day, dusk, night tint. Node/Floorplan Ink and Diorama; Flat stays itself.
    mapTerrainSky: true,
    // Weather on the land: rain, storm, snow, blizzard, fog, overcast, wind
    // and the climate tags shape the ground material / moving light. Off
    // zeroes every weather group.
    mapTerrainWeather: true,
    // The map's mode - 'node' (classic), 'floorplan' (the room plans) or
    // 'diorama' (the Floorplan world seen as a tilted, rotatable tabletop
    // model). Replaces the old boolean mapPlan; settings() migrates it on load.
    mapMode: 'node',
    // The diorama's own look chips. Walls: 'cutaway' drops the
    // walls facing the viewer to a low lip, 'up' raises every wall, 'down'
    // leaves every wall at the lip. Wallpaper puts the room's picture on
    // its walls; name tags float the lot names above the plates.
    mapDioWalls: 'cutaway',
    mapDioWallpaper: true,
    mapDioTags: true,
    // How many times the diorama gesture hint has shown (first three entries).
    mapDioHints: 0,
    // Ground weather override: 'auto' follows the latest scene's weatherTag,
    // or one of the weather presets overrides it. (mapGroundSize is retired
    // and its stored value is ignored.)
    mapGround: 'auto',
    // The Map Agent (world3d lab): the watcher that writes the 3D world's
    // visual spec from the story. `mapAgent` is its master switch (on so the
    // 4th mode has a designer out of the box), `mapAgentAuto` the per-turn
    // watcher, `mapAgentEveryN` its pace in AI replies, `mapAgentPrompt` the
    // editable creative core, and `mapTravelTemplate` the message the Travel
    // button sends through SillyTavern's composer ({name}, {description}).
    mapAgent: true,
    mapAgentAuto: true,
    mapAgentEveryN: 1,
    mapAgentHistory: 3,
    mapAgentPrompt: DEFAULT_MAP_PROMPT,
    mapTravelTemplate: DEFAULT_MAP_TRAVEL_TEMPLATE,
    mapReturnTemplate: DEFAULT_MAP_RETURN_TEMPLATE,
    // Story requests: a `<music>` tag in a reply starts playback when the
    // reply lands. Off leaves playback to the player's own input.
    musicAuto: true,
    musicVolume: 60,
    musicMuted: false,
    // The pill docks in the header; undocked, it is a draggable card on
    // wide screens and re-docks itself on narrow ones. Its remembered spot.
    musicDocked: true,
    musicPos: null,
    // Mini: the undocked card shrinks to one row when it is in the story's
    // way. Toggled by the card's own shrink/expand buttons.
    musicMini: false,
    // The YouTube Data API key behind song search - the user's own free
    // Google key, used from the browser. Restrict it by HTTP referrer (the
    // search fetch pins one) or by IP; never leave it unrestricted.
    musicApiKey: '',
    // The Music DJ: an independent watcher that reads each new reply and
    // picks music to match its mood - its own LLM call, pace and prompt.
    // Opt-in, like automatic backgrounds: off leaves picks to the player.
    musicDj: false,
    // The DJ asks at most once every N AI replies (user turns never count).
    musicDjEveryN: 1,
    // What the DJ picks: an instrumental score, or one specific real song.
    // Either way the story's own genre and era decide the sound.
    musicPick: 'orchestra',
    // The YouTube region used by the search: derived from the browser's
    // language unless this internal override is set (never a settings row).
    musicRegion: null,
    // Blocked video ids learned from playback errors, newest first, capped at
    // 200 - a video that refused to embed here is not tried again.
    musicBlocked: [],
    // The DJ prompt the user tunes: the rules. The pick style and the answer
    // format are appended by code.
    musicDjPrompt: DEFAULT_DJ_PROMPT,
    // The Connections tab: which LLM each watcher agent's calls ride - the
    // current ST API, a Connection Manager profile, or a custom
    // OpenAI-compatible endpoint. One entry per agent id (connections.js).
    connections: {},
    // The watcher prompts the user tunes: the scene-tagged hand and the
    // plain-prose hand. The answer format is appended by code.
    bgPromptOn: DEFAULT_BG_PROMPT_ON,
    bgPromptOff: DEFAULT_BG_PROMPT_OFF,
    bgPromptTransport: DEFAULT_BG_TRANSPORT_PROMPT,
    reducedMotion: false,
    // How the inline cue popovers open: on hover and tap, or tap only.
    cuePopovers: 'both',
    // How a memory arrives: as a pill, or opening on arrival.
    cueMemories: 'pill',
    // How the meanwhile boxes arrive: closed, or the latest one open.
    cueMeanwhile: 'closed',
    uiScale: 1,
    narrSize: 18.5,
    narrFont: 'inter',
    proseColors: 'theme',
    prosePlain: '#e9e7e2',
    proseQ: '#77c2aa',
    proseEm: '#8d9199',
    proseStrong: '#e9e7e2',
    paneHeight: 300,
    paneOpacity: 90,
    paneBlur: 16,
    logWidth: 720,
    logHeight: null,
    // The Character Library: the characters the user has SAVED by name,
    // with a portrait and (through SillyTavern's own sprite folders)
    // expression sprites - one record per person, available in every chat.
    // Explicitly created, never auto-added; keyed by `castKey`.
    library: {},
};

/** The live settings object, with defaults filled in on first use. */
export function settings() {
    const store = ctx()?.extensionSettings;
    if (!store || typeof store !== 'object') return { ...DEFAULTS };

    if (!store.meziverse || typeof store.meziverse !== 'object') {
        store.meziverse = {};
    }

    for (const [key, value] of Object.entries(DEFAULTS)) {
        if (store.meziverse[key] === undefined) store.meziverse[key] = value;
    }

    if (store.meziverse.mapTravelTemplate === LEGACY_MAP_TRAVEL_TEMPLATE) store.meziverse.mapTravelTemplate = DEFAULT_MAP_TRAVEL_TEMPLATE;
    if (store.meziverse.mapAgentPrompt === LEGACY_MAP_PROMPT) store.meziverse.mapAgentPrompt = DEFAULT_MAP_PROMPT;

    // The old single immersive band became two layouts; the full-width
    // look is closest to Immersive A (boxes on their speaker's side).
    if (store.meziverse.dialogueFaces === 'immersive') {
        store.meziverse.dialogueFaces = 'immersiveA';
    }

    // The matrix's less tall canvas amputated hands at the crop; the exact
    // 3:5 poster canvas stands again.
    if (store.meziverse.portraitSize === '896x1152') {
        store.meziverse.portraitSize = '768x1280';
    }

    // The lab's room-style keys are gone (one look now: the picture fills
    // the room) - stale stored values go with them.
    delete store.meziverse.mapPlanStyle;
    delete store.meziverse.mapPlanLook;

    // The old boolean Floorplan switch became the map mode.
    // true was Floorplan, anything else Node; the old key goes.
    if (Object.prototype.hasOwnProperty.call(store.meziverse, 'mapPlan')) {
        store.meziverse.mapMode = store.meziverse.mapPlan === true ? 'floorplan' : 'node';
        delete store.meziverse.mapPlan;
    }
    if (!['node', 'floorplan', 'diorama', 'world3d'].includes(store.meziverse.mapMode)) {
        store.meziverse.mapMode = 'node';
    }

    return store.meziverse;
}

/**
 * The map's mode: 'node', 'floorplan', 'diorama' or 'world3d' (the Three.js
 * lab). Unknown values read as Node, the classic map.
 */
export function mapMode() {
    const value = settings().mapMode;
    return value === 'floorplan' || value === 'diorama' || value === 'world3d' ? value : 'node';
}

/** Whether the Map Agent may be asked at all. */
export function mapAgentOn() {
    return settings().mapAgent !== false;
}

/** Whether the Map Agent follows each new reply on its own. */
export function mapAgentAutoOn() {
    return settings().mapAgentAuto !== false;
}

/** At most one per-turn Map Agent call every N AI replies. */
export function mapAgentEveryN() {
    const n = Number(settings().mapAgentEveryN);
    return Number.isFinite(n) ? Math.max(1, Math.min(20, Math.trunc(n))) : 1;
}

/** The Map Agent's editable creative core. */
export function mapAgentPrompt() {
    const text = settings().mapAgentPrompt;
    return typeof text === 'string' && text.trim() ? text : DEFAULT_MAP_PROMPT;
}

/** The travel message template sent through SillyTavern's composer. */
export function mapTravelTemplate(known = false) {
    const text = known ? settings().mapReturnTemplate : settings().mapTravelTemplate;
    if (typeof text === 'string' && text.trim()) return text;
    return known ? DEFAULT_MAP_RETURN_TEMPLATE : DEFAULT_MAP_TRAVEL_TEMPLATE;
}

/** Ground weather choices; 'auto' follows the scene's weatherTag. */
export const MAP_GROUNDS = ['auto', ...WEATHER_PRESETS];

/** The chosen ground weather override, or 'auto'. */
export function mapGroundChoice() {
    const value = settings().mapGround;
    return MAP_GROUNDS.includes(value) ? value : 'auto';
}

/** How many times the diorama hint toast has shown (first three entries only). */
export function mapDioHintsSeen() {
    const n = Number(settings().mapDioHints);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/** One more diorama entry saw the hint toast. */
export function addMapDioHint() {
    settings().mapDioHints = mapDioHintsSeen() + 1;
    saveSettings();
}

/**
 * Whether Meziverse mode is on - the master switch for the EXTRAS: the ledger
 * rails, cue marks and popovers, mindscape, meanwhile boxes, thought bubbles,
 * everything that reads a Meziverse.json preset's own tags. The scene-tag
 * experience - backgrounds, the header cluster, scene rows, the cast strip -
 * works in both modes and never asks this. Off means a non-Meziverse preset
 * is in play: tags are still stripped from the prose, and whatever a
 * `<scene>` tag carries still draws.
 */
/**
 * The Meziverse mode is still under development, and this flag is the release
 * switch. True - the dev builds - keeps its settings tab and the extras in
 * play. False - a release - hides the tab whole and `modeOn()` answers false
 * whatever the setting says: the extras stay inert and the release ships the
 * base extension alone.
 */
export const DEV_EXTRAS = true;

/** The shipped injection values: a public release uses these regardless of stored dev tuning. */
export const DEFAULT_MAP_PROMPT_DEPTH = 0;
export const DEFAULT_MAP_PROMPT_ORDER = 90;

export function modeOn() {
    return DEV_EXTRAS && settings().mode !== false;
}

/** Whether the known-locations block is sent while Map is on. */
export function mapPromptOn() {
    return settings().mapPrompt !== false;
}

/** The scene/speech tag instructions sent with every story generation while open. */
export function tagRulesText() {
    if (!DEV_EXTRAS) return DEFAULT_TAG_RULES;
    const text = settings().tagRulesText;
    return typeof text === 'string' && text.trim() ? text : DEFAULT_TAG_RULES;
}

/** ST extension-prompt depth for the injection (0 = after the last message). */
export function mapPromptDepth() {
    if (!DEV_EXTRAS) return DEFAULT_MAP_PROMPT_DEPTH;
    const n = Number(settings().mapPromptDepth);
    return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.trunc(n))) : DEFAULT_MAP_PROMPT_DEPTH;
}

/** ST extension-prompt key order (0-99; 90 sorts after ST's Author's Note key). */
export function mapPromptOrder() {
    if (!DEV_EXTRAS) return DEFAULT_MAP_PROMPT_ORDER;
    const n = Number(settings().mapPromptOrder);
    return Number.isFinite(n) ? Math.max(0, Math.min(99, Math.trunc(n))) : DEFAULT_MAP_PROMPT_ORDER;
}

/** Whether the cast strip draws avatars. Off: no posters, no initials. */
export function avatarsOn() {
    return settings().avatars !== false;
}

/** Whether drawn portraits get their flat backdrop cut away. */
export function cutoutOn() {
    return settings().cutoutPortraits !== false;
}

/** Whether the avatar strip shows its faces. Off: hidden, still working. */
export function castVisibleOn() {
    return settings().castVisible !== false;
}

/** The mask button's press: the strip's faces in or out of sight. Saved. */
export function setCastVisible(on) {
    settings().castVisible = !!on;
    saveSettings();
}

/** Whether the strip's posters wear a frame. Off: bare art. */
export function castFramedOn() {
    return settings().castFramed === true;
}

/** The frame button's press: the poster border in or out of sight. Saved. */
export function setCastFramed(on) {
    settings().castFramed = !!on;
    saveSettings();
}

/** Whether automatic background generation is on. The brush needs no gate. */
export function bgAutoOn() {
    return settings().bgAuto === true;
}

/** Whether background image generation exists at all - the master switch. */
export function bgImagesOn() {
    return settings().bgImages !== false;
}

/** Whether the weather effects play on the background stage. */
export function weatherFxOn() {
    return settings().weatherFx !== false;
}

/** Whether the indoor effects play - the room's quiet mood. */
export function indoorFxOn() {
    return settings().indoorFx !== false;
}

const WEATHER_STRENGTHS = ['subtle', 'normal', 'dramatic'];

/**
 * How hard the weather reads: 'subtle', 'normal' or 'dramatic'. Scales the
 * effects only - it never dims the picture.
 */
export function weatherStrength() {
    const value = settings().weatherStrength;
    return WEATHER_STRENGTHS.includes(value) ? value : 'normal';
}

/** Whether the heat-haze and frost-glass distortions may run. */
export function weatherDistortOn() {
    return settings().weatherDistort !== false;
}

/** Whether a sun or moon is drawn on the sky. */
export function skyBodiesOn() {
    return settings().skyBodies !== false;
}

/** Whether the speech bubbles play in the reading pane. */
export function speechFxOn() {
    return settings().speechFx !== false;
}

const DIALOGUE_FACE_MODES = ['off', 'simple', 'immersiveA', 'immersiveB'];

/**
 * How a spoken line wears faces: 'off', 'simple', 'immersiveA' (the band
 * hugs its words on the speaker's side) or 'immersiveB' (one centred
 * measure). The Avatars switch is the master - off reads as 'off' whatever
 * this says - so "no images" is one flip away in both places. A stored
 * 'immersive' from before the split reads as 'immersiveA' (the migration
 * in `settings()` also rewrites it on the store).
 */
export function dialogueFaceMode() {
    if (!avatarsOn()) return 'off';
    const value = settings().dialogueFaces;
    const mode = value === 'immersive' ? 'immersiveA' : value;
    return DIALOGUE_FACE_MODES.includes(mode) ? mode : 'simple';
}

/** Whether the reasoning block shows above the reading pane's prose. */
export function reasoningOn() {
    return settings().showReasoning !== false;
}

const SCENE_HEADER_STYLES = ['quiet', 'rule', 'date', 'simple'];

/** The scene header's wardrobe: 'quiet', 'rule', 'date' or 'simple'. */
export function sceneHeaderStyle() {
    const value = settings().sceneHeaderStyle;
    return SCENE_HEADER_STYLES.includes(value) ? value : 'quiet';
}

/** Whether the music player exists at all - the master switch. */
export function musicOn() {
    return settings().music !== false;
}

/** Whether the map exists at all - the master switch for the atlas windows. */
export function mapOn() {
    return settings().map !== false;
}

/** Whether the minimap window shows; off leaves the compact map button. */
export function mapMiniOn() {
    return settings().mapMini !== false;
}

/** Whether a `<music>` tag in a reply may start playback on arrival. */
export function musicAutoOn() {
    return settings().musicAuto !== false;
}

/** The saved YouTube Data API key, or '' when song search has none. */
export function musicKey() {
    const value = settings().musicApiKey;
    return typeof value === 'string' ? value.trim() : '';
}

/** Whether the Music DJ picks for new replies. Opt-in. */
export function musicDjOn() {
    return settings().musicDj === true;
}

/** What the DJ picks: 'songs' for one specific real song, else the score. */
export function musicPickMode() {
    return settings().musicPick === 'songs' ? 'songs' : 'orchestra';
}

/**
 * Whether one ledger entry may draw. Every entry — threads, hooks, and the
 * rest as they land — asks this beside `modeOn()`. The switches live in
 * `settings().entries`, flipped by the mode-features menu when it arrives;
 * an entry without a switch yet counts as on.
 */
export function entryOn(name) {
    return settings().entries?.[name] !== false;
}

/** Ask SillyTavern to save settings on its usual debounce. */
export function saveSettings() {
    ctx()?.saveSettingsDebounced?.();
}

/**
 * One watcher agent's connection, with every field filled in: the source is
 * 'current' (the API SillyTavern is talking through now) unless it was
 * deliberately set to 'profile' or 'custom'. A copy - patches go back
 * through `setConnection`.
 */
export function normalizeConnection(raw) {
    const value = raw && typeof raw === 'object' ? raw : {};
    return {
        source: value.source === 'profile' || value.source === 'custom' ? value.source : 'current',
        profileId: typeof value.profileId === 'string' ? value.profileId : '',
        customUrl: typeof value.customUrl === 'string' ? value.customUrl : '',
        customKey: typeof value.customKey === 'string' ? value.customKey : '',
        customModel: typeof value.customModel === 'string' ? value.customModel : '',
    };
}

/** The connection one watcher agent rides. See `normalizeConnection`. */
export function connectionFor(id) {
    return normalizeConnection(settings().connections?.[id]);
}

/** Applies a patch to one agent's connection and remembers it. */
export function setConnection(id, patch) {
    const store = settings();
    if (!store.connections || typeof store.connections !== 'object') store.connections = {};
    store.connections[id] = { ...normalizeConnection(store.connections[id]), ...patch };
    saveSettings();
}

/* ---------- the character library ---------- */

/**
 * The library record for a name (matched on the `castKey` fold), or null.
 * The record itself - patches go back through `setLibraryEntry`.
 */
export function libraryEntry(name) {
    const key = castKey(name);
    const record = key ? settings().library?.[key] : null;
    return record && typeof record === 'object' ? record : null;
}

/** Whether a name is saved in the Character Library. */
export function libraryHas(name) {
    return !!libraryEntry(name);
}

/** Every library record, keyed by `castKey`. The live object - readers only. */
export function libraryEntries() {
    const store = settings().library;
    return store && typeof store === 'object' ? store : {};
}

/** Applies a patch to one library record (creating it when missing). */
export function setLibraryEntry(name, patch = {}) {
    const key = castKey(name);
    if (!key) return null;

    const store = settings();
    if (!store.library || typeof store.library !== 'object') store.library = {};
    store.library[key] = { ...(store.library[key] || {}), ...patch };
    saveSettings();
    return store.library[key];
}

/** Removes one library record. True when there was one. */
export function removeLibraryEntry(name) {
    const key = castKey(name);
    if (!key || !settings().library?.[key]) return false;
    delete settings().library[key];
    saveSettings();
    return true;
}
