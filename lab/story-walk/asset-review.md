# Meziverse local asset review

## Public asset pack candidates

- Quaternius Downtown City MegaKit Standard. The preview uses Building_Small_1, Building_Medium_2_001, Building_Large_2, Street_2Lane and their referenced maps and buffers. The included License_Standard.txt and https://quaternius.com/packs/downtowncitymegakit.html specify CC0.
- Quaternius Medieval Village, Fantasy Props, Modular SciFi and Sci-Fi Essentials Standard. Each local License_Standard.txt specifies CC0. These are future candidates.
- Elbolilloduro Car_01, Car_03 and Car_05 exterior models. https://elbolilloduro.itch.io/cars lists CC0. Preserve provenance and check visible emblems and embedded art before release. Do not extrapolate to other packs.
- The procedural street elements and shop panels are part of the code. Keep the Three.js MIT notice with the loader and utilities. The original Restaurant_J signs are excluded.

## Local or integrated use

Meh.Poly Bench_Park, Park_Lamp and Truck_Taco are used in the test. Both kits allow use in projects and prohibit redistribution of the assets themselves even after modification. Replace or supply via a private local library for a public pack.

The RPG collection has 15 matching licence bodies. Each permits distribution of models and embedded PBR textures within projects, including games and mods. Standalone stock redistribution of raw or slightly modified assets is prohibited. No AI training, distillation or fine-tuning with meshes, textures or derived renders. No endorsement. Attribution optional. Keep these out of standalone public packs. For public source that exposes downloadable originals, seek publisher clarification before inclusion. Leave the local library outside served folders and load only selected content.

| Group | GLBs | Suggested role |
| --- | ---: | --- |
| Fantasy village and citadel | 55 | Landmark exteriors |
| Gothic and necropolis | 36 | Architecture independent of mood |
| Orbital and alien | 28 | Stations and colonies |
| Modular interior kits | 78 | 13 pieces each for timber, stone, cavern, desert, crypt and orbital rooms |
| Fantasy props | 57 | Furnishings and environment |
| Gothic props | 27 | Rare focal objects, average about 41k mesh triangles each |
| Sci-fi props | 19 | Consoles, machinery and airlocks |

## Suggested placement rules

Use era, architecture, region and place function to select geometry. Apply time, weather and mood independently. Horror can use a modern apartment, medieval inn or orbital corridor. Avoid guessing the built setting from horror alone.

Use one persistent place ID across the map, street entrance and chat. Keep suggested locations distinct from established ones until confirmed. Give closed facades no entry affordance until a destination exists. Use nonverbal traffic symbols and separate localised business names. Stream one selected room on entry and release unused textures on exit.
