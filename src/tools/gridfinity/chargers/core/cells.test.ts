import { messageText } from "@/i18n/testing"
import type { Manifold, ManifoldToplevel } from "manifold-3d"
import { beforeAll, expect, it, vi } from "vitest"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { loadKernel } from "@/shared/geometry/kernel"
import { checkFinalMesh, exportMesh, isClosedManifold } from "@/shared/geometry/mesh"
import { scoped, type Scope } from "@/shared/geometry/scope"
import { roundedPrism } from "@/shared/geometry/shapes"
import { xorVolume } from "@/shared/test/geometry"
import { readThreeMf } from "@/shared/test/threemf"
import { DEFAULT_BASEPLATE_BUILD, buildBaseplate, seatedFootZOnBaseplate } from "../../core/baseplate"
import { DEFAULT_BIN, buildBin } from "../../core/bin"
import { EXPORT_RESOLUTION, PREVIEW_RESOLUTION } from "../../core/resolution"
import { encode } from "../worker/build"
import {
  DEFAULT_GRID,
  activeMask,
  changeCells,
  clearanceError,
  hasPlugs,
  isDefault,
  isGrid,
  keepLargest,
  layout,
  maskError,
  resize,
  setOffCells,
  type Grid,
  type PlugType,
} from "./grid"
import { buildHolder, buildHolderRegion, buildHolderRegionDirect, createHolderCellCache, previewRegions } from "./holder"
import { plugCutter } from "./plugs"

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})

const plugs: PlugType[] = ["br10", "br20", "eu", "us", "b", "jp"]

/** One string per row, back row first. "#" is a cell with a plug, "o" a cell without one, "." a removed cell. */
function draw(rows: string[], rest: Partial<Grid> = {}): Grid {
  const text = rows.join("")
  return {
    ...DEFAULT_GRID,
    columns: rows[0].length,
    rows: rows.length,
    cells: Array.from(text, (mark, i) => ({
      ...(mark === "o" ? { type: "none", turn: 0 } : { type: plugs[i % 6], turn: (i % 8) / 2 }),
      ...(mark === "." ? { off: true } : {}),
    })),
    ...rest,
  }
}

const area = (s: Scope, m: Manifold, z: number) => s.own(m.slice(z)).area()
const boxes = (s: Scope, m: Manifold, z: number) =>
  s
    .own(m.slice(z))
    .toPolygons()
    .map((loop) => {
      const [x, y] = [0, 1].map((a) => loop.map((p) => p[a]))
      return [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)].map((v) => Math.round(v * 1000) / 1000)
    })
    .sort((a, b) => a[0] - b[0] || a[1] - b[1])

it("removes and restores cells by address, keeping each plug", () => {
  const grid = changeCells(resize(DEFAULT_GRID, 3, 2), ["A1"], "eu")
  // The mask counts rows from the front: A1 is column 0 of the last row.
  const removed = setOffCells(grid, [[0, 1]])
  expect(removed.cells[0]).toEqual({ type: "eu", turn: 0.5, off: true })
  expect(activeMask(removed)).toEqual([true, true, true, false, true, true])
  expect(isGrid(JSON.parse(JSON.stringify(removed)))).toBe(true)
  expect(isGrid({ ...removed, cells: removed.cells.map((c) => ({ ...c, off: false })) })).toBe(false)
  expect(setOffCells(removed, [])).toEqual(grid)
  expect(setOffCells(removed, [[0, 1]])).toBe(removed)
  expect(changeCells(removed, ["A1"], "br20")).toBe(removed)
  expect(resize(removed, 4, 3).cells[0].off).toBe(true)
  expect(isDefault({ ...DEFAULT_GRID, grooves: true })).toBe(false)
  expect(isDefault(setOffCells(DEFAULT_GRID, [[0, 0]]))).toBe(false)
})

it("ignores the plugs and the clearance of removed cells", () => {
  const grid = draw([".o"], { clearance: 1 })
  expect(hasPlugs(grid)).toBe(false)
  expect(clearanceError(grid)).toBeUndefined()
  expect(messageText(clearanceError(setOffCells(grid, []))!)).toMatch(/folga/)
})

it("refuses an empty grid and loose parts, even when they face each other across a corner", () => {
  const cases: [string[], RegExp][] = [
    [["..", ".."], /pelo menos uma/],
    [["#.#"], /2 partes/],
    [["#.", ".#"], /2 partes/],
  ]
  for (const [rows, message] of cases) {
    const grid = draw(rows)
    const error = maskError(grid)!
    expect(messageText(error)).toMatch(message)
    expect(() => encode(wasm, grid, DEFAULT_BED_AREA, "3mf")).toThrow(expect.objectContaining({ detail: error }))
  }
  expect(messageText(maskError(draw(["#.", "..", ".#"]))!, "en")).toBe("Part split into 2 pieces. Join the pieces along their sides or keep only the largest.")
  expect(maskError(draw(["##", "#."]))).toBeUndefined()
  expect(keepLargest(draw(["#.##"])).cells.map((c) => !!c.off)).toEqual([true, true, false, false])
})

it("cuts a square inner corner that lines up with both neighbours and rounds the outer ones", () =>
  scoped((s) => {
    const m = s.own(buildHolder(wasm, draw(["o.", "oo"]), EXPORT_RESOLUTION))
    expect(m.status()).toBe("NoError")
    expect(m.genus()).toBe(0)
    const loops = s.own(m.slice(16)).toPolygons()
    expect(loops).toHaveLength(1)
    const near = (x: number, y: number) => loops[0].some((p) => Math.hypot(p[0] - x, p[1] - y) < 1e-4)
    expect(near(-0.25, -0.25)).toBe(true)
    expect(near(0, 0)).toBe(false)
    // 83.5² less a 42 mm square and five R3.75 corners.
    expect(area(s, m, 16)).toBeCloseTo(5193.2, 0)
    expect(boxes(s, m, 1)).toHaveLength(3)
  }))

const shapes: Record<string, [string[], number]> = {
  L: [["#..", "#..", "###"], 0],
  U: [["#.#", "#.#", "###"], 0],
  T: [["###", ".#.", ".#."], 0],
  plus: [[".#.", "###", ".#."], 0],
  ring: [["###", "#.#", "###"], 1],
}
it.each(Object.entries(shapes))("builds a closed %s that matches the whole-outline construction", (_, [rows, genus]) =>
  scoped((s) => {
    for (const grooves of [false, true])
      for (const footStyle of ["solid", "recessed"] as const) {
        const grid = draw(rows, { grooves, footStyle })
        const union = vi.spyOn(wasm.CrossSection, "union")
        const m = s.own(buildHolder(wasm, grid, PREVIEW_RESOLUTION))
        // The stitched path never unions outlines, so a silent fallback shows up here.
        expect(union).not.toHaveBeenCalled()
        union.mockRestore()
        const whole = { c0: 0, c1: 3, r0: 0, r1: 3 }
        const direct = s.own(buildHolderRegionDirect(wasm, grid, PREVIEW_RESOLUTION, whole))
        expect(m.status()).toBe("NoError")
        expect(m.genus()).toBe(direct.genus())
        if (footStyle === "solid") expect(m.genus()).toBe(genus)
        expect(xorVolume(m, direct) / direct.volume()).toBeLessThan(1e-6)
        const { mesh, warning } = exportMesh(m, wasm, "operations")
        expect(warning).toBeUndefined()
        expect(isClosedManifold(mesh)).toBe(true)
      }
  })
)

it.each(["solid", "recessed"] as const)("exports one part whose cells face each other across an open corner (%s feet)", (footStyle) =>
  scoped((s) => {
    for (const grooves of [false, true]) {
      const grid = draw(["oo.", "o.o", "ooo"], { grooves, footStyle })
      expect(maskError(grid)).toBeUndefined()
      const m = s.own(buildHolder(wasm, grid, EXPORT_RESOLUTION))
      expect(m.status()).toBe("NoError")
      expect(m.genus()).toBe(0)
      expect(s.own(m.slice(16)).toPolygons()).toHaveLength(1)
      // B1 and C2 round off 1.9 mm away from the grid corner between them.
      const pin = (r: number) => s.own(s.own(wasm.Manifold.cylinder(30, r, r, 64)).translate([21, 21, 0]))
      expect(Math.abs(s.own(m.intersect(pin(1.88))).volume())).toBeLessThan(1e-6)
      expect(s.own(m.intersect(pin(2))).volume()).toBeGreaterThan(0.1)
      const { items } = readThreeMf(encode(wasm, grid, DEFAULT_BED_AREA, "3mf").file.data)
      expect(items).toHaveLength(1)
      checkFinalMesh(items[0].mesh)
    }
  })
)

it("tells an inner corner from a plain inner cell with the same plug", () =>
  scoped((s) => {
    const grid = draw(["oooo", "oooo", "oooo", "ooo."])
    const union = vi.spyOn(wasm.CrossSection, "union")
    const m = s.own(buildHolder(wasm, grid, PREVIEW_RESOLUTION))
    expect(union).not.toHaveBeenCalled()
    union.mockRestore()
    const direct = s.own(buildHolderRegionDirect(wasm, grid, PREVIEW_RESOLUTION, { c0: 0, c1: 4, r0: 0, r1: 4 }))
    expect(xorVolume(m, direct) / direct.volume()).toBeLessThan(1e-6)
  }))

it("leaves room for a bin in a removed cell and seats in the same baseplate", () =>
  scoped((s) => {
    const m = s.own(buildHolder(wasm, draw(["##", "#."], { grooves: true }), PREVIEW_RESOLUTION))
    const bin = s.own(buildBin(wasm, { ...DEFAULT_BIN, cellsX: 1, cellsY: 1 }, PREVIEW_RESOLUTION))
    const overlap = (dx: number) => s.own(m.intersect(s.own(bin.translate([21 + dx, -21, 0])))).volume()
    expect(Math.abs(overlap(0))).toBeLessThan(0.001)
    expect(overlap(-0.6)).toBeGreaterThan(1)
    const p = { ...DEFAULT_BASEPLATE_BUILD, cellsX: 2, cellsY: 2 }
    const plate = s.own(buildBaseplate(wasm, p, PREVIEW_RESOLUTION))
    const z = seatedFootZOnBaseplate(p, p)
    const seated = (dx: number) => s.own(plate.intersect(s.own(m.translate([dx, 0, z])))).volume()
    expect(Math.abs(seated(0))).toBeLessThan(0.001)
    expect(seated(1)).toBeGreaterThan(1)
  }))

it("outlines each cell as a 41.5 mm bin for the top 3 mm only", () =>
  scoped((s) => {
    const m = s.own(buildHolder(wasm, draw(["oo", "oo"], { grooves: true }), EXPORT_RESOLUTION))
    expect(m.status()).toBe("NoError")
    expect(m.genus()).toBe(0)
    expect(boxes(s, m, 24.99)).toEqual([[-41.75, -41.75, 41.75, 41.75]])
    for (const z of [25.01, 27.99]) {
      expect(boxes(s, m, z)).toEqual([
        [-41.75, -41.75, -0.25, -0.25],
        [-41.75, 0.25, -0.25, 41.75],
        [0.25, -41.75, 41.75, -0.25],
        [0.25, 0.25, 41.75, 41.75],
      ])
      // Four 41.5 mm squares with R3.75 corners.
      expect(area(s, m, z)).toBeCloseTo(6840.7, 0)
    }
    expect(m.boundingBox().max[2]).toBe(28)
    const flat = s.own(buildHolder(wasm, draw(["oo", "oo"]), EXPORT_RESOLUTION))
    expect(boxes(s, flat, 27.99)).toEqual([[-41.75, -41.75, 41.75, 41.75]])
  }))

it.each(plugs)("keeps a wall between the %s seat and the groove at maximum clearance", (type) =>
  scoped((s) => {
    const cell = s.own(wasm.Manifold.cube([42, 42, 3], true))
    const top = s.own(roundedPrism(wasm, 41.5, 41.5, 3.75, 24, 29, EXPORT_RESOLUTION))
    const groove = s.own(s.own(cell.translate([0, 0, 26.5])).subtract(top))
    const cutter = s.own(plugCutter(wasm, type, 0.6, EXPORT_RESOLUTION))
    const below = s.own(cutter.trimByPlane([0, 0, -1], -28))
    for (const turn of [0, 45]) {
      const gap = s.own(below.rotate([0, 0, turn])).minGap(groove, 10)
      // Two passes of a 0.4 mm nozzle with room to spare.
      expect(gap).toBeGreaterThan(1.2)
    }
  })
)

it("strips skip empty lines and match the whole block at the seams", () =>
  scoped((s) => {
    const grid = draw(["######", "#.##.#", "#.####", "######", "......", "......"], { grooves: true })
    const regions = previewRegions(grid, 4)
    expect(regions.length).toBeGreaterThan(1)
    const strips = regions.map((r) => s.own(buildHolderRegion(wasm, grid, PREVIEW_RESOLUTION, r)))
    for (const strip of strips) {
      expect(strip.status()).toBe("NoError")
      expect(strip.isEmpty()).toBe(false)
    }
    const whole = s.own(buildHolder(wasm, grid, PREVIEW_RESOLUTION))
    const joined = s.own(wasm.Manifold.union(strips))
    // Two holes: B2–B3 and E2.
    expect(whole.genus()).toBe(2)
    expect(joined.genus()).toBe(2)
    expect(xorVolume(joined, whole) / whole.volume()).toBeLessThan(1e-6)
    regions.forEach((r, i) => {
      const direct = s.own(buildHolderRegionDirect(wasm, grid, PREVIEW_RESOLUTION, r))
      expect(xorVolume(strips[i], direct) / direct.volume()).toBeLessThan(1e-6)
    })
  }))

it("rebuilds cached cells when a neighbour goes or the groove changes", () =>
  scoped((s) => {
    const cache = createHolderCellCache()
    const volume = (grid: Grid, cells?: typeof cache) => s.own(buildHolder(wasm, grid, PREVIEW_RESOLUTION, cells)).volume()
    for (const rows of [["###", "###"], ["##.", "###"], ["##.", "##."]])
      for (const grooves of [false, true]) {
        const grid = draw(rows, { grooves })
        expect(volume(grid, cache)).toBe(volume(grid))
      }
  }))

it("centres what is left on the bed and turns it when only that fits", () => {
  const grid = draw(["...", "##.", "#.."])
  expect(layout(grid, DEFAULT_BED_AREA)).toMatchObject({ width: 83.5, depth: 83.5, at: [-21, -21], overflows: false })
  const row = draw(["..", ".#", ".#"])
  const bed = { bedWidth: 90, bedDepth: 50 }
  expect(layout(row, bed)).toMatchObject({ width: 41.5, depth: 83.5, turn: true })
  const { items } = readThreeMf(encode(wasm, row, bed, "3mf").file.data)
  expect(items).toHaveLength(1)
  checkFinalMesh(items[0].mesh)
  const extents = [0, 1, 2].map((a) => {
    const values = items[0].mesh.positions.filter((_, i) => i % 3 === a)
    return [Math.min(...values), Math.max(...values)]
  })
  expect(extents).toEqual([
    [-41.75, 41.75],
    [-20.75, 20.75],
    [0, 28],
  ])
})
