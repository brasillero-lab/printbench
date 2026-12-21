# Performance

## User targets

- The target time from an edit to the preview on screen is about 150 ms for common configurations and up to 500 ms for heavy configurations.
- During an export, the interface and the preview must stay responsive. The progress and cancel rules are in [printbench interface](design-system.md).

## How to compare two versions

Time in the editor measures the user's wait. The Node benchmark finds regressions under repeatable conditions. **A case may pass the benchmark and take too long to reach the screen.**

A comparison needs the same edit, the same parameters, and the same machine on both versions. If the case changed, remeasure the previous version with the new parameters. Machine load may vary between runs and hide small differences.

The first preview may include loading the geometry kernel, loading fonts, and compiling shaders. Returning to a recent value may measure only cached mesh reuse.

The reference machine uses an Intel Core i5-14500T with Linux and Node 24. Variation between runs depends on the case. Variation may be larger in the browser with software rendering.

## How to read the benchmark

`pnpm bench` compares Node timings with each tool's budgets. The "Performance" section of `src/tools/<tool>/AGENTS.md` lists where to find the cases, the budgets, and the browser measurement steps.

- `BENCH_ONLY` filters cases by ID. `BENCH_RUNS` sets the number of runs. **A filter that matches nothing may pass without measuring anything.** Only cases in the output count.
- The benchmark loads the geometry kernel before a case's first preview runs. The next edit may need a new build even with the cache available.
- Node runs tasks in series. The parallel duration estimate depends on how tasks spread across workers. One long task may delay the preview even when the sum of task times drops.
- `export` includes building at final resolution, certification, and writing the 3MF. The total median may differ from the sum of the `build` and `encode` medians.

The failure limit accounts for machine speed and a noise margin. If a metric exceeds the limit, the benchmark repeats the case and keeps the lowest time for each metric. The preview and the export on the same row may come from different runs.

## Time from edit to screen

Open "N triângulos · X ms", the triangle count and duration label, to see the time of each stage. Timing starts at the input event timestamp, even when the page handles the event late. Without recent input, timing starts at the preview request or at a mount with cached data. The timer stops at the first `requestAnimationFrame` after drawing the new scene. That timestamp estimates when the frame reached the screen.

- "Motor 3D (o worker mais lento)", the slowest 3D engine worker, tracks the last worker response to arrive. Its task may have started later than other tasks. If the task was running before the edit, only the wait for the current edit counts toward the total.
- "Soma dos workers", the worker sum, adds simultaneous work and may exceed the total.
- "Workers em paralelo", parallel workers, counts the timing records that arrive. One worker may send more than one record.
- "Últimas edições", recent edits, covers previews from an input. The timer discards measurements that include time with the tab hidden.
- "Último arraste", last drag, groups edits close in time. The worst interval between previews and the skipped edit count show stutters missing from the median.

**Two edits may show the same text.** In automated measurements, a change to `data-trace-id` on `[data-preview-stats]` marks a new `data-total-ms` reading. The numbering restarts when the editor changes. The first WebGL data upload may come from an overlay while the old mesh remains on screen.

## How to interpret profiles

- **The geometry kernel defers boolean operations.** Time in `status()`, `boundingBox()`, or `getMesh()` may come from the previous construction. Force evaluation of the result before stopping the timer when measuring an isolated operation. For example, `numTri()` forces evaluation.
- A detailed template may be cheap to copy and expensive to join to the rest of the solid. The cost of a boolean operation grows with the triangle count of the inputs and the output.
- Edit time may grow without changes to the mesh. For example, recreating an overlay material on every move may force the browser to recompile the shader.
- A large increase in certification time may mean the mesh needs reconstruction. Thin triangles at joints may degenerate during conversion to Float32.
- Reusing a mesh across copies saves build work, but 3MF compression processes each object's data.

## Gate tests and deep tests

`pnpm test` runs the gate cases. `pnpm test:deep` runs only the broad sweeps. A smaller gate case may cover the same branch if it keeps the conditions that cause the failure. The same defect must make the gate case and the sweep fail for the same reason. Without the defect, both must pass.

## Browser in CI

The `browser` job tests the production build with software rendering. The timings include CPU contention between drawing and the workers. An export that starts after a series of moves may compete for resources with queued frames. That contention drops once the scene stops changing.
