/// <reference types="node" />
import { it, expect } from "vitest"
import { loadKernel } from "@/shared/geometry/kernel"
import { median, speedProbe } from "@/shared/test/speedProbe"
import { loadFont } from "@/shared/text/fonts"
import { defaults, type Sign } from "../core/params"
import { buildExport, preview } from "../worker/build"

const runs = Number(process.env.BENCH_RUNS ?? 5)
const margin = Number(process.env.BENCH_MARGIN ?? 1.15)
const budgets = {
  "sign-default": { preview: 18, export: 36 },
  "sign-balloon-plate": { preview: 40, export: 400 },
  "sign-loose-too-big": { preview: 75, export: 100 },
  "sign-long-balloon": { preview: 460, export: 4000 },
  "sign-large-balloon": { preview: 330, export: 3600 },
}
const BED = { bedWidth: 360, bedDepth: 360 }
const only = process.env.BENCH_ONLY?.split(",")
const plate = { ...defaults, shape: "plate", edge: "balloon" } as const
const cases: Record<keyof typeof budgets, Sign> = {
  "sign-default": defaults,
  "sign-balloon-plate": { ...plate, text: "Maria", font: "fredoka", size: 25, relief: 4 },
  "sign-loose-too-big": { ...defaults, shape: "letters", join: "loose", text: "Alessandra", font: "pacifico", size: 150, thicken: 1 },
  "sign-large-balloon": { ...defaults, edge: "balloon", text: "Alessandra", size: 150 },
  "sign-long-balloon": {
    ...plate,
    text: "Bem-vindos ao\nnosso cantinho\nda leitura infantil",
    size: 20,
    relief: 2,
  },
}
for (const id of Object.keys(cases) as (keyof typeof cases)[]) {
  const params = cases[id]
  const budget = budgets[id]
  it.skipIf(only && !only.includes(id))(id, async () => {
    const wasm = await loadKernel()
    await loadFont(params.font)

    function measure() {
      const start = performance.now()
      const { letters, body } = preview(wasm, params, BED)
      const split = performance.now()
      const out = buildExport(
        wasm,
        params,
        BED,
        "3mf"
      )
      return {
        preview: split - start,
        export: performance.now() - split,
        triangles: [(letters.indices.length + (body?.indices.length ?? 0)) / 3, out.triangles],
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
