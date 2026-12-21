# Sofa: agent guide

The sofa tool at `/sofa/<part>/` generates a cup holder tray and hinged flaps that join with a rail and groove. The user printed and tested the sketch. Its values may change only with a new physical test. Read the root [AGENTS.md](../../../AGENTS.md) first.

## Parts

- Bandeja (`tray`) has cup recesses and closed-end V-grooves on both long sides.
- Aba articulada (`chain`) has print-in-place hinges between bars. Each end can carry a rail, a groove or neither. The flap prints flat with chamfers up.
- The Original hinge (`sketch`) uses the bar's own stock as the pin. Com colares (`collar`) has a full pin held by collars.
- Conjunto (`set`) exports one tray and two flaps on one bed in a single 3MF.

## Sources of truth

- The sketch defaults come from `references/sofa-sketch/Sofa cup holder.scad:6-18` and `references/sofa-sketch/Sofa chain.scad:7-39,218-221`. Write original code from the design.
- `core/params.ts` holds user settings and defaults. `chainDims()` derives the flap dimensions. Fixed conventions and setting ranges live in `core/conventions.ts`.
- `core/connector.ts` is the single source of the V-groove, the rail with its clearance and the seating transform shared by geometry and tests. Both parts share `thickness` so the rail and groove align at mid-thickness.
- Dimensions are in millimetres and bend angles in degrees. The hinge axis runs along Y. The parts lie flat in XY with Z up.

## Construction

- Preview pieces in `core/pieces.ts`, `core/trayPieces.ts` and `core/chainPieces.ts` come from a short Manifold build of the part. Their assembly must match the whole solid without cracks.
- **A cut through a changing profile can open a seam.** The ends and repeated sections must cover the entire cup or hinge feature. Cut outlines must match.
- During a drag, the last pieces available for the same gesture stay visible until the new shape arrives.

## Validation and export

- `core/validation.ts` checks each setting's range and the geometric limits it affects. These include the cup floor, bar stock, bend angle, hinge spacing and rail length against the closed groove.
- Exports build and certify the whole solid with `buildTray` or `buildChain`. Strict certification allows no `finMax` exception. A fin or mesh defect requires a geometry fix.

## Tests

- Mark literal expectations with `// sketch` or `// design` to distinguish measured values from design choices.
- Tray tests cover the envelope, corners, grooves, closed ends, cup floor, wall, rim and top chamfer.
- Rail fit tests cover both tray sides and flap-to-flap joints. Shifts along Y and Z must cause collisions.
- `hinge.test.ts` covers collars and `sketchHinge.test.ts` covers the original hinge. Both styles need pin and knuckle slices, per-bar genus, shell count, zero-angle clearance and axial capture. In both bend regimes, every joint must move freely just before the stop and collide just past it. A 3MF round trip must preserve one closed shell per bar.
- `core/pieces.test.ts` and `worker/previewPieces.test.ts` check preview equivalence.

## Performance

- `bench/cases.ts` covers trays and flaps up to the largest supported flap. The flap cases use collar hinges except for `sofa-chain-side-original`, which measures the default hinge. `bench/budgets.ts` holds the budgets. Run browser checks with `scripts/smoke-sofa.mjs`.
- Node measures the preview jobs in series. In the editor, a length edit can reuse the pieces already on screen. A new width or bend angle measures the cost of cutting pieces in parallel. Returning to a recent shape can hide that cost.
