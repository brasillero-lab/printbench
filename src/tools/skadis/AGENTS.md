# Painel perfurado: agent guide

The pegboard tool at `/painel/<part>/` generates accessories for a SKÅDIS pegboard. The board patch is for preview only. The UI must identify the tool as beta until test prints confirm the fit. Read the root [AGENTS.md](../../../AGENTS.md) first.

## Parts

- Gancho (`hook`) and Corpo de prova (`test`) each use one slot. The test piece can print alone or in a series.
- Pote (`cup`) and Prateleira (`shelf`) each use two slots.

The site calls the board "Painel perfurado". User-facing copy says "compatível com SKÅDIS".

## Sources of truth

- `core/conventions.ts` defines the board dimensions, fixed engagement values and setting ranges. The slot outline, row grid and board patch in `core/board.ts` share those dimensions.
- `core/engagement.ts` defines the tongue and foot, seat depth, foot depth and entry lift. The tongue's lower corners rest on the slot's lower arc.
- `core/params.ts` holds defaults and accessory settings. All accessories share `FitSettings`.
- Installed coordinates are in millimetres. The origin is the engaged slot's centre on the front face. X runs across the slot, Y points toward the wall and Z points up.

## Construction

- All accessories share the tongue template at every engaged slot. The hook and test piece share the same section (`tongueSection`).
- `core/placement.ts` holds one bed basis per part (`bedBasis`). The print matrix, analytic print bounds and label face all come from it.
- The worker needs the font in `core/label.ts` before engraving a test piece. UI renders never read font state.

## Validation and export

- `core/validation.ts` checks ranges, the hook opening, the cup's tongue roots on the flat back wall and the shelf's edge margin. The lifted tongue and foot must pass through the slot together.
- `core/layout.ts` checks bed fit in print orientation. **Bed overflow blocks only the test series export.** The preview and single-part export stay available.
- Exports use strict certification. The hook and test piece print on their side without supports. The cup and shelf print upright with supports only under the tongues. A series places the named 3MF objects side by side.

## Tests

- The slot template in `test/helpers.ts` circumscribes the nominal capsule. A seated part has zero overlap and any measured overlap is a real collision.
- `core/mating.test.ts` checks every accessory. A straight pull or drop must collide. The entire insertion path must be clear, including the lift, push and drop. Swept volumes cover the gaps between samples. The gate covers the default fit and the tightest fit on the cup. The deep sweep covers every extreme fit on every accessory.
- `core/engagement.test.ts` checks the seat, entry lift and tongue template independently of vertex order.
- `core/parts.test.ts` checks slices, genus, the hook tip's flat, analytic bounds against the solids, bed bases as proper rotations and the label on the face that prints up.
- `worker/build.test.ts` and `worker/client.test.ts` cover 3MF round trips, series layout, one preview job per worker, font warm-up and rejection of stale previews.

## Performance

- `bench/cases.ts` covers the hook, cup, shelf and engraved test series. `bench/budgets.ts` holds the budgets. Run browser checks with `scripts/smoke-skadis.mjs`.
- Node estimates preview time from the slowest job. The board patch can take longer to triangulate than the accessory. Its job counts toward preview time, but the triangle count covers only the printable parts.
- Warming all workers with the kernel and label font at startup delays the first preview. The first engraving can still include font loading.
