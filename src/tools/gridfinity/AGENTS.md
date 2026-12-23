# Gridfinity: agent guide

The Gridfinity tool at `/gridfinity/<part>/` generates bins, baseplates, lids and drawer chests. Mating surfaces must fit parts built to the Gridfinity standard. Read the root [AGENTS.md](../../../AGENTS.md) first.

## Parts

- The parts are Caixa (`bin`), Base (`baseplate`), Tampa (`lid`) and Gaveteiro (`drawers`). The UI must identify Gaveteiro as beta until test prints confirm the fit.
- [Porta-carregadores](chargers/AGENTS.md) (`chargers`) has a dedicated editor and uses the solid bin and its feet.
- Conjunto (`PartSet` in `core/project/set.ts`) groups parts and quantities for export.

## Sources of truth

- `core/spec.ts` defines the interface dimensions. Change them only to fix a proven mismatch with the Gridfinity standard.
- Keep dimensions that ensure consistency or compatibility fixed. Design conventions and adjustable defaults live in `core/conventions.ts`. Only documented printing tolerances apply. Label numerical tolerances as such.
- `core/bin.ts`, `core/baseplate.ts`, `core/lid.ts` and `core/drawers.ts` define each part's parameters and defaults. The rules in `core/project/` enforce the limits.
- Parameters, storage and logic use grid units. Height includes the foot and excludes the lip. The editor also shows and accepts millimetres.
- `core/project/snapshot.ts` and `core/project/set.ts` define the saved formats. Files from other builds may be refused. Do not add migrations or legacy fixtures until the user closes v0.

## Construction

- Compartment and wall settings follow stable IDs in `core/layout.ts`. Removing a wall or compartment removes its settings in the same undo step.
- Recessed feet share `footRecess` in `core/bin.ts` across bins, lids and the charger holder. Lids and the holder have no hollow feet because they have no cavity. Vase mode refuses recessed feet.
- A hole that opens into a recess needs `bridgeSteps` in `core/bridgeSteps.ts`. It closes the ceiling around the holes in steps. Each step is thicker than the thickest layer allowed, or the slicer can skip one. Every bridge must end on material of the layer below. `core/bridgeSteps.test.ts` checks that on the finished solid.
- `bodyHeight()` is the single source of body height. All holes share one cutter system and footprint validation.
- `seatedFootZOnBin` and `seatedFootZOnBaseplate` derive seating from the profiles.
- Both sides of a baseplate seam have female joints. Neither side protrudes beyond the cut (`core/joints.ts`).
- Every layer of a vase body must have a single contour. Preview, export and tests all use `checkVaseContour` in `core/vase.ts`.

## Validation and export

- The rules in `core/project/` produce diagnostics and verified repairs. `preflight.ts` rejects sizes above computation limits before any plan allocates memory.
- Set exports in `worker/sets.ts` build each distinct part once and place every copy. A set can export as one 3MF or one 3MF per bed in a ZIP.

## Tests

- Fit tests cover bins on baseplates, stacked bins, plates in slots and connectors.
- `core/construction.test.ts` checks optimized constructions against their reference solids.

## Performance

- `bench/cases.ts` covers bins, lids, drawer chests, baseplates and a set export. `bench/budgets.ts` holds their budgets. Node estimates elapsed time with simulated workers. The CI log covers all tools, but the JSON file from `BENCH_OUT` contains only Gridfinity results.
- `BENCH_ONLY=rules pnpm bench` measures validation. The budget in `bench/rules.ts` applies to the 95th percentile of `pass`, including repair checks and message formatting. Seating and joint plans are already available then. Their cost appears under `plans`. A pending font can make validation skip text checks.
- This tool owns `src/app/[locale]/bench/` and `scripts/bench-browser.mjs`. `TMPDIR=/var/tmp pnpm bench:browser --only bin-heavy --runs 3` measures real workers without rendering. Each sample starts with a new client warmed up on the default bin. The `main` column reports the median of the longest main-thread task per export. Only tasks the browser reports as long tasks count.
- `TMPDIR=/var/tmp pnpm bench:browser --app` drives the editor. Use `--only bin,resize` for bin handles or `--only app,plate-resize,plate-paint` for baseplate handles and cell painting. The first group in each list sets up the part. In `scripts/bench-browser.mjs`, `shown` measures time to the last stats change and `painted` includes two more frames. One split baseplate preview can post several build messages with the same revision.
- `TMPDIR=/var/tmp pnpm bench:browser --profile bin-heavy` saves CPU profiles in `bench-results/`. Use `--app --profile app` to include the editor. Profiles of temporary export workers that have already exited are unavailable.
- `bench/chargers.bench.ts` holds the charger case and its budgets. Run `node scripts/smoke-nav.mjs --no-build --chargers` for its browser checks.
- Browser checks live in `scripts/smoke-bin.mjs`, `scripts/smoke-base.mjs` and `scripts/smoke-diagnostics.mjs`. `smoke-bin.mjs` checks the compartment popover one keystroke at a time. CI runs `smoke-bin.mjs --tab-text-only` to catch stale label text in the compiled editor.
