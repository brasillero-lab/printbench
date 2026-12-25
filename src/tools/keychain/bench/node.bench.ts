/// <reference types="node" />
import { it, expect } from "vitest"
import { loadKernel } from "@/shared/geometry/kernel"
import { median, speedProbe } from "@/shared/test/speedProbe"
import { loadFont } from "@/shared/text/fonts"
import { keychains } from "../core/list"
import { defaults, type Keychain } from "../core/params"
import { buildExport, preview } from "../worker/build"

const runs = Number(process.env.BENCH_RUNS ?? 5)
const margin = Number(process.env.BENCH_MARGIN ?? 1.15)
const budgets = {
  "keychain-default": { preview: 42, export: 400 },
  "keychain-long": { preview: 350, export: 3800 },
  "keychain-list": { preview: 48, export: 2200 },
}
const only = process.env.BENCH_ONLY?.split(",")
const cases: Record<keyof typeof budgets, Keychain> = {
  "keychain-default": defaults,
  "keychain-long": { ...defaults, font: "pacifico", text: "Turma da Ana\nformatura\ndois mil e vinte e seis", margin: 2 },
  "keychain-list": { ...defaults, batch: "each", text: "Miguel\nJoão / Pedro\nZoé\nMaria Clara" },
}
for (const id of Object.keys(cases) as (keyof typeof cases)[]) {
  const params = cases[id]
  const budget = budgets[id]
  it.skipIf(only && !only.includes(id))(id, async () => {
    const wasm = await loadKernel()
    await loadFont(params.font)

    function measure() {
      const start = performance.now()
      const { letters, body } = preview(wasm, keychains(params)[0])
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
        triangles: [(letters.indices.length + body!.indices.length) / 3, out.triangles],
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
