import type { ManifoldToplevel } from "manifold-3d"
import { beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { scoped } from "@/shared/geometry/scope"
import { engagementSpan, entryLift, entryMargin, footDepth, seatDepth, tongueTemplate, tongueTop } from "./engagement"
import { DEFAULT_FIT } from "./params"

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})

// Fit profile: slot 5 × 15, end arcs R2,5
// centred 5 above and below the slot centre; tongue 5 tall, foot 6 below it and 3 thick; D = T + folga.
describe("seat depth q(w) = 5 + √(2,5² − (w/2)²)", () => {
  it("matches the hand-computed values", () => {
    expect(seatDepth(4.5)).toBeCloseTo(6.08972, 5)
    expect(seatDepth(4.8)).toBeCloseTo(5.7, 9)
    expect(seatDepth(4.3)).toBeCloseTo(6.275735, 6)
    expect(seatDepth(5)).toBeCloseTo(5, 9)
  })

  it("puts the tongue's bottom corners on the lower arc", () => {
    for (const w of [4.3, 4.5, 4.8]) {
      const corner = [w / 2, -seatDepth(w)]
      // Distance from the lower arc's centre (0, −5) is the end radius.
      expect(Math.hypot(corner[0], corner[1] + 5)).toBeCloseTo(2.5, 12)
    }
  })
})

describe("entry lift centres the tongue and foot in the slot", () => {
  it("default fit: the span z −12,08972 … −1,08972 lifts by q + 0,5 = 6,58972 onto −5,5 … +5,5", () => {
    const [lo, hi] = engagementSpan(DEFAULT_FIT)
    expect(lo).toBeCloseTo(-12.08972, 5)
    expect(hi).toBeCloseTo(-1.08972, 5)
    expect(entryLift(DEFAULT_FIT)).toBeCloseTo(6.08972 + 0.5, 5)
    expect(lo + entryLift(DEFAULT_FIT)).toBeCloseTo(-5.5, 9)
    expect(hi + entryLift(DEFAULT_FIT)).toBeCloseTo(5.5, 9)
  })

  it("the lift is q + 0,5 at every width: (6 − 5) / 2 over the seat", () => {
    for (const [w, q] of [
      [4.3, 6.275735],
      [4.8, 5.7],
    ]) {
      expect(entryLift({ ...DEFAULT_FIT, tongueWidth: w })).toBeCloseTo(q + 0.5, 6)
    }
  })

  it("leaves q − 5,5 at each end of the opening: 0,59 mm with 4,5, 0,20 with 4,8, none past 4,9", () => {
    expect(entryMargin(DEFAULT_FIT)).toBeCloseTo(0.58972, 5)
    expect(entryMargin({ ...DEFAULT_FIT, tongueWidth: 4.8 })).toBeCloseTo(0.2, 9)
    expect(entryMargin({ ...DEFAULT_FIT, tongueWidth: 4.9 })).toBeLessThan(0)
  })
})

describe("tongue template (w 4,5, T 5,2, folga 0,3)", () => {
  it("is one genus-0 solid w wide, 11 tall, from 1 mm inside the body to the foot's back at D + 3", () => {
    scoped((s) => {
      const t = s.own(tongueTemplate(wasm, DEFAULT_FIT, s))
      expect(t.status()).toBe("NoError")
      expect(t.genus()).toBe(0)
      const bb = t.boundingBox()
      expect([bb.min[0], bb.max[0]]).toEqual([expect.closeTo(-2.25, 9), expect.closeTo(2.25, 9)])
      expect([bb.min[1], bb.max[1]]).toEqual([expect.closeTo(-1, 9), expect.closeTo(8.5, 9)])
      expect([bb.min[2], bb.max[2]]).toEqual([expect.closeTo(-12.08972, 5), expect.closeTo(-1.08972, 5)])
      expect(tongueTop(DEFAULT_FIT)).toBeCloseTo(-1.08972, 5)
      expect(t.volume()).toBeCloseTo(4.5 * (9.5 * 5 + 3 * 6), 6)
    })
  })

  it("contact planes: the bar's bottom on the seat at z = −q, the foot's inner face at y = D = 5,5", () => {
    scoped((s) => {
      const t = s.own(tongueTemplate(wasm, DEFAULT_FIT, s))
      const q = 6.08972
      const above = s.own(t.slice(-q + 1e-4))
      const below = s.own(t.slice(-q - 1e-4))
      // Just above the seat: the whole bar, 9,5 deep; just below: only the 3 mm foot.
      expect(above.area()).toBeCloseTo(4.5 * 9.5, 6)
      expect(below.area()).toBeCloseTo(4.5 * 3, 6)
      const footFront = Math.min(...below.toPolygons().flat().map(([, y]) => y))
      expect(footFront).toBeCloseTo(footDepth(DEFAULT_FIT), 9)
      expect(footFront).toBeCloseTo(5.5, 9)
    })
  })
})
