import type { Manifold, ManifoldToplevel } from "manifold-3d"
import { beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { exportMesh, meshDefects } from "@/shared/geometry/mesh"
import { scoped } from "@/shared/geometry/scope"
import { buildChain, chainLayoutX } from "./chain"
import { seatRailInGroove } from "./connector"
import { DEFAULT_CHAIN, DEFAULT_TRAY, type ChainParams } from "./params"
import { buildTray } from "./tray"
import { text, thrown } from "./testText"
import { validateTrayChainFit } from "./validation"

// Expected values are worked out by hand from the design formulas.

let wasm: ManifoldToplevel

beforeAll(async () => {
  wasm = await loadKernel()
})

function rotateAboutAxisY(m: Manifold, axisX: number, axisZ: number, angleDeg: number): Manifold {
  return scoped((s) => {
    const toOrigin = s.own(m.translate([-axisX, 0, -axisZ]))
    const turned = s.own(toOrigin.rotate([0, angleDeg, 0]))
    const back = s.own(turned.translate([axisX, 0, axisZ]))
    return s.keep(back)
  })
}

const overlap = (a: Manifold, b: Manifold) => scoped((s) => s.own(a.intersect(b)).volume())

function bars(chain: Manifold, own: (m: Manifold) => Manifold): Manifold[] {
  const parts = chain.decompose().map(own)
  return parts.sort((a, b) => a.boundingBox().min[0] - b.boundingBox().min[0])
}

/** Forward (toward the chamfers) turns the right-hand bar by a negative angle about +Y. */
function expectTravel(p: ChainParams, forward: number, reverse: number, axisZ: number) {
  scoped((s) => {
    const chain = s.own(buildChain(wasm, p, "preview"))
    const sorted = bars(chain, (m) => s.own(m))
    const { axisX } = chainLayoutX(p)
    for (let j = 0; j < axisX.length; j++) {
      const [left, right] = [sorted[j], sorted[j + 1]]
      const at = (deg: number) => overlap(left, s.own(rotateAboutAxisY(right, axisX[j], axisZ, deg)))
      expect(overlap(left, right)).toBe(0)
      // A corner meeting a face 0.15° past the stop already overlaps by > 1e-6 mm³.
      expect(at(-(forward - 0.15))).toBeLessThan(1e-7)
      expect(at(-(forward + 0.15))).toBeGreaterThan(1e-6)
      expect(at(reverse - 0.15)).toBeLessThan(1e-7)
      expect(at(reverse + 0.15)).toBeGreaterThan(1e-6)
    }
  })
}

describe("sofa settings on the real solids", () => {
  it("a 60° bend (side-face stop), wider gap and clearance, 4 hinges and plain ends, both hinge styles", () => {
    for (const hingeStyle of ["sketch", "collar"] as const) {
      const p: ChainParams = {
        ...DEFAULT_CHAIN,
        thickness: 10,
        length: 60,
        linkCount: 3,
        linkWidth: 18,
        startConnector: "none",
        endConnector: "none",
        hingeClearance: 0.4,
        hingesPerLink: 4,
        maxBendDeg: 60,
        barGap: 0.6,
        hingeStyle,
      }
      scoped((s) => {
        const chain = s.own(buildChain(wasm, p, "export"))
        expect(chain.status()).toBe("NoError")
        const sorted = bars(chain, (m) => s.own(m))
        // No connector, so no half-width end; one hole per hinge station per side.
        expect(sorted.map((b) => b.genus())).toEqual([4, 8, 4])
        const bb = chain.boundingBox()
        expect(bb.max[0] - bb.min[0]).toBeCloseTo(3 * 18 + 2 * 0.6, 6) // no rails
        expect(bb.max[2]).toBeCloseTo(10, 6)
        const exp = exportMesh(chain, wasm, "operations", true)
        expect(meshDefects(exp.mesh)).toEqual({ zeroArea: 0, badEdges: 0 })
        // Pin Ø (3.5 − 2·0.4) = 2.7 mm in the Ø3.5 bore.
        const [left, mid] = sorted
        expect(left.minGap(mid, 1)).toBeGreaterThan(0.39)
      })
      // Forward stop at the side face: 60° by construction; reverse 2·atan(0.3 / (10 − 3)) = 4.9078°.
      expectTravel(p, 60, 4.9078, 7)
    }
  })

  it("a 120° bend (crest stop) with 2 hinges, a groove at the start and a rail at the end", () => {
    const p: ChainParams = {
      ...DEFAULT_CHAIN,
      linkCount: 4,
      linkWidth: 20,
      startConnector: "groove",
      endConnector: "rail",
      hingesPerLink: 2,
      maxBendDeg: 120,
      hingeStyle: "collar",
    }
    scoped((s) => {
      const chain = s.own(buildChain(wasm, p, "preview"))
      const sorted = bars(chain, (m) => s.own(m))
      expect(sorted.map((b) => b.genus())).toEqual([2, 4, 4, 2])
      const bb = chain.boundingBox()
      // Bars 10 + 20 + 20 + 10, 3 gaps of 0.4; the rail sticks out 1.35 on the right.
      expect(bb.min[0]).toBeCloseTo(-30.6, 6)
      expect(bb.max[0]).toBeCloseTo(30.6 + 1.35, 6)
    })
    // Reverse 2·atan(0.2 / 5) = 4.5812°.
    expectTravel(p, 120, 4.5812, 5)
  })

  it("the sketch default still stops at 102.5° / −4.58° on every joint", () => {
    expectTravel(DEFAULT_CHAIN, 102.5, 4.5812, 5)
  })

  it("a 10 mm part: rail seats in the tray groove at mid-thickness with a 0.3 mm clearance", () => {
    scoped((s) => {
      const tray = s.own(buildTray(wasm, { ...DEFAULT_TRAY, thickness: 10 }, "export"))
      const p: ChainParams = { ...DEFAULT_CHAIN, thickness: 10, railClearance: 0.3 }
      const chain = s.own(buildChain(wasm, p, "export"))
      const left = chainLayoutX(p).leftFaceX
      expect(overlap(tray, s.own(seatRailInGroove(chain, 60, left, 1)))).toBeLessThan(1e-6)
      // Rail mouth 4 − 0.6 = 3.4 in a 4 mm groove: free within ±0.3.
      expect(overlap(tray, s.own(seatRailInGroove(chain, 60, left, 1, { dz: 0.25 })))).toBeLessThan(1e-6)
      expect(overlap(tray, s.own(seatRailInGroove(chain, 60, left, 1, { dz: 0.45 })))).toBeGreaterThan(1e-3)
      expect(overlap(tray, s.own(seatRailInGroove(chain, 60, left, 1, { dy: 75 + 0.25 })))).toBeLessThan(1e-6)
      expect(overlap(tray, s.own(seatRailInGroove(chain, 60, left, 1, { dy: 75 + 0.45 })))).toBeGreaterThan(1e-4)
    })
  })

  it("the highest accepted bend keeps every collar and knuckle on its bar; past the root limit it is refused", () => {
    // Design: ≥ 3 mm² per collar or knuckle root; 125.6° is the last accepted bend at the default gap on wide bars.
    const p: ChainParams = {
      ...DEFAULT_CHAIN,
      linkCount: 4,
      linkWidth: 30,
      startConnector: "none",
      endConnector: "none",
      maxBendDeg: 125.5,
      hingeStyle: "collar",
    }
    scoped((s) => {
      const chain = s.own(buildChain(wasm, p, "export"))
      expect(chain.decompose().map((m) => s.own(m))).toHaveLength(4)
      const exp = exportMesh(chain, wasm, "operations", true)
      expect(meshDefects(exp.mesh)).toEqual({ zeroArea: 0, badEdges: 0 })
    })
    expectTravel(p, 125.5, 4.5812, 5)
    const loose: ChainParams = {
      ...DEFAULT_CHAIN,
      linkCount: 4,
      hingesPerLink: 2,
      linkWidth: 30,
      thickness: 15,
      barGap: 0.3,
      hingeClearance: 0.5,
      startConnector: "none",
      endConnector: "none",
      maxBendDeg: 135,
      hingeStyle: "collar",
    }
    expect(thrown(() => buildChain(wasm, loose, "export"))).toMatch(/base das dobradiças/)
  })

  it("rounded tray corners keep a closed stop at each groove end, even for the shallowest rail", () => {
    // R30 on 120 × 200: the groove stops where the tray still reaches 0.3 mm into a 1.1 mm rail, less the preview sag 30·(1 − cos 5.625°) = 0.144: half-length 70 + √(30² − 29.344²) = 76.24 mm.
    for (const quality of ["preview", "export"] as const) {
      scoped((s) => {
        const tray = s.own(buildTray(wasm, { ...DEFAULT_TRAY, cornerRadius: 30 }, quality))
        const p: ChainParams = { ...DEFAULT_CHAIN, railClearance: 0.4 }
        const chain = s.own(buildChain(wasm, p, quality))
        const left = chainLayoutX(p).leftFaceX
        // Rail half-length (50 − 4 − 0.8) / 2 = 22.6: free up to 76.24 − 22.6 = 53.64 mm off-centre.
        expect(overlap(tray, s.own(seatRailInGroove(chain, 60, left, 1, { dy: 53.4 })))).toBeLessThan(1e-6)
        expect(overlap(tray, s.own(seatRailInGroove(chain, 60, left, 1, { dy: 54.6 })))).toBeGreaterThan(1e-4)
        expect(overlap(tray, s.own(seatRailInGroove(chain, 60, left, 1, { dy: -54.6 })))).toBeGreaterThan(1e-4)
      })
    }
    // R30, 80 mm: groove 2·(10 + √(30² − 29.344²)) = 32.47 mm against a 40 − 4 − 0.8 = 35.2 mm rail.
    expect(
      text(validateTrayChainFit({ ...DEFAULT_TRAY, length: 80, cornerRadius: 30, cupCount: 0 }, { ...DEFAULT_CHAIN, length: 40, railClearance: 0.4 }))
    ).toMatch(/canal da bandeja/)
  })

  it("a shallow cup far above the grooves may come close to the side faces", () => {
    // Recess floor (13) is 3.5 mm above the groove top (9.5).
    const t = { ...DEFAULT_TRAY, width: 40, length: 50, thickness: 15, cupCount: 1, cupDiameter: 36, cupDepth: 2, cupRimRadius: 0 }
    scoped((s) => {
      const tray = s.own(buildTray(wasm, t, "export"))
      expect(tray.status()).toBe("NoError")
      expect(tray.genus()).toBe(0)
      const exp = exportMesh(tray, wasm, "operations", true)
      expect(meshDefects(exp.mesh)).toEqual({ zeroArea: 0, badEdges: 0 })
    })
  })

  it("tray thickness, corner radius and a sharp or rounded cup rim", () => {
    scoped((s) => {
      const t = { ...DEFAULT_TRAY, thickness: 12, cupDepth: 5, cornerRadius: 20, cupRimRadius: 0 }
      const tray = s.own(buildTray(wasm, t, "export"))
      expect(tray.status()).toBe("NoError")
      expect(tray.genus()).toBe(0)
      expect(tray.boundingBox().max[2]).toBeCloseTo(12, 6)
      // Cup floor at 12 − 5 = 7.
      const below = s.own(tray.slice(6.95))
      const above = s.own(tray.slice(7.05))
      const top = s.own(tray.slice(11.4))
      const cup = Math.PI * 42.5 ** 2
      expect(below.area() - above.area()).toBeGreaterThan(2 * cup * 0.99)
      // A sharp rim keeps the Ø85 wall up to the top face.
      const flatTop = s.own(s.own(buildTray(wasm, { ...t, cupCount: 0 }, "export")).slice(11.4))
      // Two 96-gon recesses: 2 · 48 · 42.5² · sin(2π/96) = 11340.9 mm².
      expect(flatTop.area() - top.area()).toBeCloseTo(11340.9, 0)
      // R20 at 16 chords per quarter: 4·(20² − 8·20²·sin(5.625°)) = 345.38 mm² off a sharp 120 × 200.
      const foot = s.own(tray.slice(0.5))
      expect(120 * 200 - foot.area()).toBeCloseTo(345.38, 1)
      const exp = exportMesh(tray, wasm, "operations", true)
      expect(meshDefects(exp.mesh)).toEqual({ zeroArea: 0, badEdges: 0 })

      const rounded = s.own(buildTray(wasm, { ...t, cupRimRadius: 2 }, "export"))
      expect(rounded.status()).toBe("NoError")
      // R2 rim at z = 11.999: radius 44.5 − √(4 − 1.999²) ≈ 44.44.
      const lip = s.own(rounded.slice(11.999))
      const sharpLip = s.own(tray.slice(11.999))
      expect(sharpLip.area() - lip.area()).toBeGreaterThan(2 * Math.PI * (44.3 ** 2 - 42.5 ** 2))
    })
  })

  it("deep: every connector pair certifies, and bends from 40° to 125° stop where asked", { tags: ["deep"] }, () => {
    const connectors = ["none", "rail", "groove"] as const
    for (const startConnector of connectors) {
      for (const endConnector of connectors) {
        scoped((s) => {
          const p: ChainParams = { ...DEFAULT_CHAIN, linkCount: 4, startConnector, endConnector, hingesPerLink: 2 }
          const chain = s.own(buildChain(wasm, p, "export"))
          expect(chain.status()).toBe("NoError")
          expect(bars(chain, (m) => s.own(m)).map((b) => b.genus())).toEqual([2, 4, 4, 2])
          const exp = exportMesh(chain, wasm, "operations", true)
          expect(exp.warning).toBeUndefined()
          expect(meshDefects(exp.mesh)).toEqual({ zeroArea: 0, badEdges: 0 })
        })
      }
    }
    // Wide bars keep the top land at large bends (W − 2b ≥ 1.2 with b ≈ 5.8 at 125°).
    for (const bend of [40, 75, 90, 110, 125]) {
      expectTravel({ ...DEFAULT_CHAIN, linkWidth: 24, maxBendDeg: bend, hingeStyle: "collar" }, bend, 4.5812, 5)
    }
  })
})
