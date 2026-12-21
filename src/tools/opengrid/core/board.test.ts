import type { Manifold, ManifoldToplevel, Vec2 } from "manifold-3d"
import { beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { isClosedManifold, exportMesh } from "@/shared/geometry/mesh"
import { scoped } from "@/shared/geometry/scope"
import { xorVolume } from "@/shared/test/geometry"
import { faceIntersection } from "../test/reference"
import { boardCutter, boardStrips, buildBoard, buildRegion, buildRegionDirect, cutterParts, openingTemplate, previewRegions, slotTemplate, slotWallSamples, wholeBoard } from "./board"
import { largestComponentOffCells, maskDiagnosis, occupiedMask } from "./mask"
import { DEFAULT_BOARD, type BoardParams } from "./params"

let wasm: ManifoldToplevel

beforeAll(async () => {
  wasm = await loadKernel()
})

/** One plain cell unless overridden. */
const plain = (over: Partial<BoardParams> = {}): BoardParams => ({
  ...DEFAULT_BOARD,
  columns: 1,
  rows: 1,
  cornerChamfers: false,
  connectorSlots: false,
  screws: "nenhum",
  ...over,
})

interface Contour {
  pts: Vec2[]
  area: number
  min: Vec2
  max: Vec2
}

function contoursAt(m: Manifold, z: number): Contour[] {
  return scoped((s) =>
    s
      .own(m.slice(z))
      .toPolygons()
      .map((pts) => {
        let a = 0
        for (let i = 0; i < pts.length; i++) {
          const [x0, y0] = pts[i]
          const [x1, y1] = pts[(i + 1) % pts.length]
          a += x0 * y1 - x1 * y0
        }
        const xs = pts.map((p) => p[0])
        const ys = pts.map((p) => p[1])
        return { pts, area: a / 2, min: [Math.min(...xs), Math.min(...ys)], max: [Math.max(...xs), Math.max(...ys)] }
      })
  )
}

function filled(contours: readonly Contour[], x: number, y: number): boolean {
  let inside = false
  for (const { pts } of contours) {
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i]
      const [xj, yj] = pts[j]
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
    }
  }
  return inside
}

function withBoard<T>(p: BoardParams, fn: (m: Manifold) => T, quality: "preview" | "export" = "export"): T {
  return scoped((s) => fn(s.own(buildBoard(wasm, p, quality))))
}

/** The single cell's opening in a plain 1 × 1 board: width across flats, area, and the corner cut from (28 − max(x + y)) / √2. */
function opening(p: BoardParams, z: number) {
  return withBoard(p, (m) => {
    const holes = contoursAt(m, z).filter((c) => c.area < 0)
    expect(holes).toHaveLength(1)
    const [h] = holes
    const diamond = Math.max(...h.pts.map(([x, y]) => x + y))
    return { width: h.max[0] - h.min[0], depth: h.max[1] - h.min[1], area: -h.area, cut: (28 - diamond) / Math.SQRT2 }
  })
}

// Opening at height z: half-width a = 14 − inset (profile), corner faces |x| + |y| = D, corner leg e = 2a − D, area
// 4a² − 2e². Mid-thickness the measured diagonal face sits at |dx| + |dy| = 7.876955 from the grid crossing, so
// D = 20.12304 and the corner cut c = (28 − D)/√2 = 5.56985; toward each face it backs off 1.4 at 45°.
describe("Full board openings", () => {
  const cases = [
    // inset 1.3 (face bevel), c = 5.56985 − 1.2 = 4.36985: D = 21.82010, e = 3.57990, 645.16 − 25.6314
    { z: 0.2, width: 25.4, area: 619.5286, cut: 4.36985 },
    // land, inset 1.5; c = 5.56985 − 0.4 = 5.16985: D = 20.68873, e = 4.31127, 625 − 37.1741
    { z: 1.0, width: 25.0, area: 587.8259, cut: 5.16985 },
    // capture ramp halfway, inset 1.15; c = 5.56985: D = 20.12304, e = 5.57696, 660.49 − 62.2049
    { z: 1.9, width: 25.7, area: 598.2851, cut: 5.56985 },
    // groove, inset 0.8: e = 6.27696, 696.96 − 78.8003
    { z: 3.4, width: 26.4, area: 618.1597, cut: 5.56985 },
    { z: 4.9, width: 25.7, area: 598.2851, cut: 5.56985 },
    { z: 5.8, width: 25.0, area: 587.8259, cut: 5.16985 },
    { z: 6.6, width: 25.4, area: 619.5286, cut: 4.36985 },
  ]
  for (const c of cases) {
    it(`slice at z = ${c.z}`, () => {
      const o = opening(plain(), c.z)
      expect(o.width).toBeCloseTo(c.width, 4)
      expect(o.depth).toBeCloseTo(c.width, 4)
      expect(o.area).toBeCloseTo(c.area, 3)
      expect(o.cut).toBeCloseTo(c.cut, 4)
    })
  }

  it("is 6.8 thick, 28 per cell, one shell with one hole per cell", () => {
    withBoard(plain({ columns: 3, rows: 2 }), (m) => {
      const b = m.boundingBox()
      expect([...b.min]).toEqual([-42, -28, 0])
      expect(b.max[0]).toBeCloseTo(42, 5)
      expect(b.max[1]).toBeCloseTo(28, 5)
      expect(b.max[2]).toBeCloseTo(6.8, 5)
      expect(m.status()).toBe("NoError")
      expect(m.genus()).toBe(6)
      expect(m.decompose().map((x) => (x.delete(), 1))).toHaveLength(1)
    })
  })
})

describe("Lite board openings", () => {
  // The top 4 mm of the Full profile: board z + 2.8 is the Full height.
  const cases = [
    // Full z 3.0 and 3.8: the plain back, inset 0.8
    { z: 0.2, width: 26.4, area: 618.1597, cut: 5.56985 },
    { z: 1.0, width: 26.4, area: 618.1597, cut: 5.56985 },
    // Full z 4.9: ramp halfway
    { z: 2.1, width: 25.7, area: 598.2851, cut: 5.56985 },
    // Full z 5.8: front land
    { z: 3.0, width: 25.0, area: 587.8259, cut: 5.16985 },
    // Full z 6.6: front bevel
    { z: 3.8, width: 25.4, area: 619.5286, cut: 4.36985 },
  ]
  for (const c of cases) {
    it(`slice at z = ${c.z}`, () => {
      const o = opening(plain({ variant: "lite" }), c.z)
      expect(o.width).toBeCloseTo(c.width, 4)
      expect(o.area).toBeCloseTo(c.area, 3)
      expect(o.cut).toBeCloseTo(c.cut, 4)
    })
  }

  it("is 4 thick", () => {
    withBoard(plain({ variant: "lite" }), (m) => expect(m.boundingBox().max[2]).toBeCloseTo(4, 5))
  })
})

describe("outer corner chamfers", () => {
  it("cut a 4.2 × 4.2 triangle from each board corner", () => {
    // 28² − 4 · 4.2² / 2 = 784 − 35.28
    const outer = (p: BoardParams) => withBoard(p, (m) => contoursAt(m, 3.4).filter((c) => c.area > 0))
    const on = outer(plain({ cornerChamfers: true }))
    expect(on).toHaveLength(1)
    expect(on[0].area).toBeCloseTo(748.72, 4)
    for (const [x, y] of [
      [9.8, 14],
      [14, 9.8],
      [-14, -9.8],
      [-9.8, -14],
    ]) {
      expect(on[0].pts.some((q) => Math.hypot(q[0] - x, q[1] - y) < 1e-4)).toBe(true)
    }
    expect(outer(plain())[0].area).toBeCloseTo(784, 4)
  })
})

describe("edge connector slots", () => {
  const slotted = (over: Partial<BoardParams>) => plain({ columns: 2, rows: 1, connectorSlots: true, ...over })

  it("follow the measured outline at mid-thickness on Full", () => {
    withBoard(slotted({}), (m) => {
      const c = contoursAt(m, 3.4)
      for (const sy of [-1, 1]) {
        const at = (x: number, u: number) => filled(c, x, sy * (14 - u))
        // Depth 5.1 nominal R2.6 end + 45° Z-seam relief notch to 5.510762 at x = 0.
        expect(at(0, 5.45)).toBe(false)
        expect(at(0, 5.6)).toBe(true)
        // Off-axis past the 0.45 notch mouth, the R2.6 arc sits at depth 2.5 + √(2.6² − 0.8²) = 4.9739.
        expect(at(0.8, 4.9)).toBe(false)
        expect(at(0.8, 5.05)).toBe(true)
        // Straight flanks at ±2.6.
        expect(at(2.5, 2.0)).toBe(false)
        expect(at(2.7, 2.0)).toBe(true)
        expect(at(-2.5, 2.0)).toBe(false)
        expect(at(-2.7, 2.0)).toBe(true)
        // Waist: 5.1 − √(2.795085² − 0.3²) = 2.32106 at depth 0.3.
        expect(at(2.22, 0.3)).toBe(false)
        expect(at(2.42, 0.3)).toBe(true)
        // Mouth fillet: 2.567223 − √(0.25² − 0.2²) = 2.41722 at depth 0.05.
        expect(at(2.32, 0.05)).toBe(false)
        expect(at(2.52, 0.05)).toBe(true)
      }
    })
  })

  it("pass through the measured tangent points", () => {
    withBoard(slotted({}), (m) => {
      const outer = contoursAt(m, 3.4).filter((c) => c.area > 0)
      expect(outer).toHaveLength(1)
      // Original CAD, (s, u): flank end, waist ends, mouth on the edge.
      for (const [s, u] of [
        [2.6, 1.362932],
        [2.555223, 1.15612],
        [2.318432, 0.274557],
        [2.567223, 0],
      ]) {
        for (const [x, y] of [
          [s, -14 + u],
          [-s, -14 + u],
          [s, 14 - u],
        ]) {
          expect(outer[0].pts.some((q) => Math.hypot(q[0] - x, q[1] - y) < 1e-5)).toBe(true)
        }
      }
    })
  })

  it("span z 2.2–4.6 on Full and 0.6–3.0 on Lite, faces within ±0.05", () => {
    // Material just outside each face, the slot just inside: (2.2, 4.6) = 3.4 ± 1.2; Lite (0.6, 3.0) = 4 − 1 − 2.4, 4 − 1.
    const column = (p: BoardParams, zs: number[]) => withBoard(p, (m) => zs.map((z) => filled(contoursAt(m, z), 0, -11)))
    expect(column(slotted({}), [2.15, 2.25, 4.55, 4.65])).toEqual([true, false, false, true])
    expect(column(slotted({ variant: "lite" }), [0.55, 0.65, 2.95, 3.05])).toEqual([true, false, false, true])
  })

  it("sit at every internal grid line along each edge, none on a one-cell edge", () => {
    // 3 × 2: 2 lines on each long edge, 1 on each short edge.
    const area = (p: BoardParams) => withBoard(p, (m) => contoursAt(m, 3.4).reduce((a, c) => a + c.area, 0))
    const one = (area(plain({ columns: 2 })) - area(slotted({}))) / 2
    // The measured outline inside the board + 45° Z-seam relief notch, integrated: 23.33.
    expect(one).toBeCloseTo(23.33, 1)
    expect((area(plain({ columns: 3, rows: 2 })) - area(plain({ columns: 3, rows: 2, connectorSlots: true }))) / one).toBeCloseTo(6, 6)
    expect(area(plain({ connectorSlots: true }))).toBeCloseTo(area(plain()), 9)
    withBoard(plain({ columns: 4, rows: 2, connectorSlots: true }), (m) => {
      const c = contoursAt(m, 3.4)
      for (const x of [-28, 0, 28]) expect([filled(c, x, -25), filled(c, x, 25)]).toEqual([false, false])
      for (const y of [0]) expect([filled(c, -53, y), filled(c, 53, y)]).toEqual([false, false])
    })
  })
})

describe("screw holes", () => {
  /** Diameter across the hole around (x, y) at height z. */
  const holeAt = (p: BoardParams, z: number, x: number, y: number) =>
    withBoard(p, (m) => {
      const hole = contoursAt(m, z).find((c) => c.area < 0 && Math.abs((c.min[0] + c.max[0]) / 2 - x) < 1e-3 && Math.abs((c.min[1] + c.max[1]) / 2 - y) < 1e-3)
      expect(hole).toBeDefined()
      return hole!.max[0] - hole!.min[0]
    })

  it("Full: Ø4.1 shaft, 90° countersink, Ø7.2 head recessed 1 mm", () => {
    const p = plain({ columns: 3, rows: 3, screws: "cantos" })
    expect(holeAt(p, 2.0, 14, 14)).toBeCloseTo(4.1, 4)
    // Countersink from z = 6.8 − 1 − (3.6 − 2.05) = 4.25: Ø(4.1 + 2·(5.0 − 4.25)).
    expect(holeAt(p, 5.0, 14, 14)).toBeCloseTo(5.6, 4)
    expect(holeAt(p, 6.3, -14, 14)).toBeCloseTo(7.2, 4)
  })

  it("Lite: the same hole from the 4 mm front", () => {
    const p = plain({ variant: "lite", columns: 3, rows: 3, screws: "cantos" })
    expect(holeAt(p, 0.8, 14, -14)).toBeCloseTo(4.1, 4)
    // Countersink from 4 − 1 − 1.55 = 1.45.
    expect(holeAt(p, 2.2, 14, -14)).toBeCloseTo(5.6, 4)
    expect(holeAt(p, 3.5, -14, -14)).toBeCloseTo(7.2, 4)
  })

  it("Cantos is one cell in from each corner, Todos every internal intersection", () => {
    const genus = (p: BoardParams) => withBoard(p, (m) => m.genus(), "preview")
    expect(genus(plain({ columns: 4, rows: 4 }))).toBe(16)
    expect(genus(plain({ columns: 4, rows: 4, screws: "cantos" }))).toBe(20)
    expect(genus(plain({ columns: 4, rows: 4, screws: "todos" }))).toBe(25)
    // 2 × 2: the four corner sites are one point.
    expect(genus(plain({ columns: 2, rows: 2, screws: "cantos" }))).toBe(5)
    expect(genus(plain({ columns: 2, rows: 3, screws: "cantos" }))).toBe(8)
    withBoard(plain({ columns: 4, rows: 4, screws: "cantos" }), (m) => {
      const c = contoursAt(m, 2.0)
      expect([filled(c, 28, 28), filled(c, -28, 28), filled(c, 28, -28), filled(c, -28, -28)]).toEqual([false, false, false, false])
      expect([filled(c, 0, 0), filled(c, 0, 28), filled(c, 28, 0)]).toEqual([true, true, true])
    })
  })
})

describe("construction", () => {
  const heavy: BoardParams[] = [
    { ...DEFAULT_BOARD, columns: 3, rows: 4, screws: "todos" },
    { ...DEFAULT_BOARD, variant: "lite", columns: 4, rows: 3, screws: "todos" },
  ]

  for (const p of heavy) {
    for (const quality of ["preview", "export"] as const) {
      it(`cutter copies never overlap (${p.variant}, ${quality})`, () => {
        scoped((s) => {
          const cutter = s.own(boardCutter(wasm, p, quality))
          const pieces = cutter.decompose().map((x) => s.own(x))
          // 12 openings + 6 screws + 2·(cols − 1) + 2·(rows − 1) = 10 slots + 4 chamfers
          expect(pieces).toHaveLength(32)
          const union = s.own(wasm.Manifold.union(pieces))
          const sum = pieces.reduce((a, x) => a + x.volume(), 0)
          expect(Math.abs(union.volume() - sum)).toBeLessThan(1e-6 * sum)
        })
      })
    }

    it(`equals slab minus the kernel union of the placed templates (${p.variant})`, () => {
      scoped((s) => {
        const { templates, placements } = cutterParts(wasm, p, "preview", s)
        const copies = placements.map(({ template, at, turn }) => {
          const turned = s.own(templates[template].rotate([0, 0, 90 * turn]))
          return s.own(turned.translate([at[0], at[1], 0]))
        })
        const t = p.variant === "full" ? 6.8 : 4
        const slab = s.own(s.own(wasm.Manifold.cube([28 * p.columns, 28 * p.rows, t], true)).translate([0, 0, t / 2]))
        const reference = s.own(slab.subtract(s.own(wasm.Manifold.union(copies))))
        const built = s.own(buildBoard(wasm, p, "preview"))
        // The composed cutter is Float32, the kernel's copies are doubles.
        expect(xorVolume(reference, built)).toBeLessThan(1e-6 * built.volume())
        expect(built.genus()).toBe(reference.genus())
        expect(built.genus()).toBe(18)
      })
    })
  }

  // Flats 14 − inset (frame profile); corner faces 14√2 − c from the axis, c = 5.569848 mid-thickness and 1.4 less at the faces.
  const corner = (c: number) => 14 * Math.SQRT2 - c
  const openings: [BoardParams["variant"], Vec2[], Vec2[]][] = [
    [
      "full",
      [[12.9, -1], [12.9, 0], [12.5, 0.4], [12.5, 1.4], [13.2, 2.4], [13.2, 4.4], [12.5, 5.4], [12.5, 6.4], [12.9, 6.8], [12.9, 7.8]],
      [[corner(4.169848), -1], [corner(4.169848), 0], [corner(5.569848), 1.4], [corner(5.569848), 5.4], [corner(4.169848), 6.8], [corner(4.169848), 7.8]],
    ],
    [
      "lite",
      [[13.2, -1], [13.2, 1.6], [12.5, 2.6], [12.5, 3.6], [12.9, 4], [12.9, 5]],
      [[corner(5.569848), -1], [corner(5.569848), 2.6], [corner(4.169848), 4], [corner(4.169848), 5]],
    ],
  ]
  for (const [variant, flat, diagonal] of openings) {
    it(`the opening is the kernel intersection of its eight face extrusions (${variant})`, () => {
      scoped((s) => {
        const built = s.own(openingTemplate(wasm, variant))
        const reference = s.own(faceIntersection(wasm, [0, 90, 180, 270].flatMap((deg): [Vec2[], number][] => [[flat, deg], [diagonal, deg + 45]])))
        expect(built.status()).toBe("NoError")
        expect(built.genus()).toBe(0)
        // Float32 vertices against the kernel's doubles.
        expect(xorVolume(built, reference)).toBeLessThan(1e-7 * built.volume())
      })
    })
  }

  it("slot wall samples lie on the measured arcs and seam-relief notch, at most 360/segments degrees apart", () => {
    // [last depth, centre (half-width, depth), radius]; r = 0 is straight (flank at 2.6, or 45° seam-relief notch).
    const arcs: [number, Vec2, number][] = [
      [0.274557, [2.567223, 0.25], 0.25],
      [1.15612, [5.1, 0], 2.795085],
      [1.362932, [2.1, 1.362932], 0.5],
      [2.5, [2.6, 0], 0],
      [5.060762, [0, 2.5], 2.6],
      [5.510762, [0, 5.510762], 0],
    ]
    for (const segments of [24, 64]) {
      const samples = slotWallSamples(segments)
      expect(samples[0]).toEqual([2.567223, 0])
      expect(samples[samples.length - 1]).toEqual([0, 5.510762])
      let prev: Vec2 | undefined
      for (const [w, d] of samples) {
        const k = arcs.findIndex(([end]) => d <= end + 1e-9)
        const [, [cw, cd], r] = arcs[k]
        const start = k ? arcs[k - 1][0] : 0
        if (r === 0 && cw > 0) expect(w).toBeCloseTo(2.6, 9)
        else if (r === 0) expect(w + d).toBeCloseTo(5.510762, 5)
        else expect(Math.abs(Math.hypot(w - cw, d - cd) - r)).toBeLessThan(1e-5)
        if (prev && r > 0 && prev[1] >= start - 1e-9) {
          const step = Math.abs(Math.atan2(d - cd, w - cw) - Math.atan2(prev[1] - cd, prev[0] - cw))
          expect((Math.min(step, 2 * Math.PI - step) * 180) / Math.PI).toBeLessThanOrEqual(360 / segments + 1e-9)
        }
        prev = [w, d]
      }
    }
  })

  for (const variant of ["full", "lite"] as const) {
    it(`the slot is the kernel prism of its wall outline (${variant})`, () => {
      scoped((s) => {
        for (const segments of [24, 64]) {
          const built = s.own(slotTemplate(wasm, variant, segments))
          // The +x half from 1 outside the edge to the far end, closed on the axis; the kernel mirrors and joins it.
          const half = s.own(wasm.CrossSection.ofPolygons([[[0, -1], [2.567223, -1], ...slotWallSamples(segments)]]))
          const outline = s.own(half.add(s.own(half.mirror([1, 0]))))
          const z0 = variant === "full" ? 2.2 : 0.6
          const reference = s.own(s.own(outline.extrude(2.4)).translate([0, 0, z0]))
          expect(built.status()).toBe("NoError")
          expect(built.genus()).toBe(0)
          expect(xorVolume(built, reference)).toBeLessThan(1e-7 * built.volume())
        }
      })
    })
  }

  it("strips are cut at grid lines across the longer side", () => {
    const ys = (p: BoardParams, n: number) => boardStrips(p, n).map((r) => [r.y0, r.y1])
    expect(ys(plain({ columns: 20, rows: 20 }), 4)).toEqual([
      [-280, -140],
      [-140, 0],
      [0, 140],
      [140, 280],
    ])
    // 9 rows in 4: 2, 3, 2, 2 cells (rounded k · 9 / 4).
    expect(ys(plain({ columns: 9, rows: 9 }), 4)).toEqual([
      [-126, -70],
      [-70, 14],
      [14, 70],
      [70, 126],
    ])
    // Wider than deep: cut along X; 6 columns in 4 round to 0, 2, 3, 5, 6.
    expect(boardStrips(plain({ columns: 6, rows: 2 }), 4).map((r) => [r.x0, r.x1, r.y0, r.y1])).toEqual([
      [-84, -28, -28, 28],
      [-28, 0, -28, 28],
      [0, 56, -28, 28],
      [56, 84, -28, 28],
    ])
    // Fewer cells than jobs: one strip per cell.
    expect(boardStrips(plain({ columns: 2, rows: 1 }), 4)).toHaveLength(2)
  })

  it("previews small boards as one job, larger ones as one strip per worker", () => {
    expect(previewRegions(plain({ columns: 4, rows: 6 }), 4)).toHaveLength(1)
    expect(previewRegions(plain({ columns: 5, rows: 5 }), 4)).toHaveLength(4)
  })

  for (const p of [
    { ...DEFAULT_BOARD, columns: 6, rows: 5, screws: "todos" as const },
    { ...DEFAULT_BOARD, variant: "lite" as const, columns: 5, rows: 7, screws: "todos" as const },
  ]) {
    it(`strips together are the whole board, with no gap or overlap at the seams (${p.variant} ${p.columns} × ${p.rows})`, () => {
      scoped((s) => {
        const strips = boardStrips(p, 4).map((r) => s.own(buildRegion(wasm, p, r, "preview")))
        const board = s.own(buildBoard(wasm, p, "preview"))
        const union = s.own(wasm.Manifold.union(strips))
        const sum = strips.reduce((a, m) => a + m.volume(), 0)
        expect(Math.abs(sum - board.volume())).toBeLessThan(1e-6 * board.volume())
        expect(xorVolume(union, board)).toBeLessThan(1e-6 * board.volume())
        // Seam screws and slots cut on both sides close up into the same holes.
        expect(union.genus()).toBe(board.genus())
        expect(union.decompose().map((x) => (x.delete(), 1))).toHaveLength(1)
      })
    })
  }

  it("exports a closed single-shell mesh", () => {
    withBoard({ ...DEFAULT_BOARD, columns: 3, rows: 3, screws: "todos" }, (m) => {
      const { mesh, warning } = exportMesh(m, wasm, "operations")
      expect(warning).toBeUndefined()
      expect(isClosedManifold(mesh)).toBe(true)
      expect(m.decompose().map((x) => (x.delete(), 1))).toHaveLength(1)
      // 9 openings + 4 screws.
      expect(m.genus()).toBe(13)
    })
  })

  const stitchedCases: readonly [string, BoardParams, "preview" | "export", readonly { at: Vec2; turn: 0 | 1 | 2 | 3 }[] | undefined][] = [
    ["9×9 Full todos (preview)", { ...DEFAULT_BOARD, columns: 9, rows: 9, screws: "todos" }, "preview", undefined],
    ["9×9 Full todos (export)", { ...DEFAULT_BOARD, columns: 9, rows: 9, screws: "todos" }, "export", undefined],
    [
      "9×9 L-cutout todos (preview)",
      {
        ...DEFAULT_BOARD,
        columns: 9,
        rows: 9,
        screws: "todos",
        offCells: [[6, 6], [7, 6], [8, 6], [6, 7], [7, 7], [8, 7], [6, 8], [7, 8], [8, 8]],
      },
      "preview",
      undefined,
    ],
    [
      "7×7 split sub-board with 1 chamfer override (export)",
      { ...DEFAULT_BOARD, columns: 7, rows: 7, cornerChamfers: false, screws: "todos" },
      "export",
      [{ at: [-98, -98], turn: 2 }],
    ],
    ["6×6 Lite cantos (preview)", { ...DEFAULT_BOARD, variant: "lite", columns: 6, rows: 6, screws: "cantos" }, "preview", undefined],
  ]
  for (const [label, p, quality, chamfers] of stitchedCases) {
    it(`stitched canonical cells match direct slab subtraction: ${label}`, () => {
      scoped((s) => {
        const region = wholeBoard(p)
        const stitched = s.own(buildRegion(wasm, p, region, quality, chamfers))
        const direct = s.own(buildRegionDirect(wasm, p, region, quality, chamfers))
        expect(stitched.status()).toBe("NoError")
        expect(stitched.genus()).toBe(direct.genus())
        expect(xorVolume(stitched, direct)).toBeLessThan(1e-6 * direct.volume())
        const { mesh, warning } = exportMesh(stitched, wasm, "operations", quality === "export")
        expect(warning).toBeUndefined()
        expect(isClosedManifold(mesh)).toBe(true)
      })
    })
  }

  it("stitched equivalence check fails if a board feature differs", () => {
    scoped((s) => {
      const a: BoardParams = { ...DEFAULT_BOARD, columns: 5, rows: 5, screws: "todos" }
      const b: BoardParams = { ...a, cornerChamfers: false }
      const mA = s.own(buildRegion(wasm, a, wholeBoard(a), "preview"))
      const mB = s.own(buildRegionDirect(wasm, b, wholeBoard(b), "preview"))
      expect(xorVolume(mA, mB)).toBeGreaterThan(100)
    })
  })
})

describe("excluded cells (offCells)", () => {
  it("builds valid single-shell L, U and ring boards with exact genus", () => {
    const lShape = plain({ columns: 3, rows: 2, offCells: [[2, 1]] })
    withBoard(lShape, (m) => {
      expect(m.status()).toBe("NoError")
      expect(m.genus()).toBe(5)
      expect(m.decompose().map((x) => (x.delete(), 1))).toHaveLength(1)
    })

    const uShape = plain({
      columns: 4,
      rows: 3,
      offCells: [
        [1, 2],
        [2, 2],
      ],
    })
    withBoard(uShape, (m) => {
      expect(m.status()).toBe("NoError")
      expect(m.genus()).toBe(10)
      expect(m.decompose().map((x) => (x.delete(), 1))).toHaveLength(1)
    })

    // 3 × 3 ring: 8 cell openings + 1 missing centre cell = genus 9.
    const ring = plain({ columns: 3, rows: 3, offCells: [[1, 1]] })
    withBoard(ring, (m) => {
      expect(m.status()).toBe("NoError")
      expect(m.genus()).toBe(9)
      expect(m.decompose().map((x) => (x.delete(), 1))).toHaveLength(1)
    })
  })

  it("chamfers every convex outer corner and keeps concave inner corners sharp", () => {
    // 3 × 2 L-shape (5 cells): 5 convex corners cut by 4.2 × 4.2 triangles → 5·28² − 5·4.2²/2 = 3875.9.
    const lShape = plain({ columns: 3, rows: 2, cornerChamfers: true, offCells: [[2, 1]] })
    withBoard(lShape, (m) => {
      const outer = contoursAt(m, 3.4).filter((c) => c.area > 0)
      expect(outer).toHaveLength(1)
      expect(outer[0].area).toBeCloseTo(3875.9, 3)
      // Concave inner corner at (14, 0) stays unchamfered.
      expect(outer[0].pts.some((q) => Math.hypot(q[0] - 14, q[1] - 0) < 1e-4)).toBe(true)
      // Top-right corner of cell (1, 1) at (14, 28) is chamfered to (9.8, 28) and (14, 23.8).
      expect(outer[0].pts.some((q) => Math.hypot(q[0] - 9.8, q[1] - 28) < 1e-4)).toBe(true)
      expect(outer[0].pts.some((q) => Math.hypot(q[0] - 14, q[1] - 23.8) < 1e-4)).toBe(true)
    })
  })

  it("places connector slots only along exposed two-cell edges, never at one-cell ends or concave corners", () => {
    const base = plain({ columns: 3, rows: 2, offCells: [[2, 1]] })
    const slotted = { ...base, connectorSlots: true }
    const area = (p: BoardParams) => withBoard(p, (m) => contoursAt(m, 3.4).reduce((a, c) => a + c.area, 0))
    const one = (area(plain({ columns: 2 })) - area(plain({ columns: 2, connectorSlots: true }))) / 2
    // Bottom (2) + left (1) + top of left wing (1) = 4 slots; right 1-cell end and inner concave edges get 0.
    expect((area(base) - area(slotted)) / one).toBeCloseTo(4, 5)
    withBoard(slotted, (m) => {
      const c = contoursAt(m, 3.4)
      // 4 slot mouths open 3 mm inside the edge.
      expect([filled(c, -14, -25), filled(c, 14, -25), filled(c, -39, 0), filled(c, -14, 25)]).toEqual([false, false, false, false])
      // Concave corner sides (grid lines below and left of (14, 0)) and 1-cell right wall stay solid.
      expect([filled(c, 14, -3), filled(c, 11, 0), filled(c, 41.5, -14)]).toEqual([true, true, true])
    })
  })

  it("places screw holes only on crossings surrounded by four active cells", () => {
    const lShape = (screws: BoardParams["screws"]) =>
      plain({
        columns: 4,
        rows: 4,
        screws,
        offCells: [
          [2, 2],
          [3, 2],
          [2, 3],
          [3, 3],
        ],
      })
    // 12 cells + 5 internal crossings (todos) = 17; cantos picks the 3 extremal crossings → 15.
    expect(withBoard(lShape("todos"), (m) => m.genus(), "preview")).toBe(17)
    expect(withBoard(lShape("cantos"), (m) => m.genus(), "preview")).toBe(15)
    withBoard(lShape("cantos"), (m) => {
      const c = contoursAt(m, 2.0)
      expect([filled(c, -28, -28), filled(c, 28, -28), filled(c, -28, 28)]).toEqual([false, false, false])
      expect([filled(c, 0, -28), filled(c, -28, 0)]).toEqual([true, true])
    })
  })

  it("keeps cutter copies disjoint and strips equal to the whole board on irregular shapes", () => {
    const p: BoardParams = {
      ...DEFAULT_BOARD,
      columns: 6,
      rows: 5,
      screws: "todos",
      offCells: [
        [4, 3],
        [5, 3],
        [4, 4],
        [5, 4],
      ],
    }
    scoped((s) => {
      const cutter = s.own(boardCutter(wasm, p, "preview"))
      const pieces = cutter.decompose().map((x) => s.own(x))
      const union = s.own(wasm.Manifold.union(pieces))
      const sum = pieces.reduce((a, x) => a + x.volume(), 0)
      expect(Math.abs(union.volume() - sum)).toBeLessThan(1e-6 * sum)
    })
    scoped((s) => {
      const regions = previewRegions(p, 4)
      const strips = regions.map((r) => s.own(buildRegion(wasm, p, r, "preview")))
      const board = s.own(buildBoard(wasm, p, "preview"))
      const union = s.own(wasm.Manifold.union(strips))
      expect(xorVolume(union, board)).toBeLessThan(1e-6 * board.volume())
      expect(union.genus()).toBe(board.genus())
      // 26 cells + 16 crossings surrounded by 4 active cells = 42.
      expect(board.genus()).toBe(42)
    })
  })

  it("drops empty preview strips when an outer band of cells is turned off", () => {
    const offCells: [number, number][] = [0, 1, 2, 3, 4].map((j) => [5, j])
    const p: BoardParams = { ...DEFAULT_BOARD, columns: 6, rows: 5, screws: "todos", offCells }
    const regions = previewRegions(p, 4)
    expect(regions).toHaveLength(3)
    scoped((s) => {
      const strips = regions.map((r) => s.own(buildRegion(wasm, p, r, "preview")))
      const board = s.own(buildBoard(wasm, p, "preview"))
      const union = s.own(wasm.Manifold.union(strips))
      expect(xorVolume(union, board)).toBeLessThan(1e-6 * board.volume())
      expect(union.genus()).toBe(board.genus())
    })
  })

  it("builds a disconnected board cleanly as separate shells for live preview diagnosis", () => {
    const split: BoardParams = {
      ...DEFAULT_BOARD,
      columns: 4,
      rows: 1,
      offCells: [[1, 0]],
    }
    withBoard(
      split,
      (m) => {
        expect(m.status()).toBe("NoError")
        expect(m.decompose().map((x) => (x.delete(), 1))).toHaveLength(2)
        const { mesh } = exportMesh(m, wasm, "operations", false)
        expect(isClosedManifold(mesh)).toBe(true)
      },
      "preview"
    )
    const mask = occupiedMask(4, 1, [[1, 0]])
    expect(maskDiagnosis(mask, 4, 1)).toEqual({
      active: 3,
      componentCount: 2,
      detached: [0],
      pinches: [],
    })
    expect(largestComponentOffCells(mask, 4, 1)).toEqual([
      [0, 0],
      [1, 0],
    ])
    // 3 × 3 with (0, 0) and (1, 1) off: 1 component, pinch vertex at grid crossing (1, 1).
    const pinchMask = occupiedMask(3, 3, [
      [0, 0],
      [1, 1],
    ])
    expect(maskDiagnosis(pinchMask, 3, 3)).toEqual({
      active: 7,
      componentCount: 1,
      detached: [],
      pinches: [[1, 1]],
    })
  })

  it(
    "every size and option gives one valid shell with one hole per cell and screw",
    { tags: ["deep"] },
    () => {
      for (const variant of ["full", "lite"] as const) {
        for (const screws of ["cantos", "todos", "nenhum"] as const) {
          for (const flags of [0, 1, 2, 3]) {
            for (const [columns, rows] of [
              [1, 1],
              [1, 5],
              [2, 2],
              [2, 7],
              [5, 3],
              [9, 9],
            ]) {
              if (screws !== "nenhum" && (columns < 2 || rows < 2)) continue
              const p: BoardParams = { kind: "board", variant, columns, rows, screws, cornerChamfers: !!(flags & 1), connectorSlots: !!(flags & 2) }
              const holes = screws === "nenhum" ? 0 : screws === "todos" ? (columns - 1) * (rows - 1) : new Set([1 - columns / 2, columns / 2 - 1]).size * new Set([1 - rows / 2, rows / 2 - 1]).size
              for (const quality of ["preview", "export"] as const) {
                withBoard(
                  p,
                  (m) => {
                    expect(m.status()).toBe("NoError")
                    expect(m.genus()).toBe(columns * rows + holes)
                    expect(m.decompose().map((x) => (x.delete(), 1))).toHaveLength(1)
                  },
                  quality
                )
              }
            }
          }
        }
      }
    }
  )
})
