/// <reference types="node" />
import type { ManifoldToplevel } from "manifold-3d"
import { expect, it } from "vitest"

import { median, speedProbe } from "@/shared/test/speedProbe"
import { loadKernel } from "@/shared/geometry/kernel"
import { buildExport, buildJob, loadLabelFont } from "../worker/build"
import { previewJobs } from "../worker/jobs"
import type { PreviewTarget } from "../worker/protocol"
import { BUDGETS, HOST_PROBE_MS, METRICS, type Metric } from "./budgets"
import { SKADIS_BENCH_CASES, type SkadisBenchCase } from "./cases"

interface CaseTimes {
  cold: number
  warm: number
  serial: number
  exportBuild: number
  encode: number
  export: number
  previewTriangles: number
  exportTriangles: number
}

/** The preview's jobs one after another: the slowest is the makespan on the editor's pool (a job per worker), the sum one thread's time. */
function preview(wasm: ManifoldToplevel, target: PreviewTarget): { makespan: number; serial: number; triangles: number } {
  let triangles = 0
  const times = previewJobs(target).map(({ job }) => {
    const t = performance.now()
    const built = buildJob(wasm, job)
    if (job.type !== "board") triangles += built.mesh.indices.length / 3
    return performance.now() - t
  })
  return { makespan: Math.max(...times), serial: times.reduce((a, b) => a + b, 0), triangles }
}

function measureCase(wasm: ManifoldToplevel, c: SkadisBenchCase, runs: number): CaseTimes {
  const colds: number[] = []
  const warms: number[] = []
  const serials: number[] = []
  const builds: number[] = []
  const encodes: number[] = []
  const totals: number[] = []
  let previewTriangles = 0
  let exportTriangles = 0
  for (let i = 0; i < runs; i++) {
    const first = preview(wasm, c.part)
    previewTriangles = first.triangles
    colds.push(first.makespan)
    serials.push(first.serial)
    warms.push(preview(wasm, c.edited).makespan)
    let encodeStart = 0
    const t2 = performance.now()
    const out = buildExport(wasm, c.export, (p) => {
      if (p.phase === "encode") encodeStart = performance.now()
    })
    const t3 = performance.now()
    exportTriangles = out.triangles
    builds.push(encodeStart - t2)
    encodes.push(t3 - encodeStart)
    totals.push(t3 - t2)
  }
  return {
    cold: median(colds),
    warm: median(warms),
    serial: median(serials),
    exportBuild: median(builds),
    encode: median(encodes),
    export: median(totals),
    previewTriangles,
    exportTriangles,
  }
}

const runs = Number(process.env.BENCH_RUNS ?? 5)
const margin = Number(process.env.BENCH_MARGIN ?? 1.15)
const only = process.env.BENCH_ONLY?.split(",")
const cases = SKADIS_BENCH_CASES.filter((c) => !only || only.includes(c.id))

it("skadis benchmark", async () => {
  if (!cases.length) return
  const wasm = await loadKernel()
  await loadLabelFont()
  measureCase(wasm, cases[0], 1)

  const probes: number[] = [speedProbe(wasm)]
  const speedOf = (probe: number) => Math.min(4, Math.max(0.5, probe / HOST_PROBE_MS))
  const speeds: Record<string, number> = {}
  const limit = (id: string, m: Metric) => BUDGETS[id][m] * speeds[id] * margin
  const over = (id: string, t: CaseTimes) => METRICS.filter((m) => t[m] > limit(id, m))

  const results: Record<string, CaseTimes> = {}
  const retried: string[] = []
  for (const c of cases) {
    const before = probes[probes.length - 1]
    let t = measureCase(wasm, c, runs)
    probes.push(speedProbe(wasm))
    speeds[c.id] = speedOf(Math.max(before, probes[probes.length - 1]))
    if (over(c.id, t).length) {
      retried.push(c.id)
      const again = measureCase(wasm, c, runs)
      probes.push(speedProbe(wasm))
      speeds[c.id] = Math.max(speeds[c.id], speedOf(probes[probes.length - 1]))
      t = { ...t, ...Object.fromEntries(METRICS.map((m) => [m, Math.min(t[m], again[m])])) }
    }
    results[c.id] = t
  }

  const probe = median(probes)
  const r = (x: number) => Math.round(x).toString().padStart(6)
  console.log(
    `skadis speed probe ${probe.toFixed(1)} ms median (host ${HOST_PROBE_MS}): budgets × probe / host × margin ${margin}; ${runs} runs, medians (ms)`
  )
  console.log("cold and warm: makespan of the preview jobs on parallel workers; serial: the same jobs on one thread")
  console.log(
    `${"case".padEnd(18)} ${"cold".padStart(6)} ${"warm".padStart(6)} ${"serial".padStart(6)} ${"build".padStart(6)} ${"encode".padStart(6)} ${"export".padStart(6)}  ${"budget c/w/e".padStart(16)}  tris prev / exp`
  )
  const failures: string[] = []
  for (const c of cases) {
    const t = results[c.id]
    const b = BUDGETS[c.id]
    const bad = over(c.id, t)
    for (const m of bad) failures.push(`${c.id} ${m}: ${Math.round(t[m])} ms > ${Math.round(limit(c.id, m))} ms (budget ${b[m]} ms)`)
    console.log(
      `${c.id.padEnd(18)} ${r(t.cold)} ${r(t.warm)} ${r(t.serial)} ${r(t.exportBuild)} ${r(t.encode)} ${r(t.export)}  ${`${b.cold}/${b.warm}/${b.export}`.padStart(16)}  ${t.previewTriangles} / ${t.exportTriangles}  ×${speeds[c.id].toFixed(2)}${bad.length ? "  OVER" : ""}`
    )
  }
  if (retried.length) console.log(`skadis measured twice: ${retried.join(", ")}`)
  expect(failures, `over budget:\n${failures.join("\n")}`).toEqual([])
}, 300_000)
