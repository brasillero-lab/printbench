import type { ManifoldToplevel } from "manifold-3d"
import { beforeAll, describe, expect, it } from "vitest"
import { errorText, listText, thrownText } from "@/tools/gridfinity/core/textTesting"

import { loadKernel } from "@/shared/geometry/kernel"
import { IntegrityError, dropFlatComponents, checkSolid, checkWatertight, cleanMesh, cleanMeshSplits, cleanPath, exportMesh, finalizeMesh, manifoldRebuilder, isClosedManifold, positionIds, signedVolume, toMeshData } from "@/shared/geometry/mesh"
import { FIN_MAX, GRIDFINITY_MESH_POLICY } from "@/tools/gridfinity/core/meshPolicy"
import { classifyPair, findSelfIntersections, projectionAxis } from "@/shared/geometry/intersect"
import { loftRings, loftSections, provenLoft } from "@/shared/geometry/shapes"
import { rawManifold } from "@/shared/geometry/raw"
import { mergeMeshes, transformMesh, type MeshData } from "@/shared/geometry/stl"
import { DEFAULT_BASEPLATE_BUILD } from "@/tools/gridfinity/core/baseplate"
import { DEFAULT_LID } from "@/tools/gridfinity/core/lid"
import { DecodeError } from "@/tools/gridfinity/core/project/schema"
import { certifyStl } from "./encode"
import { checkPartStructure, checkRequestStructure } from "./gate"
import { EXPORT_RESOLUTION, PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { DEFAULT_BIN, binParamErrors, cavityContext, vaseFloorTop, withWallMode, type BinParams } from "@/tools/gridfinity/core/bin"
import { DEFAULT_WALL_CUTOUT } from "@/tools/gridfinity/core/cutouts"
import { splitLeaf, walls, withIds, type Layout } from "@/tools/gridfinity/core/layout"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { buildBinParts, checkVaseContour, vaseSectionHeights, vertexHeights } from "@/tools/gridfinity/core/vase"
import { partErrors } from "@/tools/gridfinity/core/project/part"
import { readThreeMf } from "@/shared/test/threemf"
import { BENCH_CASES } from "@/tools/gridfinity/bench/cases"
import { buildPart } from "./build"
import { BuildError } from "./failure"
import { planJobs } from "./jobs"
import { encodePartExport, encodeSetExport, type SetEncodeInput } from "./sets"
import type { BuildJob, NamedMeshData, PartSpec, Quality } from "./protocol"

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})

const BED: [number, number] = [DEFAULT_BED_AREA.bedWidth, DEFAULT_BED_AREA.bedDepth]
const bin = (params: BinParams): PartSpec => ({ kind: "bin", params })
const CENTRE: Layout = (() => {
  const one = { ...DEFAULT_BIN, cellsX: 1, cellsY: 1 }
  return splitLeaf(one.layout, [], "x", 0, cavityContext(one))
})()

// ¼ × ¼ centre wall, divider gap 20 mm: bar span −5 → −17.25.
const EMPTY_BODY_QUARTER: BinParams = { ...DEFAULT_BIN, cellsX: 0.25, cellsY: 0.25, footDivision: 4, vaseMode: true, layout: CENTRE, vaseDividerGap: 20 }
const EMPTY_BODY_WIDE: BinParams = { ...DEFAULT_BIN, vaseMode: true, layout: CENTRE, vaseDividerGap: 50 }
// Extrusion 1.6 mm: the 3.2 mm wall is wider than the 3 mm slit reach, so two contours.
const TWO_CONTOURS: BinParams = { ...DEFAULT_BIN, vaseMode: true, vaseExtrusionWidth: 1.6 }

function failureOf(part: PartSpec, quality: Quality): BuildError | null {
  const { jobs } = planJobs(part, quality, 1)
  try {
    buildPart(wasm, jobs[0])
    return null
  } catch (e) {
    if (e instanceof BuildError) return e
    throw e
  }
}

describe("vase repros (P1a: typed build failures; P1b: diagnosed before any geometry, or built right)", () => {
  for (const [label, p, limit] of [
    // Centre wall y ±3.8 (10 − 2 × 1.2) less the 45° chamfer retreat at z 20.65 (spec) at both ends, halved
    // because the ends alternate per layer: (7.6 − 2 × 1.05) / 2.
    ["¼ × ¼, centre wall, gap 20 mm", EMPTY_BODY_QUARTER, 2.75],
    // y ±19.55, same retreats: (39.1 − 2 × 1.05) / 2.
    ["2 × 1, centre wall, gap 50 mm", EMPTY_BODY_WIDE, 18.5],
  ] as const) {
    it(`empty body (${label}): refused at the gap with the bar's limit, an input failure at both qualities`, () => {
      expect(listText(partErrors(bin(p)))).toContain(`deixa a divisória 1 sem trecho comum entre as camadas (as pontas se alternam a cada camada). Reduza para menos de ${String(limit).replace(".", ",")} mm`)
      for (const quality of ["preview", "export"] as const) {
        const err = failureOf(bin(p), quality)
        expect(err!.failure, quality).toMatchObject({ stage: "input", rule: "worker.input.params", retryable: false })
      }
      expect(thrownText(() => buildBinParts(wasm, p, PREVIEW_RESOLUTION))).toMatch(/sem trecho comum/)
    })
  }

  it("extrusion 1.6 mm: the slit reach follows the 3.2 mm wall (vaseSlitPlan), one contour at both resolutions", () => {
    expect(partErrors(bin(TWO_CONTOURS))).toEqual([])
    for (const [quality, res] of [
      ["preview", PREVIEW_RESOLUTION],
      ["export", EXPORT_RESOLUTION],
    ] as const) {
      const parts = buildBinParts(wasm, TWO_CONTOURS, res)
      try {
        for (const z of [6, 12, 20]) {
          const cs = parts[0].solid.slice(z)
          expect(cs.numContour(), `${quality} z=${z}`).toBe(1)
          cs.delete()
        }
        expect(() => checkVaseContour(parts[0].solid, TWO_CONTOURS)).not.toThrow()
      } finally {
        for (const x of parts) x.solid.delete()
      }
      expect(failureOf(bin(TWO_CONTOURS), quality), quality).toBeNull()
    }
  })

  it("the default extrusion (0.6 mm, a 1.2 mm wall) is one contour at the same heights", () => {
    const parts = buildBinParts(wasm, { ...DEFAULT_BIN, vaseMode: true }, EXPORT_RESOLUTION)
    try {
      for (const z of [6, 12, 20]) {
        const cs = parts[0].solid.slice(z)
        expect(cs.numContour()).toBe(1)
        cs.delete()
      }
    } finally {
      for (const x of parts) x.solid.delete()
    }
  })
})

describe("the section heights (from the finished body, every interval)", () => {
  it("one sample in every interval between consecutive vertex heights above the bottom layers, none dropped however thin", () => {
    const p: BinParams = { ...DEFAULT_BIN, vaseMode: true }
    const floor = vaseFloorTop(p)
    // Levels under 1e-6 mm apart are one plane (one face height read back as several doubles).
    expect(vaseSectionHeights(p, [5, floor, floor + 0.01, floor + 0.010002, 24.8])).toEqual([floor + 0.005, floor + 0.010001, (floor + 0.010002 + 24.8) / 2])
    const a = floor + 5e-10 // the floor's face height, a few ulps off
    const b = floor + 0.01
    expect(vaseSectionHeights(p, [5, floor, a, b, b + 3e-10, 24.8])).toEqual([(a + b) / 2, (b + 3e-10 + 24.8) / 2])
    expect(vaseSectionHeights(p, [5, floor - 1e-9])).toEqual([])
    const base = floor + 1
    const dense = Array.from({ length: 70_001 }, (_, i) => base + i * 8e-10)
    const inSpan = vaseSectionHeights(p, [...dense, 24.8]).filter((z) => z > base && z < base + 0.056)
    expect(inSpan.length).toBeGreaterThanOrEqual(50)
    const c = Math.fround(base)
    const ulp = 2 ** (Math.floor(Math.log2(c)) - 23)
    const d = c + 2 * ulp
    expect(d - c).toBeLessThan(1e-6)
    expect(Math.fround(d)).toBe(d)
    expect(vaseSectionHeights(p, [c, d, 24.8]).some((z) => z > c && z < d)).toBe(true)
    const f = Math.fround(20.3)
    const same = Array.from({ length: 19 }, (_, i) => f - 0.9e-6 + i * 1e-7)
    expect(same.every((z) => Math.fround(z) === f)).toBe(true)
    expect(vaseSectionHeights(p, [...same, 24.8]).some((z) => z > f - 0.9e-6 && z < f + 0.9e-6)).toBe(true)
    // Without the reinforced lip: its slanted face crosses the outer one at heights a few ulps apart, one plane each.
    const parts = buildBinParts(wasm, { ...p, vasePinch: false }, PREVIEW_RESOLUTION)
    try {
      const levels = vertexHeights(parts[0].solid)
      const zs = vaseSectionHeights(p, levels)
      expect(zs).toHaveLength(levels.filter((z) => z > floor).length)
      expect(Math.min(...zs)).toBeGreaterThan(floor)
      expect(Math.max(...zs)).toBeLessThan(Math.max(...levels))
    } finally {
      for (const x of parts) x.solid.delete()
    }
  })

  // 2 × 1, no lip, 5.81 mm, extrusion 1.6: two contours over z 5.80–5.81 between hand-listed events.
  const THIN: BinParams = { ...DEFAULT_BIN, vaseMode: true, vaseExtrusionWidth: 1.6, lip: false, heightMode: "external", heightMm: 5.81 }
  // ¼ × ¼, gap 0.1 mm: two contours around z 21 only the export's edge samples catch.
  const QUARTER_THIN_GAP: BinParams = { ...EMPTY_BODY_QUARTER, vaseDividerGap: 0.1 }
  it.each([
    ["thin interval (no lip, 5.81 mm)", THIN],
    ["¼ × ¼, gap 0.1 mm", QUARTER_THIN_GAP],
  ] as const)("%s: one contour at preview and export (P1a refused it)", (_, p) => {
    expect(partErrors(bin(p))).toEqual([])
    for (const quality of ["preview", "export"] as const) expect(failureOf(bin(p), quality), quality).toBeNull()
  })
})

describe("valid controls pass at both qualities", () => {
  const notch = { ...DEFAULT_WALL_CUTOUT, enabled: true }
  const controls: [string, BinParams][] = [
    ["default vase", { ...DEFAULT_BIN, vaseMode: true }],
    ["centre wall, default gap", { ...DEFAULT_BIN, vaseMode: true, layout: CENTRE }],
    ["front notch", { ...DEFAULT_BIN, vaseMode: true, wallCutouts: { ...DEFAULT_BIN.wallCutouts, front: notch } }],
    ["visible slit", { ...DEFAULT_BIN, vaseMode: true, vaseSlit: "visible" }],
    ["rounded lip top", { ...DEFAULT_BIN, vaseMode: true, lipTop: "rounded" }],
    ["¼ feet, corners", { ...DEFAULT_BIN, vaseMode: true, footDivision: 4, vaseInserts: "corners" }],
    ...BENCH_CASES.filter((c) => c.part.kind === "bin" && c.part.params.vaseMode).map((c) => [c.id, c.part.params as BinParams] as [string, BinParams]),
  ]
  it.each(controls)("%s", (label, p) => {
    expect(binParamErrors(p), label).toEqual([])
    for (const quality of ["preview", "export"] as const) expect(failureOf(bin(p), quality), `${label} ${quality}`).toBeNull()
  })

  it("regular parts: a bin with removable plates, a thumbscrew bin, a sliding lid", () => {
    let removable: BinParams = { ...DEFAULT_BIN, layout: withIds(CENTRE) }
    removable = withWallMode(removable, walls(removable.layout, cavityContext(removable))[0].id, true)
    for (const p of [removable, { ...DEFAULT_BIN, cellsX: 1, thumbscrew: true }, { ...DEFAULT_BIN, slidingLid: true }]) {
      expect(binParamErrors(p)).toEqual([])
      expect(failureOf(bin(p), "preview")).toBeNull()
    }
  })
})

describe("KNOWN_REBUILDS still export (filletWeld.test.ts)", () => {
  it("near / lip reduced + notches / solid :: corpo: since P1b final the fast path holds (the notch pocket overlap), the file is written", () => {
    const split = (axis: "x" | "y", weights: number[]): Layout => ({ kind: "split", axis, weights, children: weights.map(() => ({ kind: "leaf" as const })) })
    let p: BinParams = { ...DEFAULT_BIN, cellsX: 2, cellsY: 2, lipStyle: "reduced", lipNotches: true, floorStyle: "solid", layout: withIds(split("x", [5, 5, 69.2])) }
    for (const w of walls(p.layout, cavityContext(p))) p = withWallMode(p, w.id, true)
    expect(binParamErrors(p)).toEqual([])
    const parts = buildBinParts(wasm, p, EXPORT_RESOLUTION)
    try {
      expect(isClosedManifold(cleanMesh(toMeshData(parts[0].solid)))).toBe(true)
    } finally {
      for (const x of parts) x.solid.delete()
    }
    const { jobs } = planJobs(bin(p), "export", 1)
    const built = buildPart(wasm, jobs[0])
    expect(built.warning).toBeUndefined()
    const { file } = encodePartExport(bin(p), built.parts, "3mf", BED)
    expect(readThreeMf(file.data).objects).toHaveLength(built.parts.length)
  })
})

describe("the mesh contract", () => {
  const tetra = () => ({ positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]), indices: new Uint32Array([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]) })

  it("an empty solid is refused before meshing, an empty raw mesh too", () => {
    const empty = wasm.Manifold.cube([0, 0, 0])
    try {
      expect(() => checkSolid(empty)).toThrow(expect.objectContaining({ rule: expect.stringMatching(/^worker\.solid\./) }))
    } finally {
      empty.delete()
    }
    expect(() => finalizeMesh({ positions: new Float32Array(), indices: new Uint32Array() })).toThrow(expect.objectContaining({ rule: "worker.mesh.empty" }))

    const line = { positions: new Float32Array([0, 0, 0, 1, 0, 0, 2, 0, 0, 3, 0, 0]), indices: new Uint32Array([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]) }
    expect(isClosedManifold(line)).toBe(true)
    expect(() => finalizeMesh(line)).toThrow(IntegrityError)
  })

  it("a closed mesh turned inside out, non-finite coordinates, out-of-range indices", () => {
    const inverted = tetra()
    for (let t = 0; t < inverted.indices.length; t += 3) [inverted.indices[t + 1], inverted.indices[t + 2]] = [inverted.indices[t + 2], inverted.indices[t + 1]]
    expect(() => finalizeMesh(inverted)).toThrow(expect.objectContaining({ rule: "worker.mesh.orientation" }))
    const nan = tetra()
    nan.positions[4] = NaN
    expect(() => finalizeMesh(nan)).toThrow(IntegrityError)
    const outside = tetra()
    outside.indices[0] = 99
    expect(() => finalizeMesh(outside)).toThrow(IntegrityError)
  })

  it("the raw fallback must still enclose the solid's volume", () => {
    // A zero-area triangle beside a weld pinch the cleanup can't close. Volume 8/6 + 2.
    const cube = (ox: number, oy: number) => ({
      positions: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1].map((v, i) => v + (i % 3 === 0 ? ox : i % 3 === 1 ? oy : 0)),
      indices: [0, 3, 2, 0, 2, 1, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 3, 7, 6, 3, 6, 2, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5],
    })
    const collinear = () => {
      const positions = [0, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0, 2, 1, 0, 0]
      const indices = [0, 2, 1, 0, 4, 3, 4, 1, 3, 4, 0, 1, 0, 3, 2, 1, 2, 3]
      for (const c of [cube(10, 0), cube(11, 1)]) {
        const n = positions.length / 3
        positions.push(...c.positions)
        indices.push(...c.indices.map((i) => i + n))
      }
      return { positions: new Float32Array(positions), indices: new Uint32Array(indices) }
    }
    expect(finalizeMesh(collinear(), () => null, 8 / 6 + 2).warning).toBeDefined()
    expect(() => finalizeMesh(collinear(), () => null, 2 * (8 / 6 + 2))).toThrow(expect.objectContaining({ rule: "worker.mesh.volume" }))
  })
})

describe("the encoder's gate", () => {
  const good = (): NamedMeshData => ({ key: "body", name: "Caixa", mesh: { positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]), indices: new Uint32Array([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]) } })
  const empty = (): NamedMeshData => ({ key: "body", name: "Caixa — corpo (modo vaso)", mesh: { positions: new Float32Array(), indices: new Uint32Array() } })

  it("an empty object among good ones: no 3MF, no STL, no ZIP", () => {
    const part = bin({ ...DEFAULT_BIN, vaseMode: true })
    for (const format of ["3mf", "stl", "beds"] as const) {
      let err: unknown
      try {
        encodePartExport(part, [empty(), { ...good(), key: "foot:1" }, { ...good(), key: "foot:2" }], format, BED)
      } catch (e) {
        err = e
      }
      expect(err, format).toBeInstanceOf(BuildError)
      expect((err as BuildError).failure).toMatchObject({ stage: "encode", object: expect.stringMatching(/Caixa — corpo \(modo vaso\)$/) })
    }
  })

  it("a placement that is not finite, or nothing at all", () => {
    const bad = { ...good(), transform: [1, 0, 0, 0, 1, 0, 0, 0, 1, NaN, 0, 0] as NamedMeshData["transform"] }
    expect(() => encodePartExport(bin(DEFAULT_BIN), [bad], "3mf", BED)).toThrow(BuildError)
    expect(() => encodePartExport(bin(DEFAULT_BIN), [], "3mf", BED)).toThrow(BuildError)
  })

  it("sets: a copy of a source that was not built, or a source short of its planned objects, writes nothing", () => {
    const input = (patch: Partial<SetEncodeInput>): SetEncodeInput => ({
      format: "3mf",
      fileBase: "conjunto",
      title: "Conjunto",
      bed: BED,
      sources: [{ base: "Caixa", objects: [good()], keys: ["body"] }],
      instances: [{ source: 0, name: "Caixa" }],
      ...patch,
    })
    expect(encodeSetExport(input({})).file.data.length).toBeGreaterThan(0)
    const cases: [string, Partial<SetEncodeInput>][] = [
      ["missing source", { instances: [{ source: 0, name: "Caixa" }, { source: 1, name: "Gaveta" }] }],
      ["source with no objects", { sources: [{ base: "Caixa", objects: [], keys: ["body"] }] }],
      ["short of its plan", { sources: [{ base: "Caixa", objects: [good()], keys: ["body", "lid"] }] }],
      ["another object than planned", { sources: [{ base: "Caixa", objects: [good()], keys: ["lid"] }] }],
      ["empty mesh", { sources: [{ base: "Caixa", objects: [{ ...empty(), key: "body" }], keys: ["body"] }] }],
    ]
    for (const [label, patch] of cases) {
      for (const format of ["3mf", "beds"] as const) expect(() => encodeSetExport(input({ ...patch, format })), `${label} ${format}`).toThrow(BuildError)
    }
  })
})

describe("the file as written, identity, input", () => {
  const tetra = (dx = 0): MeshData => ({
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1].map((v, i) => (i % 3 === 0 ? v + dx : v))),
    indices: new Uint32Array([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]),
  })
  const obj = (key: string, mesh = tetra(), transform?: NamedMeshData["transform"]): NamedMeshData => ({ key, name: `Caixa — ${key}`, mesh, ...(transform ? { transform } : {}) })
  const failsAt = (f: () => unknown) => {
    try {
      f()
    } catch (e) {
      expect(e).toBeInstanceOf(BuildError)
      return (e as BuildError).failure
    }
    throw new Error("expected a failure")
  }

  it("provenance: trust is stated by the caller, extraction and finalization are one call", () => {
    const a = wasm.Manifold.cube([2, 2, 2])
    const b = a.translate([1, 1, 1])
    try {
      // The kernel's constructor checks manifoldness, not embedding.
      const shells = mergeMeshes([toMeshData(a), toMeshData(b)])
      const raw = rawManifold(wasm, shells, "untrusted")
      expect(raw.status()).toBe("NoError")
      expect(() => exportMesh(raw, wasm, "mesh")).toThrow(expect.objectContaining({ rule: "worker.mesh.self-intersection" }))
      raw.delete()
      expect(exportMesh(a, wasm, "operations").mesh.indices.length).toBe(36)
      const apart = wasm.Manifold.union(a, a.translate([5, 0, 0]))
      const mesh = toMeshData(apart)
      apart.delete()
      for (let i = 0; i < mesh.positions.length; i += 3) if (mesh.positions[i] >= 5) mesh.positions[i] -= 4
      expect(() => finalizeMesh(mesh, undefined, 16)).toThrow(expect.objectContaining({ rule: "worker.mesh.self-intersection" }))
    } finally {
      a.delete()
      b.delete()
    }
  })

  it("loftRings proves its loft embedded, or falls back to the hull-and-union loft", () => {
    const sections = [
      { z: 0, width: 10, depth: 10, radius: 2 },
      { z: 1, width: 12, depth: 12, radius: 3 },
      { z: 2, width: 11, depth: 11, radius: 2.5 },
    ]
    const ring = (w: number, r: number) => {
      const s = loftRings(wasm, [{ z: 0, width: w, depth: w, radius: r }, { z: 1, width: w + 2, depth: w + 2, radius: r + 1 }], EXPORT_RESOLUTION)
      const v = s.volume()
      s.delete()
      return v
    }
    expect(ring(10, 2)).toBeGreaterThan(0)
    const proven = loftRings(wasm, sections, EXPORT_RESOLUTION)
    const hull = loftSections(wasm, sections, EXPORT_RESOLUTION)
    expect(proven.volume()).toBeCloseTo(hull.volume(), 6)
    proven.delete()
    hull.delete()
    const square = (h: number, z: number) => [-h, -h, z, h, -h, z, h, h, z, -h, h, z]
    expect(provenLoft(new Float32Array([...square(1, 0), ...square(2, 1)]), 4, 2)).toBe(true)
    const twisted = [2, -2, 1, 2, 2, 1, -2, 2, 1, -2, -2, 1]
    expect(provenLoft(new Float32Array([...square(1, 0), ...twisted]), 4, 2)).toBe(false)
    const star = (r: number, z: number) => [0, 1, 2, 3, 4].flatMap((k) => [r * Math.cos(-Math.PI / 2 + (4 * Math.PI * k) / 5), r * Math.sin(-Math.PI / 2 + (4 * Math.PI * k) / 5), z])
    expect(provenLoft(new Float32Array([...star(1, 0), ...star(2, 1)]), 5, 2)).toBe(false)
    expect(Math.fround(1 + 1e-8)).toBe(1)
    expect(provenLoft(new Float32Array([...square(1, 1), ...square(2, 1 + 1e-8), ...square(2, 2)]), 4, 3)).toBe(false)
    const collapsing = [
      { z: 1, width: 6, depth: 6, radius: 2 },
      { z: 1 + 1e-8, width: 4, depth: 4, radius: 1 },
      { z: 2, width: 4, depth: 4, radius: 1 },
    ]
    const fallback = loftRings(wasm, collapsing, EXPORT_RESOLUTION)
    const reference = loftSections(wasm, collapsing, EXPORT_RESOLUTION)
    expect(fallback.status()).toBe("NoError")
    expect(fallback.volume()).toBeCloseTo(reference.volume(), 9)
    expect(fallback.numTri()).toBe(reference.numTri())
    fallback.delete()
    reference.delete()
  })

  it("self-intersection: crossed cubes, a 0.001 mm and a 1 mm overlap are refused off the trusted path", () => {
    const a = wasm.Manifold.cube([2, 2, 2])
    try {
      for (const [label, at] of [
        ["crossed", [1, 1, 1]],
        ["0.001 mm overlap", [2 - 0.001, 0.5, 0.5]],
        ["1 mm overlap", [1, 0.5, 0.5]],
      ] as const) {
        const b = a.translate([...at])
        const both = mergeMeshes([toMeshData(a), toMeshData(b)])
        b.delete()
        expect(() => finalizeMesh(both, undefined, signedVolume(both)), label).toThrow(expect.objectContaining({ rule: "worker.mesh.self-intersection" }))
        const opened = { ...both, indices: both.indices.slice(3) }
        expect(() => finalizeMesh(opened, () => both, signedVolume(both)), label).toThrow(expect.objectContaining({ rule: "worker.mesh.self-intersection" }))
      }
      const c = a.translate([2, 0, 0])
      const touching = mergeMeshes([toMeshData(a), toMeshData(c)])
      c.delete()
      expect(() => finalizeMesh(touching, undefined, 16)).not.toThrow()
    } finally {
      a.delete()
    }
  })

  const gridBox = (lo: number[], hi: number[], n: number): MeshData => {
    const pos: number[] = []
    const idx: number[] = []
    const face = (o: number[], u: number[], v: number[]) => {
      const base = pos.length / 3
      for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) pos.push(o[0] + (u[0] * i + v[0] * j) / n, o[1] + (u[1] * i + v[1] * j) / n, o[2] + (u[2] * i + v[2] * j) / n)
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          const a = base + j * (n + 1) + i
          idx.push(a, a + 1, a + n + 2, a, a + n + 2, a + n + 1)
        }
      }
    }
    const [x0, y0, z0] = lo
    const [x1, y1, z1] = hi
    const [dx, dy, dz] = [x1 - x0, y1 - y0, z1 - z0]
    face([x0, y0, z0], [0, dy, 0], [dx, 0, 0])
    face([x0, y0, z1], [dx, 0, 0], [0, dy, 0])
    face([x0, y0, z0], [dx, 0, 0], [0, 0, dz])
    face([x0, y1, z0], [0, 0, dz], [dx, 0, 0])
    face([x0, y0, z0], [0, 0, dz], [0, dy, 0])
    face([x1, y0, z0], [0, dy, 0], [0, 0, dz])
    return { positions: new Float32Array(pos), indices: new Uint32Array(idx) }
  }
  const hitsOf = (m: MeshData) => findSelfIntersections(m, positionIds(m.positions)).hits.map((h) => h[2])

  it("exact predicates: the verdict does not depend on the tessellation", () => {
    // Known blind spot: overlap whose contact lines lie only on grid edges is not detected.
    expect(hitsOf(mergeMeshes([gridBox([0, 0, 0], [2, 2, 2], 2), gridBox([1, 1, 1], [3, 3, 3], 4)]))).toEqual([])
    expect(hitsOf(mergeMeshes([gridBox([0, 0, 0], [2, 2, 2], 3), gridBox([1, 1, 1], [3, 3, 3], 3)]))).toContain("crossing")
    const tet = (dz: number): MeshData => ({
      positions: new Float32Array([0.5, 1.5, 2 + dz, 1.5, 0.5, 2 + dz, 1, 1.5, 3 + dz, 1.5, 1.5, 2.5 + dz]),
      indices: new Uint32Array([0, 1, 2, 0, 3, 1, 0, 2, 3, 1, 3, 2]),
    })
    expect(signedVolume(tet(0))).toBeGreaterThan(0)
    expect(hitsOf(mergeMeshes([gridBox([0, 0, 0], [2, 2, 2], 1), tet(0)]))).toEqual([])
    expect(hitsOf(mergeMeshes([gridBox([0, 0, 0], [2, 2, 2], 1), tet(-0.01)]))).toContain("crossing")
    expect(hitsOf(mergeMeshes([gridBox([0, 0, 0], [1, 1, 1], 1), gridBox([0.25, 0.25, 1 + 5e-7], [0.75, 0.75, 1 + 1e-6], 1)]))).toEqual([])
    expect(hitsOf(mergeMeshes([gridBox([0, 0, 0], [1, 1, 1], 1), gridBox([0, 0, 0], [1, 1, 1], 2)])).length).toBeGreaterThan(0)
    // Known blind spot: a box wholly inside another, touching it nowhere.
    expect(hitsOf(mergeMeshes([gridBox([0, 0, 0], [3, 3, 3], 1), gridBox([1, 1, 1], [2, 2, 2], 1)]))).toEqual([])
    const cavity = gridBox([1, 1, 1], [2, 2, 2], 1)
    for (let t = 0; t < cavity.indices.length; t += 3) [cavity.indices[t + 1], cavity.indices[t + 2]] = [cavity.indices[t + 2], cavity.indices[t + 1]]
    expect(hitsOf(mergeMeshes([gridBox([0, 0, 0], [3, 3, 3], 1), cavity]))).toEqual([])
    const two = (flip: boolean): MeshData => ({
      positions: new Float32Array([0, 0, 0, 2, 0, 0, 0, 2, 0, 0.5, 0.5, 0, 3, 0.5, 0, 0.5, 3, 0]),
      indices: new Uint32Array(flip ? [0, 1, 2, 3, 5, 4] : [0, 1, 2, 3, 4, 5]),
    })
    expect(hitsOf(two(false))).toContain("double")
    expect(hitsOf(two(true))).toEqual([])
  })

  it("face-to-face boxes accepted, verdicts independent of order and of rounded normals", () => {
    const touching = mergeMeshes([gridBox([0, 0, -1], [2, 2, 0], 1), gridBox([1, 0.25, 0], [3, 2.25, 1], 1)])
    expect(hitsOf(touching)).toEqual([])
    expect(() => finalizeMesh(touching, undefined, signedVolume(touching))).not.toThrow()
    const crossed = mergeMeshes([gridBox([0, 0, 0], [2, 2, 2], 1), gridBox([1, 1, 1], [3, 3, 3], 1)])
    const T = crossed.indices.length / 3
    const shuffled = (rot: number, reverse: boolean): MeshData => {
      const order = Array.from({ length: T }, (_, t) => (reverse ? T - 1 - t : t))
      return { positions: crossed.positions, indices: Uint32Array.from(order.flatMap((t) => [0, 1, 2].map((k) => crossed.indices[3 * t + ((k + rot) % 3)]))) }
    }
    for (const rot of [0, 1, 2]) for (const reverse of [false, true]) expect(hitsOf(shuffled(rot, reverse)).length, `${rot} ${reverse}`).toBeGreaterThan(0)
    // Sliver with a degenerate rounded normal: the projection comes from an exact orientation test.
    const s = [[128, 128, 0], [0, 0, 0], [0, 2 ** -50, 0]] as [number, number, number][]
    const over = [[1, 0.5, 0], [100, 99.5, 0], [1, 2, 0]] as [number, number, number][]
    for (const rot of [0, 1, 2]) {
      const t = [0, 1, 2].map((k) => s[(k + rot) % 3]) as [number, number, number][]
      expect(projectionAxis(t[0], t[1], t[2])).toBe(2)
      expect(classifyPair(t, [0, 1, 2], over, [3, 4, 5])).toBe(classifyPair(s, [0, 1, 2], over, [3, 4, 5]))
    }
  })

  it("a valid pinch is accepted whatever the vertex numbering", () => {
    const pair = mergeMeshes([
      { positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]), indices: new Uint32Array([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]) },
      { positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, -1, 0, 0, -0.5, 1]), indices: new Uint32Array([0, 1, 2, 0, 3, 1, 0, 2, 3, 1, 3, 2]) },
    ])
    expect(checkWatertight(pair).pinched).toBe(1)
    const n = pair.positions.length / 3
    for (const shift of [1, 3, 5]) {
      const map = Array.from({ length: n }, (_, v) => (v + shift) % n)
      const positions = new Float32Array(3 * n)
      for (let v = 0; v < n; v++) positions.set(pair.positions.subarray(3 * v, 3 * v + 3), 3 * map[v])
      const indices = Uint32Array.from({ length: pair.indices.length }, (_, i) => map[pair.indices[3 * Math.floor(i / 3) + ((i + shift) % 3)]])
      expect(checkWatertight({ positions, indices }).pinched, `shift ${shift}`).toBe(1)
    }
  })

  it("an open object injected after the build: no 3MF, no ZIP, no STL", () => {
    const part = bin({ ...DEFAULT_BIN, vaseMode: true })
    const open = { ...tetra(), indices: tetra().indices.slice(3) }
    const parts = [obj("body"), obj("foot:1", open), obj("foot:2", tetra(3))]
    for (const format of ["3mf", "beds", "stl"] as const) {
      expect(failsAt(() => encodePartExport(part, parts, format, BED, undefined, ["body", "foot:1", "foot:2"])), format).toMatchObject({ stage: "encode", object: "Caixa — foot:1" })
    }
  })

  it("STL as written: open, misoriented or stacked (3 + 3) edges refused; a real pinch (2 + 2, wedges apart) allowed", () => {
    const turned = { positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, -1, 0, 0, 0, -1]), indices: tetra().indices }
    const touching = mergeMeshes([tetra(), turned])
    expect(checkWatertight(touching).pinched).toBe(1)
    expect(() => certifyStl(touching)).not.toThrow()
    const open = { ...tetra(), indices: tetra().indices.slice(3) }
    expect(() => certifyStl(open)).toThrow(BuildError)
    const flipped = tetra()
    ;[flipped.indices[1], flipped.indices[2]] = [flipped.indices[2], flipped.indices[1]]
    expect(() => certifyStl(flipped)).toThrow(BuildError)
    const duplicated = { positions: new Float32Array([...tetra().positions, 0, 0, 0]), indices: new Uint32Array([4, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]) }
    expect(isClosedManifold(duplicated)).toBe(false)
    expect(() => certifyStl(duplicated)).not.toThrow()
    const stacked = mergeMeshes([tetra(), tetra(), tetra()])
    expect(() => certifyStl(stacked)).toThrow(BuildError)
    expect(() => certifyStl(mergeMeshes([tetra(), tetra()]))).toThrow(BuildError)
  })

  const finned = (reach: number): MeshData => ({
    positions: new Float32Array([0, 0, 0, 0.1, 0, 0, 0, 0.1, 0, 0, 0, 0.1, 0.05, -reach, 0, 0.05, -reach, 0]),
    indices: new Uint32Array([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3, 0, 1, 4, 1, 0, 5]),
  })

  it("exact ties: wedges 5e-7 rad apart are not a contact, a fin with thickness is not a fin", () => {
    // Second tetra mirrored across y = 0, top tilted by `tilt`: 0 contact, −5e-7 pinch, +5e-7 overlap; 0.1 mm keeps it under FIN_MAX.
    const pair = (tilt: number) =>
      mergeMeshes([
        { positions: new Float32Array([0, 0, 0, 0.1, 0, 0, 0, 0.1, 0, 0, 0, 0.1]), indices: new Uint32Array([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]) },
        { positions: new Float32Array([0, 0, 0, 0.1, 0, 0, 0, -0.1, 0, 0, tilt, 0.1]), indices: new Uint32Array([0, 1, 2, 0, 3, 1, 0, 2, 3, 1, 3, 2]) },
      ])
    expect(signedVolume(pair(0))).toBeGreaterThan(0)
    const policy = { finMax: FIN_MAX }
    expect(checkWatertight(pair(0), policy).pinched).toBe(3)
    expect(checkWatertight(pair(-5e-8), policy).pinched).toBe(1)
    expect(() => checkWatertight(pair(5e-8), policy)).toThrow(IntegrityError)
    const thick = finned(0.1)
    thick.positions[17] = 1e-6
    expect(() => checkWatertight(thick, policy)).toThrow(IntegrityError)
  })

  it("a closed component lying in one plane (no material) is dropped; a thin one with volume is kept", () => {
    const sheet = { positions: new Float32Array([5, 5, 0, 7, 5, 0, 5, 7, 0, 5.5, 5.5, 0]), indices: tetra().indices }
    const withSheet = mergeMeshes([tetra(), sheet])
    const dropped = dropFlatComponents(withSheet)
    expect(dropped.indices.length).toBe(tetra().indices.length)
    expect(signedVolume(dropped)).toBeCloseTo(signedVolume(tetra()), 12)
    for (const h of [0.001, 5e-6]) {
      const thin = { positions: new Float32Array([5, 5, 0, 7, 5, 0, 5, 7, 0, 5.5, 5.5, h]), indices: tetra().indices }
      expect(dropFlatComponents(mergeMeshes([tetra(), thin])).indices.length).toBe(2 * tetra().indices.length)
    }
    const solo = tetra()
    expect(dropFlatComponents(solo)).toBe(solo)
  })

  it("zero-thickness fins: refused by default (strict); Gridfinity allows up to FIN_MAX and refuses larger ones", () => {
    expect(FIN_MAX).toBe(0.35)
    expect(() => checkWatertight(finned(0.1))).toThrow(IntegrityError)
    expect(checkWatertight(finned(0.1), { finMax: FIN_MAX })).toEqual({ pinched: 0, fins: 1 })
    expect(() => certifyStl(finned(0.1))).not.toThrow()
    expect(() => checkWatertight(finned(0.5), { finMax: FIN_MAX })).toThrow(IntegrityError)
    expect(() => certifyStl(finned(0.5))).toThrow(BuildError)
  })

  const split = (axis: "x" | "y", weights: number[], children?: Layout[]): Layout => ({ kind: "split", axis, weights, children: children ?? weights.map(() => ({ kind: "leaf" as const })) })
  const rebuildBin = (layout: Layout, only: number[] | "all", patch: Partial<BinParams> = {}): BinParams => {
    let p: BinParams = { ...DEFAULT_BIN, cellsX: 2, cellsY: 2, lipStyle: "reduced", lipNotches: true, floorStyle: "solid", ...patch, layout: withIds(layout) }
    walls(p.layout, cavityContext(p)).forEach((w, i) => {
      if (only === "all" || only.includes(i)) p = withWallMode(p, w.id, true)
    })
    return p
  }
  const NEAR = split("x", [5, 5, 69.2])
  const TEE2 = split("x", [40.2, 40.2], [{ kind: "leaf" }, split("y", [31.5, 48.9])])
  const CROSS = split("x", [1, 1], [split("y", [1, 1]), split("y", [1, 1])])
  const FINNED: [string, BinParams][] = [
    ["near", rebuildBin(NEAR, "all")],
    ["near + nubs", rebuildBin(NEAR, "all", { plateNubs: true })],
    ["T2", rebuildBin(TEE2, "all", { heightUnits: 4 })],
    ["T2 + nubs", rebuildBin(TEE2, "all", { heightUnits: 4, plateNubs: true })],
    ["cross fixed", rebuildBin(CROSS, [])],
    ["cross, root removable", rebuildBin(CROSS, [0])],
  ]

  it.each(FINNED)("formerly finned %s / lip reduced + notches / solid: exported with no fin and no pinch (P1b final), STL watertight, 3MF closed", (_, p) => {
    const { jobs } = planJobs(bin(p), "export", 1)
    const built = buildPart(wasm, jobs[0])
    const keys = jobs[0].expect!.map((e) => e.key)
    const body = built.parts[0].mesh
    expect(checkWatertight(body)).toEqual({ pinched: 0, fins: 0 })
    expect(isClosedManifold(body)).toBe(true)
    const stl = encodePartExport(bin(p), built.parts, "stl", BED, undefined, keys).file
    const merged = mergeMeshes(built.parts.map((x) => transformMesh(x.mesh, x.transform)))
    expect(stl.data.length).toBe(84 + 50 * (merged.indices.length / 3))
    const pkg = readThreeMf(encodePartExport(bin(p), built.parts, "3mf", BED, undefined, keys).file.data)
    expect(pkg.objects.every((o) => isClosedManifold(o.mesh))).toBe(true)
    expect(pkg.objects[0].mesh.indices.length).toBe(body.indices.length)
  })

  it("the other rebuild kinds still export (sliding lid with nubs, narrow compartment with tabs, the flat sheets of the reduced lip)", () => {
    for (const p of [
      rebuildBin(split("x", [1, 30]), "all", { cellsY: 1 }),
      rebuildBin(split("x", [37.1, 5, 37.1]), [], { cellsY: 1 }),
      rebuildBin(split("x", [5, 5, 69.2]), "all", { lipStyle: "normal", lipNotches: false, plateNubs: true, slidingLid: true }),
      rebuildBin(split("x", [37.1, 5, 37.1]), [0], { lipStyle: "normal", lipNotches: false, cellsY: 1, scoopStyle: "rounded", tabStyle: "full" }),
    ]) {
      expect(binParamErrors(p)).toEqual([])
      const { jobs } = planJobs(bin(p), "export", 1)
      const built = buildPart(wasm, jobs[0])
      expect(() => encodePartExport(bin(p), built.parts, "stl", BED, undefined, jobs[0].expect!.map((e) => e.key))).not.toThrow()
    }
  })

  it("a degenerate, near-singular, scaled or mirroring placement is refused (3MF and STL), judged on the written coefficients", () => {
    const zero = Array(12).fill(0) as NamedMeshData["transform"]
    const mirror = [-1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0] as NamedMeshData["transform"]
    const tiny = [1e-10, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0] as NamedMeshData["transform"]
    const scaled = [2, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0] as NamedMeshData["transform"]
    const shear = [1, 0, 0, 0.5, 1, 0, 0, 0, 1, 0, 0, 0] as NamedMeshData["transform"]
    const squash = [2, 0, 0, 0, 0.5, 0, 0, 0, 1, 0, 0, 0] as NamedMeshData["transform"]
    expect(() => encodePartExport(bin(DEFAULT_BIN), [obj("body", tetra(), [0, 1, 0, -1, 0, 0, 0, 0, 1, 10, 20, 0])], "3mf", BED)).not.toThrow()
    for (const t of [zero, mirror, tiny, scaled, shear, squash]) {
      for (const format of ["3mf", "stl"] as const) expect(failsAt(() => encodePartExport(bin(DEFAULT_BIN), [obj("body", tetra(), t)], format, BED)).rule).toBe("worker.encode.placement")
    }
  })

  it("identity at encode: a duplicated or swapped foot, a missing one, is refused against the planned keys", () => {
    const part = bin({ ...DEFAULT_BIN, vaseMode: true })
    const keys = ["body", "foot:1", "foot:2"]
    const good = [obj("body"), obj("foot:1", tetra(3)), obj("foot:2", tetra(6))]
    expect(() => encodePartExport(part, good, "3mf", BED, undefined, keys)).not.toThrow()
    const cases = [
      [good[0], good[1], { ...good[1] }],
      [good[0], good[2], good[1]],
      [good[0], good[1]],
    ]
    for (const parts of cases) {
      for (const format of ["3mf", "beds", "stl"] as const) expect(failsAt(() => encodePartExport(part, parts, format, BED, undefined, keys)).stage, format).toBe("manifest")
    }
    expect(failsAt(() => encodePartExport(part, [good[0], good[1], { ...good[1] }], "3mf", BED)).stage).toBe("manifest")
  })

  it("refused parameters are a non-retryable input failure (the generators' own check), structure is checked before building", () => {
    const negative = failureOf(bin({ ...DEFAULT_BIN, wallThickness: -1 }), "preview")
    expect(negative?.failure).toMatchObject({ stage: "input", rule: "worker.input.params", retryable: false })
    expect(errorText(negative)).toMatch(/parede/i)
    const stringly = { kind: "bin", params: { ...DEFAULT_BIN, lip: "false" } } as unknown as PartSpec
    expect(() => checkPartStructure(stringly)).toThrow(DecodeError)
    const err = (() => {
      try {
        buildPart(wasm, { part: stringly, quality: "export" })
      } catch (e) {
        return e as BuildError
      }
    })()
    expect(err?.failure).toMatchObject({ stage: "input", rule: "worker.input.structure", retryable: false })
    expect(errorText(err)).toMatch(/lip/)
    for (const job of [
      { part: bin(DEFAULT_BIN), quality: "draft" },
      { part: bin(DEFAULT_BIN), quality: "preview", select: { pieces: [-1] } },
      { part: { kind: "shelf", params: {} }, quality: "preview" },
    ]) {
      expect(() => checkRequestStructure({ type: "build", id: 1, ...(job as unknown as BuildJob) })).toThrow(DecodeError)
    }
    expect(() => checkRequestStructure({ type: "encode", id: 1, part: stringly, parts: [], format: "3mf", bed: BED })).toThrow(DecodeError)
    for (const part of [bin(DEFAULT_BIN), { kind: "lid", params: DEFAULT_LID } as PartSpec, { kind: "baseplate", params: DEFAULT_BASEPLATE_BUILD } as PartSpec]) {
      expect(() => checkPartStructure(part)).not.toThrow()
    }
  })
})

describe("the 8 KNOWN_REBUILDS export through the full certification (controls, deep)", () => {
  it("every rebuilt part of the filletWeld matrix's layouts and extras exports with the triangle–triangle test", { tags: ["deep"], timeout: 900_000 }, () => {
    const split = (axis: "x" | "y", weights: number[], children?: Layout[]): Layout => ({ kind: "split", axis, weights, children: children ?? weights.map(() => ({ kind: "leaf" as const })) })
    const leaf: Layout = { kind: "leaf" }
    const make = (layout: Layout, only: number[] | "all", patch: Partial<BinParams> = {}) => {
      let p: BinParams = { ...DEFAULT_BIN, cellsX: 2, cellsY: 2, ...patch, layout: withIds(layout) }
      walls(p.layout, cavityContext(p)).forEach((w, i) => {
        if (only === "all" || only.includes(i)) p = withWallMode(p, w.id, true)
      })
      return p
    }
    const NEAR = split("x", [5, 5, 69.2])
    const TEE2 = split("x", [40.2, 40.2], [leaf, split("y", [31.5, 48.9])])
    const CROSS = split("x", [1, 1], [split("y", [1, 1]), split("y", [1, 1])])
    const NARROW = split("x", [37.1, 5, 37.1])
    const layouts: [string, Layout, number[] | "all", Partial<BinParams>][] = [
      ["near", NEAR, "all", {}],
      ["near + nubs", NEAR, "all", { plateNubs: true }],
      ["T2", TEE2, "all", { heightUnits: 4 }],
      ["T2 + nubs", TEE2, "all", { heightUnits: 4, plateNubs: true }],
      ["slide", split("x", [1, 30]), "all", { cellsY: 1 }],
      ["cross fixed", CROSS, [], {}],
      ["cross, root removable", CROSS, [0], {}],
      ["narrow fixed", NARROW, [], { cellsY: 1 }],
      ["narrow, first removable", NARROW, [0], { cellsY: 1 }],
    ]
    const cutout = { ...DEFAULT_WALL_CUTOUT, enabled: true, width: 12, widthUnit: "mm" as const, depth: 8, depthUnit: "mm" as const, radius: 1, offset: -20 }
    const extras: [string, Partial<BinParams>][] = [
      ["bare", {}],
      ["scoops + tabs", { scoopStyle: "rounded", tabStyle: "full" }],
      ["lip reduced + notches", { lipStyle: "reduced", lipNotches: true }],
      ["lip minimum", { lipStyle: "minimum" }],
      ["sliding lid", { slidingLid: true }],
      ["full tabs", { tabStyle: "full", tabDepth: 11 }],
      ["left tabs", { tabStyle: "left" }],
      ["front cutout", { wallCutouts: { ...DEFAULT_BIN.wallCutouts, front: cutout } }],
    ]
    const rebuilt: string[] = []
    const refused: string[] = []
    for (const [name, layout, only, patch] of layouts) {
      for (const [extra, more] of extras) {
        for (const floorStyle of ["solid", "lite"] as const) {
          const p = make(layout, only, { ...patch, ...more, floorStyle })
          if (binParamErrors(p).length) continue
          const parts = buildBinParts(wasm, p, EXPORT_RESOLUTION)
          try {
            for (const part of parts) {
              if (cleanPath(toMeshData(part.solid), part.solid.volume(), manifoldRebuilder(wasm), GRIDFINITY_MESH_POLICY) !== "rebuild") continue
              const label = `${name} / ${extra} / ${floorStyle} :: ${part.name || "corpo"}`
              rebuilt.push(label)
              try {
                exportMesh(part.solid, wasm, "operations", true, GRIDFINITY_MESH_POLICY)
              } catch (e) {
                refused.push(`${label}: ${(e as Error).message}`)
              }
            }
          } finally {
            for (const x of parts) x.solid.delete()
          }
        }
      }
    }
    // Exact list, so a body joining or leaving the rebuild path shows here.
    expect([...rebuilt].sort()).toEqual([
      "T2 + nubs / lip minimum / lite :: divisória 1",
      "T2 + nubs / lip minimum / solid :: divisória 1",
      "narrow, first removable / full tabs / lite :: corpo",
      "narrow, first removable / full tabs / solid :: corpo",
      "narrow, first removable / left tabs / lite :: corpo",
      "narrow, first removable / left tabs / solid :: corpo",
      "narrow, first removable / scoops + tabs / lite :: corpo",
      "narrow, first removable / scoops + tabs / solid :: corpo",
    ])
    expect(refused).toEqual([])
  })
})

describe("preview fallback after a rejected split", () => {
  it("keeps self-intersection certification on rebuilt and raw fallbacks when needle splitting failed", () => {
    const faces = [2, 1, 4, 2, 4, 0, 0, 1, 3, 0, 3, 2, 1, 2, 3, 0, 4, 1]
    const first = [0, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0, 2, 1, 0, 0]
    const second = [0.35, 0.2, 0.15, 2.35, 0.2, 0.15, 0.35, 2.2, 0.15, 0.35, 0.2, 2.15]
    const tetra = [2, 1, 0, 0, 1, 3, 0, 3, 2, 1, 2, 3]
    const raw = {
      positions: new Float32Array([...first, ...second]),
      indices: new Uint32Array([...faces, ...tetra.map((i) => i + 5)]),
    }
    const split = cleanMeshSplits(raw)
    expect(split.splits).toBeGreaterThan(0)
    expect(() => finalizeMesh(raw, undefined, 8 / 3, false)).toThrow(expect.objectContaining({ rule: "worker.mesh.self-intersection" }))
    expect(() => finalizeMesh(raw, () => split.mesh, 8 / 3, false)).toThrow(expect.objectContaining({ rule: "worker.mesh.self-intersection" }))
  })
})

describe("lite floor with scoops on all four sides (export integrity)", () => {
  it("exports cleanly without self-intersections when liteWall <= wallThickness / 2", () => {
    for (const liteWall of [0.6, 0.45]) {
      for (const scoopStyle of ["rounded", "chamfered"] as const) {
        for (const scoopSide of ["front", "back", "left", "right"] as const) {
          const cfg: BinParams = {
            ...DEFAULT_BIN,
            cellsX: 1,
            cellsY: 1,
            heightUnits: 3,
            wallThickness: 1.2,
            floorStyle: "lite",
            liteWall,
            scoopStyle,
            scoopSide,
          }
          expect(binParamErrors(cfg)).toEqual([])
          expect(failureOf(bin(cfg), "export"), `liteWall=${liteWall} ${scoopStyle} ${scoopSide}`).toBeNull()
        }
      }
    }
  })
})
