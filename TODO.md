# Map Agent follow-up

- Phase 1 complete. World3D destinations and first-stop classification are documented in Technical.md.
- Phase 2 complete. Automatic first-stop gating, scoped suggestion merging, history settings and scene-driven weather are documented in Technical.md.
- Phase 3 complete. Known and suggested travel cards, plain-text templates and draft handling are documented in Technical.md.
- Phase 4 complete. Reversible World3D promotion, branch-local identities and relative placement are documented in Technical.md.
- Phase 5 complete. Synthetic travel replays and remaining narrative risks are documented in Technical.md.
- Phase 6 pavement, street geometry and prop trial implemented. Review dense outdoor attachment spacing, routes around unrelated lots, transit-only islands and building silhouettes in regular play. Preserve the three canonical modes.
- Manual Update World with configurable history depth. Only allow description updates by existing ID. No new places, renames, geometry or status changes. Consider physical damage and environmental changes separately later.
- Future continuity improvement. Include the latest scene date and time alongside the current location in the knownLocations injection. Omit weather. Keep this outside Phase 5.
- Later patch reserved for the developer’s KnownLocations token optimisation design. Do not truncate or redesign it in this patch.
- Keep the first-person lab frozen until explicitly reopened.
