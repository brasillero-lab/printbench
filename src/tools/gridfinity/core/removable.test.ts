import type { CrossSection, Manifold, ManifoldToplevel } from "manifold-3d"
import { afterEach, beforeAll, describe, expect, it } from "vitest"
import { messageText } from "@/i18n/testing"

import { historyReducer, type State } from "@/shared/ui/useHistory"
import { exportMesh, isClosedManifold } from "@/shared/geometry/mesh"
import { loadKernel } from "@/shared/geometry/kernel"
import { EXPORT_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { transformMesh, type MeshData } from "@/shared/geometry/stl"
import {
  DEFAULT_BIN,
  binChecks,
  binNotes,
  cavityContext,
  binParamErrors,
  binRemovable,
  plateTop,
  pruneCompartmentOverrides,
  removableIds,
  seatedFootZOnBin,
  withWallMode,
  type BinParams,
} from "./bin"
import { DEFAULT_PLATE_HEADROOM, DEFAULT_PLATE_LENGTH_CLEARANCE, DEFAULT_PLATE_WIDTH_CLEARANCE, DEFAULT_RAIL_DEPTH } from "./conventions"
import { DEFAULT_WALL_CUTOUT } from "./cutouts"
import { LEAF, splitLeaf, walls, withIds, type Layout } from "./layout"
import { buildBinParts, type BinPart } from "./vase"

// Conventions: clearance 0.15 per face, 0.1 per end, engagement 2, headroom 0.1; rail width = plate thickness.
// 2 × 1 × 3 bin: 83.5 × 41.5, wall 0.95, divider 1.2, floor 7, body top 21; lip overhang 2.6 − 0.95 = 1.65 (spec).
const D = 41.5
const d = 1.2
const c = 0.15
const GAP = 2.6 - 0.95
let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})
const owned: Manifold[] = []
afterEach(() => {
  for (const m of owned.splice(0)) m.delete()
})
const split = (axis: "x" | "y", weights: number[], children?: Layout[]): Layout => ({
  kind: "split",
  axis,
  weights,
  children: children ?? weights.map(() => ({ kind: "leaf" as const })),
})
function removableBin(layout: Layout, only?: number[], patch: Partial<BinParams> = {}): BinParams {
  let p: BinParams = { ...DEFAULT_BIN, cellsX: 2, cellsY: 1, ...patch, layout: withIds(layout) }
  const ws = walls(p.layout, cavityContext(p))
  ws.forEach((w, i) => {
    if (!only || only.includes(i)) p = withWallMode(p, w.id, true)
  })
  return p
}
const parts = (p: BinParams): BinPart[] => {
  const ps = buildBinParts(wasm, p, EXPORT_RESOLUTION)
  for (const part of ps) owned.push(part.solid)
  return ps
}
function volumeOf(a: Manifold, b: Manifold, move: [number, number, number] = [0, 0, 0]): number {
  const moved = b.translate(move)
  const both = a.intersect(moved)
  const v = both.volume()
  moved.delete()
  both.delete()
  return v
}
function piecesIn(m: Manifold, z: number, r: [number, number, number, number]): [number, number, number, number][] {
  const slice = m.slice(z)
  const square = wasm.CrossSection.square([r[1] - r[0], r[3] - r[2]])
  const box = square.translate([r[0], r[2]]) as CrossSection
  square.delete()
  const cut = slice.intersect(box)
  const out = cut.toPolygons().map((poly) => {
    const xs = poly.map((v) => v[0])
    const ys = poly.map((v) => v[1])
    return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)] as [number, number, number, number]
  })
  for (const x of [slice, box, cut]) x.delete()
  return out.sort((a, b) => a[0] - b[0])
}

describe("removable dividers", () => {
  it("defaults; walls fixed by default", () => {
    expect(DEFAULT_PLATE_WIDTH_CLEARANCE).toBe(0.3)
    expect(DEFAULT_PLATE_LENGTH_CLEARANCE).toBe(0.2)
    expect(DEFAULT_RAIL_DEPTH).toBe(2)
    expect(DEFAULT_PLATE_HEADROOM).toBe(0.1)
    expect(DEFAULT_BIN.wallModes).toEqual({})
  })

  it("no fixed wall; rails on both outer walls form a d + 0.3 channel", () => {
    const p = removableBin(split("x", [1, 1]))
    expect(binParamErrors(p)).toEqual([])
    const [body] = parts(p)
    expect(piecesIn(body.solid, 12, [-3, 3, -5, 5])).toHaveLength(0)
    // Two rails 1.2 wide, 0.15 off the plate faces, reaching 2 + 0.1 past the plate end (1.65 + 0.1 off the wall face).
    const face = -D / 2 + 0.95
    const rails = piecesIn(body.solid, 12, [-4, 4, face + GAP + 0.01, face + 8])
    expect(rails).toHaveLength(2)
    expect(rails[0][0]).toBeCloseTo(-d / 2 - c - d, 6)
    expect(rails[0][1]).toBeCloseTo(-d / 2 - c, 6)
    expect(rails[1][0]).toBeCloseTo(d / 2 + c, 6)
    expect(rails[1][1]).toBeCloseTo(d / 2 + c + d, 6)
    for (const r of rails) expect(r[3]).toBeCloseTo(face + GAP + 0.1 + 2 + 0.1, 6)
    // Sliced past the rail-root fillets (default ½ of R2.8 = 1.4), which widen the U at the wall.
    const stop = piecesIn(body.solid, 12, [-4, 4, face + 1.4 + 0.01, face + GAP])
    expect(stop).toHaveLength(1)
    expect(stop[0][0]).toBeCloseTo(-d / 2 - c - d, 6)
    expect(stop[0][1]).toBeCloseTo(d / 2 + c + d, 6)
    expect(stop[0][3]).toBeCloseTo(face + GAP, 6)
    expect(piecesIn(body.solid, plateTop(p) + 0.05, [-4, 4, face + 0.01, face + 8])).toHaveLength(0)
    expect(piecesIn(body.solid, 12, [-4, 4, -face - 8, -face - GAP - 0.01])).toHaveLength(2)
  })

  it("the plate fits its slot: no intersection, 0.15 per face, drops in past the lip, under the stacked foot", () => {
    const p = removableBin(split("x", [1, 1]))
    const [body, plate] = parts(p)
    expect(plate.name).toBe("divisória 1")
    expect(plate.role).toBe("plate")
    expect(volumeOf(body.solid, plate.solid)).toBeLessThan(1e-6)
    for (const s of [-1, 1]) {
      expect(volumeOf(body.solid, plate.solid, [s * c, 0, 0])).toBeLessThan(1e-6)
      expect(volumeOf(body.solid, plate.solid, [s * (c + 0.05), 0, 0])).toBeGreaterThan(0.01)
    }
    const b = plate.solid.boundingBox()
    expect(b.max[0] - b.min[0]).toBeCloseTo(d, 6)
    expect(b.min[1]).toBeCloseTo(-D / 2 + 2.6 + 0.1, 6) // inside the lip opening, so it drops in from above
    expect(b.max[1]).toBeCloseTo(D / 2 - 2.6 - 0.1, 6)
    expect(b.min[2]).toBeCloseTo(7, 6)
    expect(b.max[2]).toBeCloseTo(21 - GAP - 0.1, 6) // below the support chamfer
    expect(b.max[2]).toBeLessThan(seatedFootZOnBin(p))
  })

  it("3MF layout: plates flat on the bed beside the bin, not overlapping", () => {
    const p = removableBin(split("x", [1, 1, 1]))
    const ps = parts(p)
    expect(ps.map((x) => x.name)).toEqual(["", "divisória 1", "divisória 2"])
    const boxes = ps.map((part) => {
      const { mesh } = exportMesh(part.solid, wasm, "operations")
      const placed: MeshData = transformMesh(mesh, part.transform)
      const min = [Infinity, Infinity, Infinity]
      const max = [-Infinity, -Infinity, -Infinity]
      for (let i = 0; i < placed.positions.length; i++) {
        min[i % 3] = Math.min(min[i % 3], placed.positions[i])
        max[i % 3] = Math.max(max[i % 3], placed.positions[i])
      }
      return { min, max }
    })
    for (const b of boxes.slice(1)) {
      expect(b.min[2]).toBeCloseTo(0, 4)
      expect(b.max[2] - b.min[2]).toBeCloseTo(d, 4)
    }
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const [a, b] = [boxes[i], boxes[j]]
        const apart = a.max[0] <= b.min[0] || b.max[0] <= a.min[0] || a.max[1] <= b.min[1] || b.max[1] <= a.min[1]
        expect(apart).toBe(true)
      }
    }
  })

  it("shallow plates lie on their largest face too (proper rotation)", () => {
    const p = removableBin(split("x", [1, 1, 1]), undefined, { dividerLowered: true, dividerHeight: 1 })
    expect(binParamErrors(p)).toEqual([])
    const ps = parts(p).slice(1)
    const boxes = ps.map((part) => {
      const t = part.transform!
      const det = t[0] * (t[4] * t[8] - t[5] * t[7]) - t[1] * (t[3] * t[8] - t[5] * t[6]) + t[2] * (t[3] * t[7] - t[4] * t[6])
      expect(det).toBeCloseTo(1, 12)
      const placed = transformMesh(exportMesh(part.solid, wasm, "operations").mesh, t)
      const min = [Infinity, Infinity, Infinity]
      const max = [-Infinity, -Infinity, -Infinity]
      for (let i = 0; i < placed.positions.length; i++) {
        min[i % 3] = Math.min(min[i % 3], placed.positions[i])
        max[i % 3] = Math.max(max[i % 3], placed.positions[i])
      }
      return { min, max }
    })
    for (const b of boxes) {
      expect(b.min[2]).toBeCloseTo(0, 4)
      expect(b.max[2] - b.min[2]).toBeCloseTo(1 - 0.1, 4) // height 0.9 < thickness 1.2: stands on its 1.2-wide edge face
      expect(b.max[1] - b.min[1]).toBeCloseTo(d, 4)
    }
    const apart = (a: { min: number[]; max: number[] }, b: { min: number[]; max: number[] }) =>
      a.max[0] <= b.min[0] || b.max[0] <= a.min[0] || a.max[1] <= b.min[1] || b.max[1] <= a.min[1]
    expect(apart(boxes[0], boxes[1])).toBe(true)
  })

  it("crossing removable walls become one plate with half-lap notches that interlock", () => {
    const layout = split("x", [1, 1], [split("y", [1, 1]), split("y", [1, 1])])
    const p = removableBin(layout, undefined, { cellsY: 2 })
    expect(binParamErrors(p)).toEqual([])
    const plan = binRemovable(p)
    expect(plan.plates).toHaveLength(2)
    const [through, crossing] = plan.plates
    expect(through.highNotches).toEqual([crossing.pos])
    expect(crossing.lowNotches).toEqual([through.pos])
    expect(crossing.wallIds).toHaveLength(2)
    const [, a, b] = parts(p)
    expect(volumeOf(a.solid, b.solid)).toBeLessThan(1e-6)
    expect(volumeOf(a.solid, b.solid, [0, 0, -0.05])).toBeGreaterThan(0.01)
    expect(volumeOf(a.solid, b.solid, [c + 0.05, 0, 0])).toBeGreaterThan(0.01)
    expect(volumeOf(a.solid, b.solid, [c, 0, 0])).toBeLessThan(1e-6)
    expect(binParamErrors(removableBin(layout, [0, 1], { cellsY: 2 }))).toEqual([])
    expect(binRemovable(removableBin(layout, [0, 1], { cellsY: 2 })).plates[1].ends[1].kind).toBe("tee")
  })

  it("toggling keeps the wall ids; removing the wall prunes its mode; undo restores", () => {
    const base: BinParams = { ...DEFAULT_BIN, cellsX: 2, layout: withIds(split("x", [1, 1])) }
    const ids = walls(base.layout, cavityContext(base)).map((w) => w.id)
    const on = withWallMode(base, ids[0], true)
    expect(walls(on.layout, cavityContext(on)).map((w) => w.id)).toEqual(ids)
    expect(removableIds(on)).toEqual(ids)
    const off = withWallMode(on, ids[0], false)
    expect(off.wallModes).toEqual({})
    expect(walls(off.layout, cavityContext(off)).map((w) => w.id)).toEqual(ids)
    expect(pruneCompartmentOverrides(on)).toBe(on)
    expect(pruneCompartmentOverrides({ ...on, layout: { kind: "leaf", id: "c1", nextId: 9 } }).wallModes).toEqual({})
    const start: State<BinParams> = { past: [], present: base, future: [], base: undefined, lastKey: undefined, lastAt: 0 }
    const toggled = historyReducer(start, { type: "set", update: (q) => withWallMode(q, ids[0], true), mergeKey: `removable:${ids[0]}`, at: 0 })
    expect(removableIds(toggled.present)).toEqual(ids)
    expect(removableIds(historyReducer(toggled, { type: "undo" }).present)).toEqual([])
  })

  it("every part exports closed; the body is one solid", () => {
    const layout = split("x", [1, 1], [split("y", [1, 1]), split("y", [1, 1])])
    for (const p of [removableBin(split("x", [1, 2])), removableBin(layout, undefined, { cellsY: 2 })]) {
      const ps = parts(p)
      const comps = ps[0].solid.decompose()
      expect(comps).toHaveLength(1)
      for (const q of comps) q.delete()
      for (const part of ps) {
        const { mesh, warning } = exportMesh(part.solid, wasm, "operations")
        expect(isClosedManifold(mesh)).toBe(true)
        expect(warning).toBeUndefined()
      }
    }
  })

  it("tabs, fixed walls and cutouts keep clear of the plates", () => {
    // Compartment 1's back wall is the plate: its tab is omitted.
    const p = removableBin(split("y", [1, 1]), undefined, { tabStyle: "full" })
    expect(binNotes(p).map((m) => messageText(m)).join(" ")).toMatch(/Compartimento 1: etiqueta omitida/)
    expect(binParamErrors(removableBin(split("x", [100, 1, 100]), [0])).map((m) => messageText(m)).join(" ")).toMatch(/trilhos/)
    const on = { ...DEFAULT_WALL_CUTOUT, enabled: true }
    const cut = removableBin(split("x", [1, 1]), undefined, { wallCutouts: { ...DEFAULT_BIN.wallCutouts, front: on } })
    expect(binParamErrors(cut).map((m) => messageText(m)).join(" ")).toMatch(/trilhos/)
    const tee = removableBin(split("x", [1, 1], [split("y", [1, 1]), { kind: "leaf" }]), [0])
    expect(binParamErrors(tee)).toEqual([])
    const [body, plate] = parts(tee)
    expect(volumeOf(body.solid, plate.solid)).toBeLessThan(1e-6)
    expect(volumeOf(body.solid, plate.solid, [-(c + 0.05), 0, 0])).toBeGreaterThan(0.01)
  })

  it("refuses longitudinal travel that takes a carried T rail into a fixed guide", () => {
    const options = { ...DEFAULT_BIN, cellsX: 2, cellsY: 1, heightUnits: 4, floorFillet: 2, plateLengthClearance: 0.8, railFilletMode: "off" as const }
    const ctx = cavityContext(options)
    const layout = splitLeaf(splitLeaf(LEAF, [], "x", 0, ctx), [1], "y", -13.2, ctx)
    const p = removableBin(layout, undefined, options)
    const issue = binChecks(p).find((check) => check.instance.startsWith("teeTravel:"))
    expect(issue?.fields).toEqual(["plateLengthClearance", "plateWidthClearance", "wallModes"])
    expect(binParamErrors({ ...p, plateLengthClearance: 0.2 })).toEqual([])
  })

  it("diagnoses lateral play when a carried T rail hits a fixed guide with no length clearance", () => {
    const options = { ...DEFAULT_BIN, cellsX: 2, cellsY: 1, heightUnits: 4, floorFillet: 2, plateLengthClearance: 0, railFilletMode: "off" as const }
    const ctx = cavityContext(options)
    const layout = splitLeaf(splitLeaf(LEAF, [], "x", 33.9, ctx), [1], "y", 0, ctx)
    const p = removableBin(layout, undefined, options)
    const issue = binChecks(p).find((check) => check.instance.startsWith("teeTravel:"))
    expect(issue && messageText(issue.message)).toContain("folga na largura")
    expect(issue?.fields).toEqual(["plateWidthClearance", "plateLengthClearance", "wallModes"])
    expect(binParamErrors({ ...p, plateWidthClearance: 0.2 })).toEqual([])
  })

  it("validation: vase mode refused (lite floor: combinations.test.ts)", () => {
    expect(binParamErrors(removableBin(split("x", [1, 1]), undefined, { floorStyle: "lite" }))).toEqual([])
    expect(binParamErrors(removableBin(split("x", [1, 1]), undefined, { vaseMode: true })).map((m) => messageText(m)).join(" ")).toMatch(/vaso/)
    expect(binParamErrors(removableBin(split("x", [1, 1]), undefined, { railDepth: 0 }))).not.toHaveLength(0)
  })
})

describe("removable plates drop in from above", () => {
  const sweep = (p: BinParams) => {
    const [body, ...plates] = parts(p)
    let worst = 0
    for (const plate of plates) {
      const b = plate.solid.boundingBox()
      for (let dz = 0; b.min[2] + dz <= 24.8 + 0.5; dz += 0.25) worst = Math.max(worst, volumeOf(body.solid, plate.solid, [0, 0, dz]))
    }
    return worst
  }

  it("clear of the rounded lip corners at every height, normal and near-corner layouts", () => {
    for (const p of [
      removableBin(split("x", [1, 1])),
      removableBin(split("x", [1, 30])), // 2.6 from the left wall: in the lip's corner zone, shortened
      removableBin(split("y", [1, 14])), // same along the other axis
      removableBin(split("x", [1.95, 78.45])), // deep in the corner zone: about 0.58 shorter per end
      removableBin(split("x", [1, 30]), undefined, { lip: false }), // the cavity's own corners
    ]) {
      expect(binParamErrors(p)).toEqual([])
      expect(sweep(p)).toBeLessThan(1e-6)
    }
    const len = (p: BinParams) => {
      const [pl] = binRemovable(p).plates
      return pl.end - pl.start
    }
    expect(len(removableBin(split("x", [1, 30])))).toBeLessThan(len(removableBin(split("x", [1, 1]))) - 0.01)
    // Plate face + 0.15 at 39.0 from the centre: the R1.15 lip corner (centred 38.0) leaves
    // 1.15 − √(1.15² − 1²) ≈ 0.582 less length per end than the straight faces would.
    const deep = binRemovable(removableBin(split("x", [1.95, 78.45]))).plates[0]
    expect(deep.end).toBeCloseTo(D / 2 - 2.6 - 1.15 + Math.sqrt(1.15 ** 2 - 1) - 0.1, 6)
  })

  it("a plate too close to a parallel wall to pass the lip is refused", () => {
    for (const w of [50, 100]) expect(binParamErrors(removableBin(split("x", [1, w]))).map((m) => messageText(m)).join(" ")).toMatch(/não passa pela abertura/)
  })
})
