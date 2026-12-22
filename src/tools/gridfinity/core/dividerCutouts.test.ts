import { messageText } from "@/i18n/testing"
import type { CrossSection, Manifold, ManifoldToplevel } from "manifold-3d"
import { afterEach, beforeAll, describe, expect, it } from "vitest"

import { historyReducer, type State } from "@/shared/ui/useHistory"
import { exportMesh, isClosedManifold } from "@/shared/geometry/mesh"
import { loadKernel } from "@/shared/geometry/kernel"
import { EXPORT_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import {
  DEFAULT_BIN,
  binParamErrors as binParamMessages,
  cavityContext,
  enabledDividerCutouts,
  pruneCompartmentOverrides,
  withDividerCutout,
  withWallMode,
  type BinParams,
} from "./bin"
import { DEFAULT_WALL_CUTOUT, type WallCutout } from "./cutouts"
import {removeWall, walls, withIds, type Layout, compartments } from "./layout"
import { buildBinParts, type BinPart } from "./vase"

const binParamErrors = (...args: Parameters<typeof binParamMessages>) => binParamMessages(...args).map((m) => messageText(m))

// Notch: 70° sides, R5, bottom width 1/3 of the wall, down to the floor.
// 2 × 1 × 3 bin: cavity x ±40.8, y ±19.8; divider 1.2 up to 21 − 0.35 = 20.65; floor 7.
const d = 1.2
const TAN70 = Math.tan((70 * Math.PI) / 180)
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
const leaf: Layout = { kind: "leaf" }
const on = (patch: Partial<WallCutout> = {}): WallCutout => ({ ...DEFAULT_WALL_CUTOUT, enabled: true, ...patch })
function cut(layout: Layout, cuts: Record<number, Partial<WallCutout>>, patch: Partial<BinParams> = {}, removable: number[] = []): BinParams {
  let p: BinParams = { ...DEFAULT_BIN, cellsX: 2, cellsY: 1, ...patch, layout: withIds(layout) }
  const ws = walls(p.layout, cavityContext(p))
  for (const i of removable) p = withWallMode(p, ws[i].id, true)
  for (const [i, c] of Object.entries(cuts)) p = withDividerCutout(p, ws[Number(i)].id, on(c))
  return p
}
const parts = (p: BinParams): BinPart[] => {
  const ps = buildBinParts(wasm, p, EXPORT_RESOLUTION)
  for (const part of ps) owned.push(part.solid)
  return ps
}
function piecesIn(m: Manifold, z: number, r: [number, number, number, number]): [number, number, number, number][] {
  const slice = m.slice(z)
  const square = wasm.CrossSection.square([r[1] - r[0], r[3] - r[2]])
  const box = square.translate([r[0], r[2]]) as CrossSection
  square.delete()
  const c = slice.intersect(box)
  const out = c.toPolygons().map((poly) => {
    const xs = poly.map((v) => v[0])
    const ys = poly.map((v) => v[1])
    return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)] as [number, number, number, number]
  })
  for (const x of [slice, box, c]) x.delete()
  return out.sort((a, b) => a[2] - b[2] || a[0] - b[0])
}
function overlapVolume(a: Manifold, b: Manifold, move: [number, number, number] = [0, 0, 0]): number {
  const moved = b.translate(move)
  const both = a.intersect(moved)
  const v = both.volume()
  moved.delete()
  both.delete()
  return v
}

describe("cutouts on fixed internal walls", () => {
  it("notch down to the floor, measured on the wall's span (slices)", () => {
    const p = cut(split("x", [1, 1]), { 0: {} })
    expect(binParamErrors(p)).toEqual([])
    const [n] = enabledDividerCutouts(p)
    // 39.6 / 3 = 13.2; depth (20.65 − 7) · 1 reaches the floor.
    expect(n.shape.bottomWidth).toBeCloseTo(39.6 / 3, 9)
    expect(n.shape.zBottom).toBeCloseTo(7, 9)
    const [body] = parts(p)
    // 13.2 + 2 · 8 / tan 70° = 19.02.
    const half = (39.6 / 3 + (2 * (15 - 7)) / TAN70) / 2
    const at15 = piecesIn(body.solid, 15, [-1, 1, -19, 19])
    expect(at15).toHaveLength(2)
    expect(at15[0][3]).toBeCloseTo(-half, 2)
    expect(at15[1][2]).toBeCloseTo(half, 2)
    for (const q of at15) expect(q[1] - q[0]).toBeCloseTo(d, 6)
    expect(piecesIn(body.solid, 7.05, [-1, 1, -1, 1])).toHaveLength(0)
    expect(piecesIn(body.solid, 6.95, [-1, 1, -1, 1])).toHaveLength(1)
    const top = piecesIn(body.solid, 20.6, [-1, 1, -19.79, 19.79])
    expect(top).toHaveLength(2)
    expect(top[0][3]).toBeLessThan(-12)
    const [plain] = parts(cut(split("x", [1, 1]), {}))
    expect(piecesIn(plain.solid, 15, [-1, 1, -19, 19])).toHaveLength(1)
  })

  it("depth in mm from the top and an offset along +X on a wall that runs along X", () => {
    const p = cut(split("y", [1, 1]), { 0: { width: 8, widthUnit: "mm", depth: 5, depthUnit: "mm", radius: 2, offset: 15 } }, { cellsY: 2 })
    expect(binParamErrors(p)).toEqual([])
    const [body] = parts(p)
    const zb = 20.65 - 5
    expect(piecesIn(body.solid, zb - 0.3, [-39, 39, -1, 1])).toHaveLength(1)
    const z = zb + 2.5
    const halfW = (8 + (2 * 2.5) / TAN70) / 2
    const s = piecesIn(body.solid, z, [-39, 39, -1, 1]).sort((a, b) => a[0] - b[0])
    expect(s).toHaveLength(2)
    expect(s[0][1]).toBeCloseTo(15 - halfW, 2)
    expect(s[1][0]).toBeCloseTo(15 + halfW, 2)
  })

  it("centred on the wall's own span: off-centre walls in both directions", () => {
    // Right half split at y = 0: a wall along x from 0.6 to 40.8, middle 20.7.
    const layout = split("x", [1, 1], [split("y", [1, 1], [leaf, split("x", [1, 1])]), split("y", [1, 1])])
    const p0 = { cellsY: 2 }
    const ws = walls(withIds(layout), cavityContext({ ...DEFAULT_BIN, cellsX: 2, ...p0, layout }))
    const along = ws.findIndex((w) => w.axis === "y" && w.from > 0)
    const across = ws.findIndex((w) => w.axis === "x" && w.from > 0)
    const small = { width: 6, widthUnit: "mm" as const, depth: 6, depthUnit: "mm" as const, radius: 1 }
    const p = cut(layout, { [along]: small, [across]: small }, p0)
    expect(binParamErrors(p)).toEqual([])
    const [body] = parts(p)
    const z = 20.65 - 3
    const half = (6 + (2 * 3) / TAN70) / 2
    const a = ws[along]
    const mid = (a.from + a.to) / 2
    expect(mid).toBeCloseTo(20.7, 6)
    const sa = piecesIn(body.solid, z, [a.from + 0.1, a.to - 0.1, a.pos - 1, a.pos + 1]).sort((u, v) => u[0] - v[0])
    expect(sa).toHaveLength(2)
    expect(sa[0][1]).toBeCloseTo(mid - half, 2)
    expect(sa[1][0]).toBeCloseTo(mid + half, 2)
    const b = ws[across]
    const midB = (b.from + b.to) / 2
    const sb = piecesIn(body.solid, z, [b.pos - 1, b.pos + 1, b.from + 0.1, b.to - 0.1])
    expect(sb).toHaveLength(2)
    expect(sb[0][3]).toBeCloseTo(midB - half, 2)
    expect(sb[1][2]).toBeCloseTo(midB + half, 2)
  })

  it("limits: never below the floor, a wide enough bottom, a post at each end and junction", () => {
    const one = split("x", [1, 1])
    expect(binParamErrors(cut(one, { 0: { depth: 20, depthUnit: "mm" } })).join(" ")).toMatch(/Recorte da divisória em X = 40,8 mm: desceria abaixo do piso/)
    expect(binParamErrors(cut(one, { 0: { width: 6, widthUnit: "mm" } })).join(" ")).toMatch(/2 × o raio/)
    expect(binParamErrors(cut(one, { 0: { width: 1 } })).join(" ")).toMatch(/chegaria a uma ponta ou junção/)
    expect(binParamErrors(cut(one, { 0: { offset: 8 } })).join(" ")).toMatch(/chegaria a uma ponta ou junção/)
    const tee = split("x", [1, 1], [split("y", [1, 1]), leaf])
    const small = { width: 4, widthUnit: "mm" as const, depth: 4, depthUnit: "mm" as const, radius: 1 }
    expect(binParamErrors(cut(tee, { 0: small })).join(" ")).toMatch(/junção/)
    // Past the post (0.6 + 1.2): span 10 ± (2 + 4/tan 70° + tan 35°) = [5.84, 14.16].
    expect(binParamErrors(cut(tee, { 0: { ...small, offset: 10 } }))).toEqual([])
    // Rails span ±1.95 plus the post: from 6.5 − 4.16 = 2.34 the notch clears a fixed junction (1.8) but not a
    // removable one (3.15).
    expect(binParamErrors(cut(tee, { 0: { ...small, offset: 10 } }, {}, [1]))).toEqual([])
    expect(binParamErrors(cut(tee, { 0: { ...small, offset: 6.5 } }, {}, [1])).join(" ")).toMatch(/junção/)
    expect(binParamErrors(cut(tee, { 0: { ...small, offset: 6.5 } }))).toEqual([])
  })

  it("conflicts with label tabs and scoops on the shared divider face are refused (default sides: tab +Y, scoop −Y)", () => {
    const fb = split("y", [1, 1])
    expect(binParamErrors(cut(fb, { 0: {} }, { cellsY: 2, tabStyle: "full" })).join(" ")).toMatch(/encosta na etiqueta do compartimento 1/)
    expect(binParamErrors(cut(fb, { 0: {} }, { cellsY: 2, scoopStyle: "rounded" })).join(" ")).toMatch(/encosta na concha do compartimento 2/)
    // Scoop top 7 + 6.825.
    expect(binParamErrors(cut(fb, { 0: { depth: 3, depthUnit: "mm" } }, { cellsY: 2, scoopStyle: "rounded" }))).toEqual([])
  })

  it("vase mode refuses them (the free part of the divider would float)", () => {
    expect(binParamErrors(cut(split("x", [1, 1]), { 0: {} }, { vaseMode: true })).join(" ")).toMatch(/modo vaso.*ilha/)
  })

  it("keyed by the wall id: pruned with the wall in the same step, undo restores it", () => {
    const p = cut(split("x", [1, 1, 1]), { 1: {} })
    const id = walls(p.layout, cavityContext(p))[1].id
    expect(Object.keys(p.dividerCutouts)).toEqual([id])
    expect(pruneCompartmentOverrides(p)).toBe(p)
    const start: State<BinParams> = { past: [], present: p, future: [], base: undefined, lastKey: undefined, lastAt: 0 }
    const removed = historyReducer(start, {
      type: "set",
      update: (q) => pruneCompartmentOverrides({ ...q, layout: removeWall(q.layout, [], 1, cavityContext(q)) }),
      at: 0,
    })
    expect(removed.present.dividerCutouts).toEqual({})
    expect(historyReducer(removed, { type: "undo" }).present.dividerCutouts[id]?.enabled).toBe(true)
    expect(walls(p.layout, cavityContext(p)).map((w) => w.id)).toEqual(walls(withIds(split("x", [1, 1, 1])), cavityContext(p)).map((w) => w.id))
  })

  it("the body exports closed, one solid, same genus as without the cutouts", () => {
    const grid = split("x", [1, 1, 1], [leaf, split("y", [1, 1]), leaf])
    const small = { width: 4, widthUnit: "mm" as const, depth: 4, depthUnit: "mm" as const, radius: 1, offset: 10 }
    const p = cut(grid, { 0: small, 2: { depth: 0.5, width: 0.4 } }, { holes: "magnet" })
    expect(binParamErrors(p)).toEqual([])
    const [body] = parts(p)
    const [plain] = parts(cut(grid, {}, { holes: "magnet" }))
    expect(body.solid.genus()).toBe(plain.solid.genus())
    expect(body.solid.volume()).toBeLessThan(plain.solid.volume() - 10)
    const comps = body.solid.decompose()
    expect(comps).toHaveLength(1)
    for (const q of comps) q.delete()
    const { mesh, warning } = exportMesh(body.solid, wasm, "operations")
    expect(isClosedManifold(mesh)).toBe(true)
    expect(warning).toBeUndefined()
  })
})

describe("cutouts on removable plates", () => {
  // y within −19.8 + 1.65 + 0.1 of the lip, top 21 − 1.65 − 0.1 = 19.25.
  const top = 21 - 1.65 - 0.1

  it("cut into the plate; at least 0.9 of plate stays under it, the engaged ends stay whole", () => {
    const one = split("x", [1, 1])
    // Depth 1 on a plate: 0.9 above the floor.
    expect(binParamErrors(cut(one, { 0: {} }, {}, [0]))).toEqual([])
    expect(enabledDividerCutouts(cut(one, { 0: {} }, {}, [0]))[0].shape.zBottom).toBeCloseTo(7 + 0.9, 9)
    expect(binParamErrors(cut(one, { 0: { depth: 12, depthUnit: "mm" } }, {}, [0])).join(" ")).toMatch(/desceria a z = 7,25 mm; a placa precisa de pelo menos 0,9 mm embaixo do recorte \(até z = 7,9 mm\)/)
    const p = cut(one, { 0: { depth: 0.7 } }, {}, [0])
    expect(binParamErrors(p)).toEqual([])
    const [n] = enabledDividerCutouts(p)
    expect(n.plate?.index).toBe(1)
    expect(n.shape.zBottom).toBeCloseTo(top - 0.7 * (top - 7.9), 9)
    const [body, plate] = parts(p)
    const zb = n.shape.zBottom
    expect(piecesIn(plate.solid, zb - 0.2, [-1, 1, -19, 19])).toHaveLength(1)
    // Between the roundings (3.29 each: 5 / tan 55° along the 70° side).
    const z = 15.3
    const halfW = (39.6 / 3 + (2 * (z - zb)) / TAN70) / 2
    const open = piecesIn(plate.solid, z, [-1, 1, -19, 19])
    expect(open).toHaveLength(2)
    expect(open[0][3]).toBeCloseTo(-halfW, 2)
    const comps = plate.solid.decompose()
    expect(comps).toHaveLength(1)
    for (const q of comps) q.delete()
    expect(plate.solid.genus()).toBe(0)
    expect(isClosedManifold(exportMesh(plate.solid, wasm, "operations").mesh)).toBe(true)
    expect(overlapVolume(body.solid, plate.solid)).toBeLessThan(1e-6)
    for (let dz = 0; dz < 6; dz += 0.25) expect(overlapVolume(body.solid, plate.solid, [0, 0, dz])).toBeLessThan(1e-6)
    // Engaged end at ±16.05.
    expect(binParamErrors(cut(one, { 0: { depth: 0.7, offset: 5 } }, {}, [0])).join(" ")).toMatch(/pontas encaixadas/)
  })

  it("refused on a plate with no height above the 0.9 it must keep", () => {
    // The plate spans z 7 to 7.4, below the 7.9 a notch must leave.
    const low = { dividerLowered: true, dividerHeight: 0.5 }
    expect(binParamErrors(cut(split("x", [1, 1]), {}, low, [0]))).toEqual([])
    expect(binParamErrors(cut(split("x", [1, 1]), { 0: { width: 4, widthUnit: "mm", radius: 0 } }, low, [0])).join(" ")).toMatch(
      /Recorte da divisória em X = 40,8 mm: a placa tem só 0,4 mm de altura; não sobra nada acima dos 0,9 mm/
    )
    expect(binParamErrors(cut(split("x", [1, 1]), { 0: { width: 4, widthUnit: "mm", radius: 0 } }, low))).toEqual([])
  })

  it("clear of half-lap notches and of the rails of T junctions it carries", () => {
    const cross = split("x", [1, 1], [split("y", [1, 1]), split("y", [1, 1])])
    const small = { width: 4, widthUnit: "mm" as const, depth: 3, depthUnit: "mm" as const, radius: 1 }
    const p = cut(cross, { 0: { ...small, offset: 10 } }, { cellsY: 2 }, [0, 1, 2])
    expect(binParamErrors(p)).toEqual([])
    expect(binParamErrors(cut(cross, { 0: small }, { cellsY: 2 }, [0, 1, 2])).join(" ")).toMatch(/junção/)
    const tee = split("x", [1, 1], [split("y", [1, 1]), leaf])
    expect(binParamErrors(cut(tee, { 0: small }, { cellsY: 2 }, [0, 1])).join(" ")).toMatch(/junção/)
    expect(binParamErrors(cut(tee, { 0: { ...small, offset: 10 } }, { cellsY: 2 }, [0, 1]))).toEqual([])
    const ps = parts(cut(tee, { 0: { ...small, offset: 10 } }, { cellsY: 2 }, [0, 1]))
    for (let a = 0; a < ps.length; a++) for (let b = a + 1; b < ps.length; b++) expect(overlapVolume(ps[a].solid, ps[b].solid)).toBeLessThan(1e-6)
  })

  it("detects collisions with tabs and scoops mounted on X- and Y-dividers on any side", () => {
    const xSplit = withIds(split("x", [1, 1]))
    expect(binParamErrors(cut(xSplit, { 0: { depth: 0.8 } }, { tabStyle: "full", tabSide: "right" })).join(" ")).toMatch(/etiqueta/)
    expect(binParamErrors(cut(xSplit, { 0: { depth: 0.8 } }, { scoopStyle: "rounded", scoopSide: "left" })).join(" ")).toMatch(/concha/)
    const ctx = cavityContext(DEFAULT_BIN)
    const [leftC, rightC] = compartments(xSplit, ctx)
    expect(
      binParamErrors(
        cut(xSplit, { 0: { depth: 0.8 } }, {
          tabStyle: "full",
          tabSideOverrides: { [leftC.id]: "left", [rightC.id]: "right" },
          scoopStyle: "rounded",
          scoopSideOverrides: { [leftC.id]: "left", [rightC.id]: "right" },
        })
      )
    ).toEqual([])

    const ySplit = split("y", [1, 1])
    expect(binParamErrors(cut(ySplit, { 0: { depth: 0.8 } }, { tabStyle: "full", tabSide: "front" })).join(" ")).toMatch(/etiqueta/)
    expect(binParamErrors(cut(ySplit, { 0: { depth: 0.8 } }, { scoopStyle: "rounded", scoopSide: "back" })).join(" ")).toMatch(/concha/)
  })

  it("checks perpendicular scoops on internal dividers against the real scoop and notch profiles", () => {
    const ySplit = split("y", [1, 1])
    // Scoop x ∈ [−40.8, −28.8], top 19; divider top 20.65; zBottom 8.65, u0 = −36.08 overlaps the scoop's X-span
    // yet clears its 45° ramp.
    const clear = cut(
      ySplit,
      { 0: { width: 4, widthUnit: "mm", depth: 12, depthUnit: "mm", radius: 2, offset: -26 } },
      { cellsY: 2, wallCutoutAngle: 60, scoopStyle: "chamfered", scoopRadius: 12, scoopSide: "left" }
    )
    expect(binParamErrors(clear)).toEqual([])
    const hits = cut(
      ySplit,
      { 0: { width: 4, widthUnit: "mm", depth: 12, depthUnit: "mm", radius: 2, offset: -29 } },
      { cellsY: 2, wallCutoutAngle: 60, scoopStyle: "chamfered", scoopRadius: 12, scoopSide: "left" }
    )
    expect(binParamErrors(hits).join(" ")).toMatch(/concha/)

    const sharp90Hit = cut(
      ySplit,
      { 0: { width: 4, widthUnit: "mm", depth: 13, depthUnit: "mm", radius: 0, offset: -25.85 } },
      { cellsY: 2, lip: false, wallCutoutAngle: 90, scoopStyle: "chamfered", scoopRadius: 14, scoopSide: "left" }
    )
    expect(binParamErrors(sharp90Hit).join(" ")).toMatch(/concha/)

    const round90Hit = cut(
      ySplit,
      { 0: { width: 4, widthUnit: "mm", depth: 8, depthUnit: "mm", radius: 2, offset: -33 } },
      { cellsY: 2, wallCutoutAngle: 90, scoopStyle: "chamfered", scoopRadius: 14, scoopSide: "left" }
    )
    expect(binParamErrors(round90Hit).join(" ")).toMatch(/concha/)
    const round90Clear = cut(
      ySplit,
      { 0: { width: 4, widthUnit: "mm", depth: 6, depthUnit: "mm", radius: 2, offset: -33 } },
      { cellsY: 2, wallCutoutAngle: 90, scoopStyle: "chamfered", scoopRadius: 14, scoopSide: "left" }
    )
    expect(binParamErrors(round90Clear)).toEqual([])

    // Built half-extent xct ≈ 6.706, not the nominal 10; safe zone ends at 40.8 − 1.2 = 39.6, so +31 (u1 ≈ 37.706)
    // fits while +33 (u1 ≈ 39.706) fails.
    const shallowDivOk = cut(
      ySplit,
      { 0: { width: 10, widthUnit: "mm", depth: 0.6, depthUnit: "mm", radius: 5, offset: 31 } },
      { cellsY: 2, wallCutoutAngle: 90 }
    )
    expect(binParamErrors(shallowDivOk)).toEqual([])
    const shallowDivOut = cut(
      ySplit,
      { 0: { width: 10, widthUnit: "mm", depth: 0.6, depthUnit: "mm", radius: 5, offset: 33 } },
      { cellsY: 2, wallCutoutAngle: 90 }
    )
    expect(binParamErrors(shallowDivOut).join(" ")).toMatch(/ponta ou junção/)
  })
})
