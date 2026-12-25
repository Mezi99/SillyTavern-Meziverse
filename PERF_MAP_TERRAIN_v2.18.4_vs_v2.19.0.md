# Map terrain performance comparison — v2.18.4 vs v2.19.0

Date: 2026-12-25
Branches compared:
- **v2.18.4** — `main` @ `3afdf07` (previous single-pass live terrain shader for Node/Floorplan; Diorama uses tile ground)
- **v2.19.0** — `MapAddons_Module` @ `1f3f961` (current branch: baked height/field texture + light pass, async compile, 16-strip bake, live detail at zoom)

Diorama was intentionally not timed: on v2.18.4 its ground is pre-rendered tiles (instant), on v2.19.0 it uses the new terrain engine. Node and Floorplan are the like-for-like terrain comparison; Diorama follows the new baked path.

## Test setup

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
