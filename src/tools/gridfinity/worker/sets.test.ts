import { unzipSync } from "fflate"
import type { ManifoldToplevel } from "manifold-3d"
import { beforeAll, describe, expect, it } from "vitest"
import { listText, thrownText } from "@/tools/gridfinity/core/textTesting"

import { loadKernel } from "@/shared/geometry/kernel"
import { isClosedManifold } from "@/shared/geometry/mesh"
import { applyAffine, composeAffine, type Affine, type MeshData } from "@/shared/geometry/stl"
import { duplicateVertices, placedBounds, readThreeMf } from "@/shared/test/threemf"
import { DEFAULT_BASEPLATE, type BaseplateParams } from "@/tools/gridfinity/core/baseplate"
import type { BedArea } from "@/shared/bed/bedArea"
import { DEFAULT_BIN, cavityContext, withWallMode, type BinParams } from "@/tools/gridfinity/core/bin"
import { DEFAULT_LID } from "@/tools/gridfinity/core/lid"
import { LEAF, splitEqual, walls, withIds } from "@/tools/gridfinity/core/layout"
import { fileBase } from "@/tools/gridfinity/core/project/naming"
import { partObjects } from "@/tools/gridfinity/core/project/objects"
import { addEntry, emptySet, type PartSet } from "@/tools/gridfinity/core/project/set"
import { snapshotPart } from "@/tools/gridfinity/core/project/snapshot"
import { buildPart } from "./build"
import type { NamedMeshData, PartSpec } from "./protocol"
import { layoutBoxesForBeds } from "@/tools/gridfinity/core/assembly"
import { encodeExport } from "./encode"
import {
  encodePartExport,
  encodeSetExport,
  gatherSet,
  layoutSet,
  planSetExport,
  setEncodeInput,
  uniqueNames,
  type SetEncodeInput,
  type SetExportFormat,
} from "./sets"

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})

const NOW = new Date("2026-11-18T12:00:00.000Z")

const BED_100: BedArea = { bedWidth: 100, bedDepth: 100 }

/** Two 2×2 pieces joined by clips. */
const PLATE: BaseplateParams = { ...DEFAULT_BASEPLATE, cellsX: 4, cellsY: 2, splitMode: "auto", joinMethod: "clip" }

/** Body + 1 plate. */
function removableBin(): BinParams {
  let p: BinParams = { ...DEFAULT_BIN }
  p = { ...p, layout: splitEqual(withIds(LEAF), [], "x", 2, cavityContext(p)) }
  return withWallMode(p, walls(p.layout, cavityContext(p))[0].id, true)
}

/** Body + 1 foot. */
const VASE: BinParams = { ...DEFAULT_BIN, cellsX: 1, cellsY: 1, vaseMode: true }

/** The default bin appears again under the same name (built once with the first); on the 100 × 100 bed the set needs several beds. */
function drawerSet(): PartSet {
  let s = emptySet()
  s = addEntry(s, snapshotPart({ kind: "baseplate", params: PLATE }, { now: NOW }))
  s = addEntry(s, snapshotPart({ kind: "bin", params: DEFAULT_BIN }, { now: NOW }), 3)
  s = addEntry(s, snapshotPart({ kind: "bin", params: removableBin() }, { now: NOW, name: "Com divisória" }), 2)
  s = addEntry(s, snapshotPart({ kind: "bin", params: DEFAULT_BIN }, { now: NOW }), 1)
  s = addEntry(s, snapshotPart({ kind: "bin", params: VASE }, { now: NOW, name: "Vaso" }), 1)
  return s
}

function buildSet(set: PartSet, bedArea: BedArea = BED_100) {
  const plan = planSetExport(set, bedArea, 4)
  const results = plan.jobs.map((j) => buildPart(wasm, plan.distinct[j.source].jobs[j.share]).parts)
  return { plan, built: gatherSet(plan, results) }
}

interface Placed {
  name: string
  mesh: MeshData
  transform: Affine
}

/** Every item must carry an explicit transform. */
function read3mf(bytes: Uint8Array): Placed[] {
  const pkg = readThreeMf(bytes)
  expect(Object.keys(pkg.files).sort()).toEqual(["3D/3dmodel.model", "[Content_Types].xml", "_rels/.rels"])
  expect(pkg.items.map((i) => i.objectId).sort()).toEqual(pkg.objects.map((o) => o.id).sort())
  // The reader would put identity when the attribute is missing.
  for (const it of pkg.items) expect(it.hasTransform, it.name).toBe(true)
  return pkg.items.map(({ name, mesh, transform }) => ({ name, mesh, transform }))
}

const bounds = ({ mesh, transform }: Placed) => placedBounds(mesh, transform)

/** Packing keeps 5 mm between parts. */
function expectNoOverlap(items: Placed[]) {
  const b = items.map(bounds)
  const overlapping: string[] = []
  for (let i = 0; i < b.length; i++) {
    for (let j = i + 1; j < b.length; j++) {
      const apart = b[i].max[0] <= b[j].min[0] + 1e-3 || b[j].max[0] <= b[i].min[0] + 1e-3 || b[i].max[1] <= b[j].min[1] + 1e-3 || b[j].max[1] <= b[i].min[1] + 1e-3
      if (!apart) overlapping.push(`${items[i].name} × ${items[j].name}`)
    }
  }
  expect(overlapping).toEqual([])
}

const EXPECTED_NAMES = [
  "Base 4×2 — Base 1/2 (col 1, lin 1)",
  "Base 4×2 — Base 2/2 (col 2, lin 1)",
  "Base 4×2 — Clipe 1/2",
  "Base 4×2 — Clipe 2/2",
  "Caixa 2×1×3 #1/3",
  "Caixa 2×1×3 #2/3",
  "Caixa 2×1×3 #3/3",
  "Com divisória #1/2",
  "Com divisória #1/2 — divisória 1",
  "Com divisória #2/2",
  "Com divisória #2/2 — divisória 1",
  "Caixa 2×1×3 (2)",
  "Vaso — corpo (modo vaso)",
  "Vaso — pé 1",
]

describe("set export (real geometry)", () => {
  let plan: ReturnType<typeof buildSet>["plan"]
  let built: NamedMeshData[][]
  const files = {} as Record<SetExportFormat, Uint8Array>
  beforeAll(() => {
    ;({ plan, built } = buildSet(drawerSet()))
    for (const format of ["3mf", "beds"] as const) {
      // Copies share mesh buffers; encoding must not change them.
      const { file, warning } = encodeSetExport(setEncodeInput(plan, BED_100, built, format))
      expect(warning).toBeUndefined()
      files[format] = file.data
    }
  }, 120_000)

  it("builds each distinct part once: equal parameters under two entries share one build", () => {
    expect(plan.errors).toEqual([])
    expect(plan.distinct).toHaveLength(4)
    const copies = plan.instances.filter((i) => /^Caixa 2×1×3(?: #| \()/.test(i.name))
    expect(copies).toHaveLength(4)
    expect(new Set(copies.map((i) => i.source)).size).toBe(1)
    expect(plan.distinct[copies[0].source].part).toEqual({ kind: "bin", params: DEFAULT_BIN })
    expect(plan.objects).toBe(4 + 1 + 2 + 2)
  })

  it("partObjects matches what the builds really produce", () => {
    plan.distinct.forEach((d, i) => expect(partObjects(d.part, BED_100)?.total, d.part.kind).toBe(built[i].length))
  })

  it("3MF único: Σ quantity × parts objects, every one named uniquely and readably, closed, flat on z = 0, no overlap", () => {
    const items = read3mf(files["3mf"])
    // 1 × (2 pieces + 2 clips) + 3 × 1 + 2 × 2 + 1 × 1 + 1 × 2.
    expect(items.map((i) => i.name).sort()).toEqual([...EXPECTED_NAMES].sort())
    for (const it of items) {
      expect(isClosedManifold(it.mesh), it.name).toBe(true)
      expect(duplicateVertices(it.mesh), it.name).toBe(0)
      expect(bounds(it).min[2], it.name).toBeCloseTo(0, 4)
    }
    expectNoOverlap(items)
  })

  it("copies are separate objects with the same mesh, only placed differently", () => {
    const items = read3mf(files["3mf"])
    const copies = items.filter((i) => /^Caixa 2×1×3( #\d\/3| \(2\))$/.test(i.name))
    expect(copies).toHaveLength(4)
    for (const c of copies.slice(1)) {
      expect(c.mesh.positions).toEqual(copies[0].mesh.positions)
      expect(c.mesh.indices).toEqual(copies[0].mesh.indices)
      expect(c.transform).not.toEqual(copies[0].transform)
    }
  })

  it("Um 3MF por mesa: a valid zip of valid 3MFs; every batch fits the 100 × 100 bed area, no overlap, all on z = 0", () => {
    const zip = unzipSync(files.beds)
    const names = Object.keys(zip).sort()
    expect(names.length).toBeGreaterThan(1)
    names.forEach((n, i) => expect(n).toBe(`conjunto-mesa-${i + 1}-de-${names.length}.3mf`))
    const all: string[] = []
    for (const n of names) {
      const items = read3mf(zip[n])
      expect(items.length, n).toBeGreaterThan(0)
      for (const it of items) {
        const b = bounds(it)
        expect(b.min[0], it.name).toBeGreaterThanOrEqual(-1e-3)
        expect(b.min[1], it.name).toBeGreaterThanOrEqual(-1e-3)
        expect(b.max[0], it.name).toBeLessThanOrEqual(100 + 1e-3)
        expect(b.max[1], it.name).toBeLessThanOrEqual(100 + 1e-3)
        expect(b.min[2], it.name).toBeCloseTo(0, 4)
        expect(isClosedManifold(it.mesh), it.name).toBe(true)
      }
      expectNoOverlap(items)
      all.push(...items.map((i) => i.name))
    }
    expect(all.sort()).toEqual([...EXPECTED_NAMES].sort())
  })

  it("orientation: removable plates and vase feet keep their lay-flat orientation; nothing is mirrored", () => {
    const items = layoutSet(setEncodeInput(plan, BED_100, built, "3mf"))
    for (const it of items) {
      const t = it.transform
      const det = t[0] * (t[4] * t[8] - t[5] * t[7]) - t[1] * (t[3] * t[8] - t[5] * t[6]) + t[2] * (t[3] * t[7] - t[4] * t[6])
      expect(det, it.name).toBeCloseTo(1, 9)
    }
    // Lying flat: the smallest extent is vertical (1.2 mm thick).
    const plate = read3mf(files["3mf"]).find((i) => i.name === "Com divisória #1/2 — divisória 1")!
    const b = bounds(plate)
    const ext = [0, 1, 2].map((k) => b.max[k] - b.min[k])
    expect(ext[2]).toBe(Math.min(...ext))
  })

  it("a part larger than the bed: the single 3MF gives it a bed of its own with a warning, one 3MF per bed is refused", () => {
    // Bins 83.5 × 41.5 (spec: 42 n − 0.5), plate pieces 84 × 84; a narrower bed than the plate was split for.
    const bed = { bedWidth: 83.8, bedDepth: 200 }
    const { warning } = encodeSetExport(setEncodeInput(plan, bed, built, "3mf"))
    expect(listText(warning!)).toBe("A peça “Base 4×2 — Base 1/2 (col 1, lin 1)” mede 84 × 84 mm e não cabe na mesa de 83,8 × 200 mm. Outra peça também não cabe. No 3MF único ela fica numa mesa só dela.")
    expect(listText(warning!, "en")).toBe(
      "The part “Base 4×2 — Base 1/2 (col 1, lin 1)” measures 84 × 84 mm and doesn’t fit the 83,8 × 200 mm bed. Another part doesn’t fit either. In the single 3MF it gets a bed of its own."
    )
    expect(() => encodeSetExport(setEncodeInput(plan, bed, built, "beds"))).toThrow(
      expect.objectContaining({ failure: expect.objectContaining({ stage: "encode", rule: "project.bed", retryable: false }) })
    )
    expect(thrownText(() => encodeSetExport(setEncodeInput(plan, bed, built, "beds")))).toBe(
      "A peça “Base 4×2 — Base 1/2 (col 1, lin 1)” mede 84 × 84 mm e não cabe na mesa de 83,8 × 200 mm. Outra peça também não cabe. Exporte sem separar por mesa (3MF único)."
    )
  })

  it("an entry with invalid parameters stops the plan with its name", () => {
    const s = addEntry(drawerSet(), snapshotPart({ kind: "bin", params: { ...DEFAULT_BIN, cellsX: 0 } }, { name: "Quebrada" }))
    expect(listText(planSetExport(s, BED_100, 4).errors)).toMatch(/^“Quebrada”: /)
  })
})

describe("set export: objects larger than the bed", () => {
  it("two 6×1 bins on a 100 × 100 bed: each on a bed of its own, the single 3MF without overlap", () => {
    let s = addEntry(emptySet(), snapshotPart({ kind: "bin", params: { ...DEFAULT_BIN, cellsX: 6 } }, { now: NOW }), 2)
    s = addEntry(s, snapshotPart({ kind: "bin", params: { ...DEFAULT_BIN, cellsX: 1 } }, { now: NOW }), 3)
    const { plan, built } = buildSet(s)
    const { file, warning } = encodeSetExport(setEncodeInput(plan, BED_100, built, "3mf"))
    expect(listText(warning!)).toMatch(/^A peça “Caixa 6×1×3.*” mede 251,5 × 41,5 mm e não cabe na mesa de 100 × 100 mm\. Outra peça também não cabe\./)
    const items = read3mf(file.data)
    expect(items).toHaveLength(5)
    // 6 × 42 − 0.5 = 251.5 mm (spec).
    const long = items.filter((i) => i.name.startsWith("Caixa 6×1×3"))
    for (const it of long) expect(bounds(it).max[0] - bounds(it).min[0]).toBeCloseTo(251.5, 3)
    expectNoOverlap(items)
    for (const it of items) expect(bounds(it).min[2], it.name).toBeCloseTo(0, 4)
  }, 60_000)

  it("plate layout too: batches after an oversized piece start past its real extent", () => {
    const box = (w: number, d: number) => ({ min: [0, 0, 0], max: [w, d, 5] })
    const parts = [{ role: "piece" }, { role: "piece" }, { role: "piece" }] as { role: string; transform?: number[] }[]
    layoutBoxesForBeds(
      parts.map((part, i) => ({ part: part as never, box: i < 2 ? box(250, 40) : box(60, 60) })),
      100,
      100
    )
    const xs = parts.map((p, i) => {
      const t = p.transform!
      const w = i < 2 ? 250 : 60
      return [t[9], t[9] + w]
    })
    xs.sort((a, b) => a[0] - b[0])
    for (let i = 1; i < xs.length; i++) expect(xs[i][0]).toBeGreaterThanOrEqual(xs[i - 1][1] + 20 - 1e-9)
  })
})

describe("set export: names", () => {
  const cube: MeshData = {
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1]),
    indices: new Uint32Array([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]),
  }

  it("complete names are unique even when an entry is named like another's copy", () => {
    let s = addEntry(emptySet(), snapshotPart({ kind: "bin", params: DEFAULT_BIN }, { name: "A" }), 2)
    s = addEntry(s, snapshotPart({ kind: "bin", params: { ...DEFAULT_BIN, cellsX: 1 } }, { name: "A #1/2" }))
    const plan = planSetExport(s, BED_100, 4)
    const input: SetEncodeInput = {
      format: "3mf",
      fileBase: "x",
      title: "x",
      bed: [100, 100],
      sources: plan.distinct.map(() => ({ base: "B", objects: [{ name: "B", mesh: cube }] })),
      instances: plan.instances,
    }
    expect(layoutSet(input).map((i) => i.name)).toEqual(["A #1/2", "A #2/2", "A #1/2 (2)"])
  })

  it("uniqueNames keeps going past names that already exist", () => {
    expect(uniqueNames(["A", "A (2)", "A", "A"])).toEqual(["A", "A (2)", "A (3)", "A (4)"])
  })

  it("parts equal once built share one build (a requested floor above the height is limited, as the editor builds)", () => {
    let s = addEntry(emptySet(), snapshotPart({ kind: "bin", params: { ...DEFAULT_BIN, heightUnits: 1, floorTop: 20 } }))
    s = addEntry(s, snapshotPart({ kind: "bin", params: { ...DEFAULT_BIN, heightUnits: 1, floorTop: 7 } }))
    const plan = planSetExport(s, BED_100, 4)
    expect(plan.errors).toEqual([])
    expect(plan.distinct).toHaveLength(1)
    expect(plan.distinct[0].part.kind === "bin" && plan.distinct[0].part.params.floorTop).toBe(7)
  })
})

describe("set export: lids", () => {
  it("a bin and two lids: the lid built once, named copies, closed, feet down on z = 0, no overlap; partObjects matches", () => {
    let s = addEntry(emptySet(), snapshotPart({ kind: "bin", params: { ...DEFAULT_BIN, cellsX: 1, cellsY: 1 } }, { now: NOW }))
    s = addEntry(s, snapshotPart({ kind: "lid", params: { ...DEFAULT_LID, cellsX: 1 } }, { now: NOW }), 2)
    const { plan, built } = buildSet(s)
    expect(plan.errors).toEqual([])
    expect(plan.distinct.map((d) => d.part.kind)).toEqual(["bin", "lid"])
    plan.distinct.forEach((d, i) => expect(partObjects(d.part, BED_100)?.total, d.part.kind).toBe(built[i].length))
    const { file } = encodeSetExport(setEncodeInput(plan, BED_100, built, "3mf"))
    const items = read3mf(file.data)
    expect(items.map((i) => i.name)).toEqual(["Caixa 1×1×3", "Tampa 1×1 #1/2", "Tampa 1×1 #2/2"])
    for (const it of items) {
      expect(isClosedManifold(it.mesh), it.name).toBe(true)
      expect(bounds(it).min[2], it.name).toBeCloseTo(0, 4)
    }
    // 11.15 tall (receiver floor 7 + 0.35 + 3.8), feet on the bed.
    const lid = items[1]
    expect(bounds(lid).max[2]).toBeCloseTo(11.15, 3)
    expectNoOverlap(items)
    expect(fileBase({ kind: "lid", params: DEFAULT_LID })).toBe("lid-2x1")
  })
})

describe("composeAffine", () => {
  it("applies the first placement, then the second", () => {
    const rot: Affine = [0, 1, 0, -1, 0, 0, 0, 0, 1, 5, 0, 0] // +90° about Z, then x + 5
    const move: Affine = [1, 0, 0, 0, 1, 0, 0, 0, 1, 10, 20, 30]
    const p: [number, number, number] = [1, 2, 3]
    const both = composeAffine(rot, move)
    const expected = applyAffine(move, applyAffine(rot, p))
    applyAffine(both, p).forEach((v, k) => expect(v).toBeCloseTo(expected[k], 12))
    // (1, 2, 3) → rot → (−2 + 5, 1, 3) = (3, 1, 3) → move → (13, 21, 33).
    expect(applyAffine(both, p)).toEqual([13, 21, 33])
  })
})

describe("multi-object bin export: 3MF único or one 3MF per bed, like a set", () => {
  // 4 × 3 vase on ¼ feet: the body (167.5 × 125.5) and 192 feet of 10.0 (42/4 − 0.5) = 193 objects.
  const quarter: PartSpec = { kind: "bin", params: { ...DEFAULT_BIN, cellsX: 4, cellsY: 3, heightUnits: 2, vaseMode: true, footDivision: 4 } }
  // 2 × 1 vase on ½ feet: the body (83.5 × 41.5) and 8 feet.
  const half: PartSpec = { kind: "bin", params: { ...DEFAULT_BIN, cellsX: 2, cellsY: 1, heightUnits: 2, vaseMode: true, footDivision: 2 } }
  let parts: NamedMeshData[]
  let halfParts: NamedMeshData[]
  beforeAll(() => {
    parts = buildPart(wasm, { part: quarter, quality: "export" }).parts
    halfParts = buildPart(wasm, { part: half, quality: "export" }).parts
  }, 60_000)

  /** Returns every object name once per bed it is on. */
  function checkBeds(bytes: Uint8Array, W: number, D: number, base: string): string[] {
    const zip = unzipSync(bytes)
    const names = Object.keys(zip).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    names.forEach((n, i) => expect(n).toBe(`${base}-mesa-${i + 1}-de-${names.length}.3mf`))
    const all: string[] = []
    for (const n of names) {
      const items = read3mf(zip[n])
      for (const it of items) {
        const b = bounds(it)
        expect(b.min[0], it.name).toBeGreaterThanOrEqual(-1e-3)
        expect(b.min[1], it.name).toBeGreaterThanOrEqual(-1e-3)
        expect(b.max[0], it.name).toBeLessThanOrEqual(W + 1e-3)
        expect(b.max[1], it.name).toBeLessThanOrEqual(D + 1e-3)
        expect(b.min[2], it.name).toBeCloseTo(0, 4)
      }
      expectNoOverlap(items)
      all.push(...items.map((i) => i.name))
    }
    return all
  }

  function perBed(W: number, D: number, minBeds: number) {
    expect(parts).toHaveLength(193)
    const { file, warning } = encodePartExport(quarter, parts, "beds", [W, D])
    expect(warning).toBeUndefined()
    expect(file.filename).toBe(`${fileBase(quarter)}-por-mesa.zip`)
    expect(Object.keys(unzipSync(file.data)).length).toBeGreaterThanOrEqual(minBeds)
    const names = checkBeds(file.data, W, D, fileBase(quarter))
    expect(names.sort()).toEqual(parts.map((p) => p.name).sort())
  }

  it("one 3MF per bed: 193 objects on a 200 × 200 bed, two batches, every one fits, every object once", () => {
    perBed(200, 200, 2)
  })

  it("deep: one 3MF per bed on the 260 × 260 bed and a 200 × 200 bed", { tags: ["deep"] }, () => {
    perBed(260, 260, 2)
    perBed(200, 200, 2)
  })

  it("3MF único: the per-bed batches side by side, no overlap, every object once, on z = 0", () => {
    expect(halfParts).toHaveLength(9)
    const beds = Object.keys(unzipSync(encodePartExport(half, halfParts, "beds", [90, 60]).file.data))
    expect(beds).toHaveLength(3)
    const { file } = encodePartExport(half, halfParts, "3mf", [90, 60])
    expect(file.filename).toBe(`${fileBase(half)}.3mf`)
    const items = read3mf(file.data)
    expect(items.map((i) => i.name).sort()).toEqual(halfParts.map((p) => p.name).sort())
    expectNoOverlap(items)
    for (const it of items) {
      expect(bounds(it).min[2], it.name).toBeCloseTo(0, 4)
      expect(duplicateVertices(it.mesh), it.name).toBe(0)
    }
  })

  it("deep: 3MF único of the 193 objects", { tags: ["deep"] }, () => {
    const { file } = encodePartExport(quarter, parts, "3mf", [260, 260])
    expect(file.filename).toBe(`${fileBase(quarter)}.3mf`)
    const items = read3mf(file.data)
    expect(items).toHaveLength(193)
    expectNoOverlap(items)
    for (const it of items) expect(bounds(it).min[2]).toBeCloseTo(0, 4)
  })

  it("an object larger than the bed: a warning in the single 3MF, one 3MF per bed refused", () => {
    const { warning } = encodePartExport(half, halfParts, "3mf", [60, 60])
    expect(listText(warning!)).toMatch(/^A peça “.*corpo \(modo vaso\)” mede 83,5 × 41,5 mm e não cabe na mesa de 60 × 60 mm\. No 3MF único/)
    expect(() => encodePartExport(half, halfParts, "beds", [60, 60])).toThrow(expect.objectContaining({ failure: expect.objectContaining({ rule: "project.bed", stage: "encode" }) }))
    const { file } = encodePartExport(half, halfParts, "beds", [90, 90])
    expect(checkBeds(file.data, Infinity, Infinity, fileBase(half)).sort()).toEqual(halfParts.map((p) => p.name).sort())
  })

  it("removable plates too; one-object bins, baseplates and STL are encoded as before", () => {
    const rem: PartSpec = { kind: "bin", params: removableBin() }
    const remParts = buildPart(wasm, { part: rem, quality: "export" }).parts
    expect(remParts).toHaveLength(2)
    expect(checkBeds(encodePartExport(rem, remParts, "beds", [150, 150]).file.data, 150, 150, fileBase(rem)).sort()).toEqual(remParts.map((p) => p.name).sort())
    const one: PartSpec = { kind: "bin", params: DEFAULT_BIN }
    const oneParts = buildPart(wasm, { part: one, quality: "export" }).parts
    expect(encodePartExport(one, oneParts, "3mf", [260, 260]).file.data).toEqual(encodeExport(one, oneParts, "3mf").data)
    expect(encodePartExport(rem, remParts, "stl", [260, 260]).file.data).toEqual(encodeExport(rem, remParts, "stl").data)
  })
})
