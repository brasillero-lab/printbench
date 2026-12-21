/// <reference types="node" />
import { it, expect } from "vitest"
import { loadKernel } from "@/shared/geometry/kernel"
import { median, speedProbe } from "@/shared/test/speedProbe"
import { defaults } from "../core/params"
import { buildExport, preview, createAssemblyPreview } from "../worker/build"
import { large, assembled } from "./cases"

const runs = Number(process.env.BENCH_RUNS ?? 5)
const margin = Number(process.env.BENCH_MARGIN ?? 1.15)
const budget = { preview: 19, export: 110 }
const only = process.env.BENCH_ONLY?.split(",")
for (const [id, params] of Object.entries({
  "pull-default": defaults,
  "pull-large": large,
  "pull-assembly": assembled,
  "pull-assembly-edit": assembled,
})) {
  it.skipIf(only && !only.includes(id))(id, async () => {
    const wasm = await loadKernel()
    const reuse = createAssemblyPreview()
    function measure() {
      const start = performance.now()
      const mesh = preview(wasm, params)
      const previewAssembly =
        id === "pull-assembly-edit" ? reuse : createAssemblyPreview()
      const assembly =
        params === assembled ? previewAssembly(wasm, params) : undefined
      const split = performance.now()
      const out = buildExport(wasm, params, { bedWidth: 360, bedDepth: 360 })
      return {
        preview: split - start,
        export: performance.now() - split,
        triangles: [
          (mesh.indices.length +
            (assembly?.panel?.indices.length ?? 0) +
            2 *
              ((assembly?.screw.indices.length ?? 0) +
                (assembly?.insert?.indices.length ?? 0))) /
            3,
          out.triangles,
        ],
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
      preview:
        (id === "pull-assembly-edit" ? 8 : budget.preview) * speed * margin,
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
