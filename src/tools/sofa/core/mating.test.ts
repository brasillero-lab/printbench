import type { Manifold, ManifoldToplevel } from "manifold-3d"
import { beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { scoped } from "@/shared/geometry/scope"
import { buildChain, chainLayoutX } from "./chain"
import { seatRailInGroove } from "./connector"
import { DEFAULT_CHAIN, DEFAULT_TRAY } from "./params"
import { buildTray } from "./tray"

let wasm: ManifoldToplevel

beforeAll(async () => {
  wasm = await loadKernel()
})

function overlapVolume(a: Manifold, b: Manifold): number {
  return scoped((s) => {
    const both = s.own(a.intersect(b))
    return both.volume()
  })
}

describe("sofa V-connector mating", () => {
  it("seats chain rail cleanly in both tray side grooves and collides on Y and Z shifts", () => {
    scoped((s) => {
      const tray = s.own(buildTray(wasm, DEFAULT_TRAY, "export"))
      const chain = s.own(buildChain(wasm, DEFAULT_CHAIN, "export"))
      // Tray width 120 → ±60; 3-bar span 28.8 → left face -14.4 (design).
      const layout = chainLayoutX(DEFAULT_CHAIN)
      expect(layout.leftFaceX).toBeCloseTo(-14.4, 6) // design

      const rightSeated = s.own(seatRailInGroove(chain, 60, -14.4, 1))
      expect(overlapVolume(tray, rightSeated)).toBeLessThan(1e-6) // design

      // Into the closed 2 mm end land: rail half-length 22.85 + 76 = 98.85 > 98 (design: ~0.35 mm³).
      const rightShiftY = s.own(seatRailInGroove(chain, 60, -14.4, 1, { dy: 76 }))
      expect(overlapVolume(tray, rightShiftY)).toBeGreaterThan(0.1) // design: ~0.350 mm³

      // 0.30 mm exceeds the 0.15 mm mouth clearance.
      const rightShiftZ = s.own(seatRailInGroove(chain, 60, -14.4, 1, { dz: 0.3 }))
      expect(overlapVolume(tray, rightShiftZ)).toBeGreaterThan(0.5) // design

      const leftSeated = s.own(seatRailInGroove(chain, -60, -14.4, -1))
      expect(overlapVolume(tray, leftSeated)).toBeLessThan(1e-6) // design

      const leftShiftY = s.own(seatRailInGroove(chain, -60, -14.4, -1, { dy: 76 }))
      expect(overlapVolume(tray, leftShiftY)).toBeGreaterThan(0.1) // design

      const leftShiftZ = s.own(seatRailInGroove(chain, -60, -14.4, -1, { dz: 0.3 }))
      expect(overlapVolume(tray, leftShiftZ)).toBeGreaterThan(0.5) // design
    })
  })

  it("seats one chain's male rail in another chain's female groove and collides on Y and Z shifts", () => {
    scoped((s) => {
      const chainA = s.own(buildChain(wasm, DEFAULT_CHAIN, "export"))
      const chainB = s.own(buildChain(wasm, DEFAULT_CHAIN, "export"))
      // Groove on chain A's +X face at +14.4, rail on chain B's -X face at -14.4 (design).
      const seated = s.own(seatRailInGroove(chainB, 14.4, -14.4, 1))
      expect(overlapVolume(chainA, seated)).toBeLessThan(1e-6) // design

      // Rail half-length 22.85 vs groove 23.00: 0.15 mm axial play.
      const shiftY = s.own(seatRailInGroove(chainB, 14.4, -14.4, 1, { dy: 0.5 }))
      expect(overlapVolume(chainA, shiftY)).toBeGreaterThan(0.2) // design

      const shiftZ = s.own(seatRailInGroove(chainB, 14.4, -14.4, 1, { dz: 0.3 }))
      expect(overlapVolume(chainA, shiftZ)).toBeGreaterThan(0.5) // design
    })
  })
})
