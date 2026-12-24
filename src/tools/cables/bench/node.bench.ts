/// <reference types="node" />
import { it, expect } from "vitest"
import { loadKernel } from "@/shared/geometry/kernel"
import { median, speedProbe } from "@/shared/test/speedProbe"
import { defaults } from "../core/params"
import { buildExport, preview } from "../worker/build"

const runs = Number(process.env.BENCH_RUNS ?? 5)
const margin = Number(process.env.BENCH_MARGIN ?? 1.15)
const budgets = {
  "cables-default": { preview: 4, export: 22 },
  "cables-large": { preview: 18, export: 98 },
}
const only = process.env.BENCH_ONLY?.split(",")
const cases = {
  "cables-default": defaults,
  "cables-large": {
    ...defaults,
    count: 16,
    diameter: 12,
    opening: 10,
    extension: 2,
    height: 40,
    mount: "screws" as const,
  },
}
for (const id of Object.keys(cases) as (keyof typeof cases)[]) {
  const params = cases[id]
  const budget = budgets[id]
  it.skipIf(only && !only.includes(id))(id, async () => {
    const wasm = await loadKernel()

    function measure() {
      const start = performance.now()
      const mesh = preview(wasm, params)
      const split = performance.now()
      const out = buildExport(
        wasm,
        params,
        { bedWidth: 360, bedDepth: 360 },
        "3mf"
      )
      return {
        preview: split - start,
        export: performance.now() - split,
        triangles: [mesh.indices.length / 3, out.triangles],
      }
    }
    measure()
    const speed = Math.min(4, Math.max(0.5, speedProbe(wasm) / 118))
    function sample() {
      const samples = Array.from({ length: runs }, measure)
      return {
        preview: median(samples.map((s) => s.preview)),
        export: median(samples.map((s) => s.export)),
        triangles: samples[0].triangles,
      }
    }
    const result = sample()
    const limit = {
      preview: budget.preview * speed * margin,
      export: budget.export * speed * margin,
    }
    if (result.preview > limit.preview || result.export > limit.export) {
      const retry = sample()
      result.preview = Math.min(result.preview, retry.preview)
      result.export = Math.min(result.export, retry.export)
    }
    console.log(id, result, { speed })
    expect(result.preview).toBeLessThan(limit.preview)
    expect(result.export).toBeLessThan(limit.export)
  })
}
