/// <reference types="node" />
import type { ManifoldToplevel } from "manifold-3d"
import { expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { buildAndEncodeExport, buildPartMesh, clearPreviewPieces } from "../worker/build"
import { BUDGETS, HOST_PROBE_MS, METRICS, type Metric } from "./budgets"
import { SOFA_BENCH_CASES, type SofaBenchCase } from "./cases"

interface SofaCaseTimes {
  cold: number
  warm: number
  exportBuild: number
  encode: number
  export: number
  previewTriangles: number
  exportTriangles: number
}

const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/** Fixed manifold-3d workload matching Gridfinity's, so both tools calibrate against the same `HOST_PROBE_MS`. */
function speedProbe(wasm: ManifoldToplevel, runs = 7): number {
  const { Manifold } = wasm
  const once = () => {
    const t = performance.now()
    const box = Manifold.cube([120, 90, 20], true)
    const pin = Manifold.cylinder(30, 3, 3, 64)
    const pins: InstanceType<typeof Manifold>[] = []
    for (let i = 0; i < 12; i++) {
      for (let j = 0; j < 9; j++) pins.push(pin.translate([i * 9.5 - 52, j * 9.5 - 38, -15]))
    }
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

function measureCase(wasm: ManifoldToplevel, c: SofaBenchCase, runs: number): SofaCaseTimes {
  const colds: number[] = []
  const warms: number[] = []
  const expBuilds: number[] = []
  const encodes: number[] = []
  const exportsTotal: number[] = []
  let previewTriangles = 0
  let exportTriangles = 0

  for (let i = 0; i < runs; i++) {
    // Warm reuses the pieces for a length or count edit, cuts new ones for bend or bar-width edits.
    clearPreviewPieces()
    const t0 = performance.now()
    const cold = buildPartMesh(wasm, c.part, "preview")
    colds.push(performance.now() - t0)
    previewTriangles = cold.stats.triangles

    const t1 = performance.now()
    buildPartMesh(wasm, c.edited, "preview")
    warms.push(performance.now() - t1)

    let encodeStart = 0
    const t2 = performance.now()
    const exp = buildAndEncodeExport(
      wasm,
      c.part.kind === "tray"
        ? { kind: "tray", params: c.part.params, format: "3mf" }
        : { kind: "chain", params: c.part.params, format: "3mf" },
      (p) => {
        if (p.phase === "encode") encodeStart = performance.now()
      }
    )
    const t3 = performance.now()
    exportTriangles = exp.triangles
    expBuilds.push(encodeStart - t2)
    encodes.push(t3 - encodeStart)
    exportsTotal.push(t3 - t2)
  }

  return {
    cold: median(colds),
    warm: median(warms),
    exportBuild: median(expBuilds),
    encode: median(encodes),
    export: median(exportsTotal),
    previewTriangles,
    exportTriangles,
  }
}

const runs = Number(process.env.BENCH_RUNS ?? 5)
const margin = Number(process.env.BENCH_MARGIN ?? 1.15)
const only = process.env.BENCH_ONLY?.split(",")
const cases = SOFA_BENCH_CASES.filter((c) => !only || only.includes(c.id))

it("sofa benchmark", async () => {
  if (!cases.length) return
  const wasm = await loadKernel()
  measureCase(wasm, cases[0], 1)

  const probes: number[] = [speedProbe(wasm)]
  const speedOf = (probe: number) => Math.min(4, Math.max(0.5, probe / HOST_PROBE_MS))
  const speeds: Record<string, number> = {}
  const limit = (id: string, m: Metric) => BUDGETS[id][m] * speeds[id] * margin
  const over = (id: string, t: SofaCaseTimes) => METRICS.filter((m) => t[m] > limit(id, m))

  const results: Record<string, SofaCaseTimes> = {}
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
    `sofa speed probe ${probe.toFixed(1)} ms median (host ${HOST_PROBE_MS}): budgets × probe / host × margin ${margin}; ${runs} runs, medians (ms)`
  )
  console.log(
    `${"case".padEnd(18)} ${"cold".padStart(6)} ${"warm".padStart(6)} ${"build".padStart(6)} ${"encode".padStart(6)} ${"export".padStart(6)}  ${"budget c/w/e".padStart(16)}  tris prev / exp`
  )
  const failures: string[] = []
  for (const c of cases) {
    const t = results[c.id]
    const b = BUDGETS[c.id]
    const bad = over(c.id, t)
    for (const m of bad) {
      failures.push(`${c.id} ${m}: ${Math.round(t[m])} ms > ${Math.round(limit(c.id, m))} ms (budget ${b[m]} ms)`)
    }
    console.log(
      `${c.id.padEnd(18)} ${r(t.cold)} ${r(t.warm)} ${r(t.exportBuild)} ${r(t.encode)} ${r(t.export)}  ${`${b.cold}/${b.warm}/${b.export}`.padStart(16)}  ${t.previewTriangles} / ${t.exportTriangles}  ×${speeds[c.id].toFixed(2)}${bad.length ? "  OVER" : ""}`
    )
  }
  if (retried.length) console.log(`sofa measured twice: ${retried.join(", ")}`)
  expect(failures, `over budget:\n${failures.join("\n")}`).toEqual([])
}, 300_000)
