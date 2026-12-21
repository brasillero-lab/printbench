# Performance

## User targets

- From an edit to the preview on screen, the target is about 150 ms for common configurations and up to 500 ms for heavy ones.
- During an export, the interface and the preview must stay responsive. The progress and cancel rules are in [printbench interface](design-system.md).

## How to compare two versions

The time in the editor measures the user's wait. The Node benchmark helps locate regressions under repeatable conditions. **A case can pass the benchmark and still take too long to reach the screen.**

A comparison needs the same edit, the same parameters and the same machine on both versions. If the case changed, the previous version's time must come from a measurement with the new parameters. Machine load can vary between runs and hide small differences.

The first preview can include loading the geometry kernel and the fonts, plus compiling the shaders. Going back to a recent value may only measure the reuse of a cached mesh.

The reference machine uses an Intel Core i5-14500T with Linux and Node 24. Variation between runs depends on the case and can be larger in the browser with software rendering.

## How to read the benchmark

`pnpm bench` compares the Node timings with each tool's budgets. In `src/tools/<tool>/AGENTS.md`, the "Performance" section says where to find the cases and budgets and how to measure in the browser.

- `BENCH_ONLY` filters the cases by ID and `BENCH_RUNS` sets the number of runs. **A filter that matches nothing can pass without measuring anything.** Only the cases that appear in the output count.
- A case's first preview already finds the kernel loaded. The next edit may need a new build even with the cache available.
- Node runs the tasks in series. The estimate of the parallel duration depends on how the tasks spread across the workers. One long task can delay the preview even if the sum of the times goes down.
- `export` includes the build at final resolution, certification and writing the 3MF. The median of the total can differ from the sum of the `build` and `encode` medians.

The limit that fails the test accounts for the machine's speed and a margin for noise. If a part exceeds the limit, the benchmark repeats the case and keeps the lowest time for each metric. The preview and the export on the same row can come from different runs.

## Time from edit to screen

Open "N triângulos · X ms" (N triangles · X ms) to see the time of each stage. Timing starts at the timestamp of the input event, even when the page is slow to handle it. Without recent input, it starts at the preview request or at a mount with cached data. The timer stops at the first `requestAnimationFrame` after the new scene is drawn. That mark estimates when the frame reached the screen.

- "Motor 3D (o worker mais lento)" (3D engine, the slowest worker) follows the last response received. Its task may have started later than the others. If the task was already running, only the current edit's wait counts toward the total.
- "Soma dos workers" (worker sum) includes simultaneous work and can exceed the total. "Workers em paralelo" (parallel workers) counts the timing records received. A worker can send more than one record.
- "Últimas edições" (recent edits) covers the previews tied to an input. The timer discards measurements that span a period with the tab hidden.
- "Último arraste" (last drag) groups edits that are close in time. The worst interval between previews and the count of skipped edits help spot stutters that the median hides.

**Two edits can show the same text.** In automated measurements, a change of `data-trace-id` on `[data-preview-stats]` means there is a new `data-total-ms` reading. The numbering restarts when the editor changes. The first data upload to WebGL can come from an overlay while the old mesh is still on screen.

## How to interpret profiles

- **The geometry kernel defers boolean operations.** The time attributed to `status()`, `boundingBox()` or `getMesh()` can come from the previous construction. To isolate an operation, a call to `numTri()` forces the evaluation of the result before the timer stops.
- A detailed template can be cheap to copy and expensive to join to the rest of the solid. The cost of booleans grows with the number of triangles in the input and the output.
- An edit's time can grow even without changes to the mesh. For example, recreating an overlay's material on every move can force the browser to recompile the shader.
- A jump in certification time can mean that the mesh now needs reconstruction. Very thin triangles at the joints can degenerate in the conversion to Float32.
- Reusing a mesh across copies saves build work. The 3MF compression still processes each object's data.

## Gate tests and deep tests

`pnpm test` runs the gate cases. `pnpm test:deep` runs only the broad sweeps. A smaller configuration can exercise the same branch if it keeps the conditions that cause the failure. The same defect must make the short case and the sweep fail for the same reason. Without the defect, both must pass.

## Browser in CI

The `browser` job tests the production build with software rendering. The timings include CPU contention between drawing and the workers. An export started right after a series of moves can compete for resources with frames still in the queue. That contention drops once the scene stops changing.
