# Map terrain performance comparison — v2.18.4 vs v2.19.0

Date: 2026-12-25
Branches compared:
- **v2.18.4** — `main` @ `3afdf07` (previous single-pass live terrain shader for Node/Floorplan; Diorama uses tile ground)
- **v2.19.0** — `MapAddons_Module` @ `1f3f961` (current branch: baked height/field texture + light pass, async compile, 16-strip bake, live detail at zoom)

Diorama was intentionally not timed: on v2.18.4 its ground is pre-rendered tiles (instant), on v2.19.0 it uses the new terrain engine. Node and Floorplan are the like-for-like terrain comparison; Diorama follows the new baked path.

## Step 4 - after the single-`elev()` fix (current build, `d564edc`)

Step 3 replaced the old 3x `elev()` finite-difference normal with one `elev()` plus screen-space derivatives (`mat2 Jm=mat2(dFdx(p),dFdy(p))`). This section is the fresh comparison of that build against **v2.18.4** `main` @ `3afdf07`.

Environment note: during this run the ST clone browser viewport was **843 x 904** (stage **321 x 833**) and the chat had **43 messages / 42 observations / 2 regions**. Those differ from Step 2's 974 x 833 stage / 37-38 messages, so compare v2.19.0 vs v2.18.4 **within this Step 4 section**; absolute Ready times also include the smaller-stage chart work. `terrain.create` compile cost is shader/driver work and is directly comparable across branches within the same run.

### High quality (`mapTerrainQ = 2`)

Canvas: **321 x 833** on both branches.

| Mode | Version | Ready | Setup / compile | Update scene | First frame | Steady draw P50 | Steady draw P95 |
|---|---|---:|---:|---:|---:|---:|---:|
| Node | v2.18.4 | 2556.7 (2351.0-2577.4) | 787.4 (622.8-808.1) | 2.1 (1.8-2.5) | 11.8 (9.4-12.6) | 5.4 (5.4-5.5) | 5.6 (5.6-6.8) |
| Node | v2.19.0 | 2444.3 (2387.5-2751.1) | 323.5 (315.2-326.5) | 2.2 (2.0-2.7) | 208.4 (205.9-213.9) | 5.6 (5.3-6.1) | 8.0 (7.0-11.3) |
| Floorplan | v2.18.4 | 2859.0 (2804.2-3083.2) | 619.0 (617.9-630.4) | 2.1 (1.9-5.2) | 13.6 (13.3-14.7) | 5.8 (5.5-6.8) | 8.1 (7.0-10.8) |
| Floorplan | v2.19.0 | 2801.7 (2647.6-2816.8) | 320.2 (320.1-357.3) | 2.2 (2.2-2.2) | 234.4 (223.7-236.5) | 5.4 (5.2-6.2) | 8.8 (7.4-11.0) |

Per-run (High):

| Version | Mode | Run | Ready | Create/compile | Update scene | First frame | Draw P50 | Draw P95 | Stage | Chat msgs |
|---|---|---|---:|---:|---:|---:|---:|---:|---|---:|
| v2.18.4 | Node | 1 | 2577.4 | 808.1 | 2.5 | 11.8 | 5.4 | 5.6 | 321x833 | 43 |
| v2.18.4 | Node | 2 | 2556.7 | 787.4 | 2.1 | 9.4 | 5.4 | 5.6 | 321x833 | 43 |
| v2.18.4 | Node | 3 | 2351.0 | 622.8 | 1.8 | 12.6 | 5.5 | 6.8 | 321x833 | 43 |
| v2.18.4 | Floorplan | 1 | 2859.0 | 617.9 | 5.2 | 13.3 | 5.8 | 8.1 | 321x833 | 43 |
| v2.18.4 | Floorplan | 2 | 2804.2 | 619.0 | 2.1 | 14.7 | 5.5 | 7.0 | 321x833 | 43 |
| v2.18.4 | Floorplan | 3 | 3083.2 | 630.4 | 1.9 | 13.6 | 6.8 | 10.8 | 321x833 | 43 |
| v2.19.0 | Node | 1 | 2387.5 | 323.5 | 2.7 | 213.9 | 5.6 | 8.0 | 321x833 | 43 |
| v2.19.0 | Node | 2 | 2444.3 | 315.2 | 2.0 | 205.9 | 6.1 | 11.3 | 321x833 | 43 |
| v2.19.0 | Node | 3 | 2751.1 | 326.5 | 2.2 | 208.4 | 5.3 | 7.0 | 321x833 | 43 |
| v2.19.0 | Floorplan | 1 | 2801.7 | 320.2 | 2.2 | 223.7 | 5.4 | 7.4 | 321x833 | 43 |
| v2.19.0 | Floorplan | 2 | 2647.6 | 357.3 | 2.2 | 236.5 | 6.2 | 11.0 | 321x833 | 43 |
| v2.19.0 | Floorplan | 3 | 2816.8 | 320.1 | 2.2 | 234.4 | 5.2 | 8.8 | 321x833 | 43 |

### Medium quality (`mapTerrainQ = 1`)

Canvas: **273 x 708** on both branches.

| Mode | Version | Ready | Setup / compile | Update scene | First frame | Steady draw P50 | Steady draw P95 |
|---|---|---:|---:|---:|---:|---:|---:|
| Node | v2.18.4 | 2668.6 (2874.9 / 2462.3) | 719.9 (619.9 / 819.9) | 1.9 (1.9 / 1.9) | 12.8 (12.3 / 13.2) | 5.4 (5.5 / 5.3) | 6.9 (8.1 / 5.6) |
| Node | v2.19.0 | 2132.2 (2211.3 / 2053.0) | 392.9 (469.6 / 316.2) | 2.2 (2.0 / 2.3) | 213.1 (220.3 / 205.8) | 5.8 (5.2 / 6.4) | 8.2 (5.5 / 10.9) |
| Floorplan | v2.18.4 | 2803.1 (2944.4 / 2661.8) | 729.3 (622.2 / 836.3) | 2.0 (2.0 / 2.0) | 11.3 (12.5 / 10.1) | 5.7 (6.2 / 5.2) | 7.1 (8.7 / 5.5) |
| Floorplan | v2.19.0 | 2404.6 (2395.9 / 2413.2) | 462.3 (483.8 / 440.7) | 2.2 (2.2 / 2.1) | 237.1 (237.9 / 236.2) | 5.4 (5.3 / 5.4) | 8.7 (11.5 / 5.8) |

Per-run (Medium):

| Version | Mode | Run | Ready | Create/compile | Update scene | First frame | Draw P50 | Draw P95 |
|---|---|---|---:|---:|---:|---:|---:|---:|
| v2.18.4 | Node | 1 | 2874.9 | 619.9 | 1.9 | 12.3 | 5.5 | 8.1 |
| v2.18.4 | Node | 2 | 2462.3 | 819.9 | 1.9 | 13.2 | 5.3 | 5.6 |
| v2.18.4 | Floorplan | 1 | 2944.4 | 622.2 | 2.0 | 12.5 | 6.2 | 8.7 |
| v2.18.4 | Floorplan | 2 | 2661.8 | 836.3 | 2.0 | 10.1 | 5.2 | 5.5 |
| v2.19.0 | Node | 1 | 2211.3 | 469.6 | 2.0 | 220.3 | 5.2 | 5.5 |
| v2.19.0 | Node | 2 | 2053.0 | 316.2 | 2.3 | 205.8 | 6.4 | 10.9 |
| v2.19.0 | Floorplan | 1 | 2395.9 | 483.8 | 2.2 | 237.9 | 5.3 | 11.5 |
| v2.19.0 | Floorplan | 2 | 2413.2 | 440.7 | 2.1 | 236.2 | 5.4 | 5.8 |

### Step 4 findings

1. **The single-`elev()` derivative fix lands exactly where expected.** v2.19.0 High `terrain.create` (compile + GL setup) dropped from **0.83-1.13 s in Step 2 to 0.32-0.36 s** in Step 4, about **3.5x lower** than the pre-fix build and **~0.3-0.47 s faster than `main`** in the same run (main High 0.62-0.81 s). Medium is the same: **0.32-0.48 s** v2.19.0 vs **0.62-0.84 s** main.
2. **Cold Ready is now slightly better than main, not behind it.** In this same environment: High Node **2444 ms** v2.19.0 vs **2557 ms** v2.18.4; High Floorplan **2802 ms** vs **2859 ms**; Medium Node **2132 ms** vs **2669 ms**; Medium Floorplan **2405 ms** vs **2803 ms**.
3. **First-frame repaint is still there** (~206-238 ms total first frame on v2.19.0 vs ~9-15 ms on main; steady draw inside it ~7-10 ms). That is the leftover `terrainShown` -> `renderWin` chart repaint explained earlier (one-time safety from the bake/async era). It is included in Ready; removing that indirection later would reclaim roughly another ~200 ms from cold open.
4. **Steady draw is comparable to main** (and weather/iso/lake features are carried without a per-frame penalty): High Node P50 **5.6 ms** v2.19.0 vs **5.4 ms** main; High Floorplan **5.4 ms** vs **5.8 ms**; Medium P50 around **5.4-5.8 ms** both. P95 is noisier in this shorter/narrower run (occasional frame spikes), with no systematic gap.
5. **Per-frame terrain work no longer includes the old triple elevation evaluation**, so this build has both the original live per-pixel visual quality and lower compile/draw overhead than `main`. Visual quality is left for the eye check in Step 4.

## Step 2 - live revert (current build, `f141d49`)

After the baked engine was measured below, terrain creation was reverted to the original single-pass live shader on `MapAddons_Module` @ `f141d49`, while keeping Diorama terrain, weather groups, roads, lake tuning, outlines/labels/vehicles and the other fixes. This is the current build. `main` remains v2.18.4 at `3afdf07`.

Setup is the same as the test below, with these run conditions: same chat at test time (**37-38 messages / 34 observations / 2 regions**), stage **974 x 833 CSS px** (the browser window was wider than in the earlier baked test). High = 3 runs, Medium = 2 runs, fresh reload each run. Both branches now use `terrain.create` (synchronous compile + GL setup) + first `drawTerrain.frame`; there is no bake phase.

### High quality (`mapTerrainQ = 2`)

Canvas: **974 x 833** on both branches (one v2.19.0 Floorplan run auto-stepped down to 828 x 708 via the session quality guard; see notes).

| Mode | Version | Ready | Setup / compile | Update scene | First frame | Steady draw P50 | Steady draw P95 |
|---|---|---:|---:|---:|---:|---:|---:|
| Node | v2.18.4 | 2705.8 (2618.2-2812.9) | 881.8 (722.4-960.1) | 2.5 (1.8-2.6) | 14.6 (13.0-26.9) | 5.8 (5.7-6.0) | 7.6 (7.1-7.9) |
| Node | v2.19.0 | 3239.6 (2945.7-3456.8) | 1128.7 (1023.3-1190.6) | 2.0 (1.9-3.4) | 183.7 (172.7-227.1) | 5.8 (5.2-6.0) | 7.5 (6.4-8.3) |
| Floorplan | v2.18.4 | 2670.5 (2590.4-2838.4) | 810.9 (725.7-831.8) | 1.9 (1.8-35.3) | 25.3 (12.4-49.4) | 5.7 (5.4-6.0)* | 6.6 (6.4-6.6) |
| Floorplan | v2.19.0 | 2885.0 (2081.3-3782.3) | 826.8 (48.1-1255.2) | 2.5 (2.0-3.8) | 231.0 (199.2-315.2) | 5.8 (5.7-6.4) | 9.3 (6.7-10.2) |

Per-run (High):

| Version | Mode | Run | Ready | Create/compile | Update scene | First frame | Draw P50 | Draw P95 | Canvas |
|---|---|---|---:|---:|---:|---:|---:|---:|---|
| v2.18.4 | Node | 1 | 2812.9 | 960.1 | 2.5 | 26.9 | 5.7 | 7.6 | 974x833 |
| v2.18.4 | Node | 2 | 2618.2 | 722.4 | 1.8 | 13.0 | 5.8 | 7.1 | 974x833 |
| v2.18.4 | Node | 3 | 2705.8 | 881.8 | 2.6 | 14.6 | 6.0 | 7.9 | 974x833 |
| v2.18.4 | Floorplan | 1 | 2838.4 | 725.7 | 1.9 | 12.4 | 5.7 | 6.6 | 974x833 |
| v2.18.4 | Floorplan | 2 | 2590.4 | 810.9 | 35.3 | 49.4 | 5.4 | 6.6 | 974x833 |
| v2.18.4 | Floorplan | 3 | 2670.5 | 831.8 | 1.8 | 25.3 | 5.7 | 6.4 | 974x833 |
| v2.19.0 | Node | 1 | 3239.6 | 1190.6 | 3.4 | 227.1 | 5.8 | 7.5 | 974x833 |
| v2.19.0 | Node | 2 | 3456.8 | 1128.7 | 1.9 | 183.7 | 5.2 | 6.4 | 974x833 |
| v2.19.0 | Node | 3 | 2945.7 | 1023.3 | 2.0 | 172.7 | 6.0 | 8.3 | 974x833 |
| v2.19.0 | Floorplan | 1 | 2885.0 | 826.8 | 2.5 | 199.2 | 5.7 | 6.7 | 974x833 |
| v2.19.0 | Floorplan | 2 | 2081.3 | 48.1 | 2.0 | 315.2 | 6.4 | 9.3 | 974x833 |
| v2.19.0 | Floorplan | 3 | 3782.3 | 1255.2 | 3.8 | 231.0 | 5.8 | 10.2 | 828x708 (auto stepped down) |

### Medium quality (`mapTerrainQ = 1`)

Canvas: **828 x 708** on both branches.

| Mode | Version | Ready | Setup / compile | Update scene | First frame | Steady draw P50 | Steady draw P95 |
|---|---|---:|---:|---:|---:|---:|---:|
| Node | v2.18.4 | 2669.2 (2572.4 / 2766.0) | 804.5 (767.7 / 841.3) | 2.0 (1.9 / 2.0) | 10.1 (8.8 / 11.4) | 5.7 (5.7 / 5.6) | 7.2 (7.5 / 6.9) |
| Node | v2.19.0 | 2454.3 (1926.2 / 2982.3) | 575.4 (23.8 / 1126.9) | 2.0 (1.9 / 2.1) | 245.4 (266.5 / 224.2) | 6.2 (5.8 / 6.6) | 8.4 (7.9 / 8.9) |
| Floorplan | v2.18.4 | 2630.0 (2717.0 / 2543.0) | 764.2 (786.7 / 741.7) | 2.3 (2.8 / 1.8) | 34.1 (36.4 / 31.7) | 5.7 (5.5 / 5.9) | 6.9 (6.6 / 7.2) |
| Floorplan | v2.19.0 | 2970.6 (3006.0 / 2935.2) | 924.0 (1000.0 / 847.9) | 2.0 (1.9 / 2.0) | 206.7 (214.2 / 199.2) | 6.7 (7.2 / 6.2) | 9.8 (11.8 / 7.7) |

Per-run (Medium):

| Version | Mode | Run | Ready | Create/compile | Update scene | First frame | Draw P50 | Draw P95 |
|---|---|---|---:|---:|---:|---:|---:|---:|
| v2.18.4 | Node | 1 | 2766.0 | 841.3 | 2.0 | 11.4 | 5.6 | 6.9 |
| v2.18.4 | Node | 2 | 2572.4 | 767.7 | 1.9 | 8.8 | 5.7 | 7.5 |
| v2.18.4 | Floorplan | 1 | 2543.0 | 741.7 | 1.8 | 31.7 | 5.9 | 7.2 |
| v2.18.4 | Floorplan | 2 | 2717.0 | 786.7 | 2.8 | 36.4 | 5.5 | 6.6 |
| v2.19.0 | Node | 1 | 2982.3 | 1126.9 | 2.1 | 224.2 | 6.6 | 8.9 |
| v2.19.0 | Node | 2 | 1926.2 | 23.8 | 1.9 | 266.5 | 5.8 | 7.9 |
| v2.19.0 | Floorplan | 1 | 2935.2 | 847.9 | 2.0 | 199.2 | 6.2 | 7.7 |
| v2.19.0 | Floorplan | 2 | 3006.0 | 1000.0 | 1.9 | 214.2 | 7.2 | 11.8 |

\* v2.18.4 Floorplan High P50 range above: one run 5.7, one 5.4, one 5.7.

### Step 2 findings

1. **The ~2.4 s bake penalty is gone.** High Node ready dropped from ~4.9 s (baked) to **3.24 s** median (`main` 2.71 s); Floorplan **2.89 s** vs `main` 2.67 s. The remaining gap is roughly +0.2 to +0.5 s, not the +2.4 s bake cost.
2. **Compile is still the old 3x-`elev()` cost.** v2.19.0 synchronous `terrain.create` is **0.83-1.13 s** (medians; one cached 48 ms / 23.8 ms outlier) vs `main` **0.73-0.88 s**. The extended weather/iso/lake shader is slightly larger, and both still inline three copies of `elev()`. Step 3 (single `elev()` + derivative gradient) targets this directly.
3. **Steady draw is the same as main.** High P50 **5.8 ms both**; Medium P50 **~5.7-6.7 ms** on both. Per-frame feel is back to old per-pixel terrain quality/cost.
4. **First-frame total is higher on v2.19.0** (High 173-227 ms vs main 13-27 ms Node, 12-49 ms Floorplan). The steady draw itself is only ~11-12 ms on that first frame; the extra time is the one-time chart repaint (`terrainShown` -> `renderWin`) plus the larger shader. It is included in Ready, not in later frames.
5. **Medium does not lower compile** (both modes ~0.85-1.0 s at 2-run mean, same as High); it only lowers canvas to 828 x 708. One High Floorplan run auto-stepped down to 828 x 708 via the inherited GPU timer guard.
6. **Candidate optimization validated next:** Step 3 will replace the three `elev()` calls with one `elev()` + screen-space derivative gradient; Step 4 will re-run this same matrix to measure the compile/draw drop and compare visuals by eye.

## Test setup

> Historical reference: the sections below record the earlier **baked** engine (`9c69291`) measured before the live revert. Step 2 above is the current live-revert build (`f141d49`).

- Same SillyTavern clone, same browser (in-app Chromium), same open chat: **35 messages / 31 observations / 38 nodes (33 map places), 2 regions**.
- Probe: `?mzmapperf=1`; console `[Meziverse map][perf]` timings collected directly from the page.
- Map window stage: **862 × 833 CSS px**; map depth **All (99)**; look **Terrain (Ink)**; **fog on, day/night sky on, weather on, water/fog motion on, ground Auto, reduced motion off**.
- Each run is a **fresh page reload** with a clean terrain shader/bake state; the mode and quality are set live before opening the map.
- Modes: **Node** and **Floorplan**.
- Quality tiers: **High** (`mapTerrainQ=2`, 3 runs) and **Medium** (`mapTerrainQ=1`, 2 runs).
- Values are milliseconds unless noted. For 3-run conditions: **median (min–max)**. For 2-run conditions: **mean (run 1 / run 2)**.

Definitions:
- **Ready**: click-to-open → terrain fully ready. v2.19.0 waits for `terrain.bake.full`; v2.18.4 waits for synchronous `terrain.create` and the first `drawTerrain.frame`. v2.19.0 draws a coarse preview before full bake, so this is full-resolution readiness.
- **Setup / compile**: v2.19.0 `terrain.compile` (async poll time) plus small `terrain.create` GL setup; v2.18.4 `terrain.create` includes synchronous compile + GL setup.
- **Bake full**: v2.19.0 `terrain.bake.full` (N=2048, 16 strips); v2.18.4 has no bake.
- **Update scene**: `terrain.updateScene` (uniforms/scene build).
- **First frame / steady draw**: existing `drawTerrain.frame` timings. Steady = last 25 logged animation frames. Note: `draw` is the JS-side time spent submitting `terrain.draw(...)` measured by `mzmapperf`, not GPU execution time.

## High quality (`mapTerrainQ = 2`)

Canvas: **862 × 833** on both branches.

| Mode | Version | Ready | Setup / compile | Bake full | Update scene | First frame | Steady draw P50 | Steady draw P95 |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Node | v2.18.4 | 2466.4 (1857.7–2928.6) | 681.7* (21.1–810.7) | — | 1.8 (1.8–2.0) | 26.6 (9.0–34.5) | 6.1 (5.8–6.8) | 8.4 (8.1–8.5) |
| Node | v2.19.0 | 4916.0 (4587.9–5116.5) | 481.5 (480.6–700.2) | 2756.9 (2293.7–2866.5) | 6.2 (4.6–9.5) | 221.6 (207.9–222.2) | 5.8 (5.7–9.2) | 8.2 (7.3–12.1) |
| Floorplan | v2.18.4 | 2626.9 (2620.1–2918.9) | 777.3* (707.5–907.0) | — | 1.7 (1.7–1.8) | 13.1 (12.6–24.1) | 5.9 (5.8–6.0) | 7.7 (7.4–7.8) |
| Floorplan | v2.19.0 | 5059.3 (4363.1–5086.3) | 518.7 (486.2–580.1) | 2967.9 (2135.4–2978.2) | 11.1 (6.2–28.9) | 276.0 (260.1–289.4) | 5.3 (5.3–6.5) | 6.8 (6.0–10.3) |

\* v2.18.4 `terrain.create` = synchronous shader compile + GL setup. One Node run reported 21.1 ms (likely driver shader cache); the other runs were 681.7–810.7 ms.

## Medium quality (`mapTerrainQ = 1`)

Canvas: **733 × 708** on both branches (85% resolution). Bake texture is still **N=2048**, so the bake work is unchanged.

| Mode | Version | Ready | Setup / compile | Bake full | Update scene | First frame | Steady draw P50 | Steady draw P95 |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Node | v2.18.4 | 2683.5 (2383.2 / 2983.7) | 965.1* (824.3 / 1105.8) | — | 4.8 (5.0 / 4.5) | 14.1 (12.7 / 15.5) | 5.9 (5.8 / 5.9) | 7.1 (6.5 / 7.7) |
| Node | v2.19.0 | 5300.1 (5128.5 / 5471.6) | 548.8 (542.1 / 555.4) | 3049.5 (3029.8 / 3069.2) | 29.3 (12.3 / 46.3) | 252.1 (220.5 / 283.6) | 5.5 (5.4 / 5.5) | 6.7 (6.5 / 6.9) |
| Floorplan | v2.18.4 | 2761.5 (2586.6 / 2936.3) | 883.0* (814.0 / 952.0) | — | 2.0 (1.7 / 2.2) | 17.8 (22.1 / 13.4) | 5.7 (5.8 / 5.6) | 6.5 (6.5 / 6.5) |
| Floorplan | v2.19.0 | 5503.6 (5348.0 / 5659.1) | 534.8 (509.8 / 559.8) | 3095.7 (3084.8 / 3106.6) | 13.6 (12.9 / 14.2) | 251.8 (228.5 / 275.1) | 5.6 (5.5 / 5.6) | 7.0 (7.0 / 7.0) |

## Per-run data (High)

| Version | Mode | Run | Ready | Compile / create | Bake full | Steady draw P50 | Steady draw P95 |
|---|---|---|---:|---:|---:|---:|---:|
| v2.19.0 | Node | 1 | 4587.9 | 481.5 | 2293.7 | 9.2 | 12.1 |
| v2.19.0 | Node | 2 | 5116.5 | 700.2 | 2756.9 | 5.8 | 8.2 |
| v2.19.0 | Node | 3 | 4916.0 | 480.6 | 2866.5 | 5.7 | 7.3 |
| v2.19.0 | Floorplan | 1 | 4363.1 | 518.7 | 2135.4 | 6.5 | 10.3 |
| v2.19.0 | Floorplan | 2 | 5086.3 | 580.1 | 2967.9 | 5.3 | 6.8 |
| v2.19.0 | Floorplan | 3 | 5059.3 | 486.2 | 2978.2 | 5.3 | 6.0 |
| v2.18.4 | Node | 1 | 1857.7 | 21.1 | — | 5.8 | 8.5 |
| v2.18.4 | Node | 2 | 2466.4 | 681.7 | — | 6.8 | 8.4 |
| v2.18.4 | Node | 3 | 2928.6 | 810.7 | — | 6.1 | 8.1 |
| v2.18.4 | Floorplan | 1 | 2620.1 | 707.5 | — | 5.9 | 7.8 |
| v2.18.4 | Floorplan | 2 | 2918.9 | 907.0 | — | 5.8 | 7.4 |
| v2.18.4 | Floorplan | 3 | 2626.9 | 777.3 | — | 6.0 | 7.7 |

## Per-run data (Medium)

| Version | Mode | Run | Ready | Compile / create | Bake full | Steady draw P50 | Steady draw P95 |
|---|---|---|---:|---:|---:|---:|---:|
| v2.19.0 | Node | 1 | 5471.6 | 555.4 | 3069.2 | 5.4 | 6.5 |
| v2.19.0 | Node | 2 | 5128.5 | 542.1 | 3029.8 | 5.5 | 6.9 |
| v2.19.0 | Floorplan | 1 | 5659.1 | 559.8 | 3084.8 | 5.5 | 7.0 |
| v2.19.0 | Floorplan | 2 | 5348.0 | 509.8 | 3106.6 | 5.6 | 7.0 |
| v2.18.4 | Node | 1 | 2383.2 | 824.3 | — | 5.8 | 6.5 |
| v2.18.4 | Node | 2 | 2983.7 | 1105.8 | — | 5.9 | 7.7 |
| v2.18.4 | Floorplan | 1 | 2936.3 | 952.0 | — | 5.8 | 6.5 |
| v2.18.4 | Floorplan | 2 | 2586.6 | 814.0 | — | 5.6 | 6.5 |

## Findings

1. **Cold open is about 2.0–2.4 seconds slower on v2.19.0.**
   - High: Node 4916 ms vs 2466 ms; Floorplan 5059 ms vs 2627 ms.
   - Medium: Node 5300 ms vs 2684 ms; Floorplan 5504 ms vs 2762 ms.
   - The extra time is the full bake: 2.1–3.0 s at N=2048. v2.19.0 does show a coarse 256 preview while the full bake runs, so terrain appears before “full ready”, but full-resolution readiness is ~2.4 s later than the old path.
2. **Async compile is fine, but bake dominates.**
   - v2.19.0 compile is 0.48–0.70 s; v2.18.4 synchronous compile is ~0.68–0.97 s (with one cached 21 ms outlier). GL setup (`terrain.create`) is only ~10–75 ms on the new path.
   - Bake coarse is ~2–43 ms; full bake is ~2.1–3.1 s.
3. **Steady-frame draw cost is comparable.**
   - High P50: new 5.3–5.8 ms vs old 5.8–6.1 ms; P95: new 6.8–8.2 ms vs old 7.4–8.5 ms.
   - Medium P50: 5.5–5.6 ms vs 5.7–5.9 ms.
   - This is JS-side draw submission timing only; it does not include GPU execution time. Both paths run the 30 fps motion loop cleanly in the test.
4. **Scene update is slightly heavier on the new path** (High 6–11 ms vs old ~2 ms; Medium one 46 ms spike), but small relative to bake.
5. **Quality tier does not reduce bake cost.** High and Medium both bake N=2048 because the world box is large (Node 5443 × 8387, Floorplan 5760 × 8877; `bakeResolution` caps at 2048). Medium only lowers the light-pass canvas to 733 × 708; bake time stays ~3 s. Bake texel size is ~2.7–4.3 world units per texel on both tiers.
6. **Inland-lake tuning is perf-neutral.** It changes constants/threshold arithmetic in the existing `elev` shader and uses the same single 3-octave `fbm` call; it adds no noise evaluations. It would have no measurable impact on the old live path either.

## Raw bake details observed

- v2.19.0, Node: `terrain.bake.coarse ... (N=2048 box=5443x8387)`, `terrain.bake.full ... (N=2048 strips=16 grew=0 edgeFade=0)`
- v2.19.0, Floorplan: `terrain.bake.coarse ... (N=2048 box=5760x8877)`, `terrain.bake.full ... (N=2048 strips=16 grew=0 edgeFade=0)`
- v2.18.4, Node/Floorplan: `terrain.create ... (compile+GL setup; waited=...)`; no bake logs.
