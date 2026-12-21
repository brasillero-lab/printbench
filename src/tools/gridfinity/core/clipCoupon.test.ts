import { beforeAll, describe, expect, it } from "vitest"

import { exportMesh, isClosedManifold } from "@/shared/geometry/mesh"
import { EXPORT_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { applyAffine } from "@/shared/geometry/stl"
import { toThreeMf } from "@/shared/geometry/threemf"
import { loadAllFonts } from "@/shared/text/fonts"
import { readThreeMf } from "@/shared/test/threemf"
import { buildBaseplateParts } from "./assembly"
import { DEFAULT_BASEPLATE_BUILD, buildBaseplate, seatedFootZOnBaseplate } from "./baseplate"
import { DEFAULT_BIN, buildBin } from "./bin"
import { buildClipCoupon, couponClips, couponCrop, couponErrors, couponPlate } from "./clipCoupon"
import { jointInserts, planJoints } from "./joints"
import { setupJointTests, wasm, VOL_EPS, interVol, own, plate, vol } from "./joints.fixtures"

setupJointTests()
beforeAll(async () => {
  await loadAllFonts()
})

const RES = EXPORT_RESOLUTION

describe("clip calibration coupon", () => {
  it("the clips: every pair on the straight clip without manual bed relief, tags unique and in micrometres", () => {
    const clips = couponClips()
    const grid = ["C080", "C100", "C120"].flatMap((c) => ["A320", "A360", "A400"].map((a) => `${c} ${a}`))
    expect(clips.map((c) => c.tag).sort()).toEqual(grid.map((g) => `M ${g}`).sort())
    expect(clips.every((c) => c.shape.bedRelief === false)).toBe(true)
    expect(couponErrors(DEFAULT_BASEPLATE_BUILD)).toEqual([])
  })

  it("export: 11 objects on one 260 × 260 bed without overlap, closed welded meshes; halves with the production pocket and the seam chamfers", () => {
    const parts = buildClipCoupon(wasm, DEFAULT_BASEPLATE_BUILD, RES)
    for (const x of parts) own(x.solid)
    expect(parts.filter((x) => x.role === "piece")).toHaveLength(2)
    expect(parts.filter((x) => x.role === "connector").map((x) => x.name).sort()).toEqual(
      couponClips().map((c) => `Clipe ${c.tag}`).sort()
    )
    expect(new Set(parts.map((x) => x.name)).size).toBe(parts.length)
    const boxes = parts.map((x) => {
      expect(x.bed!.bed, x.name).toBe(0)
      const { min, max } = x.solid.boundingBox()
      const pts = [min[0], max[0]].flatMap((a) => [min[1], max[1]].flatMap((b) => [min[2], max[2]].map((c) => applyAffine(x.bed!.transform, [a, b, c]))))
      const lo = [0, 1, 2].map((k) => Math.min(...pts.map((q) => q[k])))
      const hi = [0, 1, 2].map((k) => Math.max(...pts.map((q) => q[k])))
      expect(lo[2], x.name).toBeCloseTo(0, 6)
      expect(lo[0]).toBeGreaterThanOrEqual(-1e-6)
      expect(lo[1]).toBeGreaterThanOrEqual(-1e-6)
      expect(hi[0]).toBeLessThanOrEqual(260 + 1e-6)
      expect(hi[1]).toBeLessThanOrEqual(260 + 1e-6)
      return { lo, hi }
    })
    for (let a = 0; a < boxes.length; a++) {
      for (let b = a + 1; b < boxes.length; b++) expect([0, 1].some((k) => boxes[a].hi[k] <= boxes[b].lo[k] + 1e-6 || boxes[b].hi[k] <= boxes[a].lo[k] + 1e-6)).toBe(true)
    }
    const meshes = parts.map((x) => {
      const comps = x.solid.decompose()
      expect(comps, x.name).toHaveLength(1)
      for (const comp of comps) comp.delete()
      const { mesh, warning } = exportMesh(x.solid, wasm, "operations")
      expect(warning, x.name).toBeUndefined()
      expect(isClosedManifold(mesh), x.name).toBe(true)
      return { name: x.name, mesh, transform: x.bed!.transform }
    })
    const { objects } = readThreeMf(toThreeMf(meshes, { creationDate: "2026-11-19" }))
    expect(objects.map((x) => x.name).sort()).toEqual(parts.map((x) => x.name).sort())
    const q = couponPlate(DEFAULT_BASEPLATE_BUILD)
    const prod = new Map(
      buildBaseplateParts(wasm, q, RES, { select: { pieces: [0, 1], connectors: [] } }).map((x) => [x.key, own(x.solid)])
    )
    const crop = own(own(wasm.Manifold.cube([28, 48, 100])).translate([-14, -34.5, -10]))
    parts
      .filter((x) => x.role === "piece")
      .forEach((x) => {
        const expected = own(prod.get(x.key)!.intersect(crop))
        expect(vol(own(x.solid.subtract(expected))) + vol(own(expected.subtract(x.solid))), x.name).toBeLessThan(1e-6)
        const bb = x.solid.boundingBox()
        expect(bb.max[1] - bb.min[1]).toBeCloseTo(48, 6)
        expect(bb.max[0] - bb.min[0]).toBeCloseTo(14, 6)
      })
    expect(planJoints(q).joints.map((j) => [j.kind, j.y])).toEqual([
      ["midpoint", -21],
      ["midpoint", 21],
    ])
    const halves = own(wasm.Manifold.union(parts.filter((x) => x.role === "piece").map((x) => x.solid)))
    const tenonTop = (y: number) => own(halves.intersect(own(own(wasm.Manifold.cube([0.2, 0.2, 10])).translate([-0.1, y - 0.1, 0])))).boundingBox().max[2]
    // Rail top 1.05 + 1.48 inside each pocket.
    expect(tenonTop(-21)).toBeCloseTo(2.53, 6)
    expect(tenonTop(0)).toBeCloseTo(5, 6)
    expect(tenonTop(-30)).toBeCloseTo(5, 6)
    const low = halves.slice(0.1)
    const b = low.bounds()
    low.delete()
    expect(b.max[0]).toBeCloseTo(14, 6)
    const right = own(halves.intersect(own(own(wasm.Manifold.cube([1, 1, 0.2])).translate([0, -30.5, 0]))))
    expect(right.boundingBox().min[0]).toBeGreaterThan(0.1)
  })

  it("each coupon clip is the production clip of its shape (printed on end) plus a tag past its crown, joined only at the crest; the stub stays inside the receiver and clear of the bin", () => {
    const parts = buildClipCoupon(wasm, DEFAULT_BASEPLATE_BUILD, RES)
    for (const x of parts) own(x.solid)
    const q = couponPlate(DEFAULT_BASEPLATE_BUILD)
    const jp = planJoints(q)
    const pieces = buildBaseplateParts(wasm, q, RES, { select: { pieces: [0, 1], connectors: [] } }).map((x) => own(x.solid))
    const whole = own(buildBaseplate(wasm, q, RES))
    const bin = own(buildBin(wasm, { ...DEFAULT_BIN, cellsX: 2, cellsY: 1 }, RES))
    const seatedBin = own(bin.translate([0, -21, seatedFootZOnBaseplate(q, { cellsX: 2, cellsY: 1 })]))
    for (const tag of ["M C080 A400", "M C100 A360", "M C120 A320"]) {
      const c = couponClips().find((x) => x.tag === tag)!
      const part = parts.find((x) => x.name === `Clipe ${tag}`)!
      const j = jp.joints.find((x) => x.y < 0)!
      const [prodRaw] = jointInserts(wasm, jp.ctx, [j], RES, { orient: "print", clipShape: c.shape })
      const prod = own(own(prodRaw).translate([0, 1.05, 5]))
      // The extra (sprue and tag) is past y = −3.3 (0.35 into the crest), |x| ≤ 0.3 there, below 1.2.
      expect(vol(own(prod.subtract(part.solid))), tag).toBeLessThan(VOL_EPS)
      const extra = own(part.solid.subtract(prod))
      // Volumes, not bounds: the union leaves ~1e-12 mm³ slivers along the clip.
      const outside = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) =>
        vol(own(extra.subtract(own(own(wasm.Manifold.cube([x1 - x0, y1 - y0, z1 - z0])).translate([x0, y0, z0])))))
      expect(outside(-100, 100, -100, -3.3, -1, 1.2), tag).toBeLessThan(VOL_EPS)
      expect(vol(extra), tag).toBeGreaterThan(10)
      const between = own(extra.intersect(own(own(wasm.Manifold.cube([200, 1.85, 10])).translate([-100, -5.15, -1]))))
      expect(vol(own(between.subtract(own(own(wasm.Manifold.cube([0.6, 1.85, 0.3])).translate([-0.3, -5.15, 0]))))), tag).toBeLessThan(VOL_EPS)
      // Tag at −5.15, crest at −3.65 (curving along the R0.25 blend past |x| = 0.196).
      expect(vol(between), tag).toBeGreaterThan(0.6 * 0.3 * 1.5)
      expect(vol(between), tag).toBeLessThan(0.6 * 0.3 * 1.85)
      // A 0.30 stub from the unrelieved crest reaches a seated 1×1 bin, hence the flush cut at y ≥ −3.65.
      const stubPrint = own(part.solid.intersect(own(own(wasm.Manifold.cube([20, 10, 20])).translate([-10, -3.65, -1]))))
      const stub = own(own(own(stubPrint.translate([0, -1.05, -5])).rotate([-90, 0, 0])).translate([j.x, j.y, 0]))
      expect(vol(own(stub.subtract(whole))), tag).toBeLessThan(VOL_EPS)
      expect(interVol(stub, seatedBin), tag).toBeLessThan(VOL_EPS)
      expect(pieces.reduce((t, m) => t + interVol(stub, m), 0), tag).toBeLessThan(VOL_EPS)
      const tagPlate = own(extra.intersect(own(own(wasm.Manifold.cube([100, 100, 10])).translate([-50, -105.15, 0]))))
      const tb = tagPlate.boundingBox()
      expect(tb.max[1], tag).toBeCloseTo(-5.15, 6)
      expect(vol(tagPlate), tag).toBeLessThan((tb.max[0] - tb.min[0]) * (tb.max[1] - tb.min[1]) * 1.2 - 1)
    }
  })

  it("the halves carry one pocket, cropped from its bounds at both cap sizes", () => {
    for (const clipSize of [10, 16]) {
      const user = { ...DEFAULT_BASEPLATE_BUILD, clipSize }
      const c = couponCrop(couponPlate(user))
      // Pocket half 5.10 / 8.10, 8.4 past each end, 8.9 past the arms (at least 14).
      const h = clipSize / 2 + 0.1
      expect(c).toEqual({ x0: -Math.max(14, h + 8.9), x1: Math.max(14, h + 8.9), y0: -21 - h - 8.4, y1: h + 8.4 })
      const parts = buildClipCoupon(wasm, user, { ...RES, arcStepDeg: 10 })
      for (const x of parts) own(x.solid)
      const halves = own(wasm.Manifold.union(parts.filter((x) => x.role === "piece").map((x) => x.solid)))
      const top = (y: number) => own(halves.intersect(own(own(wasm.Manifold.cube([0.2, 0.2, 10])).translate([-0.1, y - 0.1, 0])))).boundingBox().max[2]
      expect(top(-21), `${clipSize}`).toBeCloseTo(2.53, 6)
      expect(top(c.y1 - 0.3), `${clipSize}`).toBeCloseTo(5, 6)
      expect(top(c.y0 + 0.3), `${clipSize}`).toBeCloseTo(5, 6)
    }
  })

  it("a small bed packs the kit on several beds, each batch inside its bed", () => {
    const small = { ...DEFAULT_BASEPLATE_BUILD, bedWidth: 80, bedDepth: 80 }
    const parts = buildClipCoupon(wasm, small, { ...RES, arcStepDeg: 10 })
    for (const x of parts) own(x.solid)
    const beds = new Set(parts.map((x) => x.bed!.bed))
    expect(beds.size).toBeGreaterThan(1)
    for (const x of parts) {
      const { min, max } = x.solid.boundingBox()
      for (const a of [min[0], max[0]]) for (const b of [min[1], max[1]]) {
        const [px, py] = applyAffine(x.bed!.transform, [a, b, min[2]])
        expect(px).toBeGreaterThanOrEqual(-1e-6)
        expect(py).toBeGreaterThanOrEqual(-1e-6)
        expect(px).toBeLessThanOrEqual(80 + 1e-6)
        expect(py).toBeLessThanOrEqual(80 + 1e-6)
      }
    }
  })

  it("the coupon does not depend on the user's plate (only its cap size and bed)", () => {
    expect(couponPlate(plate({ style: "weighted", cellsX: 7, clipClearance: 0.12 }))).toEqual(couponPlate(DEFAULT_BASEPLATE_BUILD))
  })
})
