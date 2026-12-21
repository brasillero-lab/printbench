import type { ManifoldToplevel } from "manifold-3d"
import { beforeAll, describe, expect, it } from "vitest"

import { cutoutOutline3D, dividerWallPlane, outerWallPlane, type CutoutWallPlane } from "./CutoutOverlay"
import { buildDiagnosticHighlights } from "./DiagnosticHighlightOverlay"
import { loadKernel } from "@/shared/geometry/kernel"
import { scoped } from "@/shared/geometry/scope"
import { PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { baseplateSummary, buildBaseplateParts } from "@/tools/gridfinity/core/assembly"
import { DEFAULT_BASEPLATE, withBedArea } from "@/tools/gridfinity/core/baseplate"
import { DEFAULT_BIN, binEnvelope, cavityContext, cutoutInset, enabledCutouts, enabledDividerCutouts, withDividerCutout, withWallCutout, type BinParams } from "@/tools/gridfinity/core/bin"
import { WALL_SIDES, cutoutCutter, wallNotchCutter, type CutoutShape, type WallCutout } from "@/tools/gridfinity/core/cutouts"
import { splitEqual, walls, withIds } from "@/tools/gridfinity/core/layout"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { binOuterSize } from "@/tools/gridfinity/core/spec"

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})

// Off-centre and with straight sides (radius 0), so a mirrored or shifted cutter shows at any height.
const CUT: WallCutout = { enabled: true, offset: 7, width: 14, widthUnit: "mm", depth: 12, depthUnit: "mm", radius: 0 }

function outlineSpanAt(plane: CutoutWallPlane, shape: CutoutShape, z: number): [number, number] {
  const pts = cutoutOutline3D(plane, shape, 0)
  const k = plane.uAxis[0] !== 0 ? 0 : 1
  const xs: number[] = []
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]]
    if ((a[2] - z) * (b[2] - z) > 0 || a[2] === b[2]) continue
    xs.push(a[k] + ((z - a[2]) / (b[2] - a[2])) * (b[k] - a[k]))
  }
  return [Math.min(...xs), Math.max(...xs)]
}

function cutterSpanAt(cutter: { slice: (z: number) => { bounds: () => { min: number[]; max: number[] }; delete: () => void } }, z: number, k: 0 | 1) {
  const cs = cutter.slice(z)
  const b = cs.bounds()
  cs.delete()
  return { along: [b.min[k], b.max[k]], across: [b.min[1 - k], b.max[1 - k]] }
}

describe("cutout overlay outline = the cutter the bin subtracts", () => {
  it("outer walls: every side, with the same offset sign the builder mirrors", () => {
    let params: BinParams = { ...DEFAULT_BIN, cellsX: 3, cellsY: 2, heightUnits: 5 }
    for (const side of WALL_SIDES) params = withWallCutout(params, side, CUT)
    const notches = enabledCutouts(params)
    expect(notches.map((n) => n.side)).toEqual([...WALL_SIDES])
    for (const { side, shape } of notches) {
      const plane = outerWallPlane(params, side)
      const k = plane.uAxis[0] !== 0 ? 0 : 1
      scoped((s) => {
        const cutter = cutoutCutter(wasm, shape, side, { x: binOuterSize(params.cellsX), y: binOuterSize(params.cellsY) }, cutoutInset(params), binEnvelope(params).z, PREVIEW_RESOLUTION, s)
        for (const z of [shape.zBottom + 1, (shape.zBottom + plane.frame.bodyTop) / 2]) {
          const cut = cutterSpanAt(cutter, z, k)
          const [lo, hi] = outlineSpanAt(plane, shape, z)
          expect(lo, `${side} z=${z}`).toBeCloseTo(cut.along[0], 3)
          expect(hi, `${side} z=${z}`).toBeCloseTo(cut.along[1], 3)
          const face = plane.origin[1 - k]
          expect(face).toBeGreaterThanOrEqual(cut.across[0] - 1e-6)
          expect(face).toBeLessThanOrEqual(cut.across[1] + 1e-6)
        }
      })
    }
  })

  it("internal walls along both axes", () => {
    const base: BinParams = { ...DEFAULT_BIN, cellsX: 2, cellsY: 2, heightUnits: 6 }
    const ctx = cavityContext(base)
    const halves = splitEqual(withIds(base.layout), [], "x", 2, ctx)
    const layout = splitEqual(halves, [0], "y", 2, ctx)
    let params: BinParams = { ...base, layout }
    for (const w of walls(layout, ctx)) params = withDividerCutout(params, w.id, { ...CUT, offset: 4 })
    const notches = enabledDividerCutouts(params)
    expect(new Set(notches.map((n) => n.wall.axis))).toEqual(new Set(["x", "y"]))
    for (const n of notches) {
      const plane = dividerWallPlane(params, n.wall, cavityContext(params), !!n.plate)
      expect(plane.frame).toEqual(n.frame)
      const k = plane.uAxis[0] !== 0 ? 0 : 1
      scoped((s) => {
        const cutter = wallNotchCutter(wasm, n.shape, { axis: n.wall.axis, pos: n.wall.pos, mid: (n.wall.from + n.wall.to) / 2 }, params.dividerThickness, n.top, PREVIEW_RESOLUTION, s)
        const z = (n.shape.zBottom + n.frame.bodyTop) / 2
        const cut = cutterSpanAt(cutter, z, k)
        const [lo, hi] = outlineSpanAt(plane, n.shape, z)
        expect(lo).toBeCloseTo(cut.along[0], 3)
        expect(hi).toBeCloseTo(cut.along[1], 3)
        expect(plane.origin[1 - k]).toBeCloseTo((cut.across[0] + cut.across[1]) / 2, 6)
      })
    }
  })
})

describe("split baseplate diagnostic highlights align with built piece bounds", () => {
  it("pieces of a 2 × 2 split highlight at their assembled centers", () => {
    const plate = withBedArea({ ...DEFAULT_BASEPLATE, cellsX: 4, cellsY: 4, splitMode: "manual", cutsX: [2], cutsY: [2] }, DEFAULT_BED_AREA)
    const summary = baseplateSummary(plate)
    expect(summary.plan.pieces.length).toBe(4)
    const parts = buildBaseplateParts(wasm, plate, PREVIEW_RESOLUTION, { preview: true })
    try {
      const pieces = parts.filter((p) => p.role === "piece")
      expect(pieces.length).toBe(4)
      for (const piece of summary.plan.pieces) {
        const prim = buildDiagnosticHighlights({ part: { kind: "baseplate", params: plate }, entities: [{ kind: "piece", id: String(piece.number) }], fieldKey: "baseplate.splitMode", plateSummary: summary })[0]
        if (prim.kind !== "box") throw new Error(`expected a box, got ${prim.kind}`)
        expect(prim.center[0]).toBeCloseTo((piece.x0 + piece.x1) / 2, 9)
        expect(prim.center[1]).toBeCloseTo((piece.y0 + piece.y1) / 2, 9)
      }
    } finally {
      for (const p of parts) p.solid.delete()
    }
  })
})
