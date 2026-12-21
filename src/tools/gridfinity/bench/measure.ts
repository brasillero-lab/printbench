// Jobs run one after another, each with its own cache like a separate worker: a time is the slowest job plus the
// gathering (the pool's parallel time), `work` the sum over jobs.
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import type { ManifoldToplevel } from "manifold-3d"

import { buildPart, createBuildCaches, disposeBuildCaches, type BuildCaches } from "@/tools/gridfinity/worker/build"
import { gatherParts, planJobs } from "@/tools/gridfinity/worker/jobs"
import type { NamedMeshData, PartSpec, Quality } from "@/tools/gridfinity/worker/protocol"
import { encodePartExport, encodeSetExport, gatherSet, planSetExport, setEncodeInput } from "@/tools/gridfinity/worker/sets"
import type { BenchCase, BenchSet } from "./cases"

/** Fixed at the client's maximum so the numbers don't depend on the machine. */
export const BENCH_WORKERS = 4

export interface CaseTimes {
  /** Empty caches, kernel loaded, JIT warm. */
  cold: number
  warm: number
  exportBuild: number
  encode: number
  export: number
  coldWork: number
  exportWork: number
  jobs: number
  exportJobs: number
  previewTriangles: number
  exportTriangles: number
}

export const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

function pooled(wasm: ManifoldToplevel, part: PartSpec, quality: Quality, caches?: BuildCaches[]) {
  const { jobs, slots } = planJobs(part, quality, BENCH_WORKERS)
  const times: number[] = []
  const results = jobs.map((job, k) => {
    const t = performance.now()
    const r = buildPart(wasm, job, caches?.[k])
    times.push(performance.now() - t)
    return r.parts
  })
  const t = performance.now()
  const parts: NamedMeshData[] = gatherParts(part, quality, slots, results)
  const gather = performance.now() - t
  return { parts, wall: Math.max(...times) + gather, work: times.reduce((a, b) => a + b, 0) + gather, jobs: jobs.length }
}

const triangles = (parts: readonly NamedMeshData[]) => parts.reduce((n, p) => n + p.mesh.indices.length / 3, 0)

export function measurePreview(wasm: ManifoldToplevel, c: BenchCase) {
  const caches = Array.from({ length: BENCH_WORKERS }, createBuildCaches)
  try {
    const cold = pooled(wasm, c.part, "preview", caches)
    const warm = pooled(wasm, c.edited, "preview", caches)
    return { cold: cold.wall, coldWork: cold.work, warm: warm.wall, jobs: cold.jobs, triangles: triangles(cold.parts) }
  } finally {
    caches.forEach(disposeBuildCaches)
  }
}

export function measureExport(wasm: ManifoldToplevel, c: BenchCase) {
  const built = pooled(wasm, c.part, "export")
  const t = performance.now()
  const { file } = encodePartExport(c.part, built.parts, "3mf", [DEFAULT_BED_AREA.bedWidth, DEFAULT_BED_AREA.bedDepth])
  const encode = performance.now() - t
  return { build: built.wall, work: built.work, jobs: built.jobs, encode, triangles: triangles(built.parts), bytes: file.data.length }
}

export function measureCase(wasm: ManifoldToplevel, c: BenchCase, runs: number): CaseTimes {
  const previews = Array.from({ length: runs }, () => measurePreview(wasm, c))
  const exports = Array.from({ length: runs }, () => measureExport(wasm, c))
  return {
    cold: median(previews.map((p) => p.cold)),
    warm: median(previews.map((p) => p.warm)),
    exportBuild: median(exports.map((e) => e.build)),
    encode: median(exports.map((e) => e.encode)),
    export: median(exports.map((e) => e.build + e.encode)),
    coldWork: median(previews.map((p) => p.coldWork)),
    exportWork: median(exports.map((e) => e.work)),
    jobs: previews[0].jobs,
    exportJobs: exports[0].jobs,
    previewTriangles: previews[0].triangles,
    exportTriangles: exports[0].triangles,
  }
}

export interface SetTimes {
  /** Makespan over BENCH_WORKERS workers in the client's order, plus the gathering. */
  exportBuild: number
  encode: number
  export: number
  exportWork: number
  exportJobs: number
  distinct: number
  objects: number
  exportTriangles: number
  bytes: number
}

export function measureSetExport(wasm: ManifoldToplevel, s: BenchSet) {
  const plan = planSetExport(s.set, DEFAULT_BED_AREA, BENCH_WORKERS)
  if (plan.errors.length) throw new Error(plan.errors.join(" "))
  const times: number[] = []
  const results = plan.jobs.map((j) => {
    const t = performance.now()
    const r = buildPart(wasm, plan.distinct[j.source].jobs[j.share])
    times.push(performance.now() - t)
    return r.parts
  })
  const free = Array.from({ length: Math.min(BENCH_WORKERS, times.length) }, () => 0)
  for (const t of times) {
    const k = free.indexOf(Math.min(...free))
    free[k] += t
  }
  let t = performance.now()
  const built = gatherSet(plan, results)
  const gather = performance.now() - t
  t = performance.now()
  const input = setEncodeInput(plan, DEFAULT_BED_AREA, built, "3mf")
  const { file } = encodeSetExport(input)
  const encode = performance.now() - t
  const objects = input.instances.reduce((n, i) => n + input.sources[i.source].objects.length, 0)
  const exportTriangles = input.instances.reduce((n, i) => n + triangles(input.sources[i.source].objects), 0)
  return {
    build: Math.max(...free) + gather,
    work: times.reduce((a, b) => a + b, 0) + gather,
    encode,
    jobs: plan.jobs.length,
    distinct: plan.distinct.length,
    objects,
    exportTriangles,
    bytes: file.data.length,
  }
}

export function measureSet(wasm: ManifoldToplevel, s: BenchSet, runs: number): SetTimes {
  const all = Array.from({ length: runs }, () => measureSetExport(wasm, s))
  return {
    exportBuild: median(all.map((e) => e.build)),
    encode: median(all.map((e) => e.encode)),
    export: median(all.map((e) => e.build + e.encode)),
    exportWork: median(all.map((e) => e.work)),
    exportJobs: all[0].jobs,
    distinct: all[0].distinct,
    objects: all[0].objects,
    exportTriangles: all[0].exportTriangles,
    bytes: all[0].bytes,
  }
}

/** A fixed manifold-3d workload outside our code, so a printbench regression can't hide in the calibration. */
export function speedProbe(wasm: ManifoldToplevel, runs = 7): number {
  const { Manifold } = wasm
  const once = () => {
    const t = performance.now()
    const box = Manifold.cube([120, 90, 20], true)
    const pin = Manifold.cylinder(30, 3, 3, 64)
    const pins: InstanceType<typeof Manifold>[] = []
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
