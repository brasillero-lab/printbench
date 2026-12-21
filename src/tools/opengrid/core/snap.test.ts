import type { Manifold, ManifoldToplevel, Vec2 } from "manifold-3d"
import { beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { exportMesh, isClosedManifold } from "@/shared/geometry/mesh"
import { scoped } from "@/shared/geometry/scope"
import { xorVolume } from "@/shared/test/geometry"
import { faceIntersection } from "../test/reference"
import { contoursAt, filled, hasVertex, type Contour } from "../test/slices"
import type { SnapParams } from "./params"
import { loadFont } from "@/shared/text/fonts"
import { buildSnap, buildSnapForPrint, nubPlanHalf, nubRings, nubTemplate, SNAP_LABEL_FONT, snapBody, snapClearanceLabel } from "./snap"

let wasm: ManifoldToplevel

beforeAll(async () => {
  wasm = await loadKernel()
})

const snap = (over: Partial<SnapParams> = {}): SnapParams => ({ kind: "snap", variant: "full", clearance: 0.1, ...over })

function withSnap<T>(p: SnapParams, fn: (m: Manifold) => T): T {
  return scoped((s) => fn(s.own(buildSnap(wasm, p, "export"))))
}

/** The outer contour: half across flats, nub reach (max x), and the corner leg from the 45° face (2·half − max(x + y)). */
function outer(cs: readonly Contour[]) {
  const out = cs.filter((c) => c.area > 0)
  expect(out).toHaveLength(1)
  const [o] = out
  const corner = Math.max(...o.pts.map(([x, y]) => x + y))
  return { o, reach: o.max[0], minX: o.min[0], corner }
}

const holes = (cs: readonly Contour[]) => cs.filter((c) => c.area < 0)

// Snap z: insertion end 0, front H. Body 24.8 across flats at clearance 0.1; corner face 14.129141 from the axis
// (leg 24.8 − √2·14.129141 = 4.818377); the lip's corner face 15.229141 (leg 3.262742), reached along a 45° seat.
describe("Full snap (H = 6.8)", () => {
  it("shank: 24.8 across flats, 4.818377 corner legs, four 0.6 × 12.4 capsule slots 11.4 off the axis", () => {
    withSnap(snap(), (m) => {
      const cs = contoursAt(m, 1.0)
      const { o, reach, minX, corner } = outer(cs)
      expect(reach).toBeCloseTo(12.4, 5)
      expect(minX).toBeCloseTo(-12.4, 5)
      expect(o.max[1] - o.min[1]).toBeCloseTo(24.8, 5)
      expect(24.8 - corner).toBeCloseTo(4.818377, 5)
      const hs = holes(cs)
      expect(hs).toHaveLength(4)
      const east = hs.find((h) => h.min[0] > 0)!
      expect(east.min[0]).toBeCloseTo(11.1, 5)
      expect(east.max[0]).toBeCloseTo(11.7, 5)
      expect(east.min[1]).toBeCloseTo(-6.2, 5)
      expect(east.max[1]).toBeCloseTo(6.2, 5)
      const north = hs.find((h) => h.min[1] > 0)!
      expect(north.max[1] - north.min[1]).toBeCloseTo(0.6, 5)
      expect(north.max[0] - north.min[0]).toBeCloseTo(12.4, 5)
    })
  })

  it("nubs: 25.6 across the tips over z 3.971429–4.828571, the measured plan, ramps to roots at 3.4 and 5.4", () => {
    withSnap(snap(), (m) => {
      const band = contoursAt(m, 4.4)
      const { reach, minX } = outer(band)
      expect(reach - minX).toBeCloseTo(25.6, 5)
      // Original CAD at z = 4.4: tip flat ends, blend-to-flank tangents, roots.
      for (const [x, y] of [
        [12.8, 1.914707],
        [12.8, -1.914707],
        [12.50871, 4.856449],
        [12.50871, -4.856449],
        [12.4, 5.4],
        [-12.4, -5.4],
        [-1.914707, 12.8],
      ]) {
        expect(hasVertex(band, x, y)).toBe(true)
      }
      // Ramps: 0.4 out over 4/7 along z.
      expect(outer(contoursAt(m, 3.3)).reach).toBeCloseTo(12.4, 5)
      expect(outer(contoursAt(m, 3.6)).reach).toBeCloseTo(12.54, 5)
      expect(outer(contoursAt(m, 5.0)).reach).toBeCloseTo(12.68, 5)
      expect(outer(contoursAt(m, 5.5)).reach).toBeCloseTo(12.4, 5)
    })
  })

  it("flex cuts: slits 12 long at z 5.6–6.0 join the slots to the outside; the slots stop at 6.2", () => {
    withSnap(snap(), (m) => {
      const slit = contoursAt(m, 5.8)
      expect([filled(slit, 12.1, 0), filled(slit, 12.1, 5.9), filled(slit, 12.1, 6.1), filled(slit, 11.4, 6.0)]).toEqual([false, false, true, false])
      expect(holes(slit)).toHaveLength(0)
      expect(holes(contoursAt(m, 6.1))).toHaveLength(4)
      expect(holes(contoursAt(m, 6.3))).toHaveLength(0)
      expect(filled(contoursAt(m, 6.3), 11.4, 0)).toBe(true)
    })
  })

  it("lip: the corner face runs out at 45° from z 5.3 to 6.4, then 3.262742 legs to the front", () => {
    withSnap(snap(), (m) => {
      expect(24.8 - outer(contoursAt(m, 5.2)).corner).toBeCloseTo(4.818377, 5)
      // 14.229141 + (6.3 − 5.4) = 15.129141 from the axis.
      expect(24.8 - outer(contoursAt(m, 6.3)).corner).toBeCloseTo(3.404163, 5)
      const front = outer(contoursAt(m, 6.6))
      expect(24.8 - front.corner).toBeCloseTo(3.262742, 5)
      expect(front.reach).toBeCloseTo(12.4, 5)
      expect(m.boundingBox().max[2]).toBeCloseTo(6.8, 6)
    })
  })

  it("is one valid shell of genus 4: each slit and its slot form one tunnel from the side to the insertion end", () => {
    withSnap(snap(), (m) => {
      expect(m.status()).toBe("NoError")
      expect(m.genus()).toBe(4)
      expect(m.decompose().map((x) => (x.delete(), 1))).toHaveLength(1)
      const { mesh, warning } = exportMesh(m, wasm, "operations")
      expect(warning).toBeUndefined()
      expect(isClosedManifold(mesh)).toBe(true)
    })
  })
})

describe("Lite snap (H = 3.4)", () => {
  it("keeps the Full body and lip; nubs over z 0.771429–1.428571 from roots at 0.2 and 2.0", () => {
    withSnap(snap({ variant: "lite" }), (m) => {
      const base = outer(contoursAt(m, 0.1))
      expect(base.reach).toBeCloseTo(12.4, 5)
      expect(24.8 - base.corner).toBeCloseTo(4.818377, 5)
      expect(holes(contoursAt(m, 0.1))).toHaveLength(4)
      // 12.4 + 0.3 · 0.7.
      expect(outer(contoursAt(m, 0.5)).reach).toBeCloseTo(12.61, 5)
      expect(outer(contoursAt(m, 1.1)).reach).toBeCloseTo(12.8, 5)
      expect(outer(contoursAt(m, 2.1)).reach).toBeCloseTo(12.4, 5)
      expect(24.8 - outer(contoursAt(m, 3.2)).corner).toBeCloseTo(3.262742, 5)
      const b = m.boundingBox()
      expect(b.min[2]).toBeCloseTo(0, 6)
      expect(b.max[2]).toBeCloseTo(3.4, 6)
    })
  })

  it("slots stop at 2.8, under a 0.6 front bridge; slits at z 2.2–2.6", () => {
    withSnap(snap({ variant: "lite" }), (m) => {
      const slit = contoursAt(m, 2.4)
      expect([filled(slit, 12.1, 0), filled(slit, 12.1, 6.1)]).toEqual([false, true])
      expect(holes(contoursAt(m, 2.7))).toHaveLength(4)
      expect(holes(contoursAt(m, 2.9))).toHaveLength(0)
      expect(m.status()).toBe("NoError")
      expect(m.genus()).toBe(4)
    })
  })
})

describe("snap clearance", () => {
  it("moves the flats and the body corner faces, not the nub tips or the lip seat", () => {
    withSnap(snap({ clearance: 0.2 }), (m) => {
      const shank = outer(contoursAt(m, 1.0))
      expect(shank.reach).toBeCloseTo(12.3, 5)
      // 24.6 − √2 · (14.229141 − 0.2).
      expect(24.6 - shank.corner).toBeCloseTo(4.759798, 5)
      expect(outer(contoursAt(m, 4.4)).reach).toBeCloseTo(12.8, 5)
      // The lip's corner face stays 15.229141 from the axis: 24.6 − 21.537258.
      expect(24.6 - outer(contoursAt(m, 6.6)).corner).toBeCloseTo(3.062742, 5)
    })
    withSnap(snap({ clearance: 0 }), (m) => expect(outer(contoursAt(m, 1.0)).reach).toBeCloseTo(12.5, 5))
  })
})

describe("print orientation", () => {
  it("lies front face down on z = 0, centred", () => {
    scoped((s) => {
      const m = s.own(buildSnapForPrint(wasm, snap(), "export"))
      const b = m.boundingBox()
      expect(b.min[2]).toBeCloseTo(0, 6)
      expect(b.max[2]).toBeCloseTo(6.8, 6)
      expect(b.min[0] + b.max[0]).toBeCloseTo(0, 6)
      expect(b.min[1] + b.max[1]).toBeCloseTo(0, 6)
      // The lip (3.262742 legs, no slots) is on the bed; the slots open upward.
      const bed = contoursAt(m, 0.2)
      expect(24.8 - outer(bed).corner).toBeCloseTo(3.262742, 5)
      expect(holes(bed)).toHaveLength(0)
      expect(holes(contoursAt(m, 6.6))).toHaveLength(4)
    })
  })
})

describe("construction", () => {
  // Flats 12.5 − clearance; corner faces 14.229141 − clearance from the axis, out at 45° to the lip's 15.229141 at H − 0.4.
  for (const [variant, h] of [
    ["full", 6.8],
    ["lite", 3.4],
  ] as const) {
    for (const clearance of [0, 0.1, 0.3]) {
      it(`the body is the kernel box of its flats cut by its four corner faces (${variant}, clearance ${clearance})`, () => {
        scoped((s) => {
          const half = 12.5 - clearance
          const body = 14.229141 - clearance
          const lip = h - 0.4
          const corner: Vec2[] = [[body, -1], [body, lip - (15.229141 - body)], [15.229141, lip], [15.229141, h + 1]]
          const box = s.own(s.own(wasm.Manifold.cube([2 * half, 2 * half, h], true)).translate([0, 0, h / 2]))
          const faces = s.own(faceIntersection(wasm, [45, 135, 225, 315].map((deg): [Vec2[], number] => [corner, deg])))
          const reference = s.own(box.intersect(faces))
          const built = s.own(snapBody(wasm, snap({ variant, clearance })))
          expect(built.status()).toBe("NoError")
          expect(xorVolume(built, reference)).toBeLessThan(1e-7 * built.volume())
        })
      })

      it(`a nub is the kernel prism of its plan between its ramps and the insertion end (${variant}, clearance ${clearance})`, () => {
        scoped((s) => {
          const inner = 12.3 - clearance
          // Tip band 4/7 inside the roots; the ramps climb 4/7 per 0.4 of projection.
          const [b0, b1] = variant === "full" ? [3.4 + 4 / 7, 5.4 - 4 / 7] : [0.2 + 4 / 7, 2.0 - 4 / 7]
          const slope = 4 / 7 / 0.4
          const rise = (Math.atan(slope) * 180) / Math.PI
          const { Manifold, CrossSection } = wasm
          const half = s.own(CrossSection.ofPolygons([[[12.8, 0], ...nubPlanHalf(inner, 64), [inner, 0]]]))
          const plan = s.own(half.add(s.own(half.mirror([0, 1]))))
          const prism = s.own(s.own(plan.extrude(20)).translate([0, 0, -5]))
          // Half-spaces: a box whose top face is turned onto each ramp plane through the tip line.
          const below = (deg: number, z: number) => s.own(s.own(s.own(Manifold.cube([40, 40, 40], true)).translate([0, 0, -20])).rotate([0, deg, 0])).translate([12.8, 0, z])
          const upper = s.own(below(rise, b1))
          const lower = s.own(below(180 - rise, b0))
          const floor = s.own(s.own(Manifold.cube([40, 40, 20], true)).translate([0, 0, 10]))
          const reference = s.own(Manifold.intersection([prism, upper, lower, floor]))
          const built = s.own(nubTemplate(wasm, variant, inner, 64))
          expect(built.status()).toBe("NoError")
          expect(built.genus()).toBe(0)
          // A small solid far from the origin: bound by a layer of two Float32 steps (at 12.8 mm) over its surface.
          expect(xorVolume(built, reference)).toBeLessThan(2e-6 * built.surfaceArea())
        })
      })
    }
  }
})

describe("Lite nub floor ring", () => {
  // At clearance 0.04000001 the floor x and the inner end of the nub round to the same Float32 (12.26).
  it("keeps the rings strictly in order in Float32", () => {
    for (const segments of [24, 64]) {
      const xs = nubRings("lite", 12.3 - 0.04000001, segments).map((ring) => Math.fround(ring[0][0]))
      for (let i = 1; i < xs.length; i++) expect(xs[i]).toBeGreaterThan(xs[i - 1])
    }
  })
})

describe("calibration snap engraved label", () => {
  it("debosses a readable 0.4 mm label on the top print face inside the solid core (Full and Lite)", async () => {
    await loadFont(SNAP_LABEL_FONT)
    expect(snapClearanceLabel(0.1)).toBe("0,10")
    expect(snapClearanceLabel(0.02)).toBe("0,02")
    for (const [variant, height] of [
      ["full", 6.8],
      ["lite", 3.4],
    ] as const) {
      scoped((s) => {
        const plain = s.own(buildSnapForPrint(wasm, snap({ variant, clearance: 0.06 }), "export"))
        const labeled = s.own(buildSnapForPrint(wasm, snap({ variant, clearance: 0.06, label: "0,06" }), "export"))
        expect(labeled.status()).toBe("NoError")
        expect(labeled.genus()).toBe(4)
        expect(labeled.decompose().map((x) => (x.delete(), 1))).toHaveLength(1)
        // Engraved only in the top 0.4 mm: volume drops by the glyph area × 0.4 mm, deeper slices are untouched.
        const volDiff = plain.volume() - labeled.volume()
        expect(volDiff).toBeGreaterThan(3)
        expect(volDiff).toBeLessThan(35)
        const topAreaPlain = contoursAt(plain, height - 0.2).reduce((a, c) => a + c.area, 0)
        const topAreaLabeled = contoursAt(labeled, height - 0.2).reduce((a, c) => a + c.area, 0)
        expect(topAreaPlain - topAreaLabeled).toBeGreaterThan(8)
        const belowPlain = contoursAt(plain, height - 0.6).reduce((a, c) => a + c.area, 0)
        const belowLabeled = contoursAt(labeled, height - 0.6).reduce((a, c) => a + c.area, 0)
        expect(Math.abs(belowPlain - belowLabeled)).toBeLessThan(1e-3)
      })
    }
    // Orientation check: "1" on the left and "," below-center prove the label reads upright left-to-right on top.
    scoped((s) => {
      const m = s.own(buildSnapForPrint(wasm, snap({ variant: "full", clearance: 0.1, label: "L." }), "export"))
      const holes = contoursAt(m, 6.6).filter((c) => c.area < 0)
      expect(holes.length).toBeGreaterThanOrEqual(2)
      const xs = holes.map((h) => h.pts.reduce((a, p) => a + p[0], 0) / h.pts.length)
      const ys = holes.map((h) => h.pts.reduce((a, p) => a + p[1], 0) / h.pts.length)
      // "L" is larger and sits left (x < 0); "." is smaller and sits right (x > 0) and low (y < 0).
      const byArea = holes.map((h, i) => ({ area: -h.area, x: xs[i], y: ys[i] })).sort((a, b) => b.area - a.area)
      expect(byArea[0].x).toBeLessThan(0)
      expect(byArea[byArea.length - 1].x).toBeGreaterThan(0)
      expect(byArea[byArea.length - 1].y).toBeLessThan(0)
    })
  })
})

describe("every clearance and variant", () => {
  it("gives one valid genus-4 shell at both qualities", { tags: ["deep"] }, () => {
    for (const variant of ["full", "lite"] as const) {
      for (const clearance of [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3]) {
        for (const quality of ["preview", "export"] as const) {
          scoped((s) => {
            const m = s.own(buildSnap(wasm, snap({ variant, clearance }), quality))
            expect(m.status()).toBe("NoError")
            expect(m.genus()).toBe(4)
            expect(m.decompose().map((x) => (x.delete(), 1))).toHaveLength(1)
            expect(m.boundingBox().min[2]).toBeCloseTo(0, 6)
          })
        }
      }
    }
  })
})
