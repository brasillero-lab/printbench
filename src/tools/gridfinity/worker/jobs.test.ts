import type { Manifold, ManifoldToplevel } from "manifold-3d"
import { beforeAll, describe, expect, it } from "vitest"
import { listText } from "@/tools/gridfinity/core/textTesting"

import { loadKernel } from "@/shared/geometry/kernel"
import { rawManifold } from "@/shared/geometry/raw"
import { DEFAULT_BASEPLATE_BUILD, type BaseplateBuild } from "@/tools/gridfinity/core/baseplate"
import { DEFAULT_BIN } from "@/tools/gridfinity/core/bin"
import { buildPart, prepareBuild } from "./build"
import { gatherParts, objectManifest, planJobs, workerCount } from "./jobs"
import { BuildError } from "./failure"
import type { MeshData } from "@/shared/geometry/stl"
import { xorVolume } from "@/shared/test/geometry"
import type { NamedMeshData, PartSpec, Quality } from "./protocol"

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})

function viaJobs(part: PartSpec, quality: Quality, workers: number): NamedMeshData[] {
  const { jobs, slots } = planJobs(part, quality, workers)
  return gatherParts(part, quality, slots, jobs.map((job) => buildPart(wasm, job).parts), jobs)
}

const plate = (patch: Partial<BaseplateBuild>): PartSpec => ({ kind: "baseplate", params: { ...DEFAULT_BASEPLATE_BUILD, ...patch } })

/** Every directed edge used once each way after merging by position: a flipped triangle breaks this even when volume, bounds and Euler characteristic survive. */
function orientedClosed({ positions: p, indices: t }: MeshData): boolean {
  const ids = new Map<string, number>()
  const id = (v: number) => {
    const key = `${p[3 * v]},${p[3 * v + 1]},${p[3 * v + 2]}`
    if (!ids.has(key)) ids.set(key, ids.size)
    return ids.get(key)!
  }
  const directed = new Map<string, number>()
  for (let k = 0; k < t.length; k += 3) {
    const [a, b, c] = [id(t[k]), id(t[k + 1]), id(t[k + 2])]
    for (const [u, w] of [[a, b], [b, c], [c, a]]) directed.set(`${u},${w}`, (directed.get(`${u},${w}`) ?? 0) + 1)
  }
  for (const [e, n] of directed) {
    const [u, w] = e.split(",")
    if (n !== 1 || directed.get(`${w},${u}`) !== 1) return false
  }
  return true
}

/** The caller deletes it. */
const solidOf = (mesh: MeshData): Manifold => rawManifold(wasm, mesh, "untrusted")

/** Checked unique. */
function byIdentity(parts: NamedMeshData[]): Map<string, NamedMeshData> {
  const m = new Map(parts.map((p) => [`${p.role ?? ""}|${p.name}`, p]))
  expect(m.size).toBe(parts.length)
  return m
}

describe("parallel jobs", () => {
  it("worker count: up to 4, one core left for the page", () => {
    expect(workerCount(20)).toBe(4)
    expect(workerCount(4)).toBe(3)
    expect(workerCount(1)).toBe(1)
    expect(workerCount(undefined)).toBe(1)
  })

  it("only split plates are split; each worker gets every n-th piece and connector", () => {
    expect(planJobs({ kind: "bin", params: DEFAULT_BIN }, "preview", 4).jobs).toHaveLength(1)
    expect(planJobs(plate({ cellsX: 4, cellsY: 2, splitMode: "off" }), "preview", 4).jobs).toHaveLength(1)
    const big = plate({ cellsX: 10, cellsY: 8, splitMode: "off" })
    const bands = planJobs(big, "preview", 4).jobs.map((j) => j.select!.band!)
    expect(bands).toHaveLength(4)
    expect(bands.every((b) => b.axis === "x" && b.to > b.from)).toBe(true)
    expect(bands.map((b) => b.from)).toEqual([0, ...bands.slice(0, -1).map((b) => b.to)])
    expect(bands.at(-1)!.to).toBe(10)
    expect(planJobs(big, "export", 4).jobs).toHaveLength(1)
    const { jobs, slots } = planJobs(plate({ cellsX: 6, cellsY: 2, splitMode: "manual", cutsX: [2, 4], joinMethod: "clip" }), "preview", 2)
    // Which worker gets which piece is free.
    const shares = jobs.map((j) => j.select!.pieces!)
    expect(shares.map((x) => x.length).sort()).toEqual([1, 2])
    expect(shares.flat().sort()).toEqual([0, 1, 2])
    const all = slots.flat().sort((a, b) => a - b)
    expect(all).toEqual(all.map((_, i) => i))
  })

  it.each([
    ["Frame, clips, 3 × 1, export", plate({ cellsX: 6, cellsY: 1, splitMode: "manual", cutsX: [2, 4], joinMethod: "clip" }), "export" as const],
    ["Weighted, butterflies, 2 × 2, preview", plate({ cellsX: 4, cellsY: 4, style: "weighted", magnetHoles: true, splitMode: "manual", cutsX: [2], cutsY: [2] }), "preview" as const],
    ["Frame, pins (hardware in the preview), preview", plate({ cellsX: 4, cellsY: 2, splitMode: "manual", cutsX: [2], joinMethod: "pins" }), "preview" as const],
  ])("%s: gathered shares equal the single build", (_, part, quality) => {
    const single = byIdentity(buildPart(wasm, { part, quality }).parts)
    for (const workers of [2, 3]) {
      // Workers can return objects in a different order.
      const gathered = byIdentity(viaJobs(part, quality, workers))
      expect([...gathered.keys()].sort()).toEqual([...single.keys()].sort())
      for (const [key, p] of gathered) {
        const q = single.get(key)!
        expect([p.tone, p.explode], key).toEqual([q.tone, q.explode])
        expect(p.bed, key).toEqual(q.bed)
        if (q.transform) p.transform!.forEach((v, k) => expect(v, key).toBeCloseTo(q.transform![k], 9))
        else expect(p.transform, key).toBeUndefined()
        // Same solid whatever the triangulation: symmetric difference ≈ 0 and the same genus.
        expect(orientedClosed(p.mesh), key).toBe(true)
        const [a, b] = [solidOf(p.mesh), solidOf(q.mesh)]
        try {
          expect(a.status(), key).toBe("NoError")
          expect(a.volume(), key).toBeGreaterThan(0)
          expect(xorVolume(a, b), key).toBeLessThan(1e-6)
          expect(a.genus(), key).toBe(b.genus())
        } finally {
          a.delete()
          b.delete()
        }
      }
    }
  }, 60_000)

  it("custom outline: bands split the occupied cells, never an empty band (only columns 0–1 of 8 × 4)", () => {
    const offCells: [number, number][] = []
    for (let y = 0; y < 4; y++) for (let x = 2; x < 8; x++) offCells.push([x, y])
    const part = plate({ cellsX: 8, cellsY: 4, offCells, splitMode: "off" })
    // 8 occupied cells (BAND_MIN_CELLS): one band, not four with three empty.
    expect(planJobs(part, "preview", 4).jobs).toHaveLength(1)
    const parts = viaJobs(part, "preview", 4)
    expect(parts).toHaveLength(1)
    expect(parts[0].mesh.indices.length).toBeGreaterThan(0)
  })

  it("loose islands: the preview builds one object per island, the export refuses them", () => {
    // 3 × 1 with the middle cell off: two 1 × 1 islands centred at x = ±42 (spec: 42 mm cells).
    const part = plate({ cellsX: 3, cellsY: 1, offCells: [[1, 0]] })
    const centres = viaJobs(part, "preview", 1).map(({ mesh }) => {
      const m = solidOf(mesh)
      try {
        const { min, max } = m.boundingBox()
        expect(max[0] - min[0]).toBeCloseTo(42, 6)
        return (min[0] + max[0]) / 2
      } finally {
        m.delete()
      }
    })
    expect(centres.sort((a, b) => a - b).map((x) => Math.round(x * 1e6) / 1e6)).toEqual([-42, 42])
    // Five islands of a 9 × 1 plate through the four-worker path.
    expect(viaJobs(plate({ cellsX: 9, cellsY: 1, offCells: [[1, 0], [3, 0], [5, 0], [7, 0]] }), "preview", 4)).toHaveLength(5)
    expect(() => planJobs(part, "export", 1).jobs.map((job) => buildPart(wasm, job))).toThrow(BuildError)
  })

  it("random custom outlines through the band / pool path: every band has cells, the bands are the plate", () => {
    let seed = 7
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)
    for (let t = 0; t < 8; t++) {
      const cellsX = 6 + Math.floor(rand() * 5)
      const cellsY = 3 + Math.floor(rand() * 4)
      const on = new Set<number>([Math.floor(rand() * cellsX * cellsY)])
      const target = Math.max(8, Math.floor(cellsX * cellsY * (0.3 + 0.6 * rand())))
      while (on.size < target) {
        const c = [...on][Math.floor(rand() * on.size)]
        const [x, y] = [c % cellsX, Math.floor(c / cellsX)]
        const [dx, dy] = [[1, 0], [-1, 0], [0, 1], [0, -1]][Math.floor(rand() * 4)]
        if (x + dx >= 0 && x + dx < cellsX && y + dy >= 0 && y + dy < cellsY) on.add((y + dy) * cellsX + x + dx)
      }
      const offCells: [number, number][] = []
      for (let i = 0; i < cellsX * cellsY; i++) if (!on.has(i)) offCells.push([i % cellsX, Math.floor(i / cellsX)])
      const part = plate({ cellsX, cellsY, offCells, splitMode: "off", style: t % 2 ? "weighted" : "frame", lightweight: t % 3 === 0 })
      const { jobs } = planJobs(part, "preview", 4)
      const seen: number[] = []
      for (const j of jobs) {
        const band = j.select?.band
        if (!band) continue
        const cells = [...on].filter((i) => {
          const k = band.axis === "x" ? i % cellsX : Math.floor(i / cellsX)
          return k >= band.from && k < band.to
        })
        expect(cells.length, JSON.stringify({ t, band })).toBeGreaterThan(0)
        seen.push(...cells)
      }
      if (jobs.length > 1) expect(seen.sort((a, b) => a - b)).toEqual([...on].sort((a, b) => a - b))
      const single = buildPart(wasm, { part, quality: "preview" })
      const results = jobs.map((job) => buildPart(wasm, job))
      expect(gatherParts(part, "preview", planJobs(part, "preview", 4).slots, results.map((r) => r.parts))).toHaveLength(jobs.length)
      expect(results.reduce((v, r) => v + r.stats.volume, 0)).toBeCloseTo(single.stats.volume, 3)
    }
  }, 60_000)
})

describe("output manifest (P1a): planned before meshing, proved per share and on aggregation", () => {
  const split = plate({ cellsX: 6, cellsY: 2, splitMode: "manual", cutsX: [2, 4], joinMethod: "clip" })
  function shares(quality: Quality) {
    const { jobs, slots } = planJobs(split, quality, 2)
    return { jobs, slots, results: jobs.map((job) => buildPart(wasm, job).parts) }
  }
  const manifestFailure = (f: () => unknown) => {
    try {
      f()
    } catch (e) {
      expect(e).toBeInstanceOf(BuildError)
      expect((e as BuildError).failure).toMatchObject({ stage: "manifest", rule: "worker.manifest" })
      return (e as BuildError).failure
    }
    throw new Error("expected a manifest failure")
  }

  it("every job carries its roles; the gathered output matches the whole part's manifest", async () => {
    await prepareBuild({ part: split, variant: "clipCoupon" })
    for (const quality of ["preview", "export"] as const) {
      const { jobs, slots, results } = shares(quality)
      expect(jobs.every((j) => j.expect && j.expect.length > 0)).toBe(true)
      const out = gatherParts(split, quality, slots, results, jobs)
      const whole = objectManifest({ part: split, quality })
      expect(out.map((o) => ({ role: o.role ?? "body", key: o.key }))).toEqual(whole)
      const pieces = whole.filter((e) => e.role === "piece")
      expect(pieces).toHaveLength(3)
      expect(new Set(whole.map((e) => e.key)).size).toBe(whole.length)
    }
    const roleCounts = (part: PartSpec) => {
      const manifest = objectManifest({ part, quality: "export" })
      expect(new Set(manifest.map((e) => e.key)).size).toBe(manifest.length)
      const counts: Record<string, number> = {}
      for (const e of manifest) counts[e.role] = (counts[e.role] ?? 0) + 1
      return counts
    }
    expect(roleCounts({ kind: "bin", params: { ...DEFAULT_BIN, vaseMode: true } })).toEqual({ body: 1, foot: 2 })
    expect(roleCounts({ kind: "bin", params: { ...DEFAULT_BIN, slidingLid: true } })).toEqual({ body: 1, lid: 1 })
    expect(roleCounts({ kind: "bin", params: { ...DEFAULT_BIN, cellsX: 1, thumbscrew: true } })).toEqual({ body: 1, screw: 1 })
    const coupon = objectManifest({ part: split, quality: "preview", variant: "clipCoupon" })
    expect(new Set(coupon.map((e) => e.role))).toEqual(new Set(["piece", "connector"]))
    expect(coupon.filter((e) => e.role === "piece")).toHaveLength(2)
    expect(coupon.filter((e) => e.role === "connector").length).toBeGreaterThan(0)
    expect(buildPart(wasm, { part: split, quality: "preview", variant: "clipCoupon" }).parts.map((o) => ({ role: o.role ?? "body", key: o.key }))).toEqual(coupon)
  })

  it("a missing share, a share with an object too few or too many, a swapped role, a slot filled twice: refused", () => {
    const { jobs, slots, results } = shares("export")
    manifestFailure(() => gatherParts(split, "export", slots, [results[0]], jobs))
    manifestFailure(() => gatherParts(split, "export", slots, [results[0], undefined as unknown as NamedMeshData[]], jobs))
    manifestFailure(() => gatherParts(split, "export", slots, [results[0].slice(1), results[1]], jobs))
    manifestFailure(() => gatherParts(split, "export", slots, [results[0], [...results[1], results[1][0]]], jobs))
    const swapped = results[1].map((o) => ({ ...o, role: "piece" as const }))
    manifestFailure(() => gatherParts(split, "export", slots, [results[0], swapped], jobs))
    const twice = [slots[0], slots[1].map((k, i) => (i === 0 ? slots[0][0] : k))]
    expect(listText(manifestFailure(() => gatherParts(split, "export", twice, results, jobs)).messages)).toMatch(/^Dois trabalhos devolveram o objeto 1\./)
  })

  it("a single job proves its own manifest in the worker: a vase whose body is missing from the output is refused before meshing", () => {
    const job = { part: { kind: "bin" as const, params: { ...DEFAULT_BIN, vaseMode: true } }, quality: "preview" as const }
    const body = { role: "body" as const, key: "body" }
    const foot = (n: number) => ({ role: "foot" as const, key: `foot:${n}` })
    manifestFailure(() => buildPart(wasm, { ...job, expect: [body, foot(1), foot(2), foot(3)] }))
    manifestFailure(() => buildPart(wasm, { ...job, expect: [foot(1), foot(2), body] }))
    manifestFailure(() => buildPart(wasm, { ...job, expect: [body, foot(2), foot(1)] }))
    expect(buildPart(wasm, { ...job, expect: [body, foot(1), foot(2)] }).parts.map((o) => o.key)).toEqual(["body", "foot:1", "foot:2"])
  })

  it("identity, not only roles and counts: a replayed share of the same shape, a duplicated or swapped foot are refused", () => {
    // Two shares of the same shape, so a replayed reply has the right roles and count.
    const four = plate({ cellsX: 4, cellsY: 2, splitMode: "manual", cutsX: [2], cutsY: [1], joinMethod: "clip" })
    const { jobs, slots } = planJobs(four, "export", 2)
    const results = jobs.map((job) => buildPart(wasm, job).parts)
    expect(results[0].map((o) => o.role)).toEqual(results[1].map((o) => o.role))
    expect(gatherParts(four, "export", slots, results, jobs)).toHaveLength(results[0].length * 2)
    const replay = manifestFailure(() => gatherParts(four, "export", slots, [results[0], results[0]], jobs))
    expect(listText(replay.messages)).toMatch(/^A parte 2 de 2 do trabalho: /)
    expect(listText(replay.messages, "en")).toMatch(/^Share 2 of 2 of the job: /)
    const vase: PartSpec = { kind: "bin", params: { ...DEFAULT_BIN, vaseMode: true } }
    const v = planJobs(vase, "preview", 1)
    const [b, f1, f2] = buildPart(wasm, v.jobs[0]).parts
    gatherParts(vase, "preview", v.slots, [[b, f1, f2]], v.jobs)
    manifestFailure(() => gatherParts(vase, "preview", v.slots, [[b, f1, f1]], v.jobs))
    manifestFailure(() => gatherParts(vase, "preview", v.slots, [[b, f2, f1]], v.jobs))
  })
})
