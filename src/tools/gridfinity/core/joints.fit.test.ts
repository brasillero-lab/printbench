import type { Manifold } from "manifold-3d"
import { describe, expect, it } from "vitest"

import { exportMesh, isClosedManifold } from "@/shared/geometry/mesh"
import { EXPORT_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { applyAffine, type Affine } from "@/shared/geometry/stl"
import { toThreeMf } from "@/shared/geometry/threemf"
import { duplicateVertices, placedBounds, readThreeMf } from "@/shared/test/threemf"

import { baseplateErrors, packBeds, type BaseplatePart } from "./assembly"
import {
  baseplateSplit,
  seatedFootZOnBaseplate,
  type BaseplateBuild,
} from "./baseplate"
import { DEFAULT_BIN, buildBin } from "./bin"
import {
  jointContext,
  jointCutter,
  planJoints,
  screwLayout,
} from "./joints"
import { setupJointTests, wasm, FRAME_7x3, HIT, SMALL, SMALL_WEIGHTED, TALL, VOL_EPS, dirs, interVol, loops, overlap, own, parts, plate, scale, seated, vol } from "./joints.fixtures"

setupJointTests()

describe("piece outlines", () => {
  it("R4 only on the plate's own corners; cut edges straight; padding kept", () => {
    const p = plate({ ...FRAME_7x3, fitWidth: 330, fitDepth: 150, alignX: "start", joinMethod: "none" })
    const plan = baseplateSplit(p)
    const pieces = parts(p, EXPORT_RESOLUTION).filter((x) => x.role === "piece")
    pieces.forEach((part, i) => {
      const piece = plan.pieces[i]
      const [outer] = loops(part.solid.slice(2)).filter((l) => l.area > 0)
      const w = piece.x1 - piece.x0
      const d = piece.y1 - piece.y0
      expect(outer.x1 - outer.x0).toBeCloseTo(w, 6)
      expect(outer.y1 - outer.y0).toBeCloseTo(d, 6)
      // R4 outer corners (spec): each removes (1 − π/4)·4²
      expect(outer.area).toBeCloseTo(w * d - 2 * (1 - Math.PI / 4) * 16, 1)
    })
    // 330 − 7 · 42 = 36 padding on the last piece
    expect(plan.pieces[0].x1 - plan.pieces[0].x0).toBeCloseTo(4 * 42, 9)
    expect(plan.pieces[1].x1 - plan.pieces[1].x0).toBeCloseTo(3 * 42 + 36, 9)
  })

  it("every piece fits the bed (real bounding boxes; nothing protrudes)", () => {
    for (const patch of [
      { cellsX: 10, cellsY: 8, style: "weighted" as const, magnetHoles: true },
      { cellsX: 10, cellsY: 8, fitWidth: 450, fitDepth: 400 },
      { cellsX: 12, cellsY: 5, bedWidth: 220, bedDepth: 180, splitPrefer: "full" as const, joinMethod: "pins" as const },
    ]) {
      const p = plate(patch)
      for (const part of parts(p).filter((x) => x.role === "piece")) {
        const { min, max } = part.solid.boundingBox()
        const [w, d] = [max[0] - min[0], max[1] - min[1]]
        const fits = (w <= p.bedWidth + 1e-6 && d <= p.bedDepth + 1e-6) || (w <= p.bedDepth + 1e-6 && d <= p.bedWidth + 1e-6)
        expect(fits).toBe(true)
      }
    }
  })
})

describe("connectors seated in their pockets", () => {
  it("clip: rests on the shelf, 0.04 of lash across (lip 0.94 to rail neck 0.90), the C-lips catch a lift; its faces are the receiver", () => {
    for (const style of ["frame", "weighted"] as const) {
      const s = seated({ style, joinMethod: "clip" })
      expect(s.joints.map((j) => j.kind)).toEqual(["midpoint", "midpoint"])
      s.joints.forEach((j, i) => {
        const { u, v } = dirs(j)
        expect(overlap(s, i, [0, 0, 0])).toBeLessThan(HIT)
        expect(overlap(s, i, scale(u, 0.035))).toBeLessThan(HIT)
        expect(overlap(s, i, scale(u, -0.035))).toBeLessThan(HIT)
        expect(overlap(s, i, scale(u, 0.07))).toBeGreaterThan(HIT)
        expect(overlap(s, i, [0, 0, -0.02])).toBeGreaterThan(HIT)
        expect(overlap(s, i, [0, 0, 0.1])).toBeLessThan(HIT)
        expect(overlap(s, i, [0, 0, 0.2])).toBeGreaterThan(HIT)
        // 0.10 end clearance along the seam
        expect(overlap(s, i, scale(v, 0.09))).toBeLessThan(HIT)
        expect(overlap(s, i, scale(v, -0.09))).toBeLessThan(HIT)
        expect(overlap(s, i, scale(v, 0.12))).toBeGreaterThan(HIT)
        expect(vol(own(s.inserts[i].subtract(s.whole)))).toBeLessThan(VOL_EPS)
        // floor + 0.35 + 0.7
        expect(s.inserts[i].boundingBox().min[2]).toBeCloseTo((style === "weighted" ? 6.4 : 0) + 1.05, 9)
      })
    }
  })

  it("filament pin: Ø1.75 in Ø2, 0.125 radial, 8 mm into each piece", () => {
    for (const style of ["frame", "weighted"] as const) {
      const s = seated({ style, magnetHoles: style === "weighted", joinMethod: "pins" })
      expect(s.joints.length).toBeGreaterThan(0)
      s.joints.forEach((j, i) => {
        const { v } = dirs(j)
        expect(overlap(s, i, [0, 0, 0])).toBeLessThan(HIT)
        expect(overlap(s, i, scale(v, 0.1))).toBeLessThan(HIT)
        expect(overlap(s, i, [0, 0, 0.1])).toBeLessThan(HIT)
        expect(overlap(s, i, scale(v, 0.16))).toBeGreaterThan(HIT)
        expect(overlap(s, i, [0, 0, -0.16])).toBeGreaterThan(HIT)
        expect(vol(own(s.inserts[i].subtract(s.whole)))).toBeLessThan(VOL_EPS)
        const { min, max } = s.inserts[i].boundingBox()
        expect(j.axis === "x" ? max[0] - min[0] : max[1] - min[1]).toBeCloseTo(16, 6)
      })
    }
  })

  it("screws: Ø3 shank in Ø3.35, 0.175 radial; the hole only opens into the two cavities", () => {
    for (const patch of [{ ...TALL }, { style: "weighted" as const, magnetHoles: true, screwHoles: true, weightPocketDepth: 5.1 }]) {
      const s = seated({ ...patch, joinMethod: "screws" })
      s.joints.forEach((j, i) => {
        const { v } = dirs(j)
        expect(overlap(s, i, [0, 0, 0])).toBeLessThan(HIT)
        expect(overlap(s, i, scale(v, 0.15))).toBeLessThan(HIT)
        expect(overlap(s, i, scale(v, 0.2))).toBeGreaterThan(HIT)
      })
      const sl = screwLayout(s.p)
      const ctx = jointContext(s.p)
      const seg = 4 * Math.ceil(360 / EXPORT_RESOLUTION.arcStepDeg / 4)
      const area = (seg / 2) * (3.35 / 2) ** 2 * Math.sin((2 * Math.PI) / seg)
      for (const j of s.joints) {
        const hole = own(jointCutter(wasm, ctx, j, EXPORT_RESOLUTION))
        expect(interVol(hole, s.whole)).toBeCloseTo(area * 2 * sl.reach, 3)
      }
    }
  })

  it("clearances are parameters: a looser butterfly fit moves the collision", () => {
    const s = seated({ ...SMALL_WEIGHTED, butterflyTolerance: 0.3 })
    const { v } = dirs(s.joints[0])
    expect(overlap(s, 0, scale(v, 0.14))).toBeLessThan(HIT)
    expect(overlap(s, 0, scale(v, 0.17))).toBeGreaterThan(HIT)
  })
})

describe("bins seated across a seam", () => {
  const methods: Partial<BaseplateBuild>[] = [
    { joinMethod: "clip" },
    { joinMethod: "butterfly", fitDepth: 120 },
    { joinMethod: "pins" },
    { joinMethod: "screws", ...TALL },
    { style: "weighted", magnetHoles: true, joinMethod: "butterfly" },
    { style: "weighted", magnetHoles: true, joinMethod: "clip" },
    { style: "weighted", magnetHoles: true, joinMethod: "pins" },
    { style: "weighted", magnetHoles: true, joinMethod: "screws", weightPocketDepth: 5.1 },
  ]
  it("2×1 across the seam and 1×1 beside it: no contact with pieces or connectors", () => {
    const b21 = own(buildBin(wasm, { ...DEFAULT_BIN, cellsX: 2, cellsY: 1 }, EXPORT_RESOLUTION))
    const b11 = own(buildBin(wasm, { ...DEFAULT_BIN, cellsX: 1, cellsY: 1 }, EXPORT_RESOLUTION))
    methods.forEach((patch, k) => {
      const p = plate({ ...SMALL, ...patch })
      const all = parts(p, EXPORT_RESOLUTION, true).map((x) => x.solid)
      expect(all.length).toBeGreaterThan(2)
      const at = (bin: Manifold, x: number, y: number, z: number) => {
        const placed = own(bin.translate([x, y, z]))
        return all.reduce((s, m) => s + interVol(placed, m), 0)
      }
      const seat21 = seatedFootZOnBaseplate(p, { cellsX: 2, cellsY: 1 })
      const seat11 = seatedFootZOnBaseplate(p)
      // The connectors on either side of y = 0 are separate solids, so both seated positions are checked.
      for (const y of [-21, 21]) {
        const label = `${JSON.stringify(patch)} y = ${y}`
        expect(at(b21, 0, y, seat21), label).toBeLessThan(HIT)
        expect(at(b11, -21, y, seat11), label).toBeLessThan(HIT)
        expect(at(b11, 21, y, seat11), label).toBeLessThan(HIT)
      }
      const yc = k % 2 ? 21 : -21
      expect(at(b21, 0, yc, seat21 - 0.1), `${JSON.stringify(patch)} y = ${yc}`).toBeGreaterThan(HIT)
    })
  })
})

describe("export layout", () => {
  type Box2 = { x0: number; x1: number; y0: number; y1: number; z0: number }
  const placedBox = (part: BaseplatePart, t: Affine): Box2 => {
    const { min, max } = part.solid.boundingBox()
    const pts: [number, number, number][] = []
    for (const x of [min[0], max[0]]) for (const y of [min[1], max[1]]) for (const z of [min[2], max[2]]) pts.push(applyAffine(t, [x, y, z]))
    return {
      x0: Math.min(...pts.map((q) => q[0])),
      x1: Math.max(...pts.map((q) => q[0])),
      y0: Math.min(...pts.map((q) => q[1])),
      y1: Math.max(...pts.map((q) => q[1])),
      z0: Math.min(...pts.map((q) => q[2])),
    }
  }
  const apart = (a: Box2, b: Box2) => a.x1 <= b.x0 + 1e-6 || b.x1 <= a.x0 + 1e-6 || a.y1 <= b.y0 + 1e-6 || b.y1 <= a.y0 + 1e-6

  function checkBeds(p: BaseplateBuild) {
    const ps = parts(p).filter((x) => x.role !== "hardware")
    const beds = new Map<number, Box2[]>()
    for (const part of ps) {
      const b = placedBox(part, part.bed!.transform)
      expect(b.z0).toBeCloseTo(0, 6)
      expect(b.x0).toBeGreaterThanOrEqual(-1e-6)
      expect(b.y0).toBeGreaterThanOrEqual(-1e-6)
      expect(b.x1).toBeLessThanOrEqual(p.bedWidth + 1e-6)
      expect(b.y1).toBeLessThanOrEqual(p.bedDepth + 1e-6)
      beds.set(part.bed!.bed, [...(beds.get(part.bed!.bed) ?? []), b])
    }
    for (const boxes of beds.values()) for (let a = 0; a < boxes.length; a++) for (let b = a + 1; b < boxes.length; b++) expect(apart(boxes[a], boxes[b])).toBe(true)
    const all = ps.map((x) => placedBox(x, x.transform!))
    for (let a = 0; a < all.length; a++) for (let b = a + 1; b < all.length; b++) expect(apart(all[a], all[b])).toBe(true)
    return { ps, beds }
  }

  it("turns a piece to fit the bed (1 × 5 on 300 × 100)", () => {
    const p = plate({ cellsX: 1, cellsY: 5, bedWidth: 300, bedDepth: 100, joinMethod: "none" })
    const { beds } = checkBeds(p)
    expect(beds.size).toBe(1)
    const [b] = beds.get(0)!
    expect(b.x1 - b.x0).toBeCloseTo(210, 6)
    expect(b.y1 - b.y0).toBeCloseTo(42, 6)
  })

  it("10 × 8 Weighted with butterflies: one bed per piece, keys alongside, every batch fits", () => {
    const { ps, beds } = checkBeds(plate({ cellsX: 10, cellsY: 8, style: "weighted", magnetHoles: true }))
    expect(ps.filter((x) => x.role === "piece")).toHaveLength(4)
    expect(beds.size).toBe(4)
  })

  it("clips and pins layouts, and a narrow bed that needs turning", () => {
    checkBeds(plate({ cellsX: 10, cellsY: 8, fitWidth: 450, fitDepth: 400 }))
    checkBeds(plate({ cellsX: 12, cellsY: 5, bedWidth: 220, bedDepth: 180, splitPrefer: "full", joinMethod: "pins" }))
    checkBeds(plate({ cellsX: 9, cellsY: 2, bedWidth: 100, bedDepth: 260, style: "weighted", magnetHoles: true }))
  })

  it("packBeds: shelves, turning, and an oversize item alone", () => {
    const out = packBeds(
      [
        { w: 200, d: 150 },
        { w: 150, d: 200 },
        { w: 20, d: 8 },
        { w: 300, d: 300 },
      ],
      260,
      260,
      5
    )
    expect(out.map((o) => o.bed)).toEqual([0, 1, 0, 2])
    expect(out[3].fits).toBe(false)
    expect(out[2]).toMatchObject({ bed: 0, x: 205, y: 0, rotated: false })
    expect(out[1].rotated).toBe(false)
  })

  it("3MF: pieces + connectors, named, each placed once, flat on z = 0, no overlap, closed welded meshes", () => {
    const p = plate({ ...SMALL_WEIGHTED, mountStyle: "countersink", mountCells: "corners", mountPadding: false })
    expect(baseplateErrors(p)).toEqual([])
    const ps = parts(p, EXPORT_RESOLUTION)
    const joints = planJoints(p).joints
    expect(ps.filter((x) => x.role === "piece")).toHaveLength(2)
    expect(joints.map((j) => j.kind)).toEqual(["midpoint", "intersection", "midpoint"])
    expect(ps.filter((x) => x.role === "connector")).toHaveLength(3)
    const meshes = ps.map((x) => {
      const { mesh, warning } = exportMesh(x.solid, wasm, "operations")
      expect(warning).toBeUndefined()
      expect(isClosedManifold(mesh)).toBe(true)
      return { name: x.name, mesh, transform: x.transform }
    })
    const pkg = readThreeMf(toThreeMf(meshes, { creationDate: "2026-11-18" }))
    expect(pkg.objects).toHaveLength(5)
    expect(pkg.items.map((i) => i.objectId).sort()).toEqual(pkg.objects.map((o) => o.id).sort())
    const names = pkg.objects.map((o) => o.name)
    expect(names.filter((n) => /^Base \d\/2 \(col \d, lin \d\)$/.test(n))).toHaveLength(2)
    expect(names.filter((n) => /^Borboleta \d\/3$/.test(n))).toHaveLength(3)
    const boxes = pkg.items.map((i) => placedBounds(i.mesh, i.transform))
    for (const b of boxes) expect(b.min[2]).toBeCloseTo(0, 4)
    for (let a = 0; a < boxes.length; a++) {
      for (let b = a + 1; b < boxes.length; b++) {
        const sep = [0, 1].some((k) => boxes[a].max[k] <= boxes[b].min[k] + 1e-4 || boxes[b].max[k] <= boxes[a].min[k] + 1e-4)
        expect(sep).toBe(true)
      }
    }
    for (const o of pkg.objects) {
      expect(isClosedManifold(o.mesh), o.name).toBe(true)
      expect(duplicateVertices(o.mesh), o.name).toBe(0)
    }
  })
})
