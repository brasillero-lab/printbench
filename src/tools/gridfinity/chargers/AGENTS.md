# Porta-carregadores: agent guide

The editor at `/gridfinity/porta-carregadores/` makes one Gridfinity block for storing unplugged chargers. Preserve the seating of the feet and the band that touches the bed. With solid feet, keep a closed floor under every pin. Read the root [AGENTS.md](../../../../AGENTS.md) first.

## Parts

- Porta-carregadores (`chargers`) is the only printable part. Carregadores shows illustrative chargers in the preview.

## Sources of truth

- `core/grid.ts` defines defaults, limits, cell addresses and bed orientation. Each axis accepts 1 to 10 cells. Cells start at 45° and rotate in 45° steps. Drafts store quarter turns, with 0.5 for 45°. A removed cell is marked `off` and keeps its plug and rotation for when it comes back. The shared cell mask counts rows from the front, so convert with `activeMask` and `setOffCells`. A1 is back left, columns run along +X and rows along −Y. Coordinates are in mm, centred on the grid with Z up and the feet at Z = 0.
- `../core/spec.ts` defines the pitch and height units. `core/plugs.ts` holds the nominal plug profiles, seating depths, entry chamfers and example geometry. Clearance applies per side to pins, blades and the face recess, which also adds half the face tolerance.
- `ui/App.tsx` owns the tab draft. `core/draft.ts` retains invalid sizes without resizing the grid. Selection, charger visibility and lift stay out of the saved grid. Keep grid settings and totals in `ui/Controls.tsx`. Plug and rotation edits belong to the selection in `ui/CellEditor.tsx`, anchored by `ui/Cells.tsx`.
- In `ui/selection.ts`, clicking replaces the selection, Ctrl or Command toggles a cell and Shift selects the rectangle from the anchor. Resizing or removing cells ends the selection. Cells are removed only in the Células mode, through the shared `CellPaintOverlay`, or in the 2D grid. That mode turns off cell selection and hides the example chargers.

## Construction

- `core/holder.ts` uses the solid bin without a lip. Keep one foot per remaining cell and a continuous top. Outer corners are rounded. An inner corner is square and set back half the bin gap, so its walls line up with the neighbours' and a bin still fits in the removed cell. Cut each rotated profile about its cell centre. A blank cell stays solid. With recessed feet, a bore too deep to leave a wall above the recess goes all the way through, so no sliver remains on the slope. The pin tips still end above the bed. Bridged steps close the ceiling around these bores.
- Canal entre células (`grooves`) gives the top 3 mm of each cell the outline of a separate bin. Its outside edges stay flush with the block, so the groove is always the nominal bin gap.
- Cells are built one by one from templates and stitched. The template key must include everything that changes a cell's outline. `buildHolderRegionDirect` builds the same block from the whole outline, as the fallback and the test reference.
- Preview and export share the holder construction in `worker/build.ts`. Use Manifold for the sample plugs too. Labels, picking targets and selection outlines belong to the viewport.

## Validation and export

- Reject malformed grids and out-of-range active clearances. Refuse a grid with no cells or with loose parts. Loose parts still preview, so the scene can show the problem. Two cells may face each other across an open corner when the rest of the block joins them, because their round corners never touch. Export centres what is left of the grid. A blank grid retains its inactive clearance. Warn on bed overflow and turn the holder 90° when needed to fit.
- Certify one flat, closed object with `exportMesh` for both 3MF and STL. The block is for storage only. Physical fit is still in beta.

## Tests

- `core/holder.test.ts` checks literal sections through feet, pin holes and recesses, topology, plug and baseplate collisions, address preservation and exported contents. At minimum clearance, every profile must take the largest plug its drawing allows.
- `core/cells.test.ts` checks removed cells and grooves, including the match between the stitched and whole-outline constructions and the wall between each plug and the groove at maximum clearance.

## Performance

- `../bench/chargers.bench.ts` measures mixed 6 × 6 and 10 × 10 grids, the larger one also with recessed feet and with removed cells and grooves, and sets the budgets. After building, run `TMPDIR=/var/tmp node scripts/smoke-nav.mjs --no-build --chargers`. Set `CHARGER_BENCH=1` to measure edits and the 3MF download with examples visible.
