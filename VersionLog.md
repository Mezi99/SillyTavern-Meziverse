# Meziverse — version log

## 2.20.1 - 2026-12-30

- Fixed a map bug where walking along a street tagged `En Route` could turn that street into a vehicle and move earlier locations inside it. Walking still appears as travel on foot. Existing chats reflect the fix when the map rebuilds.

## 2.20.0 - 2026-12-28

**THE CHAT PROMPT LEARNS THE STORY'S RULES AND ITS KNOWN PLACES** — the extension now hooks SillyTavern's outgoing chat prompt itself. While the Meziverse scene is open, every story generation carries the scene and speech tag instructions; while Map and Send map data are on, the same single injection adds a copy-ready `<KnownLocations>` list and a Current location line built from the same all-history atlas as the map. No extra LLM call and no after-the-fact curator: the model is given the exact spellings to copy.

- **Tag instructions always ride while the scene is open.** `DEFAULT_TAG_RULES` in `src/prompts.js` holds the owner's scene/speech tag rules (Appendix A with the designer's "For a place listed in `<KnownLocations>`, lot is the last level of its Site line" sentence removed). It is sent for story generations only (`normal`, `continue`, `swipe`, `regenerate`), never for dry runs, `quiet`, `impersonate`, or when the scene is closed. The rules are one injection with the map block, composed with a blank line; an empty map still receives the rules. A dev-editable copy (`tagRulesText`) lives under `DEV_EXTRAS` with **Restore default**; a public release always uses the shipped default.
- **The known-locations block is copy-ready, not a reasoning task.** With Map on and **Send map data** (`mapPrompt`, default on), `<KnownLocations>` starts with the one-sentence copy/new rule and then lists full root-to-leaf land chains - grouped under `Lot: <lot name>` (first appearance order), lotless places under `Other land places (no lot)`, and known transports under `Known and used transport in story, with inner rooms if any:` with inner rooms in parentheses (`CV-7742 Shuttle (Bunk Room, Cockpit)`). Lots resolve exactly as the map does (`classifyPlaces` → `resolveLots(atlas, classes, lotOverrides())`); lot groups, rows, Other and transport all keep first-appearance order so an unchanged story sends the same bytes. Full chains (not Site/path indirection) are deliberate: the model copies a line verbatim or writes a new chain.
- **Land is land; transport is transport; walking is never sent.** Land places come from `stoodPlaces(atlas)` outside any transport subtree; a parked transport's berth stays land, its inner rooms do not become land places. Transport nodes are every non-walk `mobile` node, with their known non-mobile/non-transient descendants as inner rooms (including rooms only ever seen on an `En Route` chain); walking pseudo-transports (`medium === 'walk'`) are excluded entirely. En Route chains are not sent as location chains at all. The `Other land places` and transport categories stay injectable so real chats can decide whether they earn their keep.
- **The Current line.** The last observation is repeated at the end with the same wording for land and transport: `The last scene was here. If the scene has not moved, copy this exactly.` / `Current location: ...`. Land places and parked transports use canonical atlas names (parked transport rebuilds berth path + transport + inner room from its trajectory stop; raw `placeFull` if no berth is recorded), so Scenes-panel renames and folds reach the model. A moving/`En Route` or pure-transit last observation uses raw `placeFull` verbatim with no `transportMedium` suffix. No scene tags means no map block at all (background stamps are still never used as prompt input).
- **When and how it is injected.** `mapinject.js` builds the atlas headlessly at `GENERATION_STARTED` from `chatMessages()` with hidden/summarized messages included; `swipe`/`regenerate` leave the old last reply out because ST has not replaced it yet. `normal`/`continue` may reuse the map's current tag atlas through `freshTagAtlas()` in `map.js` when its chat signature matches. It never calls `deriveLegs`. `st.js` wraps `context.setExtensionPrompt(key, value, 1 /* IN_CHAT */, depth, false, 0 /* SYSTEM */)` (enums verified on ST 1.19.0). Default depth `0` lands after the last chat message. ST 1.19.0 has no order argument for extension prompts, so the tuneable order is a zero-padded key prefix (`90_meziverse_locations`): default `90` sorts after ST's `2_floating_prompt` Author's Note key; changing order clears the old key. The key is cleared at every generation start, on `GENERATION_ENDED/STOPPED`, and on `CHAT_CHANGED/CREATED`; skipped generation types leave it cleared.
- **Settings and dev-only tuning.** The Map settings card gains **Send map data** and a read-only **Map prompt cost** estimate (`ceil(chars / 3.6)`); Map off or Send map data off sends instructions only. Behind `DEV_EXTRAS` a **Chat prompt (dev)** group carries Injection depth (`0–100`, default `0`), Order (`0–99`, default `90`), and the editable Tag rules textarea with Restore default. With `DEV_EXTRAS` off the controls are absent and the code ignores stored tuning (depth 0, order 90, shipped rules). No budget, no compact mode, no trimming in this cut; the block always sends all known data when enabled. `roadmapIdeas.md` (local) records modular instruction sections and the later trimming/collapse options.
- **Dev-only drift counter.** Under `?mzmapperf=1`, after a completed story generation the new land scene observations are classified against the pre-reply atlas as `exact` (raw chain equals the existing canonical chain), `folded` (resolves to an existing key with different spelling) or `new`, with one `[Meziverse map][drift]` console line per reply and session totals per chat. No flag, no pending snapshot, no prompt change.
- **Code shape, tests, version.** New pure `src/mapprompt.js` (format, lot/transport grouping, Current line, composition, generation helpers) and ST wiring `src/mapinject.js`; `src/st.js` gains `setExtensionPrompt`; `src/map.js` adds `freshTagAtlas()` and a tag-only atlas flag; `src/prompts.js` adds `DEFAULT_TAG_RULES`; `src/settings.js` adds `mapPrompt`, `tagRulesText`, `mapPromptDepth`, `mapPromptOrder` and locked release getters; `src/overlay.js` renders the settings rows and cost readout. New `test/mapprompt.test.js` and `test/mapinject.test.js`; `npm test`: **579 pass, 0 fail**. Version bumped to **v2.20.0** in `manifest.json` and `src/overlay.js`. `Technical.md` records the full contract.

## 2.19.0 - 2026-12-25

**THE DIORAMA STANDS ON REAL LAND — AND THE LAND READS THE WEATHER** — Diorama's repeating tile ground is gone: all three map modes now draw the same live terrain shader, story weather paints that land, Diorama regains the full container hierarchy as outline-only shapes with anchored names, and gets real vehicle glyphs, plain passed pins and road-only land paths. The original single-pass live shader is kept (a baked-field experiment was measured and reverted: blurrier at N=2048, ~2.4 s slower cold open, no steady draw gain) and its `elev()` normal is fixed to one evaluation + screen-space derivatives, compiling faster than v2.18.4.

- **Diorama on real terrain.** The terrain shader now has an isometric path (`iso` camera matrix, horizon clip, haze) and renders under the Diorama tabletop; the v2.18.2 tile assets (`assets/diorama/tiles/`), tile ground pattern, size stepper (`mapGroundSize`) and tile picker are deleted. Diorama always draws terrain (Flat is ignored there); the same sky shader hour, fog, motion and weather uniforms apply. `src/mapdiorama.js` is the extracted stage (`map.js` hosts it), `src/mapstage.js` adds `storyBounds`/`dioramaExtent` framing and multi-root land separation (`dioramaRegionRadii`/`dioramaExpands`: a single master root may expand by water ratio, multiple roots keep their own radii so continents stay separate landmasses).
- **Hierarchy back in Diorama.** Every non-lot container at every level is rebuilt from the layout's `blob`/`blobTop` geometry and drawn as an **outline-only** `.dio-terr-outline` path tinted from its root region (weight/dash by level; no filled territory washes or extra rings). Each gets an anchor pin on its outline top and an upright screen-space label using the 2D chart's pure/inner casing rule (large faded master region, medium uppercase city, compact plot/site/inner), readable minimum size, collision-nudge around tags/pins/other labels with a thin leader, clamped inside the stage, never dropped. Anchor pins are clickable and select the container. No map information from Node/Floorplan is lost (e.g. USA/New York City/Manhattan and Canada/Quebec/Montreal/Mirabel Airport/Tarmac/Private charter terminal all remain named).
- **Diorama paths, passed pins and vehicles.** Land journey legs draw no SVG line in Diorama (`dioFlatMarkup` skips `!leg.ride`; the live terrain road underneath carries them); ride legs stay dotted. Passed-through pins are plain `.mzc-pin-disc`/`.mzc-pin-ring` discs with `.is-passed` and no `map` glyph; stopped pins keep a picture (map glyph only when no picture). New pure `src/mapvehicles.js` replicates the 2D chart's trail-head/berth and route waypoint placement; Diorama draws upright vehicle glyph discs (`m-<travelMode.glyph>`, interior count, now/sel rings) and `dioPickAt` hit-tests vehicles, pins, anchor pins and rooms.
- **Weather on the land.** New pure `src/terrainweather.js` resolves the latest scene's `weatherTag`/climate (or a manual override) into seven material groups (`wet`, `snow`, `dry`, `ice`, `mist`, `cloud`, `wind`) for the terrain shader. Eleven presets (`sunny`, `rain`, `storm`, `snow`, `fog`, `overcast`, `wind`, `hot`, `scorching`, `freezing`, `frigid`) plus **Auto** live in the Style popover (CSS-colour Ground weather cards, Auto reads `Auto (<resolved>)`) and Settings > Map (`Ground weather` select); **Weather on the land** (`mapTerrainWeather`) zeroes every group. Snow/freezing/frigid keep their ice/snow/crack look; switching weather redraws live with no rebake. Applies to Node, Floorplan and Diorama; Flat has no land, no weather and no fog veil (the `fogOnly`/`.has-veil` path is removed).
- **Live terrain, one `elev()`, sparse lakes.** `src/terrain.js` is back on the synchronous single-pass renderer; `src/terrainshaders.js` holds the one live `TERRAIN_FS`. The old three-`elev()` finite-difference normal (two extra full elevation evaluations, triple shader inlining) is replaced by one `elev()` plus `mat2 Jm=mat2(dFdx(p),dFdy(p)); vec2 g=inverse(transpose(Jm))*vec2(dFdx(h0),dFdy(h0))`. Measured vs v2.18.4 in the final run: High `terrain.create` compile+GL **~0.32–0.36 s vs ~0.62–0.81 s** on main; steady draw P50 **~5.4–5.6 ms vs ~5.4–5.8 ms**; cold Ready slightly faster than main (Node ~2.44 s vs ~2.56 s, Floorplan ~2.80 s vs ~2.86 s; Medium ~2.13/2.40 s vs ~2.67/2.80 s). Inland lakes are tuned through one exported `INLAND_LAKE` block in `terrainshaders.js` (scale `.008`, thresholdBase `.16`, thresholdWater `.055`, transition `.06`, depth `.10`; old values documented above it): far fewer, larger lakes in wetter land, one `fbm(...,3.)` call, perf-neutral and easy to revert.
- **Docs, tests and carry-over note.** `npm test`: **558 pass, 0 fail** (new `test/mapstage.test.js`, `test/mapvehicles.test.js`, `test/terrainweather.test.js`; baked-only tests removed). Full measured comparison lives in `PERF_MAP_TERRAIN_v2.18.4_vs_v2.19.0.md` (Step 2 live revert, Step 4 derivative fix; earlier baked sections kept as historical). `Technical.md` records the `terrainShown` → `renderWin` one-time chart repaint and the exact steps to remove it later (restore the simpler `terrainOn()` without `terrainShown`; ~206–238 ms first-frame repaint currently included in Ready). Version bumped to **v2.19.0** in `manifest.json` and the top bar (`src/overlay.js` `VERSION`).

## 2.18.4 - 2026-12-23

**THE MAP LEARNS WHO WAS WHERE** - two story-native character views arrive on the full map: **Threads** (one character's appearances in story order) and **Last seen** (where every named character appeared last), plus a character-view pair beside the cartouche and a collapsible top-right map menu. No LLM, no stored map data, no new extension setting; Threads and Last seen are buttons, not Layers rows (the Layers popover still holds only Journeys / Flags / Fog of war and its badge counts only those three).

- **Threads.** The top-left pair's thread glyph (or a place card's `Who has been here`) turns Threads on. With nobody chosen it opens a glass picker panel: people sorted most recently seen first, search once there are more than 8, a footnote that these are appearances in story order, not a travel route. The chip under the cartouche has empty, chosen, one-place and lost ("No longer appears in the story") states; its details view lists **Stops in order** (last 8 stops, an "N earlier stops" row, place + parent + raw scene date, "Last seen" on the final row; clicking a row selects and pans there), Change and Stop following. The line is solid, cased in a dark casing and 2.2px accent with round caps (no dash - distinct from dotted journeys), bowed 17% to the left of travel so returns draw a lens, with a mid-leg chevron scaled to stay screen-size. Stop rings wrap rooms (7px offset) or pins (`r + 10`); the latest stop gets an accent fill/thicker ring and a filled initial badge with leader. An ordinal pill shows the first visit's number plus `xN` when returned (e.g. `2x2`); after 12 stops older legs drop to 55%. Unrelated pins, room pictures and their labels quiet to .42/.5; plates, territories, walls, journeys and tags stay.
- **Who has been here.** Place-card Who entries are now interactive buttons (up to six, then `+N more` opening the picker): click to follow that person's thread, click the active one to stop; active entries carry accent styling and the thread glyph, with a helper line under the list.
- **Last seen.** The pair's pin glyph or a place card entry toggles the other view: every character's most recent appearance only, grouped by place as a ring plus upright name pills. Pills show a 18px cast/library portrait (same resolution as the narration / cast strip, refreshing on library changes) or an accent initial disc, full name at 10.5px/650 ellipsized past ~22 chars with the full name in the title; at most four newest people per place then `+N more`. Stacks avoid lot tags, labels, HUD areas and one another by candidates above/sideways/up, clamp inside the stage and connect with a thin leader and ground dot. The same data is exposed as a visually hidden list for screen readers. Threads and Last seen are exclusive; the chosen person is remembered while the map stays open, and both clear on chat change.
- **Legend, copy, access.** Threads and Last seen each add their group to the folded legend only while active, with their own note. A polite live region announces follow / stop / lost. Hit targets stay 34px desktop / 40px coarse; reduced motion drops the small open animation; all colours are theme tokens with one accent, no per-character hue. The pair hides itself when the story has no named characters or inside a vehicle deck; the minimap and decks draw neither view.
- **Top-right menu minimise.** A 32x56 handle at the right of the Layers / Style / mode-tab cluster collapses it to one 56px (44px narrow) menu button with the current layer badge; popovers close on collapse, the mode stays, the cartouche regains room, and the expanded/collapsed preference is kept per viewer in `localStorage` (`mz.map.menuMin`, best-effort, default expanded). Aria labels are "Hide map menu" / "Show map menu"; the small fade/slide skips under reduced motion.
- **Code shape.** New pure `src/mapthreads.js` (exact-folded grouping, stops/runs, ordinals, raw-date summaries, Last seen groups), `src/mapthreadsui.js` (state + chip/picker/details/Who/legend/pair/menu), `src/mapthreadsoverlay.js` (ground geometry, screen marks, pills and collision, quieting), and `css/85-map-threads.css` imported after `80-map.css`. `src/map.js` only gained small lifecycle/overlay hooks; `src/mapdata.js` and `src/overlay.js` are untouched. `roadmapIdeas.md` notes a future split of the three big map files.
- **Tests and verification.** New `test/mapthreads.test.js` (grouping, tie-break spelling, consecutive collapse and returns, visits/ordinals, raw date summaries, skip rules, Last seen grouping); `test/maphud.test.js` keeps the Layers badge at three rows. `npm test`: **545 pass**. Live-checked in the test chat across Diorama, Node and Floorplan: picker, details, Who entry, Last seen pills/avatars, legend, menu minimise, and the Layers popover after removing the character rows (no horizontal scroll; only Journeys / Flags / Fog of war remain). Deliberately untouched: map layout/camera/terrain, saved maps and settings keys, alias resolution, timelines, cross-chat persistence. Technical.md carries the full description.

## 2.18.3 - 2026-12-22

**THE LAND SAYS WHEN IT IS DRAWING AND GOES QUIET WHEN CLOSED** - map terrain performance P1+P0. The chart-first split now tells the truth while the shader compiles, water/fog motion has its own map-menu switch, and no terrain or Diorama render loop survives a closed/hidden map.

- **Water & fog motion switch.** Map **Style -> Land** (Node/Floorplan only, hidden in Diorama) gains a **Water & fog motion** switch row (`data-mz-map-anim`) editing the existing `mapTerrainAnim` setting and staying in sync with Settings' **Drifting fog and water**. Off draws one still frame (`time=0`: water and fog remain visible, frozen); on resumes the paced fog drift/water shimmer only while the map is visible. Reduced motion stays still.
- **Quiet when closed, Diorama, deck or Flat-without-fog.** `closeMapWin` / `mapUiClosed` / hidden tab call `stopMapWork`: cancel the terrain RAF, the 150ms sharpening timer and any queued terrain build, hide the canvas, and cancel Diorama frame/glide/turn RAFs and map glides. `scheduleTerrain` refuses hidden map/tab and any no-land mode (`terrainWanted`); `drawTerrain` rechecks the gate at frame start and stops stale queues. Switching to Diorama stops terrain work immediately; a context-restored handler waits for a real return to Node/Floorplan.
- **Honest loading state.** `ensureTerrain` paints **Drawing terrain...** (`data-mz-map-terrain-status`, `role=status`, aria-live) for two animation frames before the deferred WebGL build so the chart never reads as mysteriously frozen during the synchronous shader compile. The status hides only when the first terrain frame draws, or on failure/close. `?mzmapperf=1` now logs `terrain.create` (compile/GL setup ms) with `waited=` before it.
- **Measured and verified.** On `Crosscurrents of the Heart` (floorplan, ink, Medium quality Q1, fog+sky+animation): loading state visible ~369-1938ms; `terrain.create 960.2ms (waited=568.7ms)` warm; first terrain frame drew at the end. Toggling motion off stopped at one frame; on resumed; closing stopped the count and hid the canvas; reopening with motion off drew exactly one frame; closing during a pending build created no canvas and logged no terrain build. `npm test`: 537 pass, 0 fail. Remaining work is tracked outside the repo in the map-terrain perf plan (P2 render cost, P3 >48-place capacity; Diorama debts). Deliberately untouched: terrain shader look/quality tiers, placement/record schema, Diorama ground/features, all existing `data-mz-*` hooks.

## 2.18.2 - 2026-12-21

**THE GROUND FOLLOWS THE WEATHER** - Diorama's Auto ground now reads the latest scene's `weatherTag` instead of averaging weather words across the whole chat. The current scene's tag picks the tile directly, and the old climate-temperature ground path and old five-tile set are gone.

- **WeatherTag ground.** `extractObservations` and the atlas now carry the scene's `weatherTag`; `groundTileFor` maps it straight to one of eleven tiles. `clear` and a missing weatherTag resolve to **Sunny**; `blizzard` resolves to **Snow**; manual picks use the same eleven kinds. No numeric temperature parsing and no whole-chat keyword averaging.
- **The new tile set.** `assets/diorama/tiles/` ships `sunny/rain/storm/snow/fog/overcast/wind/hot/scorching/freezing/frigid` (JPG, with `wind.jpeg` resolved explicitly); the old `grass/dirt/sand/dark` tiles and their swatch CSS are removed. Style popover and Settings > Map show Auto plus all eleven; Auto names the resolved tile (e.g. `Auto (Sunny)`). Old saved ground names fall back to Auto (no legacy mapping).
- **Tests and verification.** `test/mapiso.test.js` covers tag resolution, aliases and rejection of old picks; `test/mapdata.test.js` covers `weatherTag` through extraction + atlas; `test/settings.test.js` covers the new list and old-name fallback. `npm test`: 537 pass. Verified live in **Secret Hearts in the 1950s** (`Clear, 57°F`, `weatherTag: clear`): Auto shows `Auto (Sunny)`, the Diorama ground pattern loads `sunny.jpg`, all 11 tile URLs return 200, and Wind loads `wind.jpeg`. Deliberately untouched: the terrain palette's `climateTemp`, other map modes, saved layouts and Diorama camera/settings.

## 2.18.1 - 2026-12-21

**THE MAP MENU SPEAKS ONE JOB PER CORNER** - the four stacked pill rows of the map stage become four clear places in all three modes: the mode tabs, the Layers and Style popover buttons, a bottom-right camera dock and the top-left cartouche. The chat name leaves the cartouche and the scene's own date and clock move in. Presentation and structure only: every control keeps its old `data-mz-*` hook, its settings key and its behavior - no map logic, layout, terrain or saved data changed.

- **Four places, each with one job.** Top-right: three big **Node | Floorplan | Diorama** tabs (icon over label, sliding accent highlight, `role=tablist`, arrow keys move focus and Enter/Space select) beside two square tool buttons - **Layers** (badge counting the layers on; popover of switch rows for Journeys / Flags / Fog of war) and **Style** (mode-aware popover: Ground swatch cards showing the real tile JPGs with `Auto (<resolved>)`, Walls cards Up/Cutaway/Down, Wallpaper and Name tags switches in Diorama; only Land Terrain | Flat with its note in Node/Floorplan). Bottom-right: a glass **camera dock** - zoom column (`+`, `−`, Fit, Where the story is) always, and in Diorama a vertical tilt slider and a compass **turn dial** flanked by the 45° turn buttons. The old rotate slider is the dial now; the old four-row stack is gone. Popovers close on outside click and Esc (focus returns to their button); opening one closes the other.
- **The turn dial is the camera you grab.** 98px compass ring (ticks every 5°, bolder every 30°, N/E/S/W, N in accent) under a fixed centre, the angle in the middle (`32°` / TURN). Drag anywhere on it to turn (pointer capture, `pointerAngle`/`angleStep`/`dialTurn` in `src/maphud.js` handle the wrap; the pointer turning clockwise turns the world the other way), double-click resets to the default angle, arrow keys step 5° / shift 15° (`role=slider`, `aria-valuenow`/`aria-valuetext` live), `Q`/`E` still turn 15° and the ring follows map right-drag and the 45° tween too (`syncDioValues`). It is the compass in Diorama: the rose hides there and moves beside the zoom column in Node/Floorplan.
- **The cartouche: date and scene clock over the count.** The stage cartouche (`mz-map-cart`, all three modes) now reads the latest observation: **line 1** is the date plus the scene clock chip - sun by day, moon in the night phase, `HH:MM`, and the day-cycle phase (`Dawn / Day / Golden hour / Dusk / Night`, the existing `daypart()`), no weather since the map draws none. **line 2** stays `N places · M scenes`. Whatever is missing hides on its own and the grey box hides whole when there is nothing to say (no "Map / No chat open" fallback). The chat name is gone; the minimap widget and the window header keep theirs. Pure parts (`hudClock`, `clockText`, `cartCountLine`) live in `src/maphud.js` with tests.
- **The gesture hint.** A one-line glass pill at bottom-centre in Diorama: **Drag** to move, **Right-drag** to turn, **Scroll** to zoom, `Q` `E` turn (touch: "Drag to move, two fingers to turn and zoom"). It fades after 9s and shows only on the first three diorama entries - the counter lives in the extension settings as `mapDioHints` (`mapDioHintsSeen`/`addMapDioHint`), a missing or broken counter reads as zero.
- **Layout and access.** Theme tokens only (follows all three skins); hit targets 34px desktop, 40px under `pointer: coarse`; 16px stage margins everywhere; popovers open down, right-aligned to their button, max 272px and scrolling when the stage is short; container queries shrink the menu below 660px stage width (icon-only tabs, 44px tool buttons, 80px dial, dock stacked) and drop the cartouche under the top row below 460px; reduced motion drops the tab slide and popover fade. `src/maphud.js` carries the pure helpers with `test/maphud.test.js` (clock text, cartouche lines, dial angle maths, Layers badge count, hint counter). `npm test`: 537 pass. Deliberately untouched: the chart, the layout, the terrain, every settings key and value (one new key: `mapDioHints`), the minimap and the vehicle deck's 2D view.

## 2.18.0 - 2026-12-21

**THE DIORAMA LAB IS APPROVED - it ships as the map's Diorama mode.** Approved after the lab build and two owner review rounds (floors / ghost pins / mountains / fog / ground picker, then the horizon boundary and the 1024px JPG ground textures). It is the third map mode: **Node | Floorplan | Diorama**.

- **A third mode, the same Floorplan world.** `mapMode: 'node' | 'floorplan' | 'diorama'` replaces the boolean `mapPlan` (migrated on load: true -> Floorplan, else Node; old key deleted). The map tools and Settings carry three mode chips ("Map mode"); Floorplan and Diorama share one layout cache key, so toggling never re-lays the world. Node and Floorplan stay untouched byte for byte (the frozen-layout baseline test stands), the minimap stays the 2D Floorplan crop, and stepping inside a vehicle keeps the 2D deck view - diorama resumes on exit.
- **The camera - tilt, free rotation, zoom.** Pure core `src/mapiso.js` (camera, `flattenWorld`, painter `order`, `segments`, `facingFactor`, `tweenWall`, `roomGeometry`, `wallpaperMatrix`, `clampFocus`, `skyPalette`, fit/zoom helpers). The ground is a tilted orthographic plane around a focus point: left-drag pans, right-drag (or Alt-drag) rotates freely (no 90° snapping), middle-drag tilts (10-70°, default 32°), wheel zooms to the cursor (0.3-6, fit-aware), touch pans with one finger and pinches/twists with two; Q/E turn 15°, the row's 45° buttons ease over 350ms, and the compass needle rotates with the world. Rotation, tilt, zoom and focus are session-only (reset on chat change); walls mode, wallpaper, name tags, ground choice and tile size are settings.
- **Rooms stand up.** Walls grow continuously with zoom (flat tilted floorplan far out, full height near) and with facing: Cutaway = back walls full, front walls a low lip; Up / Down raise or lower all; selecting a room drops walls that would hide its floor, tweened 28%/frame (reduced motion snaps). Height comes only from name/class (`roomGeometry`, watcher seam). Door gaps come from the plate's own plan doors, with light door strips on the floor. Pictures live on all four inner wall faces as **wallpaper** - cropped never stretched, affine-mapped, clipped to the visible quads - muted at rest and full colour for the story's, selected and hovered room (`wallPictures` seam). Floors are the Voronoi tone tiles (the mock's rule), never the background picture.
- **Floating name tags and labels.** Site and inner-lot tags are fixed screen-size text with a leader line, ring and dot pinned to the plate; sites are placed first, then inner lots, dodging other tags, pin discs and pin labels; inner tags appear from zoom 0.8. Room labels are fitted to the projected floor (hidden below 5.5px), pin labels sit under their discs, territories keep upright zoom-scaled names; all world layers are clipped at the horizon and fade into the horizon fog.
- **Sky, horizon, ground.** Sky and light follow the scene's own clock (latest observation's hour, same as the land); the Day / night sky setting gates them, `skyBodiesOn()` gates sun/moon, `skyStateOf` gives the sky state. A seeded ridge (the mock's own dice) and stars scroll with the angle, with a 150px fog band melting the horizon seam. The horizon is a true boundary: every world layer carries the horizon clip, haze sits over it, and `clampFocus` keeps pan/zoom inside the world bounds and stops the drag at the horizon when the world's far edge is in range (huge worlds sink under clip + fog instead of snapping). The terrain shader is off in Diorama - the ground is a repeating tile (default 256 world px, 1024×1024 seamless JPGs in `assets/diorama/tiles/`): Auto reads the climate hint (cold -> Snow, hot -> Sand, else Grass); Grass/Dirt/Sand/Snow/Dark are manual picks on the diorama row (`Auto (Snow)`) and in the Settings Map card, with a tile-size stepper. The hour's tint multiplies ground, territories, plates, tone floors and plain walls; pictures are never tinted, and night adds warm plate glow / floor wash instead.
- **Review fixes folded in.** Voronoi floors replaced floor pictures; ghost duplicate hub pins (the blank Armory / Outer courtyard discs from duplicated hub items + a shared clip id) are gone (`flattenWorld` skips lot/wing/attach hub children like the 2D chart; clip ids are per pin); ridge/stars/fog match the mock; the ground picker is on the map row; horizon clip + pan clamp added; PNG tiles swapped for the 1024×1024 JPGs (`DIO_TILE_EXT = '.jpg'`).
- **Seams and tests.** Everything diorama stays behind `LAB-DIORAMA` seams - now APPROVED v2.18.0 feature boundaries; `src/mapiso.js` is the pure core with `test/mapiso.test.js` (camera inverse, painter order, door segments, facing continuity, wallpaper matrix, flattened world + hub skip, fit/zoom, focus clamp, palette, tiles). `npm test`: 529 pass. Deliberately not in this pass: vehicle ship icons / stop marks / open-leg stub in diorama (decks stay 2D), room flags and duplicate ties (only pin `!` badges), a custom ground image, two-finger tilt (slider only), and weather effects on the diorama.

## 2.17.14 - 2026-12-20

**The map opens at once and stops re-doing invisible work** - a measured performance pass. No behavior change; the timing probe stays in the code (`?mzmapperf=1`), and Technical.md holds the full re-calibration reference.

- **What was slow (measured, not guessed).** On a real 27-message chat (15 places, ~140k-char SVGs): opening the map after a reload cost **1.2-18.4 seconds** - almost entirely one synchronous WebGL2 setup + shader compile inside the first chart draw, paid even with the land switched off. A new response cost **~270-300ms**, of which the SVG string builds were only 2-5ms - the rest was re-parsing two ~140k-character SVGs (minimap 93-106ms, chart 48ms) and the forced layout behind them (67-80ms). At 2000 messages the per-message signature hashing scales to ~68ms (x2 - `ensure()` is deliberately called twice) and scene extraction to ~164ms per response.
- **How we measured - and how to re-measure.** Load the chat with `?mzmapperf=1` in the URL and read the `[Meziverse map][perf]` console lines: `openMapWin.total` (first open), `refreshMap.total` (per response), `drawChart.total` with its `wrote=0/1` flag, `renderWidget.total`, `ensure.rebuild` / `ensure.layout`, `chatSignature`, `terrain.updateScene`, `terrainRecordForDraw`, `terrainSamples` / `deriveRecordForChat`. All timings went through the in-app browser against the live clone on the "Crosscurrents of the Heart" chat; the scaling numbers are synthetic corpora (200/800/2000 messages) through the same pure functions.
- **Fix 1 - identical markup is never re-painted.** The chart, minimap, index, detail, legend and text nodes are written only when the generated markup actually differs from what the element holds. The drawing is deterministic and the recency fade (`--age`) rounds to one decimal, so a response that stays in place generates byte-identical SVG - the write (parse + layout) is skipped whole. A skipped chart write also skips `bindChart`, so nothing double-binds. A new response with no map change dropped to **~10-13ms** (was 270-300ms).
- **Fix 2 - the land's WebGL is deferred and gated.** The terrain canvas is built off the open's path (the chart appears at once; the land joins when the GPU is ready, then one repaint re-dresses the chart exactly as the context-restore path does) and never at all in Flat without fog. First open dropped to **~500ms**. Also fixed a latent crash: a lost WebGL context could reach `terrain.updateScene` on a null terrain.
- **Fix 3 - message hashes are cached per message.** `hashFold` results are kept per message object, with the exact fields they were built from (text, swipe id, swipe count) as the validity check - an edit or a new swipe re-hashes at once, and **every message is still walked on every call**, ST-hidden and summarized messages included (the all-history rule).
- **Still on the table (the next recalibration targets).** When the map really changes (a new place, a look toggle, a fade that flips a decimal) the ~280ms full re-parse stands - patching the DOM's volatile parts instead of re-parsing is the next step. Scene extraction (`extractObservations`) is linear in history (0.6ms @27 -> ~164ms @2000 messages) and re-runs on every real message; caching it must still read the whole history, so it waits for a deliberate pass.

## 2.17.13 - 2026-12-20

**The map stops pretending to have weather** - the 2D canvas map draws no weather overlay anymore:

- **Weather effects off the map.** The rain / snow / sand / storm / fog-veil overlay the terrain shader painted is gone. It never looked right on a flat 2D map and never synced with all the weather tags - so it's removed, not hidden. If a future diorama mode wants weather effects, they get redrawn there.
- **Day and night stay.** The land still follows the scene's own clock - dawn light, day, dusk, night tint (the `skyFor` daylight curve, scene-clock driven). Nothing about the day/night sky changed. Fog of war, the drifting fog/water and the terrain colours are untouched too.
- **The background weather is untouched.** The extension window's weather (rain, snow, lights, sun/moon, frost - the whole stage pipeline) plays exactly as before. This is the map's weather only.
- **A lighter map.** Settings row "Sky and weather" is now "Day / night sky" (same toggle).

## 2.17.12 - 2026-12-19

**The continents go organic** - the head-location land shape is no longer a round blob:

- **Abstract, wobbled continent edge.** The base land (region/continent) uses a richer 5-harmonic wobble (same formula in the SVG outline and the terrain shader, kept in sync) with a higher amplitude, so the coastline reads organic instead of circular. The places-hull still expands the land around discovered places.
- **Tuning (land shape numbers).** To retune the land silhouette, change the amplitude in BOTH places (keep them in sync): `src/map.js` `blobPoints()` callers set `amp` per level (level 0 = continent, level 1 = city, level 2 = plot) — currently `0.32 / 0.26 / 0.21`; `src/terrain.js` bakes the root amp as `regB.w` in `updateScene()` (currently `0.32`, must match level 0) and `regionField()` holds the matching harmonic formula. Higher = wilder/more pinched (can look islandy and can collide neighbors at very high values like 0.45); lower = rounder. The harmonic mix is the `k = 1 + amp*(...)` line in both `map.js` (`blobPoints`) and `terrain.js` (`regionField`).

## 2.17.11 - 2026-12-19

**Paved ground belongs to places, not whole lands** - the map's town paint is local now:

- **No more huge town circles.** The territory-blob wash (a whole city/plot painted beige) is gone - it hid the terrain under giant discs. A paved mark now belongs to a discovered place itself, never to a whole land.
- **Discovered = paved, locally and uniformly.** Each narrated place gets a fixed local paved glow by level (stood-in and passed-through the same - discovered is discovered), never scaled by visit count. The radius reads around nodes and peeks beyond lot footprints, and close places merge into continuous paved ground.
- **Organic, not a perfect circle.** The glow is a noise-wobbled blob (deterministic), so it reads like ground, not a stamped disc. Fog clearing (now/stopped/passed) is unchanged.

## 2.17.10 - 2026-12-19

**The map's names land right** - one label language in both modes, and the continent named from the sea:

- **Names hug their own blob.** A city/area head's name anchors to the TOP PIXEL of its own blob outline. The blob is a wobbled, 0.9-squashed ellipse, so its real top is lower than the bounding circle - a nested head (Harlem, West 138th Street) no longer prints on the blob above it. Verified with zero name overlaps in both Node and Floorplan.
- **Theme colour means "pure container"** - no messages, not a lot, not inside one (Manhattan, Harlem, West 138th, NYC). A lot or a place with scenes keeps the plain site name in both modes - nothing is lost.
- **One label language in both modes.** Node mode now uses the same two styles a Floorplan plate uses: a site lot is `is-site` (12.5px white, as the chain writes it - Maison 78, Westbrook High School, Mike's Apartment); an inner plate/wing and a pure container are `is-inner` (8.2px accent, small caps - Choi Apartment, Aquatics Center, Roof Access Stairwell). Earlier "Mike's Apartment reads like Harlem in Node" is superseded - Floorplan is the standard.
- **The world name is big and out at sea.** USA (and a future Japan) is named on an arc OUTSIDE its blob, not over the land where nodes hid it - 50px, faded, so it reads when zoomed out.

## 2.17.9 - 2026-12-18

**The map reads like a map** - head-location names and the land itself both fixed:

- **Head-location names hug their content.** USA (the world/continent) names itself OUTSIDE its blob - a map title over the sea, never mid-land. Inner head locations (cities/areas with no scenes of their own) hug their content near their lots, in the accent like an inner plate (Choi Apartment), and dodge every name around them - and each other. `placeLotName`'s collision box is inflated to the real glyph width (the estimate let names overlap) and its nudge step scales with the label (a 6px step could not separate stacked names).
- **The land is organic and textured.** The places-hull (the land that expands to contain the story) is a noise-wobbled patch, not a perfect circle, and it reaches past the flattened town core so the expanded land shows real terrain - no more grey bump.
- A place never moves once placed: a new test guards the append-only rule as the story grows.

## 2.17.8 - 2026-12-18

**The map grows around the story** - the placement is organic and the land hugs the places:

- **Organic scatter.** The ring sweep is isotropic (the `x0.82` squash is gone) so places settle N/S/E/W with no horizontal banding, plus a subtle seeded wobble so it reads natural. Compact clusters kept. The root ring is seeded from the world's own first region (stable under chat rename + growth), so each world scatters uniquely and the same world reproduces exactly. Deterministic + append-only throughout.
- **The land hugs the places.** A "places-hull" field in the terrain makes the sea-line yield around every leaf and lot: a place is never in the sea by construction, and more places just grow the land (uncapped locations are free). The outermost region (USA) still spans the whole landmass - it may sit over the sea, saying "the whole land is USA".
- **Head-location names dodge the lots.** A region/city/plot name is nudged clear of a lot's plate (it used to land on one and read as "the region is inside the lot").
- The frozen Node baseline is rebased to the new scatter (still byte-for-byte deterministic; it now guards the lab against the new classic).

## 2.17.7 - 2026-12-18

**The land follows the chart again.** The terrain's story-bake keyed only on `(chat, depth)`, so switching Node <-> Floorplan re-laid the chart at new positions but left the land at the old ones - the town/terrain drifted off the map until a Reseed (and again on the next switch). The bake now keys on the **mode and the lot hand** too, so the land re-bakes whenever the chart re-lays. Pre-existing (from the floor-plan lab's mode toggle, which re-lays without telling the land), surfaced while tuning the town - not from the recent map work.

## 2.17.6 - 2026-12-17

**Journeys speak `transportMedium`** - the map's mode comes from the tag, never from a name:

- **The `transportMedium` field is parsed** (the scene tag's new conditional field, `En Route` scenes only): `transportMediumValue()` normalises to the tag contract's twelve values and folds near-misses in code (taxi->Car, subway->Train, ferry->Ship, dragon->Plane, ...), so a sloppy LLM still lands right. An unrecognised-but-present value reads `Other`; an absent one stays absent.
- **Name guessing is deleted** (`emira` in the car regex is gone - the example never belonged in code). `travelMode` now maps the medium to the road grammar: walk/bike/car/truck/bus/train/plane/spaceship/carriage/ship/animal/other -> glyphs and labels. No medium, no claim: the generic route glyph, including old chats.
- **Three new glyphs**: `walk` (on foot), `bike`, `animal` (mounted).
- **The right rail's pill speaks the medium** ("On foot", "By train") instead of "moves"; the journey rows, the trail-head disc and the parked badge read the same table.
- Per-medium trail styles (dashed road, dotted footpath) are the next journeys step.

## 2.17.5 - 2026-12-17

**THE FLOOR-PLAN LAB IS APPROVED - it ships as the map's Floorplan mode.** Four test batches against real chats settled it (v2.17.0-v2.17.5): lots draw as content-hugging plates whose picture rooms tell two houses with the same rooms apart; the names are a hierarchy again (the site as written, the inner lot small-caps in the accent, fitted room labels that never spill their room); the ground and floors are vector stone in skin-aware tones; the plan draws whole at every zoom, the node map's rules; pictures rest muted and mark the story's room in full colour; and the map is a view - the rail shows "Part of: <lot>" and corrections belong to the scenes. The **Node | Floorplan** switch is the map's mode now (a diorama joins in the next upgrade). Wrapped to `main`: `mapPlan` off still draws the classic node map byte for byte (the frozen test stays), and the `LAB-FLOORPLAN` seams are marked approved - they document the feature's boundaries now.

### The third polish batch: one room is enough

- **A lone bedroom is a room, never a node.** The "two rooms" wall is gone: a resolved lot with ONE indoor place plates and plans it (passed-through rooms keep their small dot, as the rooms rules always said). Only a lot with nothing to draw stays ordinary. Eli's Bedroom draws on Eli's Apartment's plate now.
- **The initials badges are gone** from the map (who is present in the current scene) - "where was last seen" comes later uncluttered. The rail's "Who has been here" stays.
- **The hover ring is non-scaling** (`vector-effect` on the yellow outline - it drew in world units and fattened with the zoom).

## 2.17.4 - 2026-12-17

**The lab graduates to a map mode** - the author's verdict after the test batches. Seven polish fixes before inclusion:

- **Room pictures rest at `saturate(.3)`** (was .6): the plan reads harder, the full-colour room pops.
- **The hover text shift is gone**: full colour is now `filter: saturate(1)` - never `filter: none` - so the image stays on one rendering path and the label text never re-rasterizes (and shifts) when the value changes. Labels sit outside every filtered element.
- **The rail's Indoor/Outdoor reads the map's own verdicts** (the classifier's majority), not the first tagged scene - and the old fallback compared against `'Outdoor'` while the stored tag is the normalized `'outdoor'`, so it always said Indoor. The card and the layout agree now (a container still inherits what lives inside it - a street holding only apartments reads as its scenes do).
- **The map is a view.** The Auto/Yes/No lot override is deleted from the map window; every place in a site shows **"Part of: \<lot\>"** (a site's own card keeps its name and the resolver's reason). Corrections belong to the scenes - and each Seen row now has the narration pane's **pencil** beside its Turn button: it jumps to the turn and opens the scene's own editor.
- **The legend folds** ("Legend" head, closed by default, remembers while open).
- **Node / Floorplan**: the "Plan: Off/On" chips are a map-mode switch now (a diorama joins later); the settings switch reads "Floorplan mode".
- **Flags are off by default** (chip, legend and rail all follow).

## 2.17.3 - 2026-12-17

**One room fill, muted at rest** (the designer's second note). Two small changes inside the seam:

- **Fill is the only look.** Window and Palette are deleted outright - chips, setting, branches, `paletteOf`, CSS. A picture room's picture fills its floor rectangle edge to edge, the ONE picture path per room (the later isometric diorama wraps the same thumbnail onto the room's walls). Stale `mapPlanStyle`/`mapPlanLook` values are dropped from stored settings.
- **Pictures rest muted.** A room's picture is drawn at reduced saturation only (`--mzc-room-sat`, 0.6 - never dimmed, never tinted) and returns to the unmodified original for the room the story is in, the selected room, and a hovered room (a short fade; instant under reduced motion; no hover emulation on touch - now and selected carry there). Ten full-colour photos no longer read as a collage: the walls, doors and plan carry, and the current room is the focal point. Outdoor pins stay full colour always.
- **No pill.** The current room's label is the same fitted text as every room's - its picture's full colour marks it (the accent chip is gone).

## 2.17.2 - 2026-12-17

**The polish round: labels, ground tiles, colours** - the designer's review of the floor-plan lab (FLOORPLAN_POLISH, against her reference mock). No layout, placement or lot-resolution changes; still off by default, still excisable at the `LAB-FLOORPLAN` seams.

### The names are a hierarchy again
- Where every label wore one size and weight, the three levels are now told apart at a glance: the **site** is the biggest (12.5px/650, as the chain writes it), the **inner lot** is small, uppercase and in the accent ("CHOI APARTMENT", 8.2px), outdoor pin labels sit between (9px, tuned globally - the node map follows), and **room labels fit their room**: one line at 8px, else smaller, else two lines at the word split, else an ellipsis (the full name stays in the title and detail card). The dark pill over picture rooms is gone - it was the main thing hiding the pictures - and the one chip that survives is the selected/now room's, an accent pill with the full name.
- Lot names never collide: a small deterministic placer tries each anchor (site above its block, inner below), against every room, pin and already-placed name, then nudges outward; a lot name is never dropped.

### The ground is vector
- The bitmap tiles stair-stepped into big square pixels above zoom 1 and cost ~60M `Math.hypot` calls on first draw. The stones are SVG paths now (exact Voronoi cells of a jittered grid, mortar gaps, round-joined strokes): crisp at every zoom, a few milliseconds to build, and coloured from CSS tokens. Five patterns - site ground (cool slate), building ground (warm umber, a step darker), and three floor tones - plus vector dirt.

### Floors in three tones
- A bare room's floor takes its tone from the same name that fixes its size: cool tile for kitchens and baths, stone for halls and passages, warm wood for living rooms. Site ground, building ground and floors are three distinct looks; the bare floors are no longer the brightest thing on the map. The colours are skin-relative (`color-mix` from the theme's surface), the dark skin landing on the designer's judged hexes.

### Tests
- `fitLabel` (acceptance 9: at most two lines, fits or clips), `roomSize` tones, `placeLotName` anchors and nudges: 504 tests.

## 2.17.1 - 2026-12-17

**Lab fixes from the author's test batches** - the floor-plan lab (2.17.0) measured against real chats. Still off by default (`mapPlan`), still excisable at the `LAB-FLOORPLAN` seams; `main` stays the tested v2.16.6.

### One type system (batch 2)
- The lab's labels overruled the map: they held ~12px **on screen** at every zoom while every other label shrinks with the world, so palace text towered over unreadable nodes. Now every lab label rides the world and gates on the zoom exactly like its outdoor twin - room names and chips wear the **pin-label family** (10.5px, 9.5px passed), sub-lots and inner plates the **plot-blob family** ("Herbwright's Row"), lot names the **territory classes by level** (region 17 / city 11 / plot 10.5px). The screen-size counter-scale is gone; the type system's `data-zoom` tiers do the balancing.

### Window pictures, warm floors (batch 2)
- Room pictures default to **`window`**: the code-drawn floor with the picture inset as a framed window. A **Rooms: Fill / Window / Palette** chip group makes the look switchable; the setting is renamed `mapPlanLook` so a stored old default (`fill`) can never shadow the choice again.
- The voronoi floor is a warm beige/wood brown (was near-white): room outlines and wall strokes read against it.

### The node map's rules (step 1)
- Indoor bg images only loaded when a plate hit 340px on screen while outdoor pins showed theirs immediately - one asymmetry, two fixes in the direction the author chose: **images load eagerly and never unload** (the node map never unloaded either), and **the plan draws whole at every zoom** - floorplans, pictures, chips and sub-lot pins just get smaller. The far/mid/near layers, the on-screen-size switch (`applyLotLod`) and the square plan-mark glyph are deleted outright - less code, one rule. The minimap draws the same world at its own crop, exactly as it always drew node pins with their images.

### Evaluating the lab
- Unchanged from 2.17.0: the author's chats, the palace, 50+ lots, the override chips, `mapPlan` off identical to today. If the lab fails, every seam is tagged `LAB-FLOORPLAN` and the frozen baseline test proves the map returns to today's.

## 2.17.0 - 2026-12-12

**Lab: floor plans for indoor places — lots, plates and pictures.** Off by default and awaiting the author's evaluation: `mapPlan` off draws the v2.16.6 map byte for byte (a frozen-layout test enforces it). Where the first try drew "Tetris blocks on a fog map", this round changes WHERE and HOW plans appear. The LLM names the site (a new `lot` attribute in the scene tag); the site draws as an **abstract plate that hugs its own rooms and yards** — cobble ground feathered at the edge, fine dotted outline — so every lot has its own organic shape instead of the map filling with same-looking boxes; its indoor rooms become a floor plan whose rooms show their own pictures, so two houses with the same rooms (both a kitchen, both a bedroom) look different at a glance; its yards and parking lots attach around it as dotted shapes, never as rooms; and detail follows the plate's on-screen size, so a map with 50+ lots stays readable.

### What the first try taught us
- Hard rectangles with bold 4.5px walls at every zoom read as Tetris blocks over the soft ink-and-fog land — and a parking lot became a room, because the old rule asked the CONTAINER whether it was indoor. Now walls are hairlines (1.1px mid, 1.9px near), the plate's ground lives in the shader where the town ground always was, and every place decides indoor/outdoor from the scenes that stood at it.
- The building's name sat on a round blob far from its plan: the plan now owns the plate, and the name sits on the plate's top edge.

### The pieces
- **The `lot` attribute** (`<scene ... lot="Royal Palace">`, alias `site`): one level name from the tag's own location — the whole site — only on Indoor scenes. One vote per matching chain level; declarations are evidence, never truth. Old chats work without it.
- **Classification per place** (`classifyPlaces`): the `locationTag` majority of the scenes that stood at the node, else the descendants', ties to the most recent; no evidence is never a room.
- **Resolution** (`resolveLots`): the user's hand beats the LLM's word beats a structural guess (the nearest ancestor that owns outdoor ground; else the nearest that is not a floor or wing; never a region or city). A lot never contains another lot; a user's **No** forbids a node outright.
- **Layout**: one central mini-plan per plate (its rooms, walls and doors) anchored on the lot's origin, with inner plates and outdoor attachments ringing it — and inner plates recurse: an indoor container with places inside draws its own content-hugging plate (a palace's wings, a house's rooms-within-rooms, a galaxy's systems). A scene that ended at a plate itself shows that plate as a room of its own. A room placed once never moves; a building with one room and no ground stays an ordinary node.
- **The look**: far = plate + dotted outline + a constant-size plan-mark glyph + the name; mid = attachments + inner plates + hairline walls + translucent floors; near = picture fills (`fill` / `window` / `palette`), name chips, door swings, dotted trails and links between separate structures, the now-ring and badges. Photos load only when a lot first reaches near. The minimap keeps the far layer only. Outdoor attachments draw compact (the mock's sizing — one deep child never balloons a plate) and the name holds 12px on screen only down to zoom ≈ 0.4, then shrinks with the world.
- **The ground**: cobble and dirt tiles drawn in SVG and masked by each plate's own outline (the mock's look, no shader work), so lots and open outdoor land read differently — and the lab excises that much cleaner. `terrain.js` stays pre-lab exactly: the town field keeps lifting and glowing the ground under the plates (cutting it once drowned the story's ground — the "all blue" report). A chat's land colours come from its own terrain record, derived from the story's pictures — hand-editable, and "Re-derive" in Map settings re-reads them.
- **The user's hand**: right-rail **Site: Auto / Yes / No** chips with the resolver's reason, stored per chat; `?mzmapdebug=1` outlines every resolved lot in red with its id and why.

### Evaluating the lab
- The author's school, house and apartment chats; the palace (wings side by side); 50+ lots (zoom in/out, no flicker, no plans far out); the override chips; `mapPlan` off identical to today; reduced motion; a room whose picture fails to load.
- If the lab fails: every seam is tagged `LAB-FLOORPLAN`, the two pure modules delete whole, and the frozen baseline test proves the map returns to today's. Findings get recorded either way.

## 2.16.6 - 2026-12-11

The crossfade is re-cut for transparent cutouts: the outgoing sprite now leaves with the incoming one instead of popping at the end, the white edge flashes are gone, and face swaps start without a stall.

### Why the blend was rough
- The v2.16.5 fade copied the background's rule: the incoming layer rose over an outgoing layer held fully opaque until the end — right for opaque backgrounds, wrong for **transparent sprite cutouts**. Wherever the old silhouette had pixels the new one lacks (arm, hair, shoulder — all at the poster's sides), those pixels stayed visible for the whole fade and then vanished in one frame: the abrupt end, and the flash of white pane behind them.
- Now **both layers move**: the incoming picture rises across the whole crossfade while the outgoing one holds through the first stretch and fades out over the tail — both finish together, and nothing is left to pop. `will-change` is off the fading layer (it promoted the image to its own composited surface, which antialiased 1px seams on the strip's fractional widths).
- Face swaps no longer stall on cold sprite files: `primeSprites` now warms every sprite row's **picture** into the browser cache (once per file) alongside the row metadata, so the decode-before-fade wait is nearly instant mid-stream. And the crossfade runs at **300 ms** (was 400), keeping up with fast streaming while still reading as a blend.

## 2.16.5 - 2026-12-10

The avatar strip stops snapping. During streaming, posters now blend between faces the way the background blends between pictures — and a speech tag that changes nothing on screen does nothing at all.

### Faces crossfade, tags stop churning the strip
- Every `<speech>` tag used to tear the strip down and rebuild it, even when the resolved picture was the same — avatars without sprites visibly "refreshed" on every line. The render signature now keys on the **resolved face** (the sprite or portrait actually shown), not the raw expression: same picture, zero DOM work.
- When a face does change (sprite to sprite, sprite to portrait, or the sprites landing mid-stream), the poster swaps it with a **crossfade**: the incoming picture is decoded first, then fades in over the still-opaque outgoing layer over 400 ms — the background crossfade in miniature. Rapid tags queue only the newest face, and reduced motion sets the fade to zero. Roster changes (characters entering or leaving) still rebuild instantly, like a chat switch.

## 2.16.4 - 2026-12-10

The frame becomes yours to tune, its default stops amputating the figure's bottom, and typed prompt text can no longer be lost to a reload.

### The frame, tunable
- The framing words (crop, anchor, facing, arms) moved from hard-coded clause to hidden setting: **`portraitFrame`**, editable under the avatar debug prompts with a Restore-default. The flat ground sentence stays composed by the code from `portraitGround`. The interim default crops **at the hips, nothing below the hips, figure anchored to the bottom edge, centered horizontally** — the old "cropped at the waist, centered" left dead space under the waistline that became transparency after the cut. The owner tunes the final default by hand and it lands when ready.

### Typed text survives
- The style and negative fields saved only on blur (`change`) — type your custom text and reload without clicking elsewhere and it was gone. All the prompt fields (style, negative, task, frame) now save on every keystroke, matching the rule: a preset pick brings the preset's text, custom text stays exactly as last typed.

## 2.16.3 - 2026-12-10

The key cutout returns. The bundled AI matte of 2.16.2 is parked with its findings: three lab rounds, nine engines, and no robust winner — while a 40MB model+runtime bundle is no trade for a spice feature. What the lab DID find are two real request bugs, fixed for good.

### The cutout: back to the key
- The hand-rolled key machinery is again the one shipped cutout — `borderKey`, `keyOutBackdrop` (tight fill, seam rules, ink walls, bottom-no-seed), `clearPockets` (hue-keyed pocket pass), per-style `cutoutTolerance` — canvas work only: no model, no runtime, no download, nothing for a user who uploads their own avatars to fetch. The lab archive keeps every engine, every analysis and the findings; MODNet FP32 may return later as an opt-in alternative (it beat the key in places and lost in others — never robustly enough to carry as the only way).

### The draw's manners (kept from the lab round)
- The draw now asks for a size its model actually makes: models publish resolution lists and some refuse anything else — Chroma rejected 768x1280 outright, which is why it "never worked". The canvas snaps to the nearest published entry (the poster's 3:5 aspect first, taller entries winning ties so the cover crop trims the bottom, never the top); unknown or symbolic-only models are left alone.
- A model that refuses a negative prompt gets none. Chroma 400s on ANY negative content ("Chroma no longer supports seed, negative prompt, LoRA, scheduler, strength, input images, or resolutions that require upscaling") — and SillyTavern merges the global negative into every request (its bug; an empty arg cannot remove it). Until ST fixes that, banned models draw with the negative blanked around the call and restored after. Both manners serve background draws too.

### Housekeeping
- The cutout ground stays a hidden setting (`portraitGround`, charcoal by default — the flat ground the frame asks for, and the ring any key leaves behind reads dark).

## 2.16.2 - 2026-12-09

The cutout changes engine: a bundled AI matte (MODNet, quantized) replaces the hand-rolled colour key, the ground turns charcoal so any residual halo reads as lineart, and the whole model+runtime ships inside the extension - no CDN, no download, no fallback machinery.

### The bundled AI cutout
- MODNet's soft alpha matte (trimap-free portrait matting, © Zhanghan Ke et al., Apache-2.0) now cuts the drawn backdrop: the quantized ONNX model (`models/modnet/`, 6.3 MB) and the complete runtime (`vendor/`: transformers.js + onnxruntime-web, 15 MB) ship with the extension. The cutout works the moment it is installed, offline included. Credits ride the README.
- The matte lands as the picture's own alpha - soft, never hardened - so hair and lace keep their feathered edges. Sizes and encoding are untouched: source aspect kept, longest edge capped, one small WebP, encoded once.
- The ground colour became a setting (`portraitGround`), and its default is **charcoal** (`dark charcoal gray`): the frame clause compiles the flat ground from it, and the soft ring's residual colour then reads as a natural dark rim. Empty returns to the old look-aware chroma pick; per-style grounds are the natural next step.
- If the matte cannot run (broken install), the portrait ships whole with a notice - there is NO fallback code by design. The key cutout that served v2.16.0-2.16.1 (border key, seam rules, ink walls, pocket pass, per-style tolerances) is retired from the code and parked locally as the prior solution - it still beat the AI on a few specific draws and may return improved someday.

### Housekeeping
- The `cutoutTolerance` plumbing leaves the style records and the draw path with the key it tuned. The wardrobe keeps `{id, name, text, cutout, scene}`; the scene/cutout shelves and every style text are unchanged.

## 2.16.1 - 2026-12-09

The look writer stops guessing: the request now carries the lore about the character asked for - found by NAME, not by whatever the keyword scan happened to fire - and the task is the user's own hand-tuned line: one line of comma phrases where anything unstated is invented logically from the context.

### The subject's own lore
- The keyword scan only sees the last messages (SillyTavern's own scan depth) and many cards opt out of its surface entirely, so the entry a portrait needed most - the character's own file - was the one the request least likely carried. Measured on a live chat: the ask arrived with an EMPTY `<lore>`, and the looks came back invented ("18 years old, blue eyes"), littered with empty slots ("young woman, , , , , casual partywear") or contradicting the lore outright.
- `worldInfoEntries` reads every ACTIVE lorebook whole - global books, the character's book and its extras, the chat's book, the persona book - through SillyTavern's own `loadWorldInfo`, and `subjectLore` picks the entries about the character asked for by NAME (whole words, every name the subject answers to): keyed first, then titled, then written-about; the subject's own entries never give up their seat. The request carries them in `<character_lore>`, each under its entry title, so the model knows what is authoritative about the subject. The activated world/rules lore and the whole story stay exactly as they were - nothing is stripped from the user's own content. A switched-off entry joins the subject's lore only when no live entry is the subject's own file - a character whose cast entry sits disabled still draws correctly, and a live file always wins over a draft.

### The ask: the informed slots only
- The task is the user's own hand-tuned line, made the default: one line of comma-separated phrases answered for what the context knows - gender and species; age and build; personality; face shape and distinctive features; hair; eyes; clothing collar to the waist; the outfit's style in two or three words; lasting marks. Anything unstated is invented LOGICALLY from the context - a minor character gets a drawable description, never a bare comma ("young woman, , , , , casual partywear" was seven fixed slots meeting a thin context) - and an inexact age is assumed from the story. An example line teaches the register: identity, personality, presence and expression belong; below the waist, weapons and poses never do.
- The context build becomes a seam of its own, `storycontext.js`: `storyContext(name)` gathers - the card, the subject's lore found by name, the activated lore, the whole story - and `buildContextRequest` dresses that context with ANY agent's task and system prompt. The portrait maker is its first customer; Storybook and the profile sheet are the next. The full contract is documented in Technical.md.
- The picture keeps its compile-time guard: `portraitPhrasing` drops below-the-waist, held-object and pose clauses (comma, semicolon and sentence pieces alike) from the IMAGE prompt only - a hand-edited look that carries them still draws within the bust crop and the silhouette the key needs. A runaway answer now cuts at a sentence end, never mid-thought at a comma.
- The tuning-step archives are gone: the PRIOR chains (the task's four generations, the negative's one, the wardrobe's two) and the migrations that consulted them are deleted - there was never another install to migrate. A stored task, negative or style is the user's own, used exactly as written.

## 2.16.0 - 2026-12-07

The portrait maker grows up: the crop becomes the task, the cutout learns the pockets the border fill could never reach, the wardrobe splits into two shelves, and a frame button dresses the posters on request.

### The crop is the task
- The appearance line is asked **identity first and collar to the waist** - face shape and a distinctive feature before hair, the outfit as its top and two or three style words - and never below the waist, never weapons, never poses. A full outfit is what dragged every figure past the poster's crop. `portraitPhrasing` keeps the promise at compile time too: a phrase the model wrote about skirts, boots or a sword at the hip is dropped from the image prompt (the saved look stays whole).
- The framing and the ground moved out of the style texts into one **code-owned frame clause**, appended LAST where models weigh hardest: upper body only, cropped at the waist, arms relaxed close to the body - the last words also shrink the arm gaps the cutout has to clean. The cutout frame demands the flat white ground; the scene frame leaves the ground to the style's own clause. The negative grew the crop's vocabulary (full body, legs, feet, wide shot, scenery...).

### The pocket pass
- `clearPockets` takes the enclosed backdrop the border fill can never reach - the gap between arm and torso, the sliver beside a hip. The key observation from real pictures: the ground keeps the key's HUE however its brightness runs (a shadowed pocket is still ground), while the figure's whites, creams and skin sit in other hue families and never qualify - so the pocket test is hue-keyed, and a pale garment keeps its cloth whatever the light does to it. Small and near the outside only (four pixels up), and the pass bows out on painted backdrops - the top edge tells flat from painted, since figures never reach the sky. White clothing behind the figure's outline stays - the white-kimono rule.
- The whole cutout now runs on **one canvas, encoded once** - the old decode-after-encode round trip was nudging flat areas off the exact key colour.
- The fill gained the **ink wall**: a pixel much darker than the key is a line, and the fill never crosses one however generous the tolerance runs.

### The wardrobe, two shelves
- Fifteen styles, each `{id, name, text, cutout, cutoutTolerance, scene}` - medium and palette ONLY, no framing or backdrop words. The cutout shelf carries eight keys (outlined styles at tolerance 30, storybook and the retro cel at 45); the scene shelf carries seven - gothic, noir, ukiyoe, the new dark fantasy, watercolor, the Chinese fairytale and Realistic - each with its own backdrop wording. Chinese fairytale, Realistic, Dark horror ink and Western comic join; painterly became **Anime**, the retro cel became **Retro 90s anime**, cyberpunk became **Neon cyberpunk**. The cutout switch lists a shelf, and moves a style the new shelf lacks to its head with a toast; hand-written styles never move. Superseded texts (both generations) follow their preset forward.

### The frame, and the instruments
- The **frame button** beside the theatre mask: the theme's accent ring and hairline around every poster, or none - `castFramed`, a saved global, never automatic and never per picture. The rings ride the box-shadow, so the poster's 3:5 box never changes.
- Hidden debug flags for the calibration period: `keepRawPortraits` files the unprocessed drawing beside its cutout (a tolerance cannot be tuned without the samples) and `portraitSize` flips the canvas the generator is asked for.

### The calibration matrix, and the bugs it hid
- Twenty-four real draws (two characters - a long kimono and a knight in armour - across four styles, four prompt variants each) settled the arguments. The old pipeline drew full-body figures every time; the new look alone pulled them to the hips; the frame clause LAST held a clean bust in every cell. But the matrix judged from thumbnails, and its "less tall canvas wins" verdict was wrong: 896x1152 is not the poster's 3:5, and the cover crop amputated hands and sleeves at the sides - real avatars came back fingerless. The size returned to the exact 3:5 (768x1280) and drawn files are prepared exactly like every other avatar in the extension (library and uploads alike) - conformity with the established sizes, no new display path, and the whole drawing lands on the poster hands and all.
- The white-garment cases the matrix flagged became a proper hunt: the flood walked into aprons and dresses through anti-aliased seams, and one round of fixes made it worse (a feather guard gone missing ate whole garments). The rebuilt key runs a TIGHT fill, treats near-key pixels on a visible step as SEAM - backdrop, never walkway - plugging every leak without leaving a white rim, keeps pastel light lines as walls, and never seeds from the bottom edge (a bust crop cuts through the figure). White garments on white grounds survive; the scars that remain are hairline.
- The white-on-white ceiling is real, so the cutout draws its ground on a CHROMA colour chosen AGAINST the look line - white cloth gets pale mint, green eyes get magenta, and every colour in the look keeps its ground off the table. White stands only when every ground is taken. The look-aware ground is the end of the garment problem: white on mint is a distance no flood can mistake.
- Watercolor, the Chinese fairytale and Realistic keep to the non-cutout list (loose washes bleed past the silhouette in connected strokes no key can reach, and realistic grounds are photographic gradients by nature - a lit studio backdrop, measured far outside any safe key); the other eight styles stay cutout-capable and prove themselves by drawing.
- Proven for the road: an in-browser AI matte (transformers.js + MODNet, one-time ~45MB model download) runs client-side and edges hair smoother than the key. Parked as the opt-in precision cutout - it needs no install and fits the AGPL repo.

- The old sexualized full-clothing look tripped the free source's safety filter outright (one matrix cell never drew, five attempts); the collar-to-waist task passed every cell - the framing fix is also a safety fix.

### Housekeeping
- `manifest.json` and the top-bar version both read 2.16.0; the synthetic suite stands at 462 tests.

## 2.15.0 - 2026-12-07

The cutout: drawn portraits key their flat backdrop away and the figure stands alone on the poster - a character cutout over the scene, not a pasted card.

- `keyOutBackdrop` (pure pixels): the backdrop floods transparent from the border through pixels near the dominant border cluster's colour - only what the border reaches, so white clothing behind the figure's outline is the figure's own and stays. The boundary feathers into partial alpha instead of a scissor line, and only the figure's own island survives: stray brush marks and shadow flecks the style dropped on the backdrop go with it, however dark they came.
- Calibrated against real drawings: the dominant border cluster keys the colour (a figure reaching the edge cannot tilt it), and the tolerance landed at 75 from side-by-side runs - 60 leaves grey patches, 96 adds nothing.
- Every wardrobe style now demands the strict flat white backdrop the key needs; superseded style texts follow forward. The **Cutout portraits** switch (Settings > Avatars, on by default) turns the whole thing off - the flat-card look comes back.

## 2.14.0 - 2026-12-06

Create portrait: the poster's brush button describes a character, draws their face and makes it the chat's portrait. Chat-temp characters get a face in seconds; the Library keeps its own hands.

- **One ask, one draw.** The Portrait agent (its own door on the Connections tab) answers ONE plain line - the character's appearance as prose, never of a drawing - and that line is both the saved look and the image prompt's heart. The ask happens only when no look is saved; the picture rides ST's own Image Generation and files to the tidy home `characters/Meziverse/Chat Characters/` (the sprites route - the only one that nests), attached as the CHAT's portrait (`chatMetadata.meziverse.cast`), never a library record. The busy label "Drawing..." is its own stop button.
- **The request wraps the context and asks last.** `<character_card>`, `<lore>` (the world info ST's OWN scan activates - a dry run of `getWorldInfoPrompt`) and `<chat>` (the whole story) arrive as reference material, and the task comes LAST with `{{subject}}` naming its subject - a thin character never borrows the card's face. The persona is a scan surface and never sent. The task is a tunable setting behind the debug gate, with a **Last request** viewer beside it.
- **The look** (`chatMetadata.meziverse.looks`) is the character's appearance prose kept per chat - the Storybook's seed. The look panel sees and mends it: redraw from it (no ask), save an edit and draw from the edit, or describe anew.
- **Settings, restaged.** Stage became **Stage Effects** (atmosphere only); the new **Avatars** section keeps the master switch, dialogue faces, speech bubbles, and the Prompts fold - style wardrobe dropdown, negative, and the appearance task.
- Fixed along the way: the empty poster's draw button read `engaged` before its time and died the render chain on every portrait-less face.

## 2.13.1 - 2026-12-06

A code-review pass over the background chain: the brush joins the queue like every other job, and the name matcher stops rubber-stamping careless folds.

### The repaint rides the queue
- `repaintBackground` no longer paints on its own: it queues a **repaint job** on the ordinary chain queue - so the master switches gate it (scene open, Backgrounds on), the image call carries the abort signal, one image is ever in flight (the auto chain can no longer overlap it), and the result lands only if the sequence still stands. The store is captured before the image call and verified after it: a chat that changed mid-draw (or a scene that closed and restored the baseline) never has another chat's picture written over its records - the bug of the batch. Repaint jobs merge only with repaints for the same turn; a pending resolve keeps its own intent and its stamp. The brush also leaves the pane with the Backgrounds master switch now, as the aperture always did.

### The matcher is strict at last
- `placeNamesLikelySame` used to fold two places that merely shared a generic word (`North Gate`/`South Gate`), ignored the number when only one name had one (`Corridor C-12`/`Corridor C`), and threw single letters away (`Deck A`/`Deck B`, `Room 4`/`Room 4B`). Now: **numbers decide whenever either side carries one**, single letters are identity, apostrophes are spelling (`Mike's Room` is `Mikes Room`), and the names must carry the **same** significant words - one name CONTAINING another is a different place (`Living room balcony` is never `Living room`, and `Kaffe-Station Cafe` is no longer assumed to be `Kaffe Station` - that class draws fresh until the curator says otherwise). Every careless fold was permanent; every rejected claim just draws a fresh picture.
### One variant's reading never writes another variant's picture
- `collapseTransports` read the **active** variant's text and then wrote that reading onto **every** swipe of the reply - the exact violation of the per-variant contract (`Technical.md`: every pass over the chat reads each variant's own text). A legacy chat whose two swipes rode in different vehicles had one interior stamped onto both. The pass now reads each variant's own text (`variantText`, the twin of the map's `activeSwipeText`) and writes only that variant; a variant whose text ends in a place is never stomped by a sibling's ride.

### The brush finds the parking lot
- The repaint's candidate chain stopped at the place pool: a ride turn whose interior lives only in `store.transports` (no stamp of its own - auto follow off, a fresh chat opened onto a ride, stamps lost to swipes) returned nothing and the brush stood aside with "No saved prompt for this place yet" while the lot held exactly that interior. The chain now falls through to `lookupTransport` with the chain's own ride classification, and the selection moved to the pure layer (`repaintRecordFor`) so the rule is finally testable.

### One ask loop for both hands
- The location watcher and the ride watcher each carried the same 25-line ride: build the question, call the agent, cancel checks, parse, judge, one forced re-ask, bookkeeping - the abort fix from earlier in this batch had literally been applied twice. Both hands now share `askWatcher` (request builder + claim resolver as their only differences); the `lastRequest` writes moved inside it. What genuinely differs stays in the callers: the post-loop policies (the location hand falls back to the sentence template on a failed call when tagged; the ride hand errors outright) and the dispatch.

### The watcher's cancellation reaches the LLM
- `chainAbort` used to die at the seam: neither watcher loop passed the signal on and `generateOn` had no way to carry it, so a chat change or a closed scene left the call running - tokens spent, and (one job at a time) the new chat's background jobs queued behind the dead call. Now the signal rides every door: a Connection Manager profile (its own documented `custom.signal`) and a custom endpoint **truly stop**, and SillyTavern's raw generation stops on builds that accept a per-call abort - this one doesn't yet, so the signal is forwarded for the day it does. Whatever the door, the seam's **abort race** frees the chain the moment the signal fires, and a cancelled call is the end of the road - never a forced re-ask.

### Junk answers die at the parser
- The JSON branch trusted the model's typing: `"prompt": {}` became `"[object Object]"`, an array became `"a,b"`, and a two-word refusal sailed to `/imagine` - the text path's 25-character floor never applied to it. One validator now polices every answer at the wire (`watcherPrompt`): prose, not a location chain, not a truncated-JSON tail, at least 25 characters. `place` gets the same typing guard (an object is not a place name - it could have named a record), and the plain-text `KNOWN` body is policed too: it is the brush's redraw description. Junk earns the forced re-ask and then the deterministic template. Documented trade-off: a short-but-genuine description costs one re-ask and falls to the template - the floor cannot tell it from a refusal.
### Quick wins from the review
- `locationKey` scrubs every reading through `cleanPlaceText` like every other place reader: the note example's bracket echo (`"[Metro City | Pier 9]"`) never gets its own key again. Existing stores heal themselves on load - the key pass already re-keys.
- `normalizeStore` makes the map key the identity: a hand-edited `record.id` follows it, so stamps and records can never desynchronise (the function's "never wedge the chain" promise, kept).
- The plain-text `KNOWN` capture stops at punctuation (`KNOWN bg_3, the same pier` resolves `bg_3`, not `bg_3,`) - a trailing comma no longer costs a forced re-ask.
- Landings are honest about work: `stampLanded` takes a `persist` flag and the no-op re-stamps (`unchanged`, `keep`) never rewrite the chat file unless the stamp actually landed fresh (`stampMessageBg` now reports real change) - fewer writes, fewer save races. The four fire-and-forget `syncShownBackground()` calls now catch their failures like the swap path always did. (The brush leaving with the Backgrounds master switch - also on this checklist - landed earlier in this batch.)
- `manifest.json` and the top-bar version both read 2.13.1; the synthetic suite stands at 423 tests. Landed on `main` from `Background_Module`.

## 2.13.0 - 2026-12-06

The pane head grows a second hand: the aperture takes over the full scene chain, and the brush becomes the quiet one - a fresh picture from the prompt the library already saved, no watcher asked.

### Two buttons, two jobs
- Where the brush rode alone, two buttons now ride: the **aperture** (a camera-aperture glyph, `mz-i-aperture`) wears the old brush's job - the **full chain** (`bg-generate`): the watcher re-reads the story and decides same/known/new, then draws. Behavior unchanged. Beside it the **brush** (the paintbrush glyph) is the new **image-API-only repaint** (`bg-repaint`): no watcher, no prompt ask.
- The repaint rebuilds the prompt from the **saved** one - the library record's bare description, stitched with the CURRENT style and negatives (`compileBgPrompt`) - and paints through ST's `/imagine` exactly like the chain. Records keep the description style-free, so a style change shapes every repaint from then on.
- The record is repainted **in place**: id, keys and stamps untouched, so the pointer never moves and every turn wearing the place - folded names included, ride interiors too - shows the fresh picture together. The shown turn is read from the pane at click time, never the chat's end.
- Both buttons share one busy state (one image at a time) and stand aside with the reason in their titles when Image Generation cannot draw; the brush also stands aside when the shown turn's place has **no saved prompt** yet - the aperture is the way to draw one. The settings sheet's "Draw one now" stays the full chain.
- `manifest.json` and the top-bar version both read 2.13.0; the synthetic suite stands at 420 tests. Landed on `main` from `Background_Module`.

## 2.12.9 - 2026-12-05

The background rules untangled: one place, one picture, and only the user's word folds two places into one.

### An edit names the place, and the place owns the picture
- A location edit - the narration ribbon's pencil, or the review's **Same as …** merge - is the user's word on where the reply happens. When the edited name is one the library knows **by string**, the reply simply takes that place's picture (`editPointerTake`): arithmetic, never judgement, and it works both ways - folding "Living room" into "Living room balcony" hands those turns `bg_2`, the other direction hands them `bg_1`. The survivor is the record owning the name you folded into; the fold's loser leaves the library the moment nothing wears it (`pruneStore`, every swipe variant counted).
- Any other name is a place of its own - **"Living room balcony" is never "Living room"** - and goes to the watcher, which judges same/known/new as always. The old rename path (`reconcileRecordPlace`) is gone: it folded substring-similar names behind the user's back (the balcony case) and stole keys from the surviving record.

### The brush repaints in place - folds included
- A manual re-draw now always replaces the record's image under the same pointer, even when the record is shared by several names: a fold means "these are one place", so one fresh picture serves every folded name. `retargetStamps` and its "folds die one brush at a time" split are retired - un-merging is a curation act in the review, never a brush side effect.

### The watcher sees the whole library
- `<knownBackgrounds>` and `<parkingLot>` list **every** picture the chat has - the 12-entry cap is gone (only the no-tag place trail still asks for a few). A judge that cannot see a picture cannot name it, so old places were invisible and got re-drawn as "new".
### The strip's door and mask never leave
- When a scene's only occupant is your own character, the roster empties (`splitPresent` withholds the persona) and used to take the whole strip row with it - **including the library door and the theatre mask**. The mask's own contract says they stay as long as the Avatars master switch is on, and now they do: an empty roster hides the posters and nothing else, exactly like the mask's press. The master switch off still hides the whole row, and the scroll arrows re-lay with the emptier track instead of lingering.
- `manifest.json` and the top-bar version both read 2.12.9; the synthetic suite stands at 419 tests. Landed on `main` from `Background_Module`.

## 2.12.7 - 2026-12-04

Two tidy things in one: the Music DJ's words join their watcher siblings in `prompts.js` (and the DJ prompt joins the dev-only block), and a storm behind glass finally runs water down the pane.

### The Music DJ's words move to `prompts.js`
- `DEFAULT_DJ_PROMPT`, the two `PICK_MODES`, the answer contract and the `djSystemPrompt` stitcher now live in `prompts.js` beside the watcher's cores - the one home for "the words we send to models" is complete. Byte-identical (fidelity-checked before the move); `musicdj.js` keeps the question's assembly, the answer parse and its call. The `PROMPT_DEFAULT_REFRESH` sentence that lingered in `Technical.md` is gone with this pass - that migration has not existed since 2.12.3.
- The settings sheet's **Key & prompt** fold now follows the Backgrounds' Prompts fold exactly: behind the `DEV_EXTRAS` build flag the **DJ prompt** and **Last request** sit in one `mz-adv-debug` block, and a release renders the API key alone.

### Rivulets on the storm glass
- Indoors during a **storm**, the window now runs real water: **ten teardrop drops** - glint top-left, bright bottom refraction rim, dark top shade and a dark contact shadow - sliding down the glass over 12-22 seconds each, each dragging a **hairline wet trail that grows behind it** (4px to 150px, fading as it goes). That head-plus-growing-trail shape is what makes water read as water on glass instead of slow rain. The trail wears the family ink (`--mz-wx-ink`) so the hour's light still rides the water; the glint and rim stay white, like real highlights.
- A storm's glass is **denser than rain's**: all 180 condensation beads show there with a handful of big stuck drops among them, while rain keeps the lighter 90-bead set exactly as it was. The storm's pane flash still fires through the running water. The reference design's per-drop backdrop lens was deliberately not ported - it cannot see the picture through the pane's opacity layer - the bead shading carries the look instead.
- `manifest.json` and the top-bar version both read 2.12.7; the synthetic suite stands at 416 tests (the move is pure structure, the drops pure scenery). Landed on `main` from `Background_Module`.

## 2.12.6 - 2026-12-04

The avatar strip learns two manners of its own - a mask to hide it and arrows to walk it - and the top bar gives its library pill up to the strip.

### The theatre mask - Hide/Show Avatar Strip
- A new button on the strip, left of the Character Library door at its bottom-right. Its press hides the avatars and every button riding them - camera, library, trash, "Add portrait", the two-Mikes dropdown (shut if it was open) and the thought bubble - and a second press puts them all back, where they were scrolled. Only the faces leave: nothing underneath is switched off (matching, portraits and the narration bubbles keep working), and the door and the mask stay put as long as the Avatars master switch is on. The choice is saved (`castVisible`) - hidden once, hidden across reloads and every chat.

### The strip's walk - arrows at both ends
- When the row runs past the screen (eight-ish posters at a normal window), two arrows flank the strip. Each press walks one poster + gap - smooth, unless reduced motion - and the arrow at the end you have reached dims out and disables. The arrows appear only while the row actually overflows, whatever the count or the window, and they hide with the avatars behind the mask.

### The top bar bows
- The quick-toggles row is **Backgrounds / Music / Map**: the Character Library pill is gone - the strip's door is the way in. And the door keeps the pill's manners: repeated presses toggle the window open and shut.

### Housekeeping
- `manifest.json` and the top-bar version both read 2.12.6; the synthetic suite stands at 417 tests. Built on `Avatar_Module`, merged to `main`.

## 2.12.5 - 2026-12-04

The effects wear the story's light at last. The daypart tone - five band colours that had sat defined-but-unused since the v2 prototype - is wired into the outdoor family, and the one var nobody ever read is gone.

### The tone is live
- `--mz-wx-tone` now feeds every effect that belongs to the open air: rain streaks (both depths) and their glow, splash marks, snow glints, fog banks, the wind's streaks and motes, and the overcast cloud-shadows (the tone crushed toward black, its lit fringe a half-white ink, `--mz-wx-ink`). Day barely changes; golden hour warms the rain; dusk violet and midnight blue arrive with the clock - and because the channels are registered `@property` numbers, the bands **slide** the colour across the hour instead of snapping it. Verified in a real browser: the recipes resolve and the cross-fade interpolates.
- The lights layer deliberately never borrows the tone - candlelight, hearth, lamp, sun and stars ADD their own light - so its four dead band copies went with `--mz-wx-lift`, which never had a consumer either.
- A stale v2-era block that hid rain drops by `nth-child` on intensity changes (defeating the 2.12.4 swell) was found and removed: every drop stays on stage, only opacity tiers move.

### Housekeeping
- `manifest.json` and the top-bar version both read 2.12.5; the synthetic suite stands at 416 tests (CSS-only change). Landed on `main` from `Background_Module`.

## 2.12.4 - 2026-12-03

The weather falls in depth now, the wind leans it, and two glitches die. No new tags, no new settings: everything rides the free-text weather and the place names we already read.

### Depth, swell and wind
- Rain and snow fall in **two depths**: a thin slow far pass behind a thick fast near one. Intensity swells each pass through opacity tiers - every drop is always on stage, so `light` -> `med` -> `heavy` (or a storm arriving) reads as a rise, never a pop of appearing particles. Storm and blizzard still run full, and nothing slows the downpour.
- The free text's **wind words** lean the fall (`windLean` in `scene.js`): strength words (gust, gale, breezy...) set the lean, direction words its sign ("from the west" pushes the fall rightward, "toward the east" likewise, "westerly" speaks of the source and "westward" of the drift). A named direction counts as wind even with no strength word; a north/south wind keeps the fall vertical; no wind words at all means the curtain keeps its old slant - and a blizzard leans regardless. The lean rides `--mz-wx-lean` and adds to the curtain's own 11deg.

### Two fixes in the same glass
- **The golden-hour horizon glow never rendered.** Its colour base lived on a `.mz-wx-sky` class no element ever wore, so at golden hour the `var(--mz-sky-rgb)` had no value and the glow fell flat. The colour now lives on the glow itself, and - like the window shaft's light colour - rides registered `@property` number channels, so the clock's bands slide the hue across the hour instead of snapping it. Reduced motion freezes the slide.
- **A buried room has no glass.** A cave, dungeon, catacomb, tunnel, mine and friends (`isBuriedPlace`, read from the place name's tokens) never shows rain running on a window pane.
- `manifest.json` and the top-bar version both read 2.12.4; the synthetic suite stands at 416 tests. Landed on `main` from `Background_Module`.

## 2.12.3 - 2026-12-03

The prompt words move into their own file, and the old prompt generations are buried. Structure only: nothing a user sees changes.

### `src/prompts.js`
- Every word the background watcher is asked now lives in `prompts.js`: the three cores (Scene-tag, Plain-prose, Transport-interior), the answer contracts appended around them (format, id rule, force), `WATCHER_SCHEMA`, the style presets, and the pure stitchers that assemble a system prompt or the final image prompt (`watcherSystemPrompt`, `watcherTransportSystemPrompt`, `compileBgPrompt`). `backgrounds.js` keeps the store and the assembly of the question from it; `bgchain.js` still does the asking. The Music DJ's prompts move in later. The texts are byte-identical to what shipped.
- The imports follow: `settings.js` reads its defaults from `prompts.js`, `overlay.js` its style presets, `bgchain.js` its prompt stitcher.

### The old defaults are gone
- The superseded prompt generations - the watcher's `LEGACY_*`, `PRIOR_*` and `PRE_PROSE_*` cores (three generations of two hands plus the transport twins) and the DJ's `LEGACY_DEFAULT_DJ_PROMPT` / `PRIOR_DEFAULT_DJ_PROMPT` - are deleted, along with the `PROMPT_DEFAULT_REFRESH` migration table in `settings.js` that was their only reason to exist. The extension has no users in the wild, so no saved copy needs to follow a default forward; hand-edited cores are the user's own and still never touched.
- `manifest.json` and the top-bar version both read 2.12.3; the synthetic suite stands at 414 tests (one migration test retired with the migration). Landed on `main` from `Background_Module`.

## 2.12.2 - 2026-12-02

The settings sheet folds up, and the developer's knobs move behind the build flag.

### Settings as an accordion
- Every section in Settings - Look, Reading pane, Interface, Stage, Backgrounds, Music, Map, the two Connections cards, Meziverse mode, Tracker, Cues - is folded shut until its title line is clicked, and only one section stands open at a time: opening one folds the rest. Closing and reopening the sheet starts every section folded again.
- The master switches (Backgrounds, Music, Map, Meziverse mode) stay on the title line beside the new fold toggle and keep working - clicking a switch never folds its section. The quiet inner folds (Prompts, Key & prompt) are unchanged.

### The developer's prompts behind `DEV_EXTRAS`
- The three watcher prompts (Scene-tag, Transport-interior, Plain-prose) and the Backgrounds **Last request** view now live in a debug block that only a dev build renders (`DEV_EXTRAS`): a release shows the Prompts fold with Style and Negative alone. The music side joins the block later.
- `manifest.json` and the top-bar version both read 2.12.2; the synthetic suite stands at 415 tests. Landed on `main` from `Background_Module`.

## 2.12.1 - 2026-12-02

The background style grows a wardrobe: one dropdown, ten named styles, one string still yours to edit.

### Style presets
- The Style field in **Prompts** gains a dropdown: **Default** (the current style, "Anime visual novel background art, soft cinematic lighting") plus nine authored looks - **Linework**, **Watercolor slice-of-life**, **Painterly anime**, **Noir ink wash**, **Retro 90s anime cel**, **Gothic oil**, **Neon cyberpunk**, **Storybook gouache** and **Ukiyo-e woodblock**. Each preset is a prefix that opens the prompt ("Empty visual novel background, no people. … Scene:") and the watcher's description follows it.
- Picking a style fills the editable field; edit the text and the dropdown reads **Custom**. The field stays the one stored setting - the dropdown just lenses it - so nothing to migrate and hand-tuned strings survive.
- A style rides in at draw time, so a switch shapes new draws only; backgrounds already painted stay as they are. The default style still joins on a comma; the `Scene:` prefixes follow with a space.
- `manifest.json` and the top-bar version both read 2.12.1; the synthetic suite stands at 415 tests. Landed on `main` from `Background_Module`.

## 2.12.0 - 2026-11-30

The weather grows up: light that adds light, clear skies that do something, real heat and cold on the tag, a sun and moon that follow the clock - and condensation on the window glass. Built on the designer's weather-v2 package, then tested live against real chats and tuned.

### Light that adds light
- A second layer, `.mz-lights`, sits beside the weather layer with `mix-blend-mode: screen`: candlelight, the hearth, lamp glow, window shafts and the sky bodies now ADD light instead of laying a faint tint over the picture. The system's rule stands: nothing dims or tints the picture - every effect only moves or adds light.
- Rain grows 60 -> 100 drops with splashes where it lands, the storm flash lights the whole frame, snow gains a cold outline, fog banks thicken. The new **Weather strength** knob (Subtle / Normal / Dramatic) scales every effect's alpha - the picture is never touched.

### Clear skies play
- `Clear` outdoors is no longer silent: twinkling stars at night and dusk, a horizon glow at dawn, golden hour and dusk. The scene's hour bands the day (`dawn / day / golden / dusk / night`), tints the effects, and picks what the sky shows.

### Heat and cold
- Four new `weatherTag` values - **Hot / Scorching / Freezing / Frigid** - are climate, not sky, so they compose with the free text (`Freezing, light snow` falls snow on a cold day). The climate reads the tag first, then a number in the weather (`41°C`, `-12 C`, `105°F`), then words - and a stated mild temperature outranks stray words, so old chats keep working.
- Heat wears shimmer bands, rising motes and a warm wash; frost creeps in from the edges with six-armed crystals, visible breath and diamond dust. Behind **Heat haze and frost glass** (on by default), heat distorts the background with a true SVG displacement filter - the cast stays crisp - and frost rims the frame with frosted glass. Indoors both step down: the haze drops one step, the frost halves.

### Sun and moon
- A sun and moon walk the clock's arc across the top third of the frame, behind the **Sun and moon** switch. The moon carries the real lunar face (inlined texture; credited in the README) and a real terminator - crescent and gibbous curve like phases actually do, waxing lit right, waning left, the phase read from the scene's date (an unparsable fantasy date shows full).
- The sun is warm now: gold at noon, orange at the horizon, a soft limb that melts into the sky over a long falloff, and a gold bloom in a normal layer under the screen one - because screen can only add light, the colour has to come from beneath. Overcast hides either body behind a soft smudge; rain, storm, snow, fog and wind show none.

### Weather through the window
- Indoors, the weather outside is still the weather: static condensation beads on the glass (tiny micro-droplets, no animation) over a faint condensation haze, and a storm flashes through the pane. The old running drops are gone - they read as snow, not water.
- Rooms follow the hour: day pours through the window, evening burns lamp and candle, night burns low. The place's seed still decides the room's mood, stable within an hour band; a cold room keeps a hearth in reach and a rainy window takes the plain light shaft out of the pool.

### Notes
- `manifest.json` and the top-bar version both read 2.12.0; the synthetic suite stands at 414 tests. New coverage: climate parsing, sky mapping, daypart, window weather, room pools, sky-body arcs, moon phases and shapes, and the four new header glyphs (hot / scorching / freezing / frigid).
- Three settings join Features > Stage: **Weather strength**, **Heat haze and frost glass**, **Sun and moon**. Moon texture © Solar System Scope, CC BY 4.0 - credited in the README.

## 2.11.8 - 2026-11-30

A merge is an edit again: **Same as …** now rewrites the scene's location in the chat itself instead of only quieting the flag. The flag rows slim down - the buttons speak for themselves.

### Same as means same as
- Pressing **Same as …** on a flag moves the scene onto the twin's full chain (`USA | Jammie's house | Kitchen`): the tag is rewritten through the same staged, ST-owned writes the pencil uses, for this scene and every scene at the same exact place. The flag is gone because the message now says it - the location, the map and the badge all follow, and it survives any reload. If the write cannot run or the batch is cancelled, the flag stays put: nothing is suppressed on trust.
- **Different place** remains a pure verdict in `chatMetadata.meziverse.mapVerdicts` - separate places have nothing to write - and the saved `same` pairs older chats hold still settle their flags.
- The parents flag stops offering a **Same as …** that duplicated its fix: one button now names the path it writes (**Use Building › Office**), with **Different place** beside it.

### Lighter flag rows
- The label that merely repeated a chain already named on a button is gone ("Looks like: …", "Parents missing → …"); informative labels ("Name lives in more than one place", "May be a moving place", the spelling drift) stay. The dropped labels live on as hover tooltips.
- The pill's background is gone with them: the buttons are the pills now, on plain row space. Long chain labels ellipsize inside their button.

### Notes
- `manifest.json` and the top-bar version both read 2.11.8; the synthetic suite stands at 405 tests.

## 2.11.7 - 2026-11-29

Scene cleanup moves into the story: a Scene Review window lists every scene tag with its flags, and the curator's decisions live in the chat so they stick across reloads. Vehicles sit on their own shelf, apart from places.

### Scene Review
- A pill in the Meziverse header carries the count of scenes needing a look and opens the new window; `src/scenereview.js` owns the DOM, `src/scenedata.js` is its pure half, and `css/95-scenes.css` dresses it. Two views - story order and a by-place tree - with search, collapse/expand, a flagged-only filter, and per-row buttons that jump back to the message.
- Every row keeps two ordinals: `at` counts all complete `scene` tags (the number `editSceneAttrs` writes by), while `tagIndex` counts usable scenes (the number the map's observations speak in). The pencil edits one row's location level by level, optionally across every scene at that exact place, and the write goes through **ST's own editor** one message at a time - several edits in one message become one write. A rename edits every row under a folded place node. Tag recovery stops a malformed `scene` tag before a nested catalogue tag, `editSceneAttrs(..., { expect })` checks the attribute before and after, and `planEdits()` re-checks the displayed raw tag and every final attribute.
- Hard flags (duplicate, ambiguous name, mobile suspect, spelling drift, missing parents) wear pills; missing time and weather stay soft dashed chips and never raise the badge. A parents hint now fires only when the short chain is the true tail of a deeper one, so two houses' kitchens are no longer one another's missing parents.

### Verdicts that stick
- `chatMetadata.meziverse.mapVerdicts` holds `unique` node keys and `same` key pairs under stable folded atlas keys; the latest choice wins and SillyTavern writes the chat. A settled place is marked `resolved` in `buildAtlas`, its fold's flags are cleared, and `buildReview` drops the flag and the badge count for it - permanently, across reloads and rebuilds, without rewriting a word of the story.
- Flags carry real choices: **Same as …** (every known twin, plus the self-same case of a bare tag that healed onto one place) and **Different place**. Similarity, ambiguous names, mobile suspects and parents suggestions all offer them, so same-named kitchens and bedrooms can be declared one place or two by hand.

### Vehicles off the places shelf
- `En Route` detection is literal now: churn scoring and vehicle-word guessing are gone. A transport chain is a vehicle, not a land place - the route context names where the vehicle was, and its rooms belong to the vehicle alone. The guide's typo/parent checks and the place count skip it, and similarity never pairs a vehicle room with land or with another vehicle's room.
- The map's text index splits into **Places** and **Vehicles**, and Scene Review's by-place tree does the same on its own shelf. Vehicle rows keep their full path, their edits and their rename buttons; only the shelving changes.

### Notes
- `manifest.json` and the top-bar version both read 2.11.7; the synthetic suite stands at 404 tests. Landed on `main` from `Background_Module`.

## 2.11.6 - 2026-11-28

The music player takes up less room, and the header's music pill now drives the Music DJ.

### Compact player
- The card is 264 x 224 px (was 320 x 291): `70-music.css` takes the designer's measurements in place - 12px padding, 8px gaps, a 26px grip, 46px art, smaller title and artist tokens, a 32px play button, a 28px search field, and tighter pick-style, seek and transport rows. One `--mz-music-w` variable sizes the undocked card, the docked drop-down and the phone-width cap; the one-row mini card is unchanged at 296px.
- The mood chip is gone from the widget and `render()`; `state.mood` still reaches the DJ through the controller, so picks are unaffected.

### Header switch
- The top bar's music pill now flips `musicDj` instead of `musicAuto`: it shares `data-mz-action="music-dj"` with the settings switch, so both stay in step, and its label reads "Music DJ on/off". Story requests stay a settings-row switch only. The pill still hides when the player master is off.

### Notes
- `manifest.json` matches; the synthetic suite stands at 380 tests. Landed on `main` from `Music_Module`.

## 2.11.5 - 2026-11-28

Music picks now rest on the designer's supervisor prompts, and a named song has real backups when the first videos cannot play.

### Music supervisor
- The default DJ core is the final **music supervisor** brief: the story's own world and era decide the sound, and short queries beat over-specific stacks. Both pick styles were rewritten - Orchestra asks for a 3-6 word instrumental score with a genre and era drawn from the story, Songs asks for one real "Artist - Title" without official/audio/lyrics padding and never invents a song. Saved cores that still hold the prior default follow the new one; hand edits are never touched.
- The appended answer contract now asks for up to two distinct `alternates` as well as the play/volume/none intent, and `parseDjAnswer` trims, de-duplicates and caps them (two, 80 characters); a non-play clears them. `askDj` tidies the chosen query (quotes and Orchestra filler stripped, seven words) before it reaches the player. Neither watcher wire gained a `responseLength` cap or structured-output flag, and `Show last request` prints the verbatim request, including the appended alternates contract.

### Playback that keeps going
- Search asks for embeddable **and** syndicated videos, rides the browser's region (or an internal override - no new settings row), and retries a too-narrow Songs pass in the Music category. `videos.list?part=status,contentDetails` checks the whole fetched pool before a frame loads: private/unprocessed, age-restricted, region-blocked and Short videos are dropped, survivors are ranked (Topic and official audio up, live/cover/remix down unless the query names the same word, unlicensed long Orchestra uploads up only when `licensedContent === false`), and missing fields stay neutral.
- An empty answer spends the next alternate; a failed video spends the next candidate. One pick has six attempts across the primary query and its two alternates. Video-specific refusals (100/101/105/150) are remembered as blocked ids (200 newest), so cached results stop offering them; a transient failure (5) rebuilds the embed once. Error 153 stops after a second different video fails the same way with the exact localhost/https guidance. Every first play and failure logs one `[Meziverse music] attempt` line for tuning.

### Pick style in the player
- The player card carries a labelled **Pick style** row with Orchestra / Songs beside it - not a full-width pair of bare buttons. It shares the settings segment's saved value, syncs both ways, hides without an API key and steps aside in mini mode.

### Notes
- `manifest.json` matches; the synthetic suite stands at 380 tests. Landed on `main` from `Music_Module`.

## 2.11.4 - 2026-11-27

Background changes now crossfade smoothly instead of dipping through the frame's own colour.

### Real crossfade
- Two stacked `.mz-bgstage` slots hold one picture each. The incoming picture is decoded first, then its slot fades in over the still fully opaque outgoing slot (800ms), so the blend never darkens mid-swap and an undecoded image can never pop in. When the fade ends the old slot is cleared and the roles swap, so only one image is held.
- `--mz-st-bg` and `.is-bg-st` now live on the slot; the `.mz-bg` / `.mz-bgsoft` layers inside still read `background-image: var(--mz-st-bg)`, so memory mode's filter/scale rules apply to both stages during the fade.
- A swap arriving mid-fade queues only the latest, so a fast turn shuffle never lands a stale picture or pops mid-fade. First paint, chat switches and background-source changes paint the front slot directly with ST's current background (or ST's default) - no fade from nothing, and the new-chat fallback is unchanged.
- Reduced motion (setting or OS) sets `--mz-bg-xfade: 0ms`; JS reads the same token and swaps instantly. A fallback timer covers hidden tabs that skip `transitionend`.

### Notes
- `manifest.json` matches; the synthetic suite stands at 366 tests. Landed on `main` from `Background_Module`.

## 2.11.3 - 2026-11-27

Background changes now arrive on a short fade instead of appearing all at once.

### Scene fade
- `FORCE_SET_BACKGROUND` (generated changes and read-only turn shuffles alike) fades the scene wrapper out for 120ms, writes the new `--mz-st-bg` while the scene is hidden, then fades it in for 180ms. The swap timer starts from the wrapper's opacity `transitionstart`, so ST's blocking event emit can't skip the fade-out; a swap landing mid-fade starts its timer at once. The parent layers keep their `background-image: var(--mz-st-bg)`; only the wrapper's opacity moves, leaving memory mode's filter/opacity/transform behavior on the layers alone.
- Rapid swaps retire the pending paint and restart the fade from the current opacity, so shuffling through turns with different backgrounds never lands a stale image. Reduced motion (setting or OS) makes the swap instant.
- The authored-url guards, inline-only `#bg1` probe and "unusable stranger keeps the last good picture" rule are unchanged. No response-length or watcher plumbing changed.

### Notes
- `manifest.json` matches; the synthetic suite stands at 366 tests. Landed on `Background_Module`.

## 2.11.2 - 2026-11-27

The background watcher asks for prose and decides from ids, so a model that writes the right place in the wrong shape can no longer paint a location chain or fold two places onto one picture.

### Prose-first prompts and id-first claims
- The three background cores (`bgPromptOn`, `bgPromptOff`, `bgPromptTransport`) are rewritten as 2-4 sentence, 55-90 word establishing-shot briefs: one exact camera position, 4-5 concrete physical objects across the shot, the light source last, an empty place as subject, no vague quality words and no verbatim chains. Saved copies of older defaults follow the default forward (`PROMPT_DEFAULT_REFRESH`); hand-edited cores are never touched. The live ST settings were reset to these defaults (style shortened to `Anime visual novel background art, soft cinematic lighting`; the negative prompt was left as-is).
- `<currentBackground>` prints `id: bg_n` and its entry in `<knownBackgrounds>` is marked `(on screen)`. The JSON format and the id rule are appended to the system prompt **by code**: the model copies an id and `resolveWatcherClaim` decides `same` / `known` / `draw` from it, trusting the state word only for the old plain-text protocol. A stale id or unsupported claim is checked by name first (`findRecordByName`, with spelling drift and the place/transport pools kept apart), then earns one forced re-ask with `WATCHER_FORCE` / `WATCHER_TRANSPORT_FORCE`.
- `parseWatcherReply` refuses bare chains, truncated JSON that starts with `{`, short refusals and chain-shaped JSON prompts, while still reading the JSON object, `SAME`, `KNOWN <id>`, `NEW` and bare descriptions. `looksLikeChain` is the last gate before anything reaches the image model.
- Both hands get at most one forced re-ask per chain. If the second answer still carries no usable description, the last resort is a sentence (`fallbackLocationPrompt` / `fallbackTransportPrompt`) - spot first, its plain-world after it, weather and a day-part for the light - never the reversed location chain. Every fallback logs `[Meziverse] bg template fallback` with the state, reason and raw reply.
- No `responseLength` was added to the watcher calls; `generateOn` / `connections.js` response-length plumbing is unchanged.

### Notes
- `manifest.json` matches; the synthetic suite stands at 366 tests. The code landed on `Background_Module` as `d2ca5ae`; this section closes out its docs/version.

## 2.11.1 - 2026-11-21

The designer's polish round: the immersive band splits into its two layouts, and the poster grows a second door - the one that joins a story's new name to a character already saved.

### Immersive A and B
- **Dialogue faces** wears four wardrobes now - Off · Simple · **Immersive A** · **Immersive B** - switchable live from Settings → Features. A hugs its words: the box is as wide as its line, clamped 430-880px, flush to the speaker's side. B is one centred measure - 820px, every box alike, only the avatar swapping sides. Everything else about the band stands unchanged (the wash box, the hairlines, the sprite in front at 96/18, story-size words), and phones stay full-width at 600px. A stored `immersive` migrates to Immersive A - on the read and on the store.

### Use an existing character - the alias door
- The poster's library menu grows **"Use an existing character…"** beside "Add as new character…". It opens the library on a trip: a banner names the name ("Give "Silas" to a character - open their page and press Add."), and opening any character's page lands on their **Aliases tab with the name already in the input** and one button to land it. So the story's new Silas answers to the Valentin already saved - same sprites, same face, no new character to draw. The trip ends when the name lands, when the banner's × is pressed, or when the window closes.
- A brand-new name gets the same menu now instead of the silent one-click save - its two saves deserve a choice - and "Add as new character…" still promotes the chat's portrait into the sheet.
- **An alias redraws the cast strip the moment it lands** (and the moment one is removed): posters wearing the name flip to the character's face with no other trigger.

### Small polish
- The Character Library icon is two busts wherever it shows - the old books read as the map icon at small sizes.

### Notes
- `manifest.json` matches; the synthetic suite stands at 361 tests. Merged to `main` as v2.11.1.

## 2.11.0 - 2026-11-20

The avatar module: the characters get a library of their own — who a name is, what they look like — and then the sprites come downstairs, into the narration itself.

### Part 1 · The Character Library opens
- A new window — the top-bar library pill, or a poster's own door — with shelves reading **In the scene → Seen · not saved → Library**, a coverage card per face (CORE n/8 — what the stage falls back on — said inline), and a character page: the stage on one side, the expression board on the other, behind two tabs — **Expressions | Aliases**. Drag it by its header, pull the corner to resize, press outside to close — and it remembers where you left it.
- Saving is always explicit: a name seen in the story never saves itself. Drop a picture on a slot, use a poster's **Add to library**, or type a name and a photo into the new-character sheet — one step either way.

### One name, one character
- A record's name is its ID — the full name that keeps two Mikes two records — while scene tags keep saying the one-word name ("Mike", never "Mike Chan"). **Aliases** are "other names the AI might use for this character (a revealed full name "Sarah Greenfield" for "Sarah", a nickname, or a title)" — pills on the Aliases tab; names print as written while faces resolve to the character.
- Ambiguity is a door, never a guess: when two records answer to one name the poster asks which — the current pick checked, with **Don't use the library**, **Add as new character…** and **Open page** beside it — and remembers the answer for this chat. Names resolving to one character share one poster on the strip.

### Engaged faces win
- A character the library owns wears library images everywhere; the chat-file avatar is theirs again the second you disengage (the current face is copied over), and re-engaging promotes the poster's picture back to the default and fills the `neutral` slot. An engaged portrait cannot be replaced from the poster — the camera hides until you disengage.

### The wardrobe work
- **Rename** carries the sprites to the new name — a clean break, aliases are separate — and a taken name stops with a shortcut to rename the existing one first. **Duplicate** copies the sprites and shares the portrait. **Delete** keeps its two-step nerve and asks "Delete sprites too?".
- Hover any expression for **Replace / Delete** (touch keeps them visible; delete needs arming); the buttons lost their bold, and shelves, stage and board all read the one house style.

### One image, one sprite
- The picture promoted into the library fills the `neutral` expression slot too — the easy way to save a character with a single image — and never clobbers a real expression set's neutral. The default-image preview fills its plate like the posters and cards now (a landscape source no longer floats small), while a looked-at sprite still shows whole.

### Part 2 · Expressions in the narration
- **Dialogue faces** — three wardrobes for a spoken line, behind one switch: **Off** (today's quiet bubble, no face), **Simple** (a round face in the bubble's gutter — the default) and **Immersive** (a full dialogue band per line, speakers alternating sides, the sprite standing in front of the band). The **Avatars** switch stays the master: off turns every face off, and the library's top-bar button is never gated. A speaker with no picture at all keeps the furniture — the monogram circle, or a text-only band with a thin accent edge.
- **The face follows the expression.** Every line's `expression` picks its sprite through one pure chain — the exact label, its nearest core family (a static table: annoyance→anger, embarrassment→nervousness→fear, caring→love→joy…), the `neutral` slot, then the default image. No calls, no waiting: sprite folders are prefetched and cached. A character outside the library wears their chat-file face for every expression.
- **Tone and expression, finally separate.** `tone` stays free text delivery ("low, certain") and `expression` carries the 28-label sprite vocabulary. Old tags keep their meaning: a `mood` that is a label reads as the expression, anything else stays a tone. And attribute order no longer decides any field.
- **"Frame the face"** — a draggable square over the default image with live previews (speech bubble, small, expression board) and the same frame on the character's sprites. One frame per character covers the portrait and every sprite; "Find automatically" guesses it from the art's own transparency. No face-detection library — they are weak on illustrated art.
- **Light sprites, intact art.** A sprite upload shrinks to 1024px and re-encodes WebP with its transparency — a set runs to dozens of files — while art already small and WebP stays byte-for-byte as it was made.
- **Posters wear the line.** Each poster shows that character's latest line's expression in the reply (neutral when they have not spoken), updating as each speech tag completes. Cut-out sprite art stands free on the strip; a photo keeps the cover crop.


### The polish round - the faces settle in
- The simple-mode circle grew to 50px, measured against the type itself: it starts at the name label and ends exactly where a one-line dialogue ends, so the face and the first line of words stand on the same floor.
- The immersive band became the old murder-mystery dialogue box (the designer's review, tuned with the owner): a wash box with hairlines top and bottom and the accent strongest at the speaker's side, the sprite standing in front of it - a compact 96px square (88px under 600px), stuck flush to the box's side, its head rising 18px above the box at minimum dialogue and the box growing around it as the words grow. The window's far edge eases into the wash over 14px, so a cropped figure reads as tied in, never sliced. Fonts stay story-size in all three modes.
- "Frame the face" previews tell the truth now: the Expression board shows exactly the square that was dragged (head and chest filling the window, no empty sky), the sprite chips share the one crop rule with the story, and dragging the square no longer skews the previews (the image's aspect survives every repaint).
### Notes
- `manifest.json` matches; the synthetic suite stands at 352 tests. Merged to `main` as v2.11.0.

## 2.10.0 - 2026-11-18

The map becomes a place: the story's land painted under the chart - and one grammar that tells a land place from a car on the road.

### The terrain land
- The **Terrain** look paints the story's land under the same chart: hills and forests, water with its caustics, town lights where the places are, the roads the journeys walk - all computed in one shader from the designer's own mockup (the town field, the road field and the fog's pin loop verbatim), all fed by the story's places, pictures and weather. **Zero LLM calls**: the terrain is aesthetic only, and any failure - no WebGL, a lost context, an unreadable record - falls back to the plain Flat chart and stays there.
- The record is chat-scoped plain JSON (`chatMetadata.meziverse.terrain`): region colours sampled from the drawn backgrounds, land ratios read from the region's texts, one climate hint from the weather seen - hand-editable, and anything hand-written is validated before it is believed. **The land keeps its own colours**: the theme no longer washes the terrain, the outlines, rings and lines are tints of the land's own palette, and the theme accent is reserved for state (now, selection, flags, chips). The water keeps its teal in any climate.
- Fog that thins around the map's own pins, drift over land and water (**Drifting fog and water**, on by default), a sky that follows the story's hours and seen weather, and sharpness where it counts: full resolution at rest, soft only while the hand moves, the pixel budget a slider (4Mpx at High) with a session-only step-down on slow GPUs. Terrain / Flat ride the map's chips, and **Flat is Flat** - no paths, no veil, the Fog button disabled.

### The map's grammar: land and road
- One response draws its **last** scene tag in full; the tags before it are passed through - and that one grammar speaks two languages. **Land speaks in nodes**: a picture pin where a response stopped, a small empty node for a new passed-through place, a path straight through one already on the map. A land node draws only where a scene tag stood - so a place the story only ever drove through has no node until someone gets off the car.
- **The road speaks in vehicle marks**: a bigger car (dotted ring when past, the live one keeping its ping) where a scene was narrated as the response's last tag, small spots where the car merely passed - each carrying the **place's** name in the blob it crossed, labels staggered so they never collide. The map names no vehicles and counts no scenes; clicking a mark opens the vehicle and its turns in the rail. The unlabeled "map icon" nodes at crossings are gone - the marks stand exactly on the trail.
- **Vehicles are entities with interiors**: an icon (no photo face, no name label) wearing a count of the places aboard - the badge a door straight into the vehicle's inner map, the icon opening the card. One walk everywhere - the trail, the shader's roads and the journey legs read the same settled points - and one line matrix in both looks: land journeys continuous, rides dotted (in Terrain the lit path carries the walk; in Flat the line itself).
- Round after round of feel work landed with it: marks that select the ship and its turns, hub labels and doubled lines gone, the click-through disc fix, land journeys as the lit path, "Ink" renamed **Terrain**, and the whole mark/pin/label voice unified - one place, one voice.

### Sturdier under long stories
- The layout **never loses a place**: a pack that cannot fit a huge world now stands the leftover beyond the cluster's edge instead of silently dropping it - the bug that froze whole charts at `translate(NaN NaN)` on maps with very large territories (100+ message stories). The view is guarded finite all the way down, so a bad value can never take the map down again.

### Notes
- `manifest.json` matches; the synthetic suite stands at 318 tests.

## 2.9.7 - 2026-11-15

The settings sheet learns to breathe - and the top bar keeps three quiet toggles within reach.

### Cards, not folds
- Every group is now a title line (icon, name - and for Backgrounds, Music and Map the master switch) above one always-open card of rows. No more column of closed headers to open one by one: the whole sheet reads at a glance.
- The old folds merge where they belonged together. Avatars, Speech bubbles, Weather and Indoor become one **Stage** card; Theme and Background become **Look**; Transparency, Blur, Text size, Font, Prose colors, Scene header and **Reset pane height** (gone from the footer) become **Reading pane**; Scale and Reduced motion become **Interface**. With the footer gone, the scroll area gains its height.
- The master switches ride their title lines: switching Backgrounds, Music or Map off steps the whole card aside - title line stays, controls never disabled. The Meziverse mode master keeps its one-line card.

### Label, control, and one quiet dot
- Rows are one rhythm: 46px, label left, control right, hairline between. The helper sentences are gone - where a row needs a hint it wears a small **i** dot carrying one short sentence, shown on hover, on tap and on keyboard focus (the tap path is real, not hover-only CSS).
- Prompts, the YouTube key and the "Last request" dumps step behind one quiet fold per card - **Prompts** and **Key & prompt** - closed by default, each standing alone so two sets can be compared. The Transport-interior prompt stays beside its siblings. Actions ("Draw one now", "Open map") sit in a foot strip; the Connections foot carries the test answer beside [Send test call].
- The eight tracker entries are a 2-column tile grid. Each connection agent is one card: a full-width source segmented control (Current API / Profile / Custom), only the fields that source needs, and its own foot.
- Tabs wear icons (gear, sparkle, plug, layers); the "Meziverse mode" tab reads **Mode**. Copy is trimmed throughout: labels alone, options shortened (Quiet / Rule / Date / Simple), stepper values wear their units ("1 reply", "3 replies").

### Quick toggles in the top bar
- The single "Auto BG" pill grows into a trio of quiet icon pills beside the wordmark: **Backgrounds** (the old pill, renamed), **Music** (the same switch as Story requests) and **Map** (the feature's master), each wearing its settings card's icon and its name in a tooltip. They are the settings' own switches - toggling one lights the other place up at once - so gameplay can flip them without opening the sheet. The Backgrounds and Music pills step aside when their feature's master is off; the Map pill never does, since it is that master.
- Below 560px the trio steps away and settings hold the same switches - which also ends the old pill's habit of crowding the chat title on phones.

### Notes
- `manifest.json` matches; the synthetic suite stands at 287 tests.

## 2.9.6 - 2026-11-14

The parking lot opens — and the map learns to travel.

### Rides are decided by code, never by the LLM
- A chain carrying **En Route** at any level is a ride; the level after it names the vehicle, and the levels after THAT are **spaces aboard it** ("... | En Route | CV-7742 Shuttle | Bunk Room") — a cockpit is not a cabin. One interior per vehicle-and-space lives in the parking lot, whatever the travel chain spelled: found = shown with **no call at all**; missed = one watcher call whose only menu is **PARKING LOT (TRANSPORT INTERIORS)** and whose fixed, code-appended rule demands that interior ("it must never change wherever the vehicle travels"). A bare parked chain stays a normal location (the docking bay draws its own scene); a parked chain naming a space aboard shares the moving room's picture — same room, same picture. "same" is never trusted on a ride; "known" parks the spelling variant onto the interior it matched; the brush repaints the interior **in place**, so every ride wearing it repaints together.
- **Legacy chats fold at load**: the per-chain interiors of old chats become one per vehicle-and-space (the newest wins, stale ones leave the library, stamps follow, every ride reply wears its exact interior) and ride chain keys leave the location library for good. The **branch button prunes the library** to the branched chat's own references — every swipe variant counted — while image files stay in SillyTavern's shared gallery.

### The watcher grows a third mouth
- Settings › Backgrounds now holds **Watcher prompt · Transport interior** — editable, with Restore default — beside Scene tags and Plain prose. The interior rule and the answer format are appended by code and cannot be edited away, and a saved core still holding the old default follows the new one automatically.

### The map: the ship as a traveler
- **The board rule.** A named space after the vehicle is *aboard* it: journeys, "now" and transit all resolve to the vehicle — never the room, which stays a place of its own for cards, turns and pictures. This is also what un-glitched the travel lines — rooms aboard a moving ship used to read as ordinary places, and every journey touching them died on arrival.
- **The trail follows the story.** A reply's own scene tags are its movement: the journey segments through **every level the ship crossed** ("Landing Pad → Mara's Rest → Corporate Space → Kessel Drift → Docking Bay 7"), each segment a journey in the cards with its turn, and the icon follows the trip to its arrival — the ship parks at the berth its last leg closed on. Route context above En Route is placed as soft evidence (visited, never a stop — the "passed through" dots), so the blobs appear as the ship crosses them and merge with the places it later stops at.
- **The trail's stops carry the turns.** Where responses caught the ship under way, a small vehicle icon — about half the live one — marks the spot ("Corporate Space · 2×"), and clicking it opens that place's card with those turns. One full-size icon shows where the vehicle is now: its picture, a room count and **Look inside** when it has rooms aboard; a plain glyph disc when it has not. The mid-leg glyphs are gone — journeys are dotted lines.
- **The deck.** Click-pair a ship on the map (or the card's Look inside) to see only its rooms, each its own painted picture; the bar, Esc, or zooming out past the fit returns to the world. Shuffling vehicles below decks swaps the deck; picking a place on the ground steps back out.

### The map listens again
- Pointer capture was swallowing every chart click's hit-test — pins, stop icons and ships all looked unclickable. Clicks now reach the right rail everywhere, the card's Seen listing the turns and the chain reading the place's own. The card column is **reserved**, so the chart never slides when a card opens — which is also what killed double-clicks — and any stage resize keeps the view's center. Zoom reaches 6, long labels fold over two rows, and the packing breathes (wider gaps and pads) now that passed places want their space.

### Notes
- `manifest.json` matches; the synthetic suite stands at 287 tests.

## 2.9.5 - 2026-11-13

The pictures stop sharing beds - and the library learns to speak plainly.

### One place, one picture - and never two places, one picture
- A watcher answer of "same" or "known" claims two names are one spot. That claim is now **verified before anything folds**: names must look like variants of one place (numbers decide - "Corridor C-12" is never "Corridor C-9"; "Landing Pad" shares nothing with "Kaffe Station"; "Pier 9", "Pier No9" and "the ninth pier" are one pier). A careless answer used to merge two rooms onto one record forever, and the next brush then repainted both - "the last picture overwrites all previous". A rejected claim draws the new place its own picture instead.
- The **brush repaints the response it was clicked on** - the shown reply, read from the pane at click time, never the chat's end behind the reader's back - and the place's picture is replaced everywhere that place recurs. A record still shared by several places (old fold) is never overwritten: the fresh picture takes the brushed key and that place's replies follow it, so old chats heal one brush at a time.
- Shuffle-back keeps every reply's own picture: verified live, turn by turn.

### Location edits keep the books
- Editing a scene tag's location (the ribbon's level rows) now **renames and re-keys the record that reply points at**, picture kept - the tag and the library never drift apart. Adding or deleting a chain level is the same place; naming a genuinely different place falls through to the ordinary re-resolution (the cached picture of the new place, or a fresh draw). Works for chains of any length - 4, 5, 6 parts, the leaf is always the place.

### The watcher's question, tidied
- Every block of the request wears its own tags (`<currentBackground>`, `<knownBackgrounds>`, `<recentPlaces>`, `<latestStory>`) - look-alikes in story text are scrubbed, so the layout can't be spoofed - and every place reads **`short name [World location: chain]`** with the leaf first and the image description behind an explicit **`Description:`** marker. The library's title reads KNOWN BACKGROUNDS (IMAGE LIBRARY). The context is unchanged: environment-only, one reply, the same question every call.
- The **image prompt** the fallback template writes speaks image-model now: the spot first, its world as plain words (never a pipe chain), the weather and a day-part for the light (never "Friday, March 16, 2347 09:58"). Records keep the description **raw** - the style suffix rides in at draw time - so the library reads clean.
- Notices name the leaf: "Painting Junction 7-B...", never the whole chain.

### Notes
- `manifest.json` matches; the synthetic suite stands at 276 tests.

## 2.9.4 - 2026-11-13

The scene ribbon gets its wardrobes — and its own pen.

### Four scene header styles
- Settings > **General** > Scene header picks how every `<scene>` ribbon reads in the reading pane: **Quiet** (the new default), **Chapter rule**, **Date-first**, and **Simple** — the first band Meziverse ever drew. One set of fields, four wardrobes; the log keeps its own compact band whatever the choice, and the segment shows the pressed style.
- **Weather follows the tag**, never the free text: a 24×24 stroke glyph per `weatherTag` state in every style (unknown or missing draws nothing; **Clear** reads as the sun by day, the crescent at night), with the free-text weather printing beside it. The date-first row gains clock and people glyphs from the same hand.
- All type rides the interface scale; the date-first headline, the location chain (11px everywhere) and the clocks were sized down for a tighter ribbon. Text sits on a **soft dark-grey scrim** (not black — that glared on bright backgrounds) with dimmer-white secondary text instead of grey, so the header holds on any stamped background.

### The ribbon edits its own place
- A **pencil** in every ribbon's seat (reading pane only) turns that ribbon into an editor: the location breadcrumb becomes one input per level — add, remove, Enter steps through, Esc discards — while the date, time, weather and cast stay as the tag wrote them. Save / Cancel replace the pencil; nothing is written until Save.
- Saving rewrites **only the `location` attribute inside that one scene tag** — prose, trackers and every other tag stay byte for byte — and the write goes through **SillyTavern's own editor**, so ST saves and re-renders while the map and the background chain re-derive from the corrected place by themselves. The message editor and the scene editor stand down for each other.

### Notes
- `manifest.json` matches; the synthetic suite stands at 272 tests.

## 2.9.3 - 2026-11-12

The narration pane hears the model think — and grows ST's own hands.

### The reasoning block
- When the model shows its thinking, the pane can show it too: an **ST-style expandable above the prose** — the formatted body, "Thought for …" / "Thinking…" / "Reasoning" labels — arriving **collapsed**, click to open. One pane-wide open/closed state is kept across turn steps and streaming redraws.
- The **head toggle** sits left of the card name (neutral glyph — not theme-coloured) and is **on by default**; with it off the pane reads exactly as before.
- The read is read-only and ST-true: `extra.reasoning_display_text ?? extra.reasoning`, per swipe from `swipe_info[swipe_id].extra`, with the inline `think` body as a streaming-safe fallback. **The log drawer never shows reasoning.**

### ST's own glyphs
- The ST-mirror buttons wear **SillyTavern's exact FontAwesome glyphs**, all 11px, the theme's colours through `currentColor`: copy, branch (pane head and log drawer), eye — flipping exclude/include like ST — pencil, the edit bar ✓ / 🗑 / ✕, swipe chevrons, the composer's menu / impersonate / continue, and send · stop (`fa-paper-plane` → `fa-circle-stop`).
- The **brush moved out of the brand bar** into the narration pane head, right of the card name — ST's `fa-paintbrush`, same wiring and behavior (the background watcher is untouched).

### Notes
- Composer textarea padding tightened to 5px so it sits with the smaller icons.
- `manifest.json` matches; the synthetic suite stands at 265 tests.

## 2.9.2 - 2026-11-12

The background watcher picks its own door.

### The Background Agent
- Settings > Connections gains a **Background Agent** section, above the Music Agent - the same component and the same engine: the **current ST API** (the default - nothing changes), any of SillyTavern's **Connection Manager profiles**, or a **custom OpenAI-compatible endpoint** (URL, key, model). A **Test** button sends one tiny call through the chosen door and answers inline.
- The background watcher's one LLM call rides that door now - the auto watcher and the brush alike. The question it asks, the skip-gate, the pace and the template fallback are exactly as they were; only the door is chosen.
- The image side is untouched: drawing keeps riding ST Image Generation. The map agent joins the tab in its own batch.

### Notes
- The Background Module keeps developing on its own `Background_Module` branch, kept alive for the next batches; `manifest.json` matches. The synthetic suite stands at 260 tests.

## 2.9.1 - 2026-11-11

The player gets its design, and the watchers get their own doors.

### The player, redesigned
- One widget, two faces: a docked pill (art, a ticker that glides on long titles, play) and one card that is **both** the floating player and the pill's dropdown - the track's own cover blurred behind its top, a two-line title with the channel and a mood chip, and a status line that reads *Now playing*, *Paused* or *Could not play*.
- Transport with a centre of gravity: volume left, stop / play / fresh pick centre, video right. Fresh pick is a sparkle that turns while the Music DJ is choosing.
- A seek bar with times - the hour-long mixes the DJ loves finally show their length - and a **mini mode**: the card shrinks to one row when it is in the story's way (shrink button or double-click on the grip).
- The **whole card drags** now, not just its head: a 4px threshold keeps clicks clean, a release near an edge snaps softly to the gutter, arrow keys nudge it, and a blocked video moves its complaint (with its "Watch on YouTube" way out) out of the title into a note.
- New in-player loader: while the Music DJ thinks, the player reads **"Selecting track..."** itself - in the widget, never a toast.

### The Connections tab
- Every watcher agent now rides its own LLM. Settings gains a **Connections** tab where each agent picks: the **current ST API** (the default - nothing changes), any of SillyTavern's **Connection Manager profiles**, or a **custom OpenAI-compatible endpoint** (URL, key, model).
- The **Music Agent** section is the first; the background and map agents follow on the same shared engine - one factory, one router, never a copy. A **Test** button sends one tiny call through the chosen door and answers inline.
- The custom API key is saved in SillyTavern's extension settings and used only from your own browser.

### Small fixes
- The settings sheet keeps **one standard size on every tab**; long sections scroll inside it instead of resizing the window.

## 2.9.0 - 2026-11-10

The places of the story find their chart: the map arrives — a contour atlas of every scene tag, drawn as territories, picture pins and the journeys between them.

### The map
- A **minimap window** in the corner crops the chart around where the story is now, and a **full map window** opens from it: pan and zoom over the same world, a text index, a place card, a cartouche, journey/flag layers and Fit/Now. The chart is generated from the scene tags alone — territories as soft land, places as picture pins wearing the picture last drawn there, journeys as dotted legs with a glyph for how they went (car, boat, rail, air, cart, rocket).
- **En Route is a journey, not a place.** `En Route | <vehicle>` places nothing at or above the keyword: one moving node per vehicle, its trips as legs between the places around it, parked stops as spots of wherever it rests. A story ending mid-travel draws an open stub.
- **Only the selected swipe variant maps** — unselected swipes are branch material and never touch the map; flipping the selection flips the map by itself.
- **Pictures follow the backgrounds' contract**: one picture per response, belonging to the scene the narration STOPPED at. A place passed through mid-reply never borrows it: passed places draw as **smaller flat dots** and grow into picture pins the moment a response ends there.

### Windows the user shapes
- Both windows drag by any empty spot, resize by a corner grip and **remember their box**; the minimap also zooms (buttons or wheel). The place index is a tree folded to the story's own branch, and the place card is one Seen block (timeline, the visits with their Turn buttons), Who and Journeys — no scrollbar, no image space where no scene ended.
- A tiny click/drag lesson worth keeping: pointer capture engages only once a drag IS one — capturing on pointerdown retargets the click and quietly kills every button under the pointer.

### Notes
- The version rides beside the wordmark ("Meziverse v2.9.0"); `manifest.json` matches.
- Map flags (possible duplicates, ambiguous names, mobile-suspects) are display only for now: the map curator arrives as Part B, its verdicts keyed per chat with Undo, default Off.
- The synthetic suite stands at 254 tests.

## 2.8.2 — 2026-11-08

Music comes to the scene: the story's own soundtrack plays in the corner — asked for by tag, or chosen by feel.

### The music player
- A YouTube player lives in the scene header as a **docked pill** — title, channel, transport, volume — undockable into a free-floating card on wide screens and dragged wherever it likes; a narrow window docks it again by itself. YouTube's own chrome is hidden: the widget is the control surface, and the embed runs YouTube's privacy-enhanced `youtube-nocookie.com`.
- **`<music>` is the story's own request** — a link or video ID plays as written, a song name runs a search and plays the top fit. **Story requests** gates the tag, the player itself lives whenever music is on, and volume, mute, dock and the card's spot are remembered.
- A blocked or gone video never ends the evening: it falls through to the next candidate with its own title and channel, quietly — only an exhausted list speaks, with a "Watch on YouTube" link beside it. A fresh pick never repeats the track playing or the five just heard.

### Song search, on your own key
- Searches run on the **user's own free YouTube Data API key**, in the browser — the referrer pinned, so a referrer-restricted key is the right lock. Shorts, memes and reactions are filtered out, long-form is favored, and candidates are verified embeddable before any frame loads.

### The Music DJ
- A watcher of its own — its own switch, pace, prompt and call — that reads the story after each reply and answers one playback intent (`play` / `volume` / `none`) with a mood and a search query. The story rides as **raw chat turns, tags and all**, cleaned only by the user's own SillyTavern prompt regexes: presets hide story cues in tags, and the DJ needs mood and plot.
- **Pick style** chooses the reach: **Orchestra** — an instrumental score, never vocal songs — or **Songs** — one specific real song as "Artist - Title", the official or artist upload preferred. Both take the genre from the story itself: a Wild West tale, a sci-fi tale and a medieval one never sound alike. **Fresh pick** on the player asks again, with the order to choose differently; a `<music>` tag the story already cued is never overruled.

### The background watcher is its own agent
- The two watchers are **different modules with different logic**, and stay that way. The background watcher reads **environment only**: the last reply grouped by its scene tags with every other tag stripped, plus the current background, the library and the places timeline — the same fixed context on every call, whatever the trigger or the pace. The DJ reads mood and plot, raw. (A brief rewrite in the v2.8 line sent the background watcher raw turns too; v2.8.0's design is restored whole — only the answer-length cap is gone, since some providers count it against the prompt budget.)
- Neither watcher requests structured output: some connections reject it outright (422), and both answers are read from the text.

### Notes
- The version rides beside the wordmark ("Meziverse v2.8.2"); `manifest.json` matches.
- The synthetic suite stands at 213 tests.

## 2.7.0 — 2026-11-06

The spoken word finds its shape: every line said aloud wears a bubble, and the settings learn to make room.

### Speech bubbles
- Every `<speech character tone>` line a reply carries shows in the reading pane as a quiet bubble: **the speaker's name above it** — with the cast's portrait riding the label when avatars hold one for that name — the words inside, and **the tone said in**, a tiny italic after it, like a dialogue tag the model never had to write.
- **The bubble is the quoting**: the quote marks the format asks the model to write are lifted inside it, and come back untouched whenever the words fall to plain prose — the log drawer, or the switch off.
- The name is the contract: the same one word in `present` and `speech character` maps the speaker to their portrait. Narration runs around the bubble; the paragraph never breaks.
- A **Speech bubbles** switch in Features (on by default). Untagged quotes keep their speech color, as always.
- The display form is the quick one, on purpose — the presentation modes (what a bubble does when the speaker wears an avatar) are designed next.

### The settings make room
- The **Images tab is Features** now — four folds: Avatars, Backgrounds, Weather, Speech. The images were never the point.
- **Every header is a fold, closed by default**, and opening one closes the rest: the sheet stays short however much lands in it.

### Notes
- The scene and dialogue instructions still live in the author's note — the extension will carry them itself, fixed and hidden, once testing and tuning are done.
- The synthetic suite stands at 168 tests.

## 2.6.1 — 2026-11-06

The stage is never black, the pictures have a master switch, and the room turns out to be alive.

### The stage is never black
- A chat with no picture of its own opens on **SillyTavern's own background**, and the fall-through is total: the chat's picture, else SillyTavern's default, else the procedural scene. Black is no longer possible.
- The root cause was one worth keeping: the mirror's values land in our own stylesheet, where a **relative** url resolves against the extension's folder and quietly 404s — SillyTavern's default background always ships as one. The mirror now speaks absolute urls.

### The background master switch
- **Background images** in Image Settings: off means the watcher never runs — the brush and the auto pill included — and the generation rows step aside. The stage keeps whatever it shows; weather and indoor effects play on regardless.
- The pill speaks plainly now: **Auto BG: On / Off** — it is about automation, not about backgrounds.

### Weather, polished
- The **storm rains hard**: the downpour reserves wake (twice the drops, longer streaks) and nothing slows them. A blizzard wakes its own reserves of snow.
- The **sun sweeps the sky**: five brighter beams crossing the whole frame on a slow, visible sweep — the light passes across the scene instead of standing still. Night hours keep the rays, dimmed to a faint cool whisper.
- **Overcast is built as cloud shadows** now: dark masses crossing, a whisper of lit fringe. A bright day goes visibly grey; a night stays night.

### The room is alive
- Indoor scenes carry their own quiet mood — **candlelight**, **a hearth** with embers rising, **window light** with dust turning inside it, **still dust**, **a lamp pool**. No tag names it: the place itself is born with its mood (seeded — the same room always shows the same one), and the window's light follows the scene's clock.
- Its own switch in Image Settings, independent of the weather switch and of image generation.

### Notes
- The watcher prompts now ask for the world: architecture, materials, vegetation, culture and era follow the region the location chain names — a suburb of Las Vegas is never a suburb of Pyongyang. Press "Restore default" on the prompt rows to pick the new text up.
- The synthetic suite stands at 162 tests.

## 2.6.0 — 2026-11-06

The weather arrives: rain on the glass, sun across the floor, and the scene tag learns the clock.

### The scene tag grows
- **`weatherTag` names the weather** from an exact list — Clear / Sunny / Rain / Storm / Snow / Fog / Overcast / Wind — and **`locationTag`** (`Indoor` / `Outdoor`) gates it: effects play outdoors only, strictly, so it never rains inside the house. Replies that spell things their own way fold quietly (drizzle, thunder, blizzard, mist, cloudy…), and anything unknown shows nothing.
- **`time="(HH:MM)"` becomes its own field.** The clock is too load-bearing to live in free text: the light's place in the sky reads it, and older tags still work — a clock buried in `date`, or day words like "Early Evening", still speak.
- The location chain keeps its four named levels — the world it names (a Vegas suburb is not a Pyongyang suburb is not a village in a fantasy realm) sets the art direction of every generated picture — and now **reads like a path** in the UI: `Japan › Suburban neighborhood › Jammie's house › Kitchen window`, the model's own `|` kept in the tooltip.

### Weather on the background stage
- One layer where the tint stood — over the background, behind the cast, rails and narration pane. **Rain** falls as a leaning curtain of streaks; **storm** brings the downpour and cold lightning that double-strikes on co-prime cycles so the beat never repeats; **snow** drifts with sway; **fog** slides in soft banks; **overcast** moves as cloud you notice; **wind** carries streaks, leaves and dust; **blizzard** is snow on the wind.
- **The sun sits where the story's clock says** — the same clock that lit the painted backdrop, so the light and the picture agree. Its beams fan across the whole stage and sweep slowly; night hours dim the set to a faint cool whisper.
- The free-text weather's tone words — heavy, light, drizzle, thick — tune how hard each effect reads, in three tiers.
- A **Weather** switch in Image Settings (on by default). Reduced motion freezes every particle where its desynced clock stands — a still photograph of the weather — and lightning never fires. The mindscape lets it fade with the pane.

### Notes
- The background shows **clean**: the dark wash over images is commented out, waiting — it may return as the daycycle (day/night) layer.
- The synthetic suite stands at 157 tests.

## 2.5.3 — 2026-11-05

The scene stays lit, and the glass keeps its hands to itself.

### The scene behind the glass
- The background mirror speaks only in **authored urls**. It used to copy the browser's computed style — which Chrome hands back as `cross-fade(...)` machinery while a background transition runs — and one such value in the mirror's CSS variable blanked the whole scene to black. The probe now reads the inline value, every candidate is vetted, and a stranger is dropped: the last good picture stays.
- The glass reads **our own scene**, never the page behind: one scene in two layers — the sharp read across the frame, and the soft twin (the pane blur slider drives it) living in the narration pane's box alone — its blur edge IS the pane's border line, and nothing bleeds beside it. Not one `backdrop-filter` remains in the extension: Firefox's compositor sampled those wrong and washed the grey of SillyTavern's theme over the whole UI on screen (screenshots stayed correct — the tell). SillyTavern's own "no blur" toggle confirmed the cause.
- Chrome and Firefox now show the same scene at the same time. The background ordering oddities — a picture lagging one turn behind, turns going black — were the same mirror, caught mid-fall.

### When the watcher wakes
- The watcher comes for **new turns only**. Opening a chat draws nothing — the recorded picture for the shown turn comes back at once, or SillyTavern's own background when nothing was recorded — and waiting for images to render before the first word is typed is over. An opening that wants a picture presses the brush.
- Swiping draws nothing either: a resolved variant brings its own picture back, an unseen one keeps the picture it swiped from.

### Notes
- Exiting hands the chat's background back as a **picture, never a hole** — an empty baseline falls to SillyTavern's own unlock instead of painting nothing.
- Hand-reviewed in Chrome and Firefox before release.
- The synthetic suite stands at 147 tests.

## 2.5.2 — 2026-11-05

The watcher speaks in names again, and the settings drawers got tidied.

### The watcher's question
- Every place is labeled **`short name [Full/world/map location: ...]`** — the short name (the location chain's last segment, "Unit 4B - Bedroom") is the place to paint; the chain before it (city, district, street) is context for a better prompt, never its subject. The model no longer mistakes the chain for the place, and the prompt rules say outright: "prompt" is never a location, a place name or received text.
- Descriptions arrive **whole** — the 200-character cut is gone — and the style suffix is appended once, never stacked on its own echo. The author's-note bracket echo (`[...]`) is stripped wherever it had leaked through.
- A reply without a scene tag still runs the plain-prose fallback at the pace, and says so with one notice per chat.

### Settings
- **Images** (was "Image generation") with two foldable sections, both closed by default: **Avatars** and **Backgrounds**. "Avatars On/Off" steps the cast strip aside — the background alone on stage — while the narration pane's height stays its own.
- **Pane blur**, under Pane transparency: 0 to 24 px, clean or cloudy as you like.
- The mode switch moves into Settings > Meziverse mode as its header row — out of the main UI, where it is not meant to be flipped mid-chat. A `DEV_EXTRAS` release flag hides the whole tab and keeps the extras inert: a release ships the base extension alone.

### Notes
- The version rides beside the wordmark ("Meziverse v2.5.2"); `manifest.json` matches.
- The windowed-mode stacking fix was deliberately deferred to v2.5.3 — with browser-vs-browser research, it needs its own room.
- The synthetic suite stands at 146 tests.

## 2.5.1 — 2026-11-04

The master switch. Everything the extension does lives inside the extension, and nothing runs unless the Meziverse scene is open: closed or never opened, the chain sits idle — no watcher call, no image drawn, no metadata touched.

- The scene's open state gates the whole background chain — every event handler, every run — and the prompt injection to come rides the same gate. Opening catches the chat up: the shown turn's picture re-asserted for free, the chat's end resolved once as if its reply had just arrived (a stamped end costs nothing; at most one image per open). Closing hands the chat's background back.
- The **takeover baseline** remembers what SillyTavern had on screen before the chain's first write — its lock and its shown image — so exiting restores the pair exactly as found. A background the user took back (unlocked, or locked their own) is theirs: exiting stands down. A chat change while the scene is closed hands that chat back the same way — off means off in every chat.

## 2.5.0 — 2026-11-04

One scene-tag contract. The base extension — backgrounds, avatars, the scene cluster and rows, the rails frame — now works with any preset in both modes; the mode toggle gates only the Meziverse.json extras (ledger, cues, mindscape, meanwhile, thought bubbles).

### One pipeline for both modes
- A `<scene>` tag in the narration governs — date, weather, location, who is present — and one plan table branches the run on **tag presence**, never on the mode switch. Tag present → the scene's chain (skip → cached swap → watcher). No tag → the plain-prose watcher at the pace, keeping the last picture between fires.
- Free outcomes always run at any pace — a skip stamps its "none", a known place swaps from cache — so per-response stamps stay truthful; only the costly work (the watcher call, the drawing) waits its turn. A genuinely new place between fires keeps the last picture (accepted cost).
- Avatars follow the tag's `present` in both modes; the scene cluster, the inline scene rows and the whole image chain are mode-free. Only the extras read the mode toggle.
- "Context replies" is gone: the watcher always gets the story context it needs — robustness is ours to guarantee, not a knob. The two prompt rows are now "Watcher prompt · Scene tags" and "· Plain prose", each picked by the tag presence of the reply being resolved.
- The pace row reads **Background generation pace**, shared by both modes, default 1 (every AI response). Only AI turns count — user turns never; swipes and edits count; the brush never waits or counts.

### Settings, three tabs
- **General** (Appearance, Type, Motion) · **Image generation** (the whole Backgrounds group) · **Meziverse mode** (Tracker entries + Cues). The open tab sticks for the session.
- The mode-features menu finally exists: Tracker entries carries all eight switches — standing, profiles, shifts, threads, plans, hooks, lore, story so far — each flipping its entry live, so mode-on with individual entries off is a first-class state.

### Rails keep their space
- The narration pane never changes width: at desktop widths the rails' columns are reserved whether or not they carry content, icon menus always on stage — only the glance cards are content-driven. Toggling entries or switching chats no longer shifts the layout.

### Notes
- The version rides beside the wordmark ("Meziverse v2.5.0"); `manifest.json` matches.
- The synthetic suite stands at 140 tests.

## 2.4.1 — 2026-11-03

Every reply remembers its own background. Shuffling back through the messages shuffles the pictures back with the turns — the history level, which also ties each response to its image as data, for the maps and book features to come.

### The stamps
- Each reply — each swipe variant — carries the background record in effect for it: `extra.meziverse.bg`, mirrored into the variant's own `swipe_info` slot (ST's per-swipe home), so stamps ride swipes, deletions and branches untouched. User turns get nothing and inherit the previous reply's image — scrolling onto a user turn shows the reply before it.
- Resolution at any point in the chat: the variant's own stamp, then the nearest stamped variant of the same message (a fresh swipe taken from another variant keeps that variant's picture), then back over earlier messages.
- Stamps point at **records**, never image paths: one canonical image per place. The brush redraws the shown turn's place and replaces the record **in place** — each manual retry wins over the last (`bg_18`, then `bg_19`…) — and every reply at that place shows the newest, everywhere.

### The chain, target-scoped
- Every run resolves ONE reply (a message and a swipe variant of it) and carries its target through: the watcher reads the story **up to that reply** and takes the picture *that reply* carried in as the baseline — so a run landing late writes the prompt that belongs to its own turn, never the chat's end.
- Jobs run one at a time in order (an image in flight is never doubled), a newer job for the same reply replaces the older (force beats re-resolving beats arriving), and a chat change cancels everything. Every landing stamps the reply, saves the chat, and re-asserts the shown turn — a late result never yanks the picture out from under what is being read.
- Swiping resolves only variants this chat has not seen: a variant already stamped brings its own picture back by swap, instantly, with no watcher call.

### Both modes
- The whole image feature set runs in Meziverse mode ON and OFF alike. Mode ON decides by the scene tags; mode OFF resolves at the every-N-replies pace and keeps the last picture between.

### Notes
- Scroll-back is swap-only — never asks, never draws — with a cached-place fallback for chats without history. (The old scroll-back swap resolved the chat's end whatever turn was shown, so this history behaviour is genuinely new.)
- The version rides beside the wordmark ("Meziverse v2.4.1"); `manifest.json` matches.
- The synthetic suite stands at 138 tests.

## 2.4.0 — 2026-11-03

The fourth feature family — the story backgrounds. The chat's backdrop now comes from where the story is: the chat's own LLM reads the reply, decides what place it ends in, and SillyTavern's Image Generation paints it.

### The chain
- Every finished reply, swipe or edit runs one question: **does the image on screen still fit where the story is now?** Only the reply's final location counts — mid-reply hops are ignored — and the baseline is the background currently on screen, not the previous reply.
- Sameness is judged **by meaning, not spelling**: "Pier No9", "Pier 9" and "the ninth pier" are one place. The string compare is only a skip-gate; any drift falls through to the watcher (the chat LLM), whose verdict folds the new spelling onto the image already up.
- A place seen before returns instantly from **this chat's cache** — every drawn place keeps its image, its name and its prompt per chat. A genuinely new place is drawn fresh: the watcher writes the image prompt (the location only — no characters, no names, no actions; lighting anchored on the story's time of day and weather), the image is made by ST's own Image Generation, and it is set as the chat background the ST way. It lands in **Backgrounds → Chat** like a background you'd set by hand. No chat message is ever posted.

### The bar
- `bg · auto` rides beside `mode · on`. On: a new background when the place changes. Off: the chain holds — the brush draws on demand, or your pace does, a fresh background every N replies.
- The brush paints where the story is now, straight through — no prompt-review window.

### Stage notices
- The chain speaks while it works and falls silent when it doesn't: sticky "Envisioning the location…" and "Painting {place}…" notices drop at each stage and go when the stage ends, then a brief "Background set: {place}". Errors read as sentences — never "[object Object]".

### The Backgrounds settings group
- Auto follow, every-N-replies pace, context replies (how much of the story the watcher reads), size (landscape / square), style, negative prompt, and **Draw one now**.
- **Two editable watcher prompts** — the scene-tagged hand (mode ON) and the plain-prose hand (mode OFF) — each with Restore default, and **Show last request** for exactly what was sent to the LLM, footers included. The JSON answer format is appended by code, so no edit can break the answer parsing.

### Notes
- Needs ST's Image Generation (the `sd` extension, declared `optional` in `manifest.json`) enabled and configured; without it the chain explains itself in words instead of failing. Backgrounds follow the chat whether the scene is open or not — the backdrop belongs to the chat, not to the window.
- Known limits, by design for now: the mode-ON skip-gate never consults the watcher when the location string is unchanged (a radically reimagined same-name place needs the brush); mode-OFF detection is deliberately basic — a fixed every-N pace.
- Fixes along the way: the scene mirror now takes the background URL from the `FORCE_SET_BACKGROUND` payload (reading the DOM raced ST's own repaint and copied the previous image), and the toastr interception keeps toastr's full contract — the real element back in hand, clears mirrored — so ST's own consumers keep working behind the scene.
- The version rides beside the wordmark ("Meziverse v2.4.0"); `manifest.json` matches.
- The synthetic suite stands at 132 tests.

## 2.3.0 — 2026-11-02

The third feature family — the inline narration cues. Four tags now leave their mark in the prose itself: a lie, a blind spot, a memory, and the world elsewhere.

### The marks
- `lie` and `filter` leave a small round glyph exactly where the tag stood — at the end of the text before it (a tag on a line of its own joins the previous paragraph's end; marks stack in reading order). The glyph tells the kind apart: crack / mask / gap for lying / deceiving / omitting, a closed eye for the blind spot.
- **One shared popover** serves both marks. Hover opens it on a pointer after 90 ms, a tap or click pins it, focus-visible opens it; Esc, scroll or an outside press puts it away — one at a time. The lie's popover names the kind, the liar ("Who"), the truth and why; the blind spot's is shaped the same way — "Missed" in its own violet ink, then what happened and why.
- The liar's portrait wears a hairline crack — a bonus echo, never the only carrier — that flickers once while the lie's popover is open.

### The memory
- `flashback` leaves a small dream pill (glyph + name) in the prose and carries the body out of both the prose and the log. A click opens the **mindscape**: the stage warms and blurs away, the memory surfaces fragment by fragment ("{character} remembers", when, and the trigger up top; the "And now" cascade at the foot), and click anywhere — except a click that just selected a passage — Return, or Esc brings you back.
- Closing the memory lets its cascade linger on the character's thought bubble until the next turn. The thought bubbles themselves became floating overlays with a three-circle trail, one at a time, closed by default.
- The fragments come from a **mechanical sentence splitter** (`memory.js`), no word lists: sentences split at their own ends, never inside quotation marks, and a sentence that speaks in quotes takes the single one after it into its row. Pinned by synthetic tests.

### The meanwhile box
- `meanwhile` stands as its own quiet box at the point it appeared: closed by default, showing only the cut glyph and the label, and growing in place on click to the event and a hairline "Why it matters". Several in a row stack as one unit, and each head numbers itself ("2 / 3") when a reply holds more than one. It renders in the pane and the log alike.

### The Cues settings group
- **Popovers** (hover and tap / tap only), **Memories** (pill / open on arrival), **Meanwhile** (closed / latest one open). The last two arrive once per turn, after generation settles.

### Notes
- With Meziverse mode off every cue tag vanishes from the prose entirely. A tag still streaming draws nothing and hides its tail.
- The version rides beside the wordmark ("Meziverse v2.3.0"); `manifest.json` matches.
- The synthetic suite stands at 110 tests.

## 2.2.0 — 2026-11-01

The second feature family — the ledger rails. The story trackers the model already writes into each reply now live on two icon menus beside the narration: story on the right, people on the left.

### Ledger state
- A tolerant read of the `LEDGER` block: recap, lore, hooks, threads, profiles, shifts, standing and plans rows, in the tag's own order (`goals` rows are collected and never rendered). The ledger is **full state per reply** — parsed, never accumulated. The last complete block of the shown message governs; a turn without one inherits the latest earlier block, labelled "from turn N". A block still streaming is not a block.
- No row limits are enforced anywhere; display caps are slicing only. Free text is trimmed and never rewritten. `{{user}}` renders as the persona's name.

### The right rail
- **Threads** — glance boxes with the state riding the sub-line; a click opens the fly with every thread's plot, clock and outcome.
- **Plans** — one bordered card, due over name at the name's size in the theme accent; tag order is the board, no date sorting (`due` is free text).
- **Hooks, Lore, Story So Far** — popup-only entries from their glyphs.

### The left rail
- **The chat log** leads the menu as chrome — its glyph is always visible; the log window itself is the base reader's.
- **Standing** — how the world sees you on 0–10 tracks: glance cards (name, `N / 10`, change chip, two-tone level bar) above the profiles, and a fly with both ends of the stakes and what moved each track. Change chips are **derived, not remembered**: each block's levels compare against the previous block, so `+1` / `−1` is exactly the movement since the ledger last spoke — correct when scrolling back, and nothing accumulates. A track new to the board wears a small `new`; an unchanged level wears nothing.
- **Profiles** — mini cards (avatar, name, status) under six; a click opens the full-profile card with the avatar image as head backdrop, every field, and the private thought. Thought bubbles ride one per avatar by name, clamped and click-to-expand, with a per-avatar glyph toggle; a thought with no matching avatar stays unspoken.
- **Shifts** — one line per pair that moved this turn, bond and desire on two meters. The meters are uncapped (no ceiling, no floor) and each bar's scale is the pair's own recent widest rounded up to the next hundred: 96 grows to 101 / 200, and a pair drifting back keeps the wider scale. Tones flip with the sign — bond goes wary yellow below zero, desire goes its own purple. Deltas come from the tag itself.

### Cards, popups, small screens
- Every entry pops up beside its own rail — people left, story right — riding over the narration pane. Esc closes card → popup → log → settings.
- Below 760 px the glance columns hide, every glyph rides a slim second chat-bar line under location/date, and popups open as bottom sheets.

### Notes
- The version rides beside the wordmark ("Meziverse v2.2.0"); `manifest.json` matches.
- Fixes along the way: entry popups open beside their own rail (the fly's side was hard-coded right), and synthetic clicks — SillyTavern fires them on the composer while the pane settles — no longer close an open popup.
- `milestone` rows are ignored for now; the plan doc remembers the idea of firing them from the extension when a meter crosses ±100.
- The synthetic suite stands at 87 tests.

## 2.1 — 2026-10-31

The first Meziverse feature family — scene info — and the umbrella every feature now sits under: Meziverse mode.

### Scene info
- A tolerant parser reads the model's in-band tags (`scene`, `LEDGER`, the guides). Tags are stripped from the prose in every mode; only the decoration is gated.
- Inline scene rows: every complete `<scene>` renders as a quiet band where it appeared — date and time, the location exactly as written, the present cast. Nothing is collapsed or duplicated.
- The chat bar comes alive: date, time, the whole location path (wrapping on narrow screens), a weather chip, and a cast strip of 3:5 posters that shrink with the reading pane. Portraits are attached per chat and kept in `chatMetadata.meziverse.cast`; empty posters show a subtle attach affordance.
- The last usable scene governs the chrome; a turn without one inherits the latest earlier scene.
- A loaded portrait is clean — no plate, halo or scrim behind it; its name rides a text shadow. Those only appear on an empty or broken image. The scene band is tinted from the theme and posters seat flush to the pane.
- A pane transparency slider (20–100 %, default 90) tints the main background only, never the scene band.

### Meziverse mode
- The umbrella: one switch (default on), riding in the header beside the wordmark. Every feature family checks it before it draws. A later version binds it to the owned preset; for now it is flipped by hand and persists.
- With mode off the scene cluster, the scene rows and the cast strip step aside and the chat-bar is left empty — no placeholder promises. Tagged history renders as clean prose.

### Notes
- The version string moved out of the settings sheet and rides beside the wordmark ("Meziverse v2.1").
- `manifest.json` now carries the same version as this log; it had lagged at 0.7.0 through the 1.0 line.

## 1.0 — 2026-10-31

The base extension: a fullscreen VN scene over SillyTavern, feature-complete as a reader and composer. Everything rides ST's own handlers.

### The scene
- Fullscreen frame, opened from the wand menu or the Extensions panel; exit returns to ST.
- Two headers: "Meziverse" + chat file name + settings/exit (34 px); clock/date/place/weather placeholders + log button (48 px).
- Reading pane with the newest message as prose; drag handle resizes it, remembered across chats.
- Floating, stretchable log window for earlier turns, with remembered size.
- Background: "None" (navy-teal gradient) or SillyTavern's current background.
- Settings: theme, background, interface scale, narration size, narration font, reduced motion, prose colours (theme / ST / custom).
- SillyTavern's toastr notices re-render as Meziverse toasts while the scene is open; restored on close.

### Reading and acting on messages
- Message actions on ALL turns, past and user turns included, as flat icon buttons: copy, branch, hide-from-prompt, edit, swipe, download-earlier — all firing SillyTavern's own handlers.
- Branching: any turn, past ones included, via ST's own bookmark flow (the resulting chat switch is followed live).
- Editing opens ST's own editor on any turn; the pane mirrors it with an edit bar (✓ save / 🗑 delete / ✕ discard).
- Swipe footer on the latest reply; dimmed hidden turns stay in place.

### The composer
- A growing textarea (field-sizing like ST's own box) mirrored both ways with ST's `#send_textarea`; Enter sends, Shift+Enter newline; drag-resizable.
- ☰ menu: start new chat, back to parent chat (shown only when ST would show it) — both click ST's own menu options, confirm dialog included.
- Impersonate, continue, send buttons clicking ST's own controls; empty send follows ST's own semantics; send becomes stop while generating.

### Theming
- Ink + one metal: jade (default), amber, rose; Newsreader prose / Inter interface.
- Three-layer variables (primitives → semantics → themes); translucent chrome via `color-mix()` over tokens — no hardcoded rgba.
- Theme switch fades the background in 180 ms.

### Notes
- The phone is a placeholder in this version; its buttons do nothing yet.
- The M-series story trackers (Scene, Profiles, Shifts, Threads, Plans, …) are planned as a switchable mode in a later version; the design spec (kept locally) is authoritative for them.

### Earlier milestones (pre-1.0, on the old 0.x numbering)
- 0.2 — shell: frame, headers, pane, settings, launchers
- 0.3 — log window; branching from any turn
- 0.4 — swipe footer
- 0.5 — action row, dim-and-keep hidden turns, header rearrangement
- 0.6 — edit round: ST's own editor on any turn, mirrored in the pane
- 0.7 — composer round: ☰ menu, impersonate/continue/send, growing mirrored textarea
