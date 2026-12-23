import type { Manifold, ManifoldToplevel } from "manifold-3d"
import { beforeAll, expect, it } from "vitest"
import { loadKernel } from "@/shared/geometry/kernel"
import { messageText } from "@/i18n/testing"
import { errorMessage } from "@/shared/errors"
import { message } from "@/shared/message"
import {
  checkFinalMesh,
  exportMesh,
  isClosedManifold,
  signedVolume,
  toMeshData,
} from "@/shared/geometry/mesh"
import { scoped, type Scope } from "@/shared/geometry/scope"
import { rawManifold } from "@/shared/geometry/raw"
import { arcSteps, roundedRectPoints, type Resolution } from "@/shared/geometry/shapes"
import { xorVolume } from "@/shared/test/geometry"
import { readThreeMf } from "@/shared/test/threemf"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import {
  DEFAULT_BASEPLATE_BUILD,
  buildBaseplate,
  seatedFootZOnBaseplate,
} from "../../core/baseplate"
import { buildBin, DEFAULT_BIN, withHeightUnits } from "../../core/bin"
import { EXPORT_RESOLUTION, PREVIEW_RESOLUTION } from "../../core/resolution"
import { buildExamples, encode } from "../worker/build"
import {
  DEFAULT_GRID,
  HEIGHT,
  UNITS,
  center,
  changeCells,
  isGrid,
  layout,
  resize,
  type PlugType,
  type Grid,
} from "./grid"
import { unsupported } from "../../core/bridgeSteps.fixtures"
import { PROFILES, plugCutter, samplePlug, seat } from "./plugs"
import {
  buildHolder,
  buildHolderRegion,
  createHolderCellCache,
  holderFoot,
  previewRegions,
} from "./holder"

function thrown(f: () => unknown, locale?: "en"): string {
  try {
    f()
  } catch (e) {
    const shown = errorMessage(e, message("chargers.errors.worker"))
    return typeof shown === "string" ? shown : messageText(shown, locale)
  }
  throw new Error("expected a throw")
}

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})

function slice(s: Scope, m: Manifold, z: number) {
  return s
    .own(m.slice(z))
    .toPolygons()
    .map((poly) => {
      const x = poly.map((p) => p[0]),
        y = poly.map((p) => p[1])
      const w = Math.max(...x) - Math.min(...x),
        d = Math.max(...y) - Math.min(...y)
      return [Math.min(...x) + w / 2, Math.min(...y) + d / 2, w, d].map(
        (v) => Math.round(v * 1000) / 1000 || 0
      )
    })
    .sort((a, b) => a[0] - b[0] || a[1] - b[1])
}
const mixed: Grid = {
  columns: 3,
  rows: 2,
  clearance: 0.35,
  footStyle: "solid",
  grooves: false,
  cells: [
    { type: "br10", turn: 0 },
    { type: "br20", turn: 1 },
    { type: "eu", turn: 0 },
    { type: "us", turn: 0 },
    { type: "b", turn: 0 },
    { type: "jp", turn: 0 },
  ],
}
it("preserves addresses on resize and edits just the selected cells", () => {
  const grid = changeCells(mixed, ["B1", "B2"], "left")
  const wider = resize(grid, 4, 3)
  expect(wider.cells[1]).toEqual({ type: "br20", turn: 1.5 })
  expect(wider.cells[5]).toEqual({ type: "b", turn: 0.5 })
  expect(wider.cells[7]).toEqual({ type: "br10", turn: 0.5 })
  expect(resize(wider, 3, 2)).toEqual(grid)
  expect(changeCells(grid, ["B1"], "none").cells[1]).toEqual({
    type: "none",
    turn: 0,
  })
  expect(changeCells(grid, ["B2"], "b")).toBe(grid)
  for (const invalid of [0, 1.5, 11]) {
    expect(thrown(() => resize(grid, invalid, 1))).toMatch(/1 e 10/)
    expect(thrown(() => resize(grid, 1, invalid))).toMatch(/1 e 10/)
  }
  expect(isGrid({ ...mixed, rows: 1 })).toBe(false)
  expect(
    isGrid({ ...DEFAULT_GRID, cells: [{ type: "invalid", turn: 0 }] })
  ).toBe(false)
  expect(thrown(() => buildHolder(wasm, { ...grid, clearance: 0.61 }, PREVIEW_RESOLUTION))).toBe("Use uma folga por lado entre 0,25 e 0,6 mm.")
  expect(thrown(() => buildHolder(wasm, { ...grid, clearance: 0.61 }, PREVIEW_RESOLUTION), "en")).toBe("Use a clearance per side from 0,25 to 0,6 mm.")
})
it("builds a closed 10 × 10 block and addresses the last cell as J10", () =>
  scoped((s) => {
    const grid = changeCells(resize(DEFAULT_GRID, 10, 10), ["J10"], "none")
    expect(grid.cells[99].type).toBe("none")
    expect(layout(grid, DEFAULT_BED_AREA).overflows).toBe(true)
    const holder = s.own(buildHolder(wasm, grid, PREVIEW_RESOLUTION))
    expect(holder.status()).toBe("NoError")
    expect(holder.genus()).toBe(0)
    expect(holder.boundingBox()).toEqual({
      min: [-209.75, -209.75, 0],
      max: [209.75, 209.75, 28],
    })
    expect(slice(s, holder, 1)).toHaveLength(100)
    expect(slice(s, holder, 16)).toHaveLength(298)
    expect(isClosedManifold(exportMesh(holder, wasm, "operations").mesh)).toBe(
      true
    )
  }))
it("starts at 45°, turns both ways and wraps through zero", () => {
  let g = DEFAULT_GRID
  for (const turn of [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 0]) {
    expect(g.cells[0].turn).toBe(turn)
    g = changeCells(g, ["A1"], "left")
  }
  expect(g).toEqual(DEFAULT_GRID)
  g = changeCells(changeCells(g, ["A1"], "right"), ["A1"], "right")
  expect(g.cells[0].turn).toBe(3.5)
  expect(changeCells(g, ["A1"], "resetRotation")).toEqual(DEFAULT_GRID)
  expect(isGrid({ ...g, cells: [{ type: "br10", turn: 0.25 }] })).toBe(false)
})
it("keeps diagonal bores aligned and adjacent example chargers apart", () =>
  scoped((s) => {
    const grid = changeCells(resize(DEFAULT_GRID, 2, 1), ["B1"], "left")
    const m = s.own(buildHolder(wasm, grid, EXPORT_RESOLUTION))
    expect(m.status()).toBe("NoError")
    expect(m.genus()).toBe(0)
    const holes = slice(s, m, 16).filter(([x]) => x < 0)
    expect(holes.map((p) => p.slice(0, 2))).toEqual([
      [-27.718, -6.718],
      [-18.879, -2.121],
      [-14.282, 6.718],
    ])
    const examples = buildExamples(wasm, new Set(["br10"]))
    const body = s.own(rawManifold(wasm, examples.body, "untrusted", true))
    const a = s.own(body.rotate([0, 0, 45]))
    const b = s.own(body.rotate([0, 0, -45]))
    const overlap = (pitch: number) =>
      s.own(a.intersect(s.own(b.translate([pitch, 0, 0])))).volume()
    expect(Math.abs(overlap(42))).toBeLessThan(0.001)
    expect(overlap(40)).toBeGreaterThan(0.1)
  }))
it("ignores inactive pin clearance until a cell has holes again", () =>
  scoped((s) => {
    const blank = changeCells({ ...DEFAULT_GRID, clearance: 1 }, ["A1"], "none")
    const m = s.own(buildHolder(wasm, blank, PREVIEW_RESOLUTION))
    expect(slice(s, m, 16)).toEqual([[0, 0, 41.5, 41.5]])
    expect(m.status()).toBe("NoError")
    expect(m.genus()).toBe(0)
    const active = changeCells(blank, ["A1"], "eu")
    expect(active.clearance).toBe(1)
    expect(thrown(() => buildHolder(wasm, active, PREVIEW_RESOLUTION))).toMatch(/folga/)
  }))
it("has six independent feet, a continuous deck, blind bores and a rotated Brazilian earth", () =>
  scoped((s) => {
    const m = s.own(buildHolder(wasm, mixed, EXPORT_RESOLUTION))
    expect(m.status()).toBe("NoError")
    expect(m.genus()).toBe(0)
    expect(m.boundingBox()).toEqual({
      min: [-62.75, -41.75, 0],
      max: [62.75, 41.75, 28],
    })
    expect(slice(s, m, 1)).toEqual(
      [-42, 0, 42].flatMap((x) => [-21, 21].map((y) => [x, y, 37.2, 37.2]))
    )
    expect(slice(s, m, 2.1)).toHaveLength(14)
    const bores = slice(s, m, 16)
    expect(bores).toHaveLength(16)
    expect(bores).toEqual(
      expect.arrayContaining([
        [-42, 18, 4.7, 4.7],
        [-51.5, 21, 4.7, 4.7],
        [-32.5, 21, 4.7, 4.7],
        [3, 21, 5.5, 5.5],
        [0, 30.5, 5.5, 5.5],
        [0, 11.5, 5.5, 5.5],
        [32.95, 21, 5.8, 4.7],
        [51.05, 21, 5.8, 4.7],
        [-48.35, -21, 2.2, 8.64],
        [-35.65, -21, 2.2, 7.05],
        [0, -27.89, 5.46, 5.46],
        [6.35, -16, 2.2, 7.05],
        [-6.35, -16, 2.2, 7.05],
        [35.65, -21, 2.2, 8.7],
        [48.35, -21, 2.2, 7],
        [0, 0, 125.5, 83.5],
      ])
    )
    expect(slice(s, m, 24)).toEqual(
      expect.arrayContaining([
        [-42, 21, 36.7, 18.2],
        [0, 21, 18.2, 36.7],
        [42, 21, 36.7, 15.1],
      ])
    )
    expect(slice(s, m, 27.55)).toContainEqual([-42, 21, 37.5, 19])
    const { mesh } = exportMesh(m, wasm, "operations")
    expect(isClosedManifold(mesh)).toBe(true)
    expect(signedVolume(mesh)).toBeCloseTo(m.volume(), 1)
  }))
it("leaves a blank cell solid and seats the feet in a baseplate", () =>
  scoped((s) => {
    const grid = changeCells(resize(DEFAULT_GRID, 2, 1), ["A1"], "none")
    const m = s.own(buildHolder(wasm, grid, PREVIEW_RESOLUTION))
    expect(slice(s, m, 16)).toHaveLength(4)
    expect(slice(s, m, 23)).toHaveLength(2)
    const p = { ...DEFAULT_BASEPLATE_BUILD, cellsX: 2, cellsY: 1 }
    const plate = s.own(buildBaseplate(wasm, p, PREVIEW_RESOLUTION))
    const height = seatedFootZOnBaseplate(p, p)
    const overlap = (dx: number) =>
      s.own(plate.intersect(s.own(m.translate([dx, 0, height])))).volume()
    expect(Math.abs(overlap(0))).toBeLessThan(0.001)
    expect(overlap(1)).toBeGreaterThan(1)
  }))
// Largest plug allowed by each drawing as [x, y, width, depth], with centre
// tolerances folded into the size; the US/CA wide blade is the nominal 7.94.
const largest: Record<
  PlugType,
  { pins?: number[][]; blades?: number[][]; face?: number[] }
> = {
  br10: {
    pins: [
      [-9.5, 0, 4.25, 4.05],
      [9.5, 0, 4.25, 4.05],
      [0, -3, 4.05, 4.35],
    ],
    face: [36, 17.5, 26.5],
  },
  br20: {
    pins: [
      [-9.5, 0, 5.05, 4.85],
      [9.5, 0, 5.05, 4.85],
      [0, -3, 4.85, 5.15],
    ],
    face: [36, 17.5, 26.5],
  },
  eu: {
    pins: [
      [-9.05, 0, 5.16, 4.06],
      [9.05, 0, 5.16, 4.06],
    ],
    face: [36, 14.4, 26.6],
  },
  us: {
    blades: [
      [-6.35, 0, 1.774, 7.94],
      [6.35, 0, 1.774, 6.6],
    ],
  },
  b: {
    blades: [
      [-6.35, 5, 1.774, 6.6],
      [6.35, 5, 1.774, 6.6],
    ],
    pins: [[0, -6.89, 4.83, 5.09]],
  },
  jp: {
    blades: [
      [-6.35, 0, 1.9, 8.2],
      [6.35, 0, 1.9, 6.6],
    ],
  },
}
it.each(Object.keys(largest) as PlugType[])(
  "takes the largest %s plug allowed by its drawing at minimum clearance",
  (type) =>
    scoped((s) => {
      const { pins = [], blades = [], face } = largest[type]
      const grid = { ...DEFAULT_GRID, clearance: 0.25 }
      const m = s.own(
        buildHolder(
          wasm,
          { ...grid, cells: [{ type, turn: 0 }] },
          EXPORT_RESOLUTION
        )
      )
      // Smallest gap on any side between a plug box and the hole box around it.
      const margin = (plug: number[], hole: number[]) =>
        Math.min(
          ...[0, 1].flatMap((a) => [
            plug[a] - plug[a + 2] / 2 - (hole[a] - hole[a + 2] / 2),
            hole[a] + hole[a + 2] / 2 - (plug[a] + plug[a + 2] / 2),
          ])
        )
      const smallest = (z: number, part = m) =>
        slice(s, part, z).sort((a, b) => a[2] - b[2])[0]
      const holes = slice(s, m, 16).filter(([, , w]) => w < 40)
      for (const pin of pins)
        expect(Math.max(...holes.map((h) => margin(pin, h)))).toBeGreaterThan(
          0.04
        )
      // A blade's corners can touch a rounded slot even when both axes clear.
      for (const [x, y, width, depth] of blades) {
        const box = s.own(wasm.Manifold.cube([width, depth, 17], true))
        const blade = s.own(box.translate([x, y, 19.5]))
        expect(m.minGap(blade, 0.1)).toBeGreaterThan(0.04)
      }
      if (face) {
        const [width, depth, across] = face
        expect(margin([0, 0, width, depth], smallest(24))).toBeGreaterThan(0.2)
        const diagonal = smallest(24, s.own(m.rotate([0, 0, 45])))
        expect(diagonal[2] - across).toBeGreaterThan(0.4)
      }
    })
)
it.each<[PlugType, number]>([
  ["br10", 22],
  ["br20", 22],
  ["eu", 22],
  ["us", 28],
  ["b", 28],
  ["jp", 28],
])("seats %s at minimum clearance and blocks a lateral shift", (type, top) =>
  scoped((s) => {
    const m = s.own(
      buildHolder(
        wasm,
        { ...DEFAULT_GRID, clearance: 0.25, cells: [{ type, turn: 0.5 }] },
        PREVIEW_RESOLUTION
      )
    )
    const { metal, collar } = samplePlug(wasm, type, PREVIEW_RESOLUTION)
    s.own(metal)
    if (collar) s.own(collar)
    const parts = (collar ? [metal, collar] : [metal]).map((part) =>
      s.own(part.rotate([0, 0, 45]))
    )
    const overlap = (dy: number, dz: number) =>
      parts.reduce((sum, part) => {
        const placed = s.own(part.translate([0, dy, top + dz]))
        return sum + s.own(m.intersect(placed)).volume()
      }, 0)
    expect(Math.abs(overlap(0, 0))).toBeLessThan(0.001)
    expect(Math.abs(overlap(0, 8))).toBeLessThan(0.001)
    expect(overlap(1, 0)).toBeGreaterThan(1)
    expect(m.status()).toBe("NoError")
    expect(m.genus()).toBe(0)
  })
)
it("exports one certified holder even with example meshes present and turns for the bed", () => {
  const grid = changeCells(resize(DEFAULT_GRID, 2, 1), ["B1"], "jp")
  const examples = buildExamples(wasm, new Set(["br10", "jp"]))
  expect(examples.plugs.br10?.collar).toBeDefined()
  expect(examples.plugs.jp?.collar).toBeUndefined()
  const bed = { bedWidth: 50, bedDepth: 90 }
  expect(layout(grid, bed).turn).toBe(true)
  expect(layout(grid, { bedWidth: 50, bedDepth: 60 }).overflows).toBe(true)
  const pkg = readThreeMf(encode(wasm, grid, bed, "3mf").file.data)
  expect(pkg.items).toHaveLength(1)
  expect(pkg.objects).toHaveLength(1)
  const { name, mesh } = pkg.items[0]
  expect(name).toBe("Porta-carregadores")
  checkFinalMesh(mesh)
  expect(isClosedManifold(mesh)).toBe(true)
  const extents = [0, 1, 2].map((a) => {
    const values = mesh.positions.filter((_, i) => i % 3 === a)
    return [Math.min(...values), Math.max(...values)]
  })
  expect(extents).toEqual([
    [-20.75, 20.75],
    [-41.75, 41.75],
    [0, 28],
  ])
  const stl = encode(wasm, grid, DEFAULT_BED_AREA, "stl")
  expect(stl.file.data.length).toBe(84 + stl.triangles * 50)
})

// Previous hull-based construction kept as the geometric reference for equivalence tests.
function referencePlugCutter(type: PlugType, gap: number, res: Resolution) {
  const { face, pins } = PROFILES[type]
  const top = seat(type)
  const arc = (
    x: number,
    y: number,
    r: number,
    z: number,
    start: number,
    end: number
  ) => {
    const steps = arcSteps(end - start, r, res)
    return Array.from({ length: steps + 1 }, (_, i): [number, number, number] => {
      const a = ((start + ((end - start) * i) / steps) * Math.PI) / 180
      return [x + r * Math.cos(a), y + r * Math.sin(a), z]
    })
  }
  const facePts = (z: number, offset: number) => {
    const f = face!
    const vertex = f.across / Math.SQRT2
    const h = f.depth / 2
    const rc = f.corner
    const rt = (vertex - f.width / 2) / (Math.SQRT2 - 1)
    const tip = f.width / 2 - rt
    const corner = vertex - h - rc * (Math.SQRT2 - 1)
    return [1, -1].flatMap((side) => {
      const base = side > 0 ? 0 : 180
      const x = side * corner
      return [
        ...arc(side * tip, 0, rt + offset, z, base - 45, base + 45),
        ...arc(x, side * (h - rc), rc + offset, z, base + 45, base + 90),
        ...arc(-x, side * (h - rc), rc + offset, z, base + 90, base + 135),
      ]
    })
  }
  return scoped((s) => {
    const hull = (...rings: [number, number, number][][]) =>
      s.own(wasm.Manifold.hull(rings.flat()))
    const cuts = pins.flatMap((pin) => {
      const depth = pin.kind === "blade" ? 19 : pin.length > 19 ? 22 : 20
      const ring = (z: number, extra = 0): [number, number, number][] => {
        if (pin.kind === "blade") {
          return roundedRectPoints(
            1.5 + 2 * (gap + extra),
            pin.width + 2 * (gap + extra),
            pin.slotRadius,
            res
          ).map(([x, y]) => [x + pin.x, y + pin.y, z])
        }
        if (pin.x !== pin.tipX) {
          const side = Math.sign(pin.x)
          return [8.5, 9.6].flatMap((x) =>
            arc(side * x, 0, pin.radius + gap + extra, z, 0, 360)
          )
        }
        return arc(pin.x, pin.y, pin.radius + gap + extra, z, 0, 360)
      }
      return [
        hull(ring(top - depth), ring(top + 0.2)),
        hull(ring(top - 0.8), ring(top + 0.3, 1.1)),
      ]
    })
    if (face) {
      const ring = (z: number, extra = 0) =>
        facePts(z, face.tolerance + gap + extra)
      cuts.push(
        hull(ring(top), ring(HEIGHT + 0.2)),
        hull(ring(HEIGHT - 0.85), ring(HEIGHT + 0.3, 1.15))
      )
    }
    return wasm.Manifold.union(cuts)
  })
}

function referenceHolder(grid: Grid, res: Resolution) {
  return scoped((s) => {
    const stock = s.own(
      buildBin(
        wasm,
        {
          ...withHeightUnits(DEFAULT_BIN, UNITS),
          cellsX: grid.columns,
          cellsY: grid.rows,
          solid: true,
          lip: false,
        },
        res
      )
    )
    const templates = new Map<PlugType, Manifold>()
    const cuts: Manifold[] = []
    grid.cells.forEach(({ type, turn }, i) => {
      if (type === "none") return
      let tool = templates.get(type)
      if (!tool) {
        tool = s.own(referencePlugCutter(type, grid.clearance, res))
        templates.set(type, tool)
      }
      const oriented = turn ? s.own(tool.rotate([0, 0, 90 * turn])) : tool
      cuts.push(s.own(oriented.translate([...center(grid, i), 0])))
    })
    return cuts.length
      ? stock.subtract(s.own(wasm.Manifold.union(cuts)))
      : s.keep(stock)
  })
}

it.each<[string, Resolution]>([
  ["preview", PREVIEW_RESOLUTION],
  ["export", EXPORT_RESOLUTION],
])(
  "matches the previous hull and whole-block construction by symmetric difference and genus (%s)",
  (_, res) =>
    scoped((s) => {
      const allTypes: PlugType[] = ["br10", "br20", "eu", "us", "b", "jp"]
      for (const type of allTypes) {
        const fast = s.own(plugCutter(wasm, type, 0.35, res))
        const ref = s.own(referencePlugCutter(type, 0.35, res))
        expect(fast.genus()).toBe(ref.genus())
        expect(xorVolume(fast, ref)).toBeLessThan(0.002)
      }
      const sample: Grid = {
        columns: 3,
        rows: 3,
        clearance: 0.35,
        footStyle: "solid",
        grooves: false,
        cells: [
          { type: "br10", turn: 0 },
          { type: "br20", turn: 0.5 },
          { type: "eu", turn: 1 },
          { type: "us", turn: 1.5 },
          { type: "b", turn: 2 },
          { type: "jp", turn: 2.5 },
          { type: "none", turn: 0 },
          { type: "br10", turn: 3 },
          { type: "eu", turn: 3.5 },
        ],
      }
      const fast = s.own(buildHolder(wasm, sample, res))
      const ref = s.own(referenceHolder(sample, res))
      expect(fast.status()).toBe("NoError")
      expect(fast.genus()).toBe(ref.genus())
      // Float32 seam stitching matches the reference within Float32 coordinate precision (~1e-6 relative).
      expect(xorVolume(fast, ref) / ref.volume()).toBeLessThan(1e-6)

      const recessed = s.own(
        buildHolder(wasm, { ...sample, footStyle: "recessed" }, res)
      )
      const square = (half: number, z: number) =>
        [-1, 1].flatMap((x) =>
          [-1, 1].map((y): [number, number, number] => [x * half, y * half, z])
        )
      // 27.6 mm wide at the bed, 19.6 mm at 4 mm.
      const frustum = s.own(
        wasm.Manifold.hull([...square(14.8, -1), ...square(9.8, 4)])
      )
      const cuts = sample.cells.flatMap(({ type, turn }, i) => {
        const at = [...center(sample, i), 0] as [number, number, number]
        const recess = s.own(frustum.translate(at))
        if (!["br10", "br20", "eu"].includes(type)) return [recess]
        const cutter = s.own(
          s.own(referencePlugCutter(type as PlugType, 0.35, res)).rotate([
            0,
            0,
            90 * turn,
          ])
        )
        const bores = s.own(s.own(cutter.slice(10)).extrude(13))
        return [recess, s.own(bores.translate([at[0], at[1], -1]))]
      })
      const opened = s.own(ref.subtract(s.own(wasm.Manifold.union(cuts))))
      expect(recessed.status()).toBe("NoError")
      expect(recessed.genus()).toBe(opened.genus())
      // The bridged steps sit between 4 and 5.24 mm and have their own test.
      const slab = s.own(
        s.own(wasm.Manifold.cube([200, 200, 1.28], true)).translate([0, 0, 4.62])
      )
      const [a, b] = [recessed, opened].map((m) => s.own(m.subtract(slab)))
      expect(xorVolume(a, b) / opened.volume()).toBeLessThan(1e-6)
      expect(s.own(recessed.subtract(opened)).volume()).toBeLessThan(0.01)
    })
)

it.each<[PlugType, number, number]>([
  // Holes through the block, loops at 5.3 mm.
  ["br10", 3, 4],
  ["br20", 3, 4],
  ["eu", 2, 3],
  ["us", 0, 1],
  ["b", 0, 1],
  ["jp", 0, 1],
])(
  "recessed foot under %s: long pins open into it, the bed band stays whole",
  (type, genus, aboveRecess) =>
    scoped((s) => {
      for (const clearance of [0.25, 0.35, 0.6])
        for (const turn of [0, 0.5]) {
          const m = s.own(
            buildHolder(
              wasm,
              {
                ...DEFAULT_GRID,
                clearance,
                footStyle: "recessed",
                cells: [{ type, turn }],
              },
              EXPORT_RESOLUTION
            )
          )
          expect(m.status()).toBe("NoError")
          expect(m.genus()).toBe(genus)
          expect(slice(s, m, 0.001).sort((a, b) => a[2] - b[2])).toEqual([
            [0, 0, 27.598, 27.598],
            [0, 0, 35.602, 35.602],
          ])
          expect(slice(s, m, 5.3)).toHaveLength(aboveRecess)
          const { mesh, warning } = exportMesh(m, wasm, "operations")
          expect(warning).toBeUndefined()
          expect(isClosedManifold(mesh)).toBe(true)
          if (!genus) continue
          const { loose, longest, layers } = unsupported(m, 4, 0.31)
          expect(loose).toEqual([])
          expect(longest).toBeLessThan(16.2)
          expect(layers).toBe(turn ? 3 : 4)
        }
      // The lowest pin tip stays 3 mm above the bed.
      const { metal, collar } = samplePlug(wasm, type, PREVIEW_RESOLUTION)
      s.own(metal)
      if (collar) s.own(collar)
      expect(metal.boundingBox().min[2] + seat(type)).toBeGreaterThan(2.999)
    })
)

it("leaves no lip where the widest bores cross the recess's slope", () =>
  scoped((s) => {
    const m = s.own(
      buildHolder(
        wasm,
        {
          ...DEFAULT_GRID,
          clearance: 0.6,
          footStyle: "recessed",
          cells: [{ type: "br20", turn: 0 }],
        },
        EXPORT_RESOLUTION
      )
    )
    // The slope alone is 24.6 mm wide here; the bores reach 9.5 + 3 mm from the centre.
    expect(slice(s, m, 1.5)).toContainEqual([0, 0, 25, 24.6])
  }))

it("seats recessed feet in a baseplate and collides 0.05 mm lower", () =>
  scoped((s) => {
    const grid: Grid = { ...resize(DEFAULT_GRID, 2, 1), footStyle: "recessed" }
    const m = s.own(buildHolder(wasm, grid, PREVIEW_RESOLUTION))
    const p = { ...DEFAULT_BASEPLATE_BUILD, cellsX: 2, cellsY: 1 }
    const plate = s.own(buildBaseplate(wasm, p, PREVIEW_RESOLUTION))
    const height = seatedFootZOnBaseplate(p, p)
    const overlap = (dz: number) =>
      s.own(plate.intersect(s.own(m.translate([0, 0, height + dz])))).volume()
    expect(Math.abs(overlap(0))).toBeLessThan(0.001)
    expect(overlap(-0.05)).toBeGreaterThan(0.1)
  }))

it("rebuilds cached cells when the foot changes", () =>
  scoped((s) => {
    const cache = createHolderCellCache()
    const solid = resize(DEFAULT_GRID, 3, 2)
    const recessed: Grid = { ...solid, footStyle: "recessed" }
    const volume = (grid: Grid, cells?: typeof cache) =>
      s.own(buildHolder(wasm, grid, PREVIEW_RESOLUTION, cells)).volume()
    const before = volume(solid, cache)
    expect(volume(recessed, cache)).toBe(volume(recessed))
    expect(before - volume(recessed)).toBeGreaterThan(12000)
    expect(volume(solid, cache)).toBe(before)
    expect(isGrid({ ...solid, footStyle: "lite" })).toBe(false)
  }))

it.each<Grid["footStyle"]>(["solid", "recessed"])(
  "preview strips match the whole holder with zero gap at the seams (%s feet)",
  (footStyle) =>
    scoped((s) => {
      const grid: Grid = {
        columns: 5,
        rows: 4,
        clearance: 0.35,
        footStyle,
        grooves: false,
        cells: Array.from({ length: 20 }, (_, i) => ({
          type: (["br10", "br20", "eu", "us", "b", "jp", "none"] as const)[i % 7],
          turn: i % 7 === 6 ? 0 : ((i % 8) / 2),
        })),
      }
      const regions = previewRegions(grid, 4)
      expect(regions.length).toBeGreaterThan(1)
      const strips = regions.map((r) =>
        s.own(buildHolderRegion(wasm, grid, PREVIEW_RESOLUTION, r))
      )
      for (const st of strips) {
        expect(st.status()).toBe("NoError")
        if (footStyle === "solid") expect(st.genus()).toBe(0)
      }
      const joined = s.own(wasm.Manifold.union(strips))
      const whole = s.own(buildHolder(wasm, grid, PREVIEW_RESOLUTION))
      expect(joined.genus()).toBe(whole.genus())
      if (footStyle === "recessed") expect(whole.genus()).toBe(24)
      expect(xorVolume(joined, whole) / whole.volume()).toBeLessThan(1e-6)

      const cache = createHolderCellCache()
      const cached = toMeshData(
        s.own(buildHolder(wasm, grid, PREVIEW_RESOLUTION, cache))
      )
      const second = toMeshData(
        s.own(buildHolder(wasm, grid, PREVIEW_RESOLUTION, cache))
      )
      const fresh = toMeshData(whole)
      expect(Array.from(cached.positions)).toEqual(Array.from(fresh.positions))
      expect(Array.from(cached.indices)).toEqual(Array.from(fresh.indices))
      expect(Array.from(second.positions)).toEqual(Array.from(fresh.positions))
      expect(Array.from(second.indices)).toEqual(Array.from(fresh.indices))
    })
)

it("joins holder foot and body by volume overlap rather than face contact", () =>
  scoped((s) => {
    const foot = s.own(holderFoot(wasm, EXPORT_RESOLUTION))
    const section = s.own(
      wasm.CrossSection.ofPolygons([
        roundedRectPoints(41.5, 41.5, 3.75, EXPORT_RESOLUTION),
      ])
    )
    const extruded = s.own(section.extrude(HEIGHT - 4.75))
    const body = s.own(extruded.translate([0, 0, 4.75]))
    const overlap = s.own(foot.intersect(body)).volume()
    // 0.5 mm tapered extension inside the body gives ~835 mm³ of real volume overlap.
    expect(overlap).toBeGreaterThan(500)
    expect(foot.boundingBox().max[2]).toBeCloseTo(5.25, 4)
  }))

it("cell cache reproduces byte-identical preview meshes and evicts when clearance changes", () =>
  scoped((s) => {
    const grid: Grid = {
      columns: 4,
      rows: 3,
      clearance: 0.35,
      footStyle: "solid",
      grooves: false,
      cells: Array.from({ length: 12 }, (_, i) => ({
        type: (["br10", "br20", "eu", "us", "b", "jp"] as const)[i % 6],
        turn: (i % 4),
      })),
    }
    const cache = createHolderCellCache()
    const fresh = toMeshData(s.own(buildHolder(wasm, grid, PREVIEW_RESOLUTION)))
    const first = toMeshData(
      s.own(buildHolder(wasm, grid, PREVIEW_RESOLUTION, cache))
    )
    expect(cache.entries.size).toBeGreaterThan(0)
    const second = toMeshData(
      s.own(buildHolder(wasm, grid, PREVIEW_RESOLUTION, cache))
    )
    expect(Array.from(first.positions)).toEqual(Array.from(fresh.positions))
    expect(Array.from(first.indices)).toEqual(Array.from(fresh.indices))
    expect(Array.from(second.positions)).toEqual(Array.from(fresh.positions))
    expect(Array.from(second.indices)).toEqual(Array.from(fresh.indices))

    // Changing clearance clears previous scope entries and rebuilds with the new clearance.
    const wider = { ...grid, clearance: 0.45 }
    const freshWider = toMeshData(
      s.own(buildHolder(wasm, wider, PREVIEW_RESOLUTION))
    )
    const cachedWider = toMeshData(
      s.own(buildHolder(wasm, wider, PREVIEW_RESOLUTION, cache))
    )
    expect(cache.scopeKey).toContain("0.45")
    expect(Array.from(cachedWider.positions)).toEqual(
      Array.from(freshWider.positions)
    )
    expect(Array.from(cachedWider.indices)).toEqual(
      Array.from(freshWider.indices)
    )
  }))

function referenceSamplePlug(type: PlugType, res: Resolution) {
  const { face, pins } = PROFILES[type]
  const arc = (
    cx: number,
    cy: number,
    r: number,
    z: number,
    from: number,
    to: number
  ) => {
    const steps = arcSteps(to - from, r, res)
    return Array.from({ length: steps + 1 }, (_, i): [number, number, number] => {
      const a = ((from + ((to - from) * i) / steps) * Math.PI) / 180
      return [cx + r * Math.cos(a), cy + r * Math.sin(a), z]
    })
  }
  const facePts = (z: number) => {
    const f = face!
    const vertex = f.across / Math.SQRT2
    const h = f.depth / 2
    const rc = f.corner
    const rt = (vertex - f.width / 2) / (Math.SQRT2 - 1)
    const tip = f.width / 2 - rt
    const corner = vertex - h - rc * (Math.SQRT2 - 1)
    return [1, -1].flatMap((side) => {
      const base = side > 0 ? 0 : 180
      const x = side * corner
      return [
        ...arc(side * tip, 0, rt, z, base - 45, base + 45),
        ...arc(x, side * (h - rc), rc, z, base + 45, base + 90),
        ...arc(-x, side * (h - rc), rc, z, base + 90, base + 135),
      ]
    })
  }
  const collarH = 18
  return scoped((s) => {
    const metal = pins.map((pin) => {
      if (pin.kind === "blade") {
        const ring = (z: number, inset = 0) =>
          roundedRectPoints(1.5 - inset, pin.width - 2 * inset, 0.15, res).map(
            ([x, y]): [number, number, number] => [x + pin.x, y + pin.y, z]
          )
        const blade = s.own(
          wasm.Manifold.hull([...ring(0), ...ring(-16.4), ...ring(-17, 0.5)])
        )
        const bore = s.own(wasm.Manifold.cylinder(4, 1.5, 1.5, 20, true))
        const rotated = s.own(bore.rotate([0, 90, 0]))
        return s.own(
          blade.subtract(s.own(rotated.translate([pin.x, pin.y, -11.7])))
        )
      }
      const { x, y, radius, length, tipX } = pin
      const ring = (z: number, r: number) =>
        arc(x + (tipX - x) * (-z / length), y, r, z, 0, 360)
      const end = Array.from({ length: 5 }, (_, i) => {
        const a = (i * Math.PI) / 8
        return ring(-length + radius * (1 - Math.sin(a)), radius * Math.cos(a))
      })
      return s.own(wasm.Manifold.hull([...ring(0, radius), ...end.flat()]))
    })
    const collar = face
      ? s.own(wasm.Manifold.hull([...facePts(0), ...facePts(collarH)]))
      : null
    return {
      metal: wasm.Manifold.union(metal),
      collar: collar ? s.keep(collar) : null,
    }
  })
}

it("samplePlug matches the previous hull reference with literal component genera for all six plug types", () =>
  scoped((s) => {
    // Literal component genera (0 = round pin, 1 = blade with Ø3 mm bore) and collar presence.
    const expected: Record<PlugType, { genera: number[]; collar: boolean }> = {
      br10: { genera: [0, 0, 0], collar: true },
      br20: { genera: [0, 0, 0], collar: true },
      eu: { genera: [0, 0], collar: true },
      us: { genera: [1, 1], collar: false },
      b: { genera: [0, 1, 1], collar: false },
      jp: { genera: [1, 1], collar: false },
    }
    for (const [type, spec] of Object.entries(expected) as [
      PlugType,
      { genera: number[]; collar: boolean },
    ][]) {
      const { metal, collar } = samplePlug(wasm, type, PREVIEW_RESOLUTION)
      const ref = referenceSamplePlug(type, PREVIEW_RESOLUTION)
      s.own(metal)
      s.own(ref.metal)
      if (collar) s.own(collar)
      if (ref.collar) s.own(ref.collar)

      expect(metal.status()).toBe("NoError")
      expect(isClosedManifold(toMeshData(metal))).toBe(true)
      const shells = metal.decompose().map((part) => s.own(part))
      expect(shells.map((part) => part.genus()).sort((a, b) => a - b)).toEqual(
        spec.genera
      )
      expect(metal.genus()).toBe(ref.metal.genus())
      // Round-pin ring phase differs slightly from the hull reference (~0.0175 mm³ max on BR10).
      expect(xorVolume(metal, ref.metal)).toBeLessThan(0.025)

      if (spec.collar) {
        expect(collar).not.toBeNull()
        expect(collar!.status()).toBe("NoError")
        expect(collar!.genus()).toBe(0)
        expect(isClosedManifold(toMeshData(collar!))).toBe(true)
        expect(xorVolume(collar!, ref.collar!)).toBeLessThan(0.002)
      } else {
        expect(collar).toBeNull()
      }
    }
  }))
