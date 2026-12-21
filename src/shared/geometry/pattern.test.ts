import type { ManifoldToplevel, Vec2 } from "manifold-3d"
import { beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "./kernel"
import { MIN_CEILING_ANGLE, ceilingAngle, holeTemplate, insetConvex, keepOutDistance, patternLayout, patternPrism, patternSection, slotHole, type PatternFace, type PatternSpec } from "./pattern"
import { scoped } from "./scope"

const rect = (u0: number, v0: number, u1: number, v1: number): Vec2[] => [
  [u0, v0],
  [u1, v0],
  [u1, v1],
  [u0, v1],
]

const HEX: PatternSpec = { style: "hex", size: 6, strength: 2, border: 2, fill: "whole", rotation: 0 }

// The front wall of a 2 × 1 × 3 bin: straight run 83.5 − 2 × 3.75 = 76, floor 7 to the lip support at 21 − 1.65.
const FRONT: PatternFace = { outline: rect(-38, 7, 38, 19.35), keepOut: [], vertical: true }

const centre = (h: readonly Vec2[]): Vec2 => [h.reduce((a, p) => a + p[0], 0) / h.length, h.reduce((a, p) => a + p[1], 0) / h.length]

function minEdgeClearance(outline: readonly Vec2[], hole: readonly Vec2[]): number {
  let least = Infinity
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i]
    const b = outline[(i + 1) % outline.length]
    const len = Math.hypot(b[0] - a[0], b[1] - a[1])
    for (const p of hole) least = Math.min(least, ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / len)
  }
  return least
}

describe("pattern lattice", () => {
  it("hex 6 + web 2: neighbours 8 apart, rows 6.928 apart, so every web is 2", () => {
    const l = patternLayout(HEX, { outline: rect(-30, -30, 30, 30), keepOut: [], vertical: true }, 0.9)
    const cs = l.holes.map(centre)
    let nearest = Infinity
    const rows = new Set<string>()
    for (let i = 0; i < cs.length; i++) {
      rows.add(cs[i][1].toFixed(6))
      for (let j = i + 1; j < cs.length; j++) nearest = Math.min(nearest, Math.hypot(cs[i][0] - cs[j][0], cs[i][1] - cs[j][1]))
    }
    expect(nearest).toBeCloseTo(8, 9)
    const ys = [...rows].map(Number).sort((a, b) => a - b)
    expect(ys[1] - ys[0]).toBeCloseTo(6.928203, 5)
  })

  it("lays 9 whole holes on a 2 × 1 × 3 front wall: one row of 6.93 in a 8.35 band, 9 × 8 − 2 = 70 ≤ 72 wide", () => {
    const l = patternLayout(HEX, FRONT, 0.9)
    expect(l.count).toBe(9)
    expect(l.holes).toHaveLength(9)
    const cs = l.holes.map(centre).sort((a, b) => a[0] - b[0])
    expect(cs[4][0]).toBeCloseTo(0, 9)
    expect(cs[0][0]).toBeCloseTo(-32, 9)
    for (const h of l.holes) expect(minEdgeClearance(FRONT.outline, h)).toBeGreaterThanOrEqual(2 - 1e-9)
  })

  it("keeps every whole hole at least the border from each keep-out", () => {
    const keepOut = [
      { kind: "polygon" as const, points: rect(-10, 7, -4, 19.35) },
      { kind: "capsule" as const, a: [20, 13] as Vec2, b: [20, 13] as Vec2, r: 3 },
    ]
    const l = patternLayout(HEX, { ...FRONT, keepOut }, 0.9)
    expect(l.count).toBeGreaterThan(0)
    expect(l.count).toBeLessThan(9)
    for (const h of l.holes) for (const k of keepOut) expect(keepOutDistance(h, k)).toBeGreaterThanOrEqual(2 - 1e-9)
  })

  it("finds no hole when the band is lower than one hole", () => {
    expect(patternLayout({ ...HEX, size: 10 }, FRONT, 0.9).count).toBe(0)
  })

  it("slots stop at a keep-out and resume above it", () => {
    const spec: PatternSpec = { ...HEX, style: "slot", size: 4 }
    const face: PatternFace = { outline: rect(-4, 0, 4, 40), keepOut: [{ kind: "polygon", points: rect(-1, 15, 1, 20) }], vertical: true }
    const l = patternLayout(spec, face, 0.9)
    const spans = l.holes.map((h) => [Math.min(...h.map((p) => p[1])), Math.max(...h.map((p) => p[1]))]).sort((a, b) => a[0] - b[0])
    expect(spans).toHaveLength(2)
    // Keep-out v 15–20 grown by the border 2; the outline inset by 2.
    ;[[2, 13], [22, 38]].forEach(([a, b], i) => {
      expect(spans[i][0]).toBeCloseTo(a, 9)
      expect(spans[i][1]).toBeCloseTo(b, 9)
    })
  })

  it("rotates the lattice on a lying face and never on a standing one", () => {
    const face: PatternFace = { outline: rect(-20, -20, 20, 20), keepOut: [], vertical: false }
    const sq: PatternSpec = { ...HEX, style: "square", size: 5, rotation: 30 }
    const [a, b] = patternLayout(sq, face, 0.9).holes[0]
    expect((Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI).toBeCloseTo(30, 9)
    const standing = patternLayout({ ...sq, rotation: 30 }, { ...face, vertical: true }, 0.9).holes[0]
    expect(ceilingAngle(standing)).toBeCloseTo(45, 9)
  })

  it("refuses cropped holes on a standing face", () => {
    expect(() => patternLayout({ ...HEX, fill: "crop" }, FRONT, 0.9)).toThrow()
  })
})

describe("pattern printability", () => {
  it("standing holes have no ceiling below 30°: hex point up 30, diamond 45, slot point 45", () => {
    expect(ceilingAngle(holeTemplate("hex", 6, true))).toBeCloseTo(30, 9)
    expect(ceilingAngle(holeTemplate("hex", 6, true))).toBeGreaterThanOrEqual(MIN_CEILING_ANGLE - 1e-9)
    expect(ceilingAngle(holeTemplate("square", 6, true))).toBeCloseTo(45, 9)
    expect(ceilingAngle(slotHole(0, 0, 20, 4, true))).toBeCloseTo(45, 9)
    // A lying square has a flat ceiling: on a wall it would be a bridge.
    expect(ceilingAngle(holeTemplate("square", 6, false))).toBe(0)
  })

  it("insets a convex outline edge by edge", () => {
    const r = insetConvex(rect(0, 0, 10, 4), 1)
    expect(r.map(([u, v]) => [u, v].map((x) => Math.round(x * 1e9) / 1e9))).toEqual(
      expect.arrayContaining([
        [1, 1],
        [9, 1],
        [9, 3],
        [1, 3],
      ])
    )
    expect(insetConvex(rect(0, 0, 10, 4), 2.5)).toEqual([])
  })
})

describe("pattern section and prism", () => {
  let wasm: ManifoldToplevel
  beforeAll(async () => {
    wasm = await loadKernel()
  })

  it("crops at the free region and drops slivers narrower than the minimum feature", () => {
    const face: PatternFace = { outline: rect(-15, -15, 15, 15), keepOut: [], vertical: false }
    const spec: PatternSpec = { style: "square", size: 10, strength: 2, border: 1, fill: "crop", rotation: 0 }
    // Squares at 0 and ±12: the outer ones reach 17, cut at 14 they keep 14 − 7 = 7 of 10.
    const area = scoped((s) => patternSection(wasm, [patternLayout(spec, face, 0.9)], s).area())
    expect(area).toBeCloseTo(100 + 4 * 70 + 4 * 49, 6)
    // Free up to u = 8.4 − 1 = 7.4: the second square (from 7) keeps 0.4, narrower than 0.9, opened away.
    const thin = scoped((s) =>
      patternSection(
        wasm,
        [{ holes: [rect(-5, -5, 5, 5), rect(7, -5, 17, 5)], count: 2, crop: { outline: rect(-10, -10, 8.4, 10), keepOut: [], border: 1, minFeature: 0.9 } }],
        s
      ).area()
    )
    expect(thin).toBeCloseTo(100, 6)
  })

  it("crops each face by its own free region, so a hole over the gap never grows into the next face", () => {
    // Faces x ≤ −1 and x ≥ 1, border 1: A's hole from −10 to 10 keeps −10 to −2 (8 × 10), never 2 to 10 in B.
    const crop = (outline: Vec2[]) => ({ outline, keepOut: [], border: 1, minFeature: 0.9 })
    const a = { holes: [rect(-10, -5, 10, 5)], count: 1, crop: crop(rect(-20, -10, -1, 10)) }
    const b = { holes: [rect(5, -2, 9, 2)], count: 1, crop: crop(rect(1, -10, 20, 10)) }
    const area = scoped((s) => patternSection(wasm, [a, b], s).area())
    expect(area).toBeCloseTo(80 + 16, 6)
  })

  it("places the prism in the face frame", () => {
    scoped((s) => {
      const l = patternLayout(HEX, FRONT, 0.9)
      // Front wall: u = +x, v = +z, so the normal u × v = −y; through y ∈ [−41.75 − 0.5, −40.8 + 0.5].
      const prism = patternPrism(patternSection(wasm, [l], s), { origin: [0, -41.275, 0], u: [1, 0, 0], v: [0, 0, 1], n0: -0.975, n1: 0.975 }, s)!
      const b = prism.boundingBox()
      expect(b.min[1]).toBeCloseTo(-42.25, 6)
      expect(b.max[1]).toBeCloseTo(-40.3, 6)
      expect(b.min[0]).toBeCloseTo(-35, 6)
      expect(b.max[0]).toBeCloseTo(35, 6)
      expect(prism.genus()).toBe(-8)
      // 9 hexagons of 6 across flats: area (√3/2)·36 each, 1.95 deep.
      expect(prism.volume()).toBeCloseTo(9 * (Math.sqrt(3) / 2) * 36 * 1.95, 6)
    })
  })
})
