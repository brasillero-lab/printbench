import { expect, it } from "vitest"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { loadKernel } from "@/shared/geometry/kernel"
import {
  createHolderCellCache,
  previewRegions,
  type HolderCellCache,
} from "../chargers/core/holder"
import { buildExamples, encode, preview } from "../chargers/worker/build"
import { HOST_PROBE_MS } from "./budgets"
import type { Grid } from "../chargers/core/grid"
import { carvedGrid, chargerGrid, types } from "./chargerGrid"
import { median, speedProbe } from "./measure"

const BENCH_WORKERS = 4

function runParallelPreview(
  wasm: Awaited<ReturnType<typeof loadKernel>>,
  grid: ReturnType<typeof chargerGrid>,
  caches: HolderCellCache[],
  includeExamples: boolean
) {
  const regions = previewRegions(grid, BENCH_WORKERS)
  const times: number[] = []
  let triangles = 0
  regions.forEach((region, i) => {
    const t0 = performance.now()
    const mesh = preview(wasm, grid, region, caches[i])
    if (includeExamples && i === 0) buildExamples(wasm, new Set(types))
    times.push(performance.now() - t0)
    triangles += mesh.indices.length / 3
  })
  const loads = new Array<number>(
    Math.min(BENCH_WORKERS, Math.max(1, regions.length))
  ).fill(0)
  for (const dt of times) {
    let minIdx = 0
    for (let i = 1; i < loads.length; i++)
      if (loads[i] < loads[minIdx]) minIdx = i
    loads[minIdx] += dt
  }
  return {
    makespan: Math.max(...loads),
    serial: times.reduce((a, b) => a + b, 0),
    triangles,
  }
}

it.each([
  { side: 6, suffix: "", preview: 70, warm: 40, export: 560 },
  { side: 10, suffix: "", preview: 110, warm: 50, export: 1190 },
  { side: 10, suffix: "-recessed", preview: 170, warm: 60, export: 1350 },
  { side: 10, suffix: "-carved", preview: 180, warm: 65, export: 1700 },
])("chargers-$side x $side$suffix", async (budgets) => {
  const { side, suffix } = budgets
  const name = `chargers-${side}x${side}${suffix}`
  if (
    process.env.BENCH_ONLY &&
    !process.env.BENCH_ONLY.split(",").includes(name)
  )
    return
  const wasm = await loadKernel()
  const grid: Grid =
    suffix === "-carved"
      ? carvedGrid(side)
      : { ...chargerGrid(side), footStyle: suffix ? "recessed" : "solid" }
  const rotated = {
    ...grid,
    cells: grid.cells.map((c, i) =>
      i === 0 ? { ...c, turn: (c.turn + 1) % 4 } : c
    ),
  }
  // Warm up kernel & JIT once.
  preview(wasm, grid, previewRegions(grid, BENCH_WORKERS)[0])
  const probe = speedProbe(wasm)
  const results = Array.from(
    { length: Number(process.env.BENCH_RUNS ?? 3) },
    () => {
      const workerCaches = Array.from({ length: BENCH_WORKERS }, () =>
        createHolderCellCache()
      )
      const cold = runParallelPreview(wasm, grid, workerCaches, true)
      const warm = runParallelPreview(wasm, rotated, workerCaches, false)
      const t0 = performance.now()
      const { triangles } = encode(wasm, grid, DEFAULT_BED_AREA, "3mf")
      return {
        preview: cold.makespan,
        serial: cold.serial,
        warm: warm.makespan,
        export: performance.now() - t0,
        triangles,
        previewTriangles: cold.triangles,
      }
    }
  )
  const factor =
    (Math.max(probe, speedProbe(wasm)) / HOST_PROBE_MS) *
    Number(process.env.BENCH_MARGIN ?? 1.15)
  const prevMs = median(results.map((r) => r.preview))
  const serialMs = median(results.map((r) => r.serial))
  const warmMs = median(results.map((r) => r.warm))
  const expMs = median(results.map((r) => r.export))
  console.log(
    `${name} preview ${prevMs.toFixed(1)} ms (serial ${serialMs.toFixed(1)} ms, ${results[0].previewTriangles} tris) | warm ${warmMs.toFixed(1)} ms | export ${expMs.toFixed(1)} ms (${results[0].triangles} tris)`
  )
  expect(prevMs).toBeLessThan(budgets.preview * factor)
  expect(warmMs).toBeLessThan(budgets.warm * factor)
  expect(expMs).toBeLessThan(budgets.export * factor)
})
