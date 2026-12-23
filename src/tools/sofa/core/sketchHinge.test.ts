import type { Manifold, ManifoldToplevel } from "manifold-3d"
import { beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { exportMesh, meshDefects } from "@/shared/geometry/mesh"
import { scoped } from "@/shared/geometry/scope"
import { buildChain, chainLayoutX } from "./chain"
import { DEFAULT_CHAIN, type ChainParams } from "./params"
import { validateChain } from "./validation"
import { text } from "./testText"

// The pin is the bar's own stock left in the socket pocket (Sofa chain.scad:110-116), trimmed by the chamfer into a "D"; only the knuckle tube is bored (Sofa chain.scad:119-123).

let wasm: ManifoldToplevel

beforeAll(async () => {
  wasm = await loadKernel()
})

const ORIGINAL: ChainParams = { ...DEFAULT_CHAIN, hingeStyle: "sketch" }

function rotateAboutAxisY(m: Manifold, axisX: number, axisZ: number, angleDeg: number): Manifold {
  return scoped((s) => {
    const toOrigin = s.own(m.translate([-axisX, 0, -axisZ]))
    const turned = s.own(toOrigin.rotate([0, angleDeg, 0]))
    const back = s.own(turned.translate([axisX, 0, axisZ]))
    return s.keep(back)
  })
}

/** Rotates −90° about X (y → −z) and slices. */
function sliceXZ(m: Manifold, y: number) {
  return scoped((s) => {
    const turned = s.own(m.rotate([-90, 0, 0]))
    return s.keep(s.own(turned.slice(-y)))
  })
}

const overlap = (a: Manifold, b: Manifold) => scoped((s) => s.own(a.intersect(b)).volume())

describe("sofa original (sketch) hinge", () => {
  it("is the sketch's hinge: a D-shaped pin in an open pocket, no collars, 0.59 mm minimum gap above the pin", () => {
    scoped((s) => {
      const chain = s.own(buildChain(wasm, ORIGINAL, "export"))
      expect(chain.status()).toBe("NoError")
      const bars = chain
        .decompose()
        .map((m) => s.own(m))
        .sort((a, b) => a.boundingBox().min[0] - b.boundingBox().min[0])
      // One hole per hinge station per side, as the collar hinge.
      expect(bars.map((b) => b.genus())).toEqual([3, 6, 3])
      const exp = exportMesh(chain, wasm, "operations", true)
      expect(exp.warning).toBeUndefined()
      expect(meshDefects(exp.mesh)).toEqual({ zeroArea: 0, badEdges: 0 })

      // Station Y = −12.5, axis X = −7.2, Z = 5.
      const [start, middle] = bars
      const pinWindow = s.own(s.own(wasm.CrossSection.circle(1.75, 64)).translate([-7.2, 5]))
      const pin = s.own(s.own(sliceXZ(start, -12.5)).intersect(pinWindow))
      // Sketch: Ø2.86 circle ∩ stock under the 45° chamfer = 1.38 mm² (1.383 at 45 facets).
      expect(pin.area()).toBeCloseTo(1.38, 1)
      // Pin top where the chamfer meets its circle: x − 0.738 = √(1.43² − x²) → x = 1.31, z = 0.572; the bore roof there is at √(1.75² − 1.31²) = 1.16, a 0.589 mm gap.
      const pinBounds = pin.bounds()
      expect(pinBounds.max[1]).toBeCloseTo(5.572, 1)
      let above = Infinity
      for (const ring of pin.toPolygons()) {
        for (const [px, pz] of ring) {
          if (pz <= 5) continue
          const dx = px + 7.2
          above = Math.min(above, 5 + Math.sqrt(Math.max(1.75 ** 2 - dx * dx, 0)) - pz)
        }
      }
      expect(above).toBeCloseTo(0.589, 1)
      // Just past the pocket end (|u| = 2.82): plain chamfered stock, not a Ø6 ring.
      const ringWindow = s.own(s.own(wasm.CrossSection.circle(3, 64)).translate([-7.2, 5]))
      const pastPocket = s.own(s.own(sliceXZ(start, -12.5 + 3.5)).intersect(ringWindow))
      expect(pastPocket.area()).toBeLessThan(9) // a Ø6 collar would be 28.2 mm²

      // The knuckle's bar keeps its stock inside the bore (the mirror "D", 2.35 mm² in Ø3.5), 0.32 mm from the pin all round.
      const fill = s.own(s.own(sliceXZ(middle, -12.5)).intersect(pinWindow))
      expect(fill.area()).toBeCloseTo(2.35, 1)
      expect(start.minGap(middle, 1)).toBeCloseTo(0.32, 2)
    })
  })

  it("stops at the requested bend on every joint, also at 60°, and captures the pin axially", () => {
    for (const p of [ORIGINAL, { ...ORIGINAL, maxBendDeg: 60, linkWidth: 16 }]) {
      scoped((s) => {
        const chain = s.own(buildChain(wasm, p, "preview"))
        const bars = chain
          .decompose()
          .map((m) => s.own(m))
          .sort((a, b) => a.boundingBox().min[0] - b.boundingBox().min[0])
        const { axisX } = chainLayoutX(p)
        const forward = p.maxBendDeg
        const reverse = 4.5812 // 2·atan(0.2 / 5)
        for (let j = 0; j < axisX.length; j++) {
          const at = (deg: number) => overlap(bars[j], s.own(rotateAboutAxisY(bars[j + 1], axisX[j], 5, deg)))
          expect(at(0)).toBe(0)
          for (let deg = 5; deg < forward - 0.15; deg += 5) expect(at(-deg)).toBeLessThan(1e-7)
          expect(at(-(forward - 0.15))).toBeLessThan(1e-7)
          expect(at(-(forward + 0.15))).toBeGreaterThan(1e-6)
          expect(at(reverse - 0.15)).toBeLessThan(1e-7)
          expect(at(reverse + 0.15)).toBeGreaterThan(1e-6)
          // Axial clearance 0.32: 0.25 mm is free, 0.45 mm hits the pocket end.
          const slid = (dy: number) => overlap(bars[j], s.own(bars[j + 1].translate([0, dy, 0])))
          expect(slid(0.25)).toBeLessThan(1e-7)
          expect(slid(0.45)).toBeGreaterThan(1e-4)
        }
      })
    }
  })

  it("keeps about the sketch's pin section: bends past ~103° are refused, 6 hinges fit 50 mm", () => {
    expect(validateChain({ ...ORIGINAL, linkWidth: 30, maxBendDeg: 102.9 })).toEqual([])
    expect(validateChain({ ...ORIGINAL, linkWidth: 30, maxBendDeg: 103.1 })[0]).toMatchObject({ field: "maxBendDeg" })
    // Never shows the remaining section as equal to the minimum.
    expect(text(validateChain({ ...ORIGINAL, maxBendDeg: 103 })[0].message)).toMatch(/sobram 1,34 mm², mínimo 1,35 mm²/)
    // Without collars a station reaches only its pocket: pitch ≥ 2·2.82 + 1.2 = 6.84.
    expect(validateChain({ ...ORIGINAL, hingesPerLink: 6 })).toEqual([])
    expect(validateChain({ ...ORIGINAL, hingesPerLink: 7 })[0]).toMatchObject({ field: "hingesPerLink" })
  })

  it("deep: every bar count, length and connector pair at both resolutions keeps one shell per bar", { tags: ["deep"] }, () => {
    const cases: ChainParams[] = []
    for (let n = 2; n <= 12; n++) cases.push({ ...ORIGINAL, linkCount: n })
    for (const length of [40, 100, 200, 400]) cases.push({ ...ORIGINAL, length })
    for (const startConnector of ["none", "rail", "groove"] as const)
      for (const endConnector of ["none", "rail", "groove"] as const)
        cases.push({ ...ORIGINAL, linkCount: 4, startConnector, endConnector, hingesPerLink: 2 })
    for (const quality of ["preview", "export"] as const) {
      for (const p of cases) {
        scoped((s) => {
          const chain = s.own(buildChain(wasm, p, quality))
          expect(chain.status()).toBe("NoError")
          expect(chain.decompose().map((m) => s.own(m))).toHaveLength(p.linkCount)
          const exp = exportMesh(chain, wasm, "operations", true)
          expect(exp.warning).toBeUndefined()
          expect(meshDefects(exp.mesh)).toEqual({ zeroArea: 0, badEdges: 0 })
        })
      }
    }
  })
})
