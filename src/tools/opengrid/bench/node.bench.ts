/// <reference types="node" />
import type { Manifold, ManifoldToplevel } from "manifold-3d"
import { expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import type { OpenGridPart } from "../core/params"
import { buildAndEncodeExport, buildJobMesh, loadLabelFont } from "../worker/build"
import { previewItems, previewJobs as jobsOf } from "../worker/jobs"
import { BUDGETS, HOST_PROBE_MS, METRICS, type Metric } from "./budgets"
import { OPENGRID_BENCH_CASES, type OpenGridBenchCase } from "./cases"

// Env: BENCH_RUNS (default 5), BENCH_MARGIN (default 1.15), BENCH_ONLY (comma-separated ids).

type Times = Record<Metric, number> & { serial: number; build: number; encode: number; previewTriangles: number; exportTriangles: number }

/** The editor's preview workers. */
const BENCH_WORKERS = 4

const median = (xs: readonly number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/** The same fixed manifold-3d workload as the other tools' benches, so one `HOST_PROBE_MS` calibrates them all. */
function speedProbe(wasm: ManifoldToplevel, runs = 7): number {
  const { Manifold } = wasm
  const once = () => {
    const t = performance.now()
    const box = Manifold.cube([120, 90, 20], true)
    const pin = Manifold.cylinder(30, 3, 3, 64)
    const pins: Manifold[] = []
    for (let i = 0; i < 12; i++) for (let j = 0; j < 9; j++) pins.push(pin.translate([i * 9.5 - 52, j * 9.5 - 38, -15]))
    const ball = Manifold.sphere(40, 128)
    const all = Manifold.union([...pins, ball])
    const out = box.subtract(all)
    out.getMesh()
    for (const m of [box, pin, ...pins, ball, all, out]) m.delete()
    return performance.now() - t
  }
  once()
  return median(Array.from({ length: runs }, once))
}

/** The preview's jobs scheduled across `BENCH_WORKERS` workers (earliest-free greedy, matching OpenGridClient). */
function previewJobs(wasm: ManifoldToplevel, part: OpenGridPart, bed: [number, number]) {
  const jobs = jobsOf(part, BENCH_WORKERS, bed)
  const built: number[] = []
  const times = jobs.map((job) => {
    const t = performance.now()
    built.push(buildJobMesh(wasm, job).triangles)
    return performance.now() - t
  })
  const triangles = previewItems(part, jobs.length, bed).reduce((n, item) => n + built[item.mesh], 0)
  const loads = new Array<number>(Math.min(BENCH_WORKERS, Math.max(1, jobs.length))).fill(0)
  for (const dt of times) {
    let minIdx = 0
    for (let i = 1; i < loads.length; i++) if (loads[i] < loads[minIdx]) minIdx = i
    loads[minIdx] += dt
  }
  return { makespan: Math.max(...loads), serial: times.reduce((a, b) => a + b, 0), triangles }
}

/** Preview = the workers' jobs (build, mesh, certification) for the part, then for its edit; export is one solid at the fine resolution plus the 3MF. */
function measure(wasm: ManifoldToplevel, c: OpenGridBenchCase, runs: number): Times {
  const t: Record<"preview" | "serial" | "edit" | "export" | "build" | "encode", number[]> = { preview: [], serial: [], edit: [], export: [], build: [], encode: [] }
  let previewTriangles = 0
  let exportTriangles = 0
  for (let i = 0; i < runs; i++) {
    const first = previewJobs(wasm, c.part, c.bed)
    previewTriangles = first.triangles
    const edit = previewJobs(wasm, c.edited, c.bed)
    const t2 = performance.now()
    let encodeAt = 0
    const exp = buildAndEncodeExport(wasm, { part: c.part, bed: c.bed }, (p) => {
      if (p.phase === "encode") encodeAt = performance.now()
    })
    const t3 = performance.now()
    exportTriangles = exp.triangles
    t.preview.push(first.makespan)
    t.serial.push(first.serial)
    t.edit.push(edit.makespan)
    t.export.push(t3 - t2)
    t.build.push(encodeAt - t2)
    t.encode.push(t3 - encodeAt)
  }
  return {
    preview: median(t.preview),
    serial: median(t.serial),
    edit: median(t.edit),
    export: median(t.export),
    build: median(t.build),
    encode: median(t.encode),
    previewTriangles,
    exportTriangles,
  }
}

const runs = Number(process.env.BENCH_RUNS ?? 5)
const margin = Number(process.env.BENCH_MARGIN ?? 1.15)
const only = process.env.BENCH_ONLY?.split(",")
const cases = OPENGRID_BENCH_CASES.filter((c) => !only || only.includes(c.id))

it("opengrid benchmark", async () => {
  if (!cases.length) return
  const [wasm] = await Promise.all([loadKernel(), loadLabelFont()])
  measure(wasm, cases[0], 1)
  const speedOf = (probe: number) => Math.min(4, Math.max(0.5, probe / HOST_PROBE_MS))
  const probes = [speedProbe(wasm)]
  const speeds: Record<string, number> = {}
  const results: Record<string, Times> = {}
  const limit = (id: string, m: Metric) => BUDGETS[id][m] * speeds[id] * margin
  const over = (id: string, r: Times) => METRICS.filter((m) => r[m] > limit(id, m))
  for (const c of cases) {
    const before = probes[probes.length - 1]
    let r = measure(wasm, c, runs)
    probes.push(speedProbe(wasm))
    speeds[c.id] = speedOf(Math.max(before, probes[probes.length - 1]))
    if (over(c.id, r).length) {
      // A noisy run is measured once more before it fails.
      const again = measure(wasm, c, runs)
      probes.push(speedProbe(wasm))
      speeds[c.id] = Math.max(speeds[c.id], speedOf(probes[probes.length - 1]))
      r = { ...r, ...Object.fromEntries(METRICS.map((m) => [m, Math.min(r[m], again[m])])) }
    }
    results[c.id] = r
  }

  const n = (x: number) => Math.round(x).toString().padStart(6)
  console.log(`opengrid speed probe ${median(probes).toFixed(1)} ms median (host ${HOST_PROBE_MS}); ${runs} runs, medians (ms), budgets × probe / host × margin ${margin}`)
  console.log(`preview and edit: makespan of the region jobs on ${BENCH_WORKERS} workers; serial: the same jobs on one thread`)
  console.log(`${"case".padEnd(20)} ${"prev".padStart(6)} ${"serial".padStart(6)} ${"edit".padStart(6)} ${"build".padStart(6)} ${"encode".padStart(6)} ${"export".padStart(6)}  ${"budget p/e/x".padStart(14)}  tris prev / exp`)
  const failures: string[] = []
  for (const c of cases) {
    const r = results[c.id]
    const b = BUDGETS[c.id]
    const bad = over(c.id, r)
    for (const m of bad) failures.push(`${c.id} ${m}: ${Math.round(r[m])} ms > ${Math.round(limit(c.id, m))} ms (budget ${b[m]} ms)`)
    console.log(
      `${c.id.padEnd(20)} ${n(r.preview)} ${n(r.serial)} ${n(r.edit)} ${n(r.build)} ${n(r.encode)} ${n(r.export)}  ${`${b.preview}/${b.edit}/${b.export}`.padStart(14)}  ${r.previewTriangles} / ${r.exportTriangles}  ×${speeds[c.id].toFixed(2)}${bad.length ? "  OVER" : ""}`
    )
  }
  expect(failures, `over budget:\n${failures.join("\n")}`).toEqual([])
}, 300_000)
