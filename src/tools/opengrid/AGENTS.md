# openGrid: agent guide

The openGrid tool at `/opengrid/<part>/` generates wall boards and the pieces that mount on them or join them. Boards must accept official and community accessories. They follow nominal dimensions without added clearance. Read the root [AGENTS.md](../../../AGENTS.md) first.

## Parts

- Placa (`board`) has square cells. The Lite profile is the front portion of the Full profile.
- Snap (`snap`) attaches accessories to a cell.
- Pino de borda (`peg`) joins boards along an edge.
- Teste de encaixe (`kit`) offers sample boards, labelled snaps with different clearances and a peg.

## Sources of truth

- `core/dimensions.ts` defines the dimensions shared by geometry and validation. "CAD" marks measurements and "community" marks cross-checked values.
- `core/params.ts` defines `OpenGridPart`, defaults and ranges. The board, snap and kit share `board.variant`.
- Dimensions are in millimetres. The board lies wall side down at z = 0. The snap sits on the cell axis with its insertion end at z = 0. For the peg, s runs along the board edge (x) and u across the seam (y). The seam is at u = 0.

## Construction

- In `core/board.ts`, all cutter copies must stay pairwise disjoint. **Their bounding boxes can overlap even when the solids do not.** Openings must match the intersection of their face extrusions. Slots must match the prism of their wall outline.
- On irregular boards (`core/mask.ts`), slots need an exposed edge spanning two cells. Chamfers belong only on convex outer corners and screws only at crossings surrounded by active cells.
- Preview strips together must match the whole board. A screw hole or slot on a seam extends into both strips. The strips never divide the exported solid.
- On split boards (`core/split.ts`), seam corners stay square. Each pair of facing slots takes one peg when pegs are included.
- The snap and board share `FRAME_PROFILE` and the corner cuts. Clearance moves only the body's faces. The lip and nub tips stay fixed to preserve the click. The optional label stays inside the solid core on the insertion end (`core/snap.ts`).
- One peg fits both variants. Its offset applies in the plane of the measured outline (`core/peg.ts`).
- `core/layout.ts` defines the distinct pieces and copy positions. The preview builds each distinct piece once and shows every copy where it prints.

## Validation and export

- `core/validation.ts` rejects out-of-range parameters, empty kits, invalid cuts and masks with no active cells, disconnected regions or diagonal pinches. If screws are requested, at least one internal crossing must survive the cuts.
- Bed overflow warns without blocking the single 3MF. The layout rotates by a quarter turn if needed to fit. The snap prints front face down.
- Split boards export with any requested seam pegs in a single 3MF or one 3MF per bed in a ZIP.

## Tests

- `core/board.test.ts` checks both variants against hand-computed widths, areas and corner cuts. Each cell opening and screw hole adds one to the genus. **An enclosed gap in the grid adds another hole.** The tests also check cutter separation and strip equivalence. The board must match the slab minus the union of the cutters.
- Snap and peg slices must match the measured outlines at the requested clearances and offsets. `core/snap.test.ts` checks the body and nubs against their reference solids.
- `core/fit.test.ts` checks that a seated snap collides when pulled, pushed or shifted. The peg across two boards collides only beyond its play.
- Kit and peg batch exports must keep all named objects flat, separate and inside the bed for the tested layouts.

## Performance

- `bench/cases.ts` covers whole, irregular and split Full boards, a Lite board, the Full snap and the engraved fit kit. `bench/budgets.ts` holds the budgets. Run browser checks with `scripts/smoke-opengrid.mjs`.
- Node estimates preview time by scheduling jobs across simulated workers. A kit or split board can have more jobs than workers. The editor records one timing per job.
- **Welding preview strips by position can leave open edges.** Neighbouring strips can triangulate the same seam differently even when their outlines match.
