// Spec: pitch 42; outer corner R4; receiver 36.3 straight to 0.35, 0.7 @45° to 37.7, 1.8 vertical, 2.15 @45° to 42
// at the top (5). Weighted floor 6.4. Concave corners are sharp.
import type { CrossSection, Manifold, ManifoldToplevel, Vec3 } from "manifold-3d"
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"
import { messageText } from "@/i18n/testing"

import { loadKernel } from "@/shared/geometry/kernel"
import { exportMesh, isClosedManifold } from "@/shared/geometry/mesh"
import { roundedRectPoints, type Resolution } from "@/shared/geometry/shapes"
import { EXPORT_RESOLUTION, PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { toThreeMf } from "@/shared/geometry/threemf"
import { xorVolume } from "@/shared/test/geometry"
import { duplicateVertices, placedBounds, readThreeMf } from "@/shared/test/threemf"
import { baseplateErrors, buildBaseplateParts } from "./assembly"
import {
  DEFAULT_BASEPLATE_BUILD,
  baseplateMountHoles,
  baseplateParamErrors as baseplateParamErrorsMessages,
  baseplateSplit,
  buildBaseplate,
  cellCentre,
  plateGrid,
  plateOutlinePrism,
  seatedFootZOnBaseplate,
  type BaseplateBuild,
} from "./baseplate"
import { DEFAULT_BIN, buildBin } from "./bin"
import { jointContext, jointCutBox, jointCutter, jointInsert, planJoints, screwLayout, seamCutters } from "./joints"
import { outlineLoops, outlineModel, pointInOutline, rectInOutline } from "./outline"

const baseplateParamErrors = (...args: Parameters<typeof baseplateParamErrorsMessages>) => baseplateParamErrorsMessages(...args).map((m) => messageText(m))

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})
const owned: (Manifold | CrossSection)[] = []
afterEach(() => {
  for (const m of owned.splice(0)) m.delete()
})
const own = <T extends Manifold | CrossSection>(m: T): T => (owned.push(m), m)
const plate = (patch: Partial<BaseplateBuild>): BaseplateBuild => ({ ...DEFAULT_BASEPLATE_BUILD, ...patch })
const whole = (p: BaseplateBuild, res = EXPORT_RESOLUTION) => own(buildBaseplate(wasm, p, res))
const interVol = (a: Manifold, b: Manifold) => own(a.intersect(b)).volume()
const unsplit = new Map<string, Manifold>()
afterAll(() => {
  for (const m of unsplit.values()) m.delete()
  unsplit.clear()
})
function unsplitOf(p: BaseplateBuild, res: Resolution): Manifold {
  const q = { ...p, splitMode: "off" as const }
  const key = `${JSON.stringify(q)}@${res.arcStepDeg}`
  let m = unsplit.get(key)
  if (!m) {
    m = buildBaseplate(wasm, q, res)
    unsplit.set(key, m)
  }
  return m
}

function material(slice: CrossSection, x: number, y: number): boolean {
  const sq = own(wasm.CrossSection.square([0.02, 0.02], true))
  const at = own(sq.translate([x, y]))
  return own(slice.intersect(at)).area() > 1e-6
}

const L = plate({ cellsX: 3, cellsY: 2, offCells: [[2, 1]] })
const RING = plate({ cellsX: 3, cellsY: 3, offCells: [[1, 1]] })

describe("outline (plan)", () => {
  it("a full grid gives exactly the rounded envelope (same arc points)", () => {
    const p = plate({ cellsX: 4, cellsY: 3, fitWidth: 190, alignX: "start" })
    for (const res of [PREVIEW_RESOLUTION, EXPORT_RESOLUTION]) {
      const [loop, ...rest] = outlineLoops(plateGrid(p), null, res)
      expect(rest).toEqual([])
      const ref = roundedRectPoints(190, 126, 4, res)
      const key = ([x, y]: readonly number[]) => `${x},${y}`
      expect(new Set(loop.map(key))).toEqual(new Set(ref.map(key)))
    }
  })

  it("L: R4 on the five convex corners, the concave corner sharp", () => {
    const g = plateGrid(L)
    const o = outlineModel(g)
    expect(o.corners.map((c) => [c.x, c.y]).sort()).toEqual(
      [
        [-63, -42],
        [63, -42],
        [63, 0],
        [21, 42],
        [-63, 42],
      ].sort()
    )
    for (const [x, y] of [
      [20.99, -0.01],
      [21.01, -0.01],
      [20.99, 0.01],
    ])
      expect(pointInOutline(o, x, y)).toBe(true)
    expect(pointInOutline(o, 21.01, 0.01)).toBe(false)
    expect(pointInOutline(o, 63 - 0.3, -0.3)).toBe(false)
    expect(pointInOutline(o, 63 - 1.5, -1.5)).toBe(true)
    // positive area 126 · 84 − 42² − 5 · (4² − π4²/4) for a fine arc
    const loops = outlineLoops(g, null, EXPORT_RESOLUTION)
    expect(loops).toHaveLength(1)
    const cs = own(new wasm.CrossSection(loops, "Positive"))
    expect(cs.area()).toBeCloseTo(126 * 84 - 42 * 42 - 5 * (16 - 4 * Math.PI), 0)
  })

  it("ring: the hole is a sharp 42 × 42 square (four concave corners)", () => {
    const loops = outlineLoops(plateGrid(RING), null, EXPORT_RESOLUTION)
    expect(loops).toHaveLength(2)
    const cs = own(new wasm.CrossSection(loops, "Positive"))
    expect(cs.area()).toBeCloseTo(126 * 126 - 42 * 42 - 4 * (16 - 4 * Math.PI), 0)
    const o = outlineModel(plateGrid(RING))
    expect(o.corners).toHaveLength(4)
    expect(pointInOutline(o, 0, 0)).toBe(false)
    expect(pointInOutline(o, 20.99, 20.99)).toBe(false)
    expect(pointInOutline(o, 21.01, 21.01)).toBe(true)
  })

  it("cells touching only at a corner: no link (refused when that splits the plate); both corners rounded", () => {
    const p = plate({ cellsX: 3, cellsY: 3, offCells: [[1, 0], [0, 1]] })
    expect(baseplateParamErrors(p)).toEqual(["As células ligadas precisam formar uma peça só, vizinhas pelos lados (célula só encostando no canto não liga)."])
    const s = plate({ cellsX: 4, cellsY: 3, offCells: [[1, 1], [2, 0]] })
    expect(baseplateParamErrors(s)).toEqual([])
    const o = outlineModel(plateGrid(s))
    // x = −84 + 2·42 = 0, y = −63 + 42 = −21
    expect(o.corners.filter((c) => Math.abs(c.x) < 1e-9 && Math.abs(c.y + 21) < 1e-9)).toHaveLength(2)
    const m = whole(s, PREVIEW_RESOLUTION)
    expect(m.status()).toBe("NoError")
    expect(isClosedManifold(exportMesh(m, wasm, "operations").mesh)).toBe(true)
  })

  it("rectInOutline: off cells and rounded corners are outside", () => {
    const o = outlineModel(plateGrid(L))
    expect(rectInOutline(o, -10, 10, -10, 10, 1e-6)).toBe(true)
    expect(rectInOutline(o, 15, 22, 1, 5, 1e-6)).toBe(false)
    expect(rectInOutline(o, 15, 21, 1, 5, 1e-6)).toBe(true)
    expect(rectInOutline(o, 60, 63, -3, -0.5, 1e-6)).toBe(false)
    expect(rectInOutline(o, 55, 59, -3, -0.5, 1e-6)).toBe(true)
  })

  it("validation: at least one cell, cells inside the grid", () => {
    expect(baseplateParamErrors(plate({ cellsX: 2, cellsY: 1, offCells: [[0, 0], [1, 0]] }))).toEqual(["Ligue pelo menos uma célula da base."])
    expect(baseplateParamErrors(plate({ cellsX: 2, cellsY: 1, offCells: [[2, 0]] }))[0]).toMatch(/fora da grade 2 × 1: \(3, 1\)/)
    expect(baseplateParamErrors(plate({ cellsX: 2, cellsY: 1, offCells: [[0.5, 0]] }))[0]).toMatch(/fora da grade/)
    expect(messageText(baseplateParamErrorsMessages(plate({ cellsX: 2, cellsY: 1, offCells: [[2, 0]] }))[0], "en")).toBe("Turned-off cells outside the 2 × 1 grid: (3, 1).")
  })
})

describe("plate solid", () => {
  for (const [name, p] of [
    ["L Frame", L],
    ["ring Frame", RING],
    ["L Weighted with magnets, padded", { ...L, style: "weighted" as const, magnetHoles: true, fitWidth: 140, fitDepth: 100, alignX: "end" as const }],
    ["ring Weighted, padded", { ...RING, style: "weighted" as const, screwHoles: true, fitWidth: 140, fitDepth: 140 }],
  ] as [string, BaseplateBuild][]) {
    it(`${name}: valid, closed, nothing in the off cells`, () => {
      const m = whole(p)
      expect(m.status()).toBe("NoError")
      const out = exportMesh(m, wasm, "operations")
      expect(isClosedManifold(out.mesh)).toBe(true)
      for (const [ix, iy] of p.offCells) {
        const g = plateGrid(p)
        const box = own(wasm.Manifold.cube([g.xs[ix + 1] - g.xs[ix], g.ys[iy + 1] - g.ys[iy], 100]))
        const cell = own(box.translate([g.xs[ix], g.ys[iy], -50]))
        expect(interVol(m, cell)).toBeLessThan(1e-6)
      }
    })

    it(`${name}: the receiver is unchanged in every occupied cell`, () => {
      const m = whole(p)
      const floor = p.style === "weighted" ? 6.4 : 0
      const centres = plateGrid(p).on.flatMap((v, i) => (v ? [cellCentre(p, i)] : []))
      // spec segments, 1e-3 off the breaks
      for (const [z, w] of [
        [0.2, 36.3],
        [0.7, 37.0],
        [2.0, 37.7],
        [3.9, 39.8],
        [4.999, 42 - 0.002],
      ] as const) {
        const slice = own(m.slice(floor + z))
        for (const [cx, cy] of centres) {
          for (const [dx, dy] of [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ]) {
            expect(material(slice, cx + dx * (w / 2 - 0.02), cy + dy * (w / 2 - 0.02))).toBe(false)
            if (w < 41) expect(material(slice, cx + dx * (w / 2 + 0.02), cy + dy * (w / 2 + 0.02))).toBe(true)
          }
          expect(material(slice, cx, cy)).toBe(false)
        }
      }
    })
  }

  it("L Frame: notch edges straight on the grid line; convex corner R4, concave sharp (on the solid)", () => {
    const m = whole(L)
    const slice = own(m.slice(0.1))
    // Wall material at the bottom is within 2.85 of the cell outline.
    expect(material(slice, 21 - 0.05, 20)).toBe(true)
    expect(material(slice, 21 + 0.05, 20)).toBe(false)
    expect(material(slice, 40, 0.05)).toBeFalsy()
    expect(material(slice, 40, -0.05)).toBe(true)
    expect(material(slice, 21 - 0.05, -0.05)).toBe(true)
    expect(material(slice, 21 + 0.05, -0.05)).toBe(true)
    expect(material(slice, 21 - 0.05, 0.05)).toBe(true)
    // R4 cuts 0.3 along the diagonal, keeps 1.5 in
    expect(material(slice, 63 - 0.3, -0.3)).toBe(false)
    expect(material(slice, 63 - 1.5, -1.5)).toBe(true)
    // 4 − 4/√2 = 1.172
    const d = 4 - 4 / Math.SQRT2
    expect(material(slice, 63 - d - 0.03, -d - 0.03)).toBe(true)
    expect(material(slice, 63 - d + 0.03, -d + 0.03)).toBe(false)
  })

  it("padding belongs to the edge cell next to it: a notch at the grid corner takes its padding with it", () => {
    const p = plate({ cellsX: 3, cellsY: 2, fitWidth: 146, fitDepth: 104, offCells: [[0, 0]] })
    const m = whole(p)
    const slice = own(m.slice(1))
    // Envelope 146 × 104: padding 10 on all sides; the off cell (0, 0) with its padding spans x −73 … −21, y −52 … 0.
    expect(material(slice, -72, -51)).toBe(false)
    expect(material(slice, -72, -20)).toBe(false)
    expect(material(slice, -40, -51)).toBe(false)
    expect(material(slice, -72, 20)).toBe(true)
    expect(material(slice, 0, -51)).toBe(true)
    expect(material(slice, -21 + 0.05, -30)).toBe(true)
    expect(material(slice, -21 - 0.05, -30)).toBe(false)
    expect(material(slice, -50, 0.05)).toBe(true)
    expect(material(slice, -50, -0.05)).toBe(false)
  })
})

describe("bins seated on an irregular plate", () => {
  const binAt = (cellsX: number, cellsY: number, x: number, y: number, z: number) => {
    const b = own(buildBin(wasm, { ...DEFAULT_BIN, cellsX, cellsY, heightUnits: 2 }, PREVIEW_RESOLUTION))
    return own(b.translate([x, y, z] as Vec3))
  }
  for (const [name, p] of [
    ["L Frame", L],
    ["L Weighted", { ...L, style: "weighted" as const, magnetHoles: true }],
  ] as [string, BaseplateBuild][]) {
    it(`${name}: a 1×1 bin by the notch and a 2×1 bin over two cells sit with intersection ≈ 0; 0.05 lower collides`, () => {
      const m = whole(p, PREVIEW_RESOLUTION)
      const [x, y] = cellCentre(p, 1 * 3 + 1)
      const z1 = seatedFootZOnBaseplate(p)
      expect(interVol(m, binAt(1, 1, x, y, z1))).toBeLessThan(1e-4)
      expect(interVol(m, binAt(1, 1, x, y, z1 - 0.05))).toBeGreaterThan(1e-3)
      const z2 = seatedFootZOnBaseplate(p, { cellsX: 2, cellsY: 1 })
      expect(interVol(m, binAt(2, 1, x - 21, y, z2))).toBeLessThan(1e-4)
      expect(interVol(m, binAt(2, 1, x - 21, y, z2 - 0.05))).toBeGreaterThan(1e-3)
    })
  }
})

describe("split of an irregular plate", () => {
  const U = plate({ cellsX: 4, cellsY: 3, offCells: [[1, 1], [2, 1], [1, 2], [2, 2]], splitMode: "manual", cutsX: [2], cutsY: [1] })

  it("pieces are the groups of occupied cells of each cut rectangle; an empty rectangle has none", () => {
    const plan = baseplateSplit(U)
    expect(plan.pieces.map((p) => [p.col, p.row, p.cells])).toEqual([
      [0, 0, [0, 1]],
      [1, 0, [2, 3]],
      [0, 1, [4, 8]],
      [1, 1, [7, 11]],
    ])
    const hole = plate({ ...U, offCells: [[0, 1], [0, 2], [1, 1], [1, 2]] })
    expect(baseplateSplit(hole).pieces.map((p) => [p.col, p.row])).toEqual([
      [0, 0],
      [1, 0],
      [1, 1],
    ])
    const arms = plate({ ...U, cutsX: [] })
    expect(baseplateSplit(arms).pieces.map((p) => [p.col, p.row, p.cells])).toEqual([
      [0, 0, [0, 1, 2, 3]],
      [0, 1, [4, 8]],
      [0, 1, [7, 11]],
    ])
  })

  const IRR = plate({ cellsX: 5, cellsY: 4, offCells: [[4, 0], [3, 3]], style: "weighted", magnetHoles: true, splitMode: "manual", cutsX: [2], cutsY: [2] })

  // The irregular padded Weighted case reassembles at export resolution, the other Weighted rows at preview (same
  // pieces, cutters and seams, coarser arcs).
  for (const [name, p, res] of [
    ["U Frame, clips", { ...U, joinMethod: "clip" as const }, EXPORT_RESOLUTION],
    ["U Frame, padded, butterflies in the padding", { ...U, fitWidth: 190, fitDepth: 150, joinMethod: "butterfly" as const }, EXPORT_RESOLUTION],
    ["L pieces, Weighted, magnets, butterflies", IRR, PREVIEW_RESOLUTION],
    ["L pieces, Weighted, padded, butterflies", { ...IRR, fitWidth: 230, fitDepth: 190, alignX: "end" as const }, EXPORT_RESOLUTION],
    ["L pieces, Weighted, screws", { ...IRR, joinMethod: "screws" as const, weightPocketDepth: 5.1 }, PREVIEW_RESOLUTION],
    ["U Weighted, two arms in one rectangle, pins", { ...U, style: "weighted" as const, cutsX: [], joinMethod: "pins" as const }, PREVIEW_RESOLUTION],
  ] as [string, BaseplateBuild, Resolution][]) {
    it(`${name}: the pieces put together are the unsplit plate minus the connector pockets (@${res.arcStepDeg}°)`, () => {
      expect(baseplateErrors(p)).toEqual([])
      const pieces = buildBaseplateParts(wasm, p, res).filter((x) => x.role === "piece" || (own(x.solid), false))
      for (const x of pieces) own(x.solid)
      const jp = planJoints(p)
      const unsplitPlate = unsplitOf(p, res)
      const cutters = [...jp.joints.map((j) => own(jointCutter(wasm, jp.ctx, j, res))), ...seamCutters(wasm, jp.ctx).map(own)]
      const expected = cutters.length ? own(unsplitPlate.subtract(own(wasm.Manifold.union(cutters)))) : unsplitPlate
      const together = own(wasm.Manifold.union(pieces.map((x) => x.solid)))
      expect(Math.abs(together.volume() - expected.volume())).toBeLessThan(1e-3)
      expect(xorVolume(together, expected)).toBeLessThan(1e-3)
      const sum = pieces.reduce((s, x) => s + x.solid.volume(), 0)
      expect(Math.abs(sum - together.volume())).toBeLessThan(1e-3)
      for (const x of pieces) expect(isClosedManifold(exportMesh(x.solid, wasm, "operations").mesh)).toBe(true)
    })

    it(`${name}: connectors only on seams with cells on both sides, walls ≥ 0.9, no overlap`, () => {
      const jp = planJoints(p)
      expect(jp.errors).toEqual([])
      expect(jp.joints.length).toBeGreaterThan(0)
      const o = outlineModel(plateGrid(p))
      const ctx = jointContext(p)
      for (const s of ctx.seams) {
        for (let t = s.from + 1; t < s.to - 1; t += 2) {
          const [x, y] = s.axis === "x" ? [s.at, t] : [t, s.at]
          const d = s.axis === "x" ? [1, 0] : [0, 1]
          expect(pointInOutline(o, x - d[0], y - d[1])).toBe(true)
          expect(pointInOutline(o, x + d[0], y + d[1])).toBe(true)
        }
      }
      const solid = unsplitOf(p, EXPORT_RESOLUTION)
      const block = own(plateOutlinePrism(wasm, plateGrid(p), null, solid.boundingBox().max[2], EXPORT_RESOLUTION))
      for (const j of jp.joints) {
        if (j.method === "clip") continue
        let grown = own(jointCutter(wasm, jp.ctx, j, EXPORT_RESOLUTION, { grow: 0.89 }))
        if (j.method === "screws") {
          const r = screwLayout(p).reach - 0.01
          const box = own(wasm.Manifold.cube(j.axis === "x" ? [2 * r, 1000, 100] : [1000, 2 * r, 100], true))
          grown = own(grown.intersect(own(box.translate([j.x, j.y, 0]))))
        }
        expect(Math.abs(interVol(grown, block) - interVol(grown, solid))).toBeLessThan(1e-4)
      }
      const boxes = jp.joints.map((j) => jointCutBox(jp.ctx, j))
      for (let a = 0; a < boxes.length; a++) {
        for (let b = a + 1; b < boxes.length; b++) {
          const A = boxes[a]
          const B = boxes[b]
          expect(Math.max(A.x0 - B.x1, B.x0 - A.x1, A.y0 - B.y1, B.y0 - A.y1, A.z0 - B.z1, B.z0 - A.z1)).toBeGreaterThanOrEqual(0.9 - 1e-9)
        }
      }
      const inserts = jp.joints.map((j) => own(jointInsert(wasm, jp.ctx, j, PREVIEW_RESOLUTION)))
      for (let a = 0; a < inserts.length; a++) for (let b = a + 1; b < inserts.length; b++) expect(interVol(inserts[a], inserts[b])).toBeLessThan(1e-9)
    })
  }

  it("export: a real 3MF with one object per piece and connector, each placed once, flat on z = 0, without overlap", () => {
    const parts = buildBaseplateParts(wasm, IRR, PREVIEW_RESOLUTION)
    for (const x of parts) own(x.solid)
    const printable = parts.filter((x) => x.role !== "hardware")
    const pkg = readThreeMf(toThreeMf(printable.map((x) => ({ name: x.name, mesh: exportMesh(x.solid, wasm, "operations").mesh, transform: x.transform }))))
    // 4 pieces (cut at x = 2 and y = 2), 5 butterflies (2 on x seams, 3 on y seams, all at grid intersections)
    const names = pkg.objects.map((o) => o.name)
    expect(names.filter((n) => /^Base \d\/4 \(col \d, lin \d\)$/.test(n))).toHaveLength(4)
    expect(names.filter((n) => /^Borboleta \d\/5$/.test(n))).toHaveLength(5)
    expect(pkg.objects).toHaveLength(9)
    expect(pkg.items.map((i) => i.objectId).sort()).toEqual(pkg.objects.map((o) => o.id).sort())
    const boxes = pkg.items.map((i) => placedBounds(i.mesh, i.transform))
    for (const [k, b] of boxes.entries()) expect(b.min[2], pkg.items[k].name).toBeCloseTo(0, 4)
    for (let a = 0; a < boxes.length; a++) {
      for (let b = a + 1; b < boxes.length; b++) {
        const apart = [0, 1].some((k) => boxes[a].max[k] <= boxes[b].min[k] + 1e-4 || boxes[b].max[k] <= boxes[a].min[k] + 1e-4)
        expect(apart, `${pkg.items[a].name} × ${pkg.items[b].name}`).toBe(true)
      }
    }
    for (const o of pkg.objects) {
      expect(isClosedManifold(o.mesh), o.name).toBe(true)
      expect(duplicateVertices(o.mesh), o.name).toBe(0)
    }
  })

  it("piece fit uses the piece's own cells: an L piece wider than the bed only by its off cells fits", () => {
    // front row 294 long needs a cut; the back is 126
    const p = plate({ cellsX: 7, cellsY: 2, offCells: [[3, 1], [4, 1], [5, 1], [6, 1]], splitMode: "manual", cutsX: [3], cutsY: [] })
    const plan = baseplateSplit(p)
    expect(plan.pieces.map((x) => [x.x1 - x.x0, x.y1 - x.y0, x.fits])).toEqual([
      [126, 84, true],
      [168, 42, true],
    ])
  })
})

describe("mount holes on irregular pieces", () => {
  it("Weighted corner cells are the cells at the piece's convex corners", () => {
    // Convex corners belong to (0,0), (2,0), (2,0), (1,1), (0,1); concave at (1,1)/(2,0).
    const p = plate({ ...L, style: "weighted", mountStyle: "countersink", mountCells: "corners", mountPadding: false })
    expect(baseplateParamErrors(p)).toEqual([])
    const holes = baseplateMountHoles(p)
    const cells = holes.map((h) => [Math.round((h.x + 63) / 42 - 0.5), Math.round((h.y + 42) / 42 - 0.5)])
    expect(cells).toEqual([
      [0, 0],
      [0, 1],
      [1, 1],
      [2, 0],
    ])
  })

  it("padding holes at the ends of each run of edge cells", () => {
    const p = plate({ cellsX: 4, cellsY: 2, fitDepth: 104, offCells: [[1, 0]], mountStyle: "countersink", mountPadding: true })
    expect(baseplateParamErrors(p)).toEqual([])
    const front = baseplateMountHoles(p).filter((h) => h.y < -42)
    expect(front.map((h) => h.x)).toEqual([-63, 21, 63])
  })
})
