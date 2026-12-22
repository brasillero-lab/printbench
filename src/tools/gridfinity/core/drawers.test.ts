import type { Manifold, ManifoldToplevel } from "manifold-3d"
import { afterEach, beforeAll, describe, expect, it } from "vitest"
import { messageText } from "@/i18n/testing"

import { loadKernel } from "@/shared/geometry/kernel"
import { exportMesh, isClosedManifold } from "@/shared/geometry/mesh"
import { applyAffine, type Affine, type MeshData } from "@/shared/geometry/stl"
import { EXPORT_RESOLUTION, PREVIEW_RESOLUTION } from "./resolution"
import { DEFAULT_BIN, buildBin } from "./bin"
import { DEFAULT_BASEPLATE, buildBaseplate, withBedArea } from "./baseplate"
import { rawManifold } from "@/shared/geometry/raw"
import { loftSections, roundedPrism } from "@/shared/geometry/shapes"
import { receiverSections } from "./baseplate"
import { xorVolume } from "@/shared/test/geometry"
import {
  DEFAULT_DRAWERS,
  buildDrawer,
  buildDrawerFloor,
  buildDrawersParts,
  disposeDrawersRefCache,
  drawersErrors as drawersErrorsMessages,
  drawersPlan,
  withDrawersBedArea,
  type DrawersBuild,
  type DrawersParams,
  type DrawersPiece,
  type DrawersRefCache,
} from "./drawers"
import { certified } from "./project/diagnostics"
import { partObjects } from "./project/objects"
import { analyze } from "./project/rules"
import { decodePartSnapshot, snapshotPart } from "./project/snapshot"
import { buildPart, createBuildCaches, disposeBuildCaches } from "@/tools/gridfinity/worker/build"
import { objectManifest } from "@/tools/gridfinity/worker/jobs"
import { encodePartExport } from "@/tools/gridfinity/worker/sets"

const drawersErrors = (...args: Parameters<typeof drawersErrorsMessages>) => drawersErrorsMessages(...args).map((m) => messageText(m))

// Literals from the spec and our conventions:
// - drawer inside 42·4 + 0.25 = 168.25 × 42·3 + 0.25 = 126.25 (spec pitch), walls 2 → 172.25 × 130.25;
// - height 2 floor + 0.25 seat (Frame top 5 − 4.75 foot, spec) + 7·3 + 4.4 lip (spec) + 0.25 = 27.9;
// - bay + 2·0.25 → 172.75; + 0.25 behind → 130.5; height + 0.5 + 1.5 stop = 29.9;
// - chest 172.75 + 2·2 = 176.75 × 130.5 + 2 = 132.5 × 3·29.9 + 4·2 = 97.7.
let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})
const owned: { delete(): void }[] = []
afterEach(() => {
  for (const m of owned.splice(0)) m.delete()
})
const own = <T extends { delete(): void }>(m: T): T => {
  owned.push(m)
  return m
}
const bed260 = (patch: Partial<DrawersParams> = {}): DrawersBuild =>
  withDrawersBedArea({ ...DEFAULT_DRAWERS, ...patch })
const parts = (p: DrawersBuild, preview = true): DrawersPiece[] => {
  const out = buildDrawersParts(
    wasm,
    p,
    preview ? PREVIEW_RESOLUTION : EXPORT_RESOLUTION,
    preview
  )
  for (const piece of out) own(piece.solid)
  return out
}
const overlap = (a: Manifold, b: Manifold) => own(a.intersect(b)).volume()
const area = (m: Manifold, z: number) => {
  const cs = m.slice(z)
  try {
    return cs.area()
  } finally {
    cs.delete()
  }
}
const rounded = (w: number, d: number, r: number) =>
  w * d - (4 - Math.PI) * r * r

describe("plan", () => {
  it("default sizes", () => {
    const p = drawersPlan(bed260())
    expect([p.innerW, p.innerD, p.outerW, p.outerD]).toEqual([
      168.25, 126.25, 172.25, 130.25,
    ])
    expect(p.heights.map((h) => +h.toFixed(6))).toEqual([27.9, 27.9, 27.9])
    expect([p.bayW, p.bayD, +p.bayH[0].toFixed(6)]).toEqual([
      172.75, 130.5, 29.9,
    ])
    expect([p.chestW, p.chestD, +p.chestH.toFixed(6)]).toEqual([
      176.75, 132.5, 97.7,
    ])
    // 0.75 · 130.25 + 4 wedge.
    expect(p.shoulder).toBeCloseTo(101.6875, 9)
    expect(p.handleW).toBe(80)
  })

  it("a flat floor and a 1 × 1 grid both seat the foot on the floor: 2 + 21 + 4.4 + 0.25", () => {
    expect(+drawersPlan(bed260({ floor: "flat" })).heights[0].toFixed(6)).toBe(
      27.65
    )
    expect(
      +drawersPlan(bed260({ cellsX: 1, cellsY: 1 })).heights[0].toFixed(6)
    ).toBe(27.65)
  })

  it("the default fits the 260 mm bed lying down, and object counts follow the grid", () => {
    expect(drawersErrors(bed260())).toEqual([])
    expect(
      partObjects(
        {
          kind: "drawers",
          params: { ...DEFAULT_DRAWERS, columns: 2, rows: [2, 3] },
        },
        { bedWidth: 400, bedDepth: 400 }
      )?.total
    ).toBe(5)
  })
})

describe("drawer solid", () => {
  const drawer = (
    patch: Partial<DrawersParams> = {},
    res = EXPORT_RESOLUTION
  ) => own(buildDrawer(wasm, bed260(patch), 3, res))

  it("is one closed solid of genus 0, with or without the stop and the grid", () => {
    for (const patch of [{}, { stop: false }, { floor: "flat" as const }]) {
      const d = drawer(patch)
      expect(d.status()).toBe("NoError")
      expect(d.genus()).toBe(0)
      const { mesh } = exportMesh(d, wasm, "operations", true)
      expect(isClosedManifold(mesh)).toBe(true)
    }
  })

  it("slices: 12 receivers in the floor, the ring above, the pull below the rim", () => {
    const d = drawer()
    const outer = rounded(172.25, 130.25, 6)
    // Spec receiver 0.1 above the floor top: 42 − 2·2.85 = 36.3, radius 4 − 2.85 = 1.15.
    expect(area(d, 2.1)).toBeCloseTo(outer - 12 * rounded(36.3, 36.3, 1.15), 0)
    expect(area(d, 27.8)).toBeCloseTo(outer - rounded(168.25, 126.25, 4), 0)
    // The pull: 80 wide, 10 out of the front, its top 0.5 below the rim.
    expect(area(d, 27.0) - area(d, 27.8)).toBeCloseTo(800, 0)
    expect(area(d, 27.6)).toBeCloseTo(area(d, 27.8), 6)
  })

  it("the stop chamfers (legs 1.5 + 2·0.25 = 2) take (2 − z) off each bottom edge as far as the shoulder", () => {
    const withStop = drawer()
    const without = drawer({ stop: false })
    // At z = 1: a 1.0 strip along 101.6875 − 6 of straight side, plus the half segment of the R6 corner beyond 5.
    const segment = (36 * Math.acos(5 / 6) - 5 * Math.sqrt(36 - 5 ** 2)) / 2
    expect(area(without, 1) - area(withStop, 1)).toBeCloseTo(
      2 * (1.0 * (101.6875 - 6) + segment),
      0
    )
    expect(area(without, 2.05)).toBeCloseTo(area(withStop, 2.05), 6)
  })

  it("the grid floor equals a 4 × 3 Frame baseplate fitted to 168.25 × 126.25, raised onto the 2 floor", () => {
    const d = drawer()
    const plate = own(
      buildBaseplate(
        wasm,
        withBedArea({
          ...DEFAULT_BASEPLATE,
          cellsX: 4,
          cellsY: 3,
          fitWidth: 168.25,
          fitDepth: 126.25,
        }),
        EXPORT_RESOLUTION
      )
    )
    const raised = own(plate.translate([0, 0, 2]))
    // Inside the drawer wall, between the floor top and the frame top (5, spec's ~5).
    const clip = own(
      roundedPrism(wasm, 168.25, 126.25, 4, 2.001, 6.999, EXPORT_RESOLUTION)
    )
    expect(
      xorVolume(own(d.intersect(clip)), own(raised.intersect(clip)))
    ).toBeLessThan(1e-3)
  })

  it("the grid floor is the baseplate receiver: a real 2 × 1 × 3 bin seats with its lip under the rim", () => {
    const d = drawer()
    const bin = own(
      buildBin(
        wasm,
        { ...DEFAULT_BIN, cellsX: 2, cellsY: 1, heightUnits: 3 },
        PREVIEW_RESOLUTION
      )
    )
    // Over cells 0–1 of row 0: x = −42, y = −42; the foot bottom 0.25 above the floor top at 2.
    const seated = own(bin.translate([-42, -42, 2.25]))
    expect(overlap(d, seated)).toBeLessThan(1e-6)
    expect(seated.boundingBox().max[2]).toBeLessThanOrEqual(27.9 - 0.25 + 1e-9)
    expect(overlap(d, own(seated.translate([0, 0, -0.1])))).toBeGreaterThan(1)
    expect(overlap(d, own(seated.translate([0.4, 0, 0])))).toBeGreaterThan(0.1)
  })
})

describe("construction", () => {
  // One outer solid minus one batched cutter (cavity, receivers, chamfers).
  function oneBoolean(p: DrawersParams, u: number): Manifold {
    const { Manifold, CrossSection } = wasm
    const plan = drawersPlan(p)
    const h = plan.heights[p.rows.indexOf(u)]
    const yf = -plan.outerD / 2
    const extrude = (
      pts: [number, number][],
      length: number,
      rotate: [number, number, number]
    ) => own(own(own(new CrossSection([pts])).extrude(length)).rotate(rotate))
    const e = p.drawerWall / 2
    const top = h - 0.5
    const pull = own(
      extrude(
        [
          [yf + e, top - p.drawerWall - p.handleDepth - e],
          [yf + e, top],
          [yf - p.handleDepth, top],
          [yf - p.handleDepth, top - p.drawerWall],
        ],
        plan.handleW,
        [90, 0, 90]
      ).translate([-plan.handleW / 2, 0, 0])
    )
    const outer = own(
      Manifold.union([
        own(
          roundedPrism(
            wasm,
            plan.outerW,
            plan.outerD,
            plan.outerRadius,
            0,
            h,
            EXPORT_RESOLUTION
          )
        ),
        pull,
      ])
    )
    const cutters = [
      own(
        roundedPrism(
          wasm,
          plan.innerW,
          plan.innerD,
          4,
          plan.floorTop,
          h + 1,
          EXPORT_RESOLUTION
        )
      ),
    ]
    const cell = own(
      loftSections(
        wasm,
        receiverSections(0.35, p.drawerWall),
        EXPORT_RESOLUTION
      )
    )
    if (p.floor === "grid")
      for (let ix = 0; ix < p.cellsX; ix++)
        for (let iy = 0; iy < p.cellsY; iy++)
          cutters.push(
            own(
              cell.translate([
                (ix - (p.cellsX - 1) / 2) * 42,
                (iy - (p.cellsY - 1) / 2) * 42,
                0,
              ])
            )
          )
    const c = p.stopHeight + 2 * p.chestClearance
    const x = plan.outerW / 2
    const right = own(
      extrude(
        [
          [x - c - 1, -1],
          [x + 1, -1],
          [x + 1, c + 1],
        ],
        plan.shoulder + 1,
        [90, 0, 0]
      ).translate([0, yf + plan.shoulder, 0])
    )
    cutters.push(right, own(right.mirror([1, 0, 0])))
    return own(outer.subtract(own(Manifold.union(cutters))))
  }

  it("the shared floor joined to a wall ring equals one boolean on the whole drawer", () => {
    for (const patch of [
      {},
      { floor: "flat" as const, rows: [1, 3] },
      { cellsX: 1, cellsY: 2, rows: [2, 6] },
    ]) {
      const p = bed260(patch)
      for (const u of p.rows) {
        const now = own(buildDrawer(wasm, p, u, EXPORT_RESOLUTION))
        const before = oneBoolean(p, u)
        expect(xorVolume(now, before)).toBeLessThan(1e-3)
        expect(now.genus()).toBe(before.genus())
      }
    }
  })
})

describe("chest and drawers together", () => {
  it("each drawer sits closed in its bay without touching the chest; 0.1 past the clearance collides", () => {
    const [chest, ...drawers] = parts(bed260())
    expect(chest.solid.status()).toBe("NoError")
    expect(chest.solid.genus()).toBe(0)
    for (const d of drawers) {
      expect(overlap(chest.solid, d.solid)).toBeLessThan(1e-6)
      expect(
        overlap(chest.solid, own(d.solid.translate([0.35, 0, 0])))
      ).toBeGreaterThan(0.1)
      expect(
        overlap(chest.solid, own(d.solid.translate([0, 0, -0.1])))
      ).toBeGreaterThan(0.1)
    }
    for (let i = 0; i < drawers.length; i++)
      for (let j = i + 1; j < drawers.length; j++)
        expect(overlap(drawers[i].solid, drawers[j].solid)).toBe(0)
  })

  it("the stop: a drawer slides out 75 % (97.6875), not 0.2 more; lifted 1.5 it comes out", () => {
    const [chest, , middle] = parts(bed260())
    const at = (y: number, z = 0) =>
      overlap(chest.solid, own(middle.solid.translate([0, y, z])))
    expect(at(-97.6875)).toBeLessThan(1e-6)
    expect(at(-97.6875 - 0.2)).toBeGreaterThan(0.01)
    expect(at(-97.6875 - 0.2, 1.5)).toBeLessThan(1e-6)
    expect(at(-140, 1.5)).toBeLessThan(1e-6)
    const [loose, , drawer] = parts(bed260({ stop: false }))
    expect(
      overlap(loose.solid, own(drawer.solid.translate([0, -140, 0])))
    ).toBeLessThan(1e-6)
  })

  it("rails: a 2 shelf whose middle is cut, leaving 10 at each side and at the back", () => {
    const p = drawersPlan(bed260())
    const [chest] = parts(bed260())
    const [full] = parts(bed260({ railWidth: 0 }))
    // Shelf between rows 1 and 2 at z = 33.9 − 1.
    const z = p.rowZ[1] - 1
    expect(area(full.solid, z)).toBeCloseTo(176.75 * 132.5, 3)
    expect(area(full.solid, z) - area(chest.solid, z)).toBeCloseTo(
      (172.75 - 20) * (130.5 - 10),
      3
    )
  })

  it("print orientation: the chest lies on its back, drawers stand at the origin, copies reuse the first mesh", () => {
    const [chest, ...drawers] = parts(bed260({ rows: [3, 2, 3] }), false)
    const box = chest.solid.boundingBox()
    const corners = [box.min, box.max].map((c) =>
      applyAffine(chest.transform!, [c[0], c[1], c[2]])
    )
    const zs = corners.map((c) => c[2]).sort((a, b) => a - b)
    expect(zs[0]).toBeCloseTo(0, 9)
    expect(zs[1]).toBeCloseTo(132.5, 9)
    for (const d of drawers) {
      const b = d.solid.boundingBox()
      expect(b.min[2]).toBeCloseTo(0, 9)
      expect(b.min[0] + b.max[0]).toBeCloseTo(0, 9)
    }
    expect(drawers.map((d) => d.sameAs)).toEqual([undefined, undefined, 1])
  })

  it("the worker pipeline: manifest, closed meshes and one 3MF", () => {
    const part = {
      kind: "drawers" as const,
      params: withDrawersBedArea(
        { ...DEFAULT_DRAWERS, columns: 2, rows: [2, 3] },
        { bedWidth: 400, bedDepth: 400 }
      ),
    }
    expect(
      objectManifest({ part, quality: "export" }).map((e) => e.key)
    ).toEqual(["chest", "drawer:1-1", "drawer:2-1", "drawer:1-2", "drawer:2-2"])
    const built = buildPart(wasm, { part, quality: "export" })
    expect(built.parts.map((p) => p.name)).toEqual([
      "Gaveteiro Gridfinity 4×3, 4 gavetas — móvel",
      "Gaveteiro Gridfinity 4×3, 4 gavetas — gaveta 2 u (col 1, lin 1)",
      "Gaveteiro Gridfinity 4×3, 4 gavetas — gaveta 2 u (col 2, lin 1)",
      "Gaveteiro Gridfinity 4×3, 4 gavetas — gaveta 3 u (col 1, lin 2)",
      "Gaveteiro Gridfinity 4×3, 4 gavetas — gaveta 3 u (col 2, lin 2)",
    ])
    for (const p of built.parts) expect(isClosedManifold(p.mesh)).toBe(true)
    expect(built.parts[2].mesh).toBe(built.parts[1].mesh)
    expect(
      encodePartExport(part, built.parts, "3mf", [400, 400]).file.filename
    ).toBe("drawers-4x3-2x2.3mf")
  })
})

describe("validation", () => {
  const errors = (
    patch: Partial<DrawersParams>,
    bedArea = { bedWidth: 260, bedDepth: 260 }
  ) => drawersErrors({ ...DEFAULT_DRAWERS, ...patch, ...bedArea })

  it("refuses with pt-BR messages", () => {
    expect(errors({ cellsX: 1.5 })).toEqual([
      "As gavetas usam células inteiras (mínimo 1 × 1).",
    ])
    expect(errors({ columns: 5 })).toEqual([
      "O gaveteiro tem de 1 a 4 colunas.",
    ])
    expect(
      drawersErrorsMessages({ ...DEFAULT_DRAWERS, columns: 5, bedWidth: 260, bedDepth: 260 }).map((m) => messageText(m, "en"))
    ).toEqual(["The drawers cabinet has 1 to 4 columns."])
    expect(errors({ rows: [] })).toEqual([
      "O gaveteiro tem de 1 a 8 gavetas por coluna, cada uma com pelo menos 1 unidade (7 mm) de altura.",
    ])
    expect(errors({ rows: [3, 0.5] })).toEqual([
      "O gaveteiro tem de 1 a 8 gavetas por coluna, cada uma com pelo menos 1 unidade (7 mm) de altura.",
    ])
    expect(errors({ drawerWall: 0.8 })).toEqual([
      "Paredes do gaveteiro e das gavetas precisam de pelo menos 0,9 mm.",
    ])
    expect(errors({ chestClearance: 2.5 })).toEqual([
      "As folgas do gaveteiro ficam entre 0 e 2 mm.",
    ])
    expect(errors({ stopHeight: 4 })).toEqual([
      "A trava fica entre 0,6 e 3 mm, e a abertura entre 50 % e 90 % da gaveta.",
    ])
    expect(errors({ handleDepth: 40 })).toEqual([
      "A saliência do puxador fica entre 4 e 30 mm.",
    ])
    // 0.25 side + (1.5 + 2·0.25) chamfer + 1 = 3.25; min(172.75 / 2, 130.5) − 1 = 85.375.
    expect(errors({ railWidth: 2 })).toEqual([
      "Trilho de 2 mm: use 0 (prateleira cheia) ou de 3,3 a 85,3 mm.",
    ])
    // (2·1 − 2)/√2 = 0 < 0.9; at most 2·1 − 2·0.25 − 0.9·√2 = 0.227.
    expect(errors({ drawerWall: 1 })).toEqual([
      "A trava de 1,5 mm corta demais a quina da gaveta: aumente a parede ou reduza a trava (máx. 0,22 mm).",
    ])
    // 1 cell deep: the shoulder stays 6 (rear corner) + 1 ahead of the back: at most (46.25 − 6 − 1 − 4) / 46.25 = 76.2 %.
    expect(errors({ cellsY: 1, maxOpen: 0.9 })).toEqual([
      "Numa gaveta de 46,25 mm de fundo a abertura de 90 % não deixa ombro para a trava: no máximo 76 %.",
    ])
    expect(errors({ handleWidth: 170 })).toEqual([
      "O puxador (170 mm) não cabe na frente da gaveta (máx. 160,25 mm).",
    ])
    // 1 u flat: 2 + 7 + 4.4 + 0.25 = 13.65 < 0.5 + 12 + 2 = 14.5.
    expect(errors({ floor: "flat", rows: [1, 3], handleDepth: 12 })).toEqual([
      "A aba do puxador (14,5 mm de altura) é mais alta que a gaveta de 1 u (13,65 mm): reduza a saliência.",
    ])
  })

  it("treats an oversized chest or drawer as a bed warning (renders & exports single file, blocks per-bed zip)", () => {
    // 2 columns: 2·172.75 + 3·2 = 351.5 wide > 260, yet geometrically valid.
    expect(errors({ columns: 2 })).toEqual([])
    const wide = analyze({ kind: "drawers", params: { ...DEFAULT_DRAWERS, columns: 2 } }, { bedWidth: 260, bedDepth: 260 })
    expect(certified(wide, "preview")).toBe(true)
    expect(certified(wide, "export")).toBe(true)
    expect(certified(wide, "beds")).toBe(false)
    expect(wide.diagnostics.some((d) => d.rule === "project.bed" && d.severity === "warning")).toBe(true)

    expect(errors({ cellsX: 6, cellsY: 6 })).toEqual([])
    const big = analyze({ kind: "drawers", params: { ...DEFAULT_DRAWERS, cellsX: 6, cellsY: 6 } }, { bedWidth: 260, bedDepth: 260 })
    expect(certified(big, "preview")).toBe(true)
    expect(certified(big, "export")).toBe(true)
    expect(certified(big, "beds")).toBe(false)
    expect(big.diagnostics.some((d) => d.rule === "project.bed" && d.severity === "warning")).toBe(true)
  })
})

describe("print orientation, STL layout and the limits of the accepted values", () => {
  // Faces facing down more steeply than 45° in print orientation, off the bed (mm²).
  function steepDownward(mesh: MeshData, t?: Affine): number {
    const p = mesh.positions
    const v = (i: number) => {
      const q: [number, number, number] = [p[3 * i], p[3 * i + 1], p[3 * i + 2]]
      return t ? applyAffine(t, q) : q
    }
    let total = 0
    for (let k = 0; k < mesh.indices.length; k += 3) {
      const [a, b, c] = [
        v(mesh.indices[k]),
        v(mesh.indices[k + 1]),
        v(mesh.indices[k + 2]),
      ]
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
      const w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
      const n = [
        u[1] * w[2] - u[2] * w[1],
        u[2] * w[0] - u[0] * w[2],
        u[0] * w[1] - u[1] * w[0],
      ]
      const len = Math.hypot(n[0], n[1], n[2])
      if (len === 0) continue
      const onBed = Math.max(a[2], b[2], c[2]) < 1e-6
      if (!onBed && n[2] / len < -Math.SQRT1_2 - 1e-3) total += len / 2
    }
    return total
  }

  it("every downward face of the chest and the drawers is at 45° or less in print orientation", () => {
    for (const patch of [
      {},
      { stopHeight: 3, chestClearance: 1, drawerWall: 3.5, railWidth: 0 },
    ]) {
      for (const piece of parts(bed260(patch), false)) {
        const { mesh } = exportMesh(piece.solid, wasm, "operations", false)
        expect(steepDownward(mesh, piece.transform)).toBeLessThan(1e-6)
      }
    }
  })

  it("the default STL export lays the objects apart, as the 3MF does", () => {
    const part = { kind: "drawers" as const, params: bed260() }
    const built = buildPart(wasm, { part, quality: "export" })
    expect(
      encodePartExport(part, built.parts, "stl", [260, 260]).file.filename
    ).toBe("drawers-4x3-1x3.stl")
  })

  it("rails are limited by the bay depth too: 5 × 1 with a 48 rail is refused before building", () => {
    // 1 cell deep: bay 42 + 0.25 + 4 + 0.25 = 46.5; the slot needs 1 of depth: rail ≤ 45.5.
    expect(
      drawersErrors({
        ...DEFAULT_DRAWERS,
        cellsX: 5,
        cellsY: 1,
        railWidth: 48,
        bedWidth: 260,
        bedDepth: 260,
      })
    ).toEqual([
      "Trilho de 48 mm: use 0 (prateleira cheia) ou de 3,3 a 45,5 mm.",
    ])
    const [chest] = parts(bed260({ cellsX: 5, cellsY: 1, railWidth: 45.5 }))
    expect(chest.solid.status()).toBe("NoError")
    expect(chest.solid.volume()).toBeGreaterThan(0)
  })

  // Catches at maxOpen · depth, not 0.2 further, and comes out lifted by the stop height (row 2, on the rails).
  function catches(patch: Partial<DrawersParams>) {
    const p = withDrawersBedArea(
      { ...DEFAULT_DRAWERS, rows: [1, 1], ...patch },
      { bedWidth: 400, bedDepth: 400 }
    )
    if (drawersErrors(p).length) return null
    const plan = drawersPlan(p)
    const [chest, , upper] = parts(p)
    const at = (y: number, z = 0) =>
      overlap(chest.solid, own(upper.solid.translate([0, y, z])))
    const travel = p.maxOpen * plan.outerD
    return {
      free: at(-travel),
      caught: at(-travel - 0.2),
      lifted: at(-travel - 0.2, p.stopHeight),
      out: at(-(plan.outerD + 1), p.stopHeight),
    }
  }

  it("the stop holds with a wide side clearance and a low wedge (1 and 0.6)", () => {
    const r = catches({ chestClearance: 1, stopHeight: 0.6 })!
    expect(r.free).toBeLessThan(1e-6)
    expect(r.caught).toBeGreaterThan(1e-3)
    expect(r.lifted).toBeLessThan(1e-6)
  })

  it("a 1 × 1 drawer refuses an opening whose shoulder falls in the rounded rear corner", () => {
    // Shoulder at most 46.25 − 6 (corner) − 1 behind the front, minus the 4 wedge: (46.25 − 11) / 46.25 = 76.2 %.
    expect(
      drawersErrors({
        ...DEFAULT_DRAWERS,
        cellsX: 1,
        cellsY: 1,
        maxOpen: 0.89,
        bedWidth: 260,
        bedDepth: 260,
      })
    ).toEqual([
      "Numa gaveta de 46,25 mm de fundo a abertura de 89 % não deixa ombro para a trava: no máximo 76 %.",
    ])
    const r = catches({ cellsX: 1, cellsY: 1, maxOpen: 0.76 })!
    expect(r.caught).toBeGreaterThan(1e-3)
  })

  it(
    "every accepted extreme of clearance, stop height and opening catches and releases",
    { tags: ["deep"] },
    () => {
      let accepted = 0
      for (const size of [
        { cellsX: 1, cellsY: 1 },
        { cellsX: 2, cellsY: 3 },
      ]) {
        for (const chestClearance of [0, 0.25, 1, 2]) {
          for (const stopHeight of [0.6, 1.5, 3]) {
            for (const maxOpen of [0.5, 0.76, 0.9]) {
              for (const drawerWall of [2, 4]) {
                const r = catches({
                  ...size,
                  chestClearance,
                  stopHeight,
                  maxOpen,
                  drawerWall,
                  railWidth: 0,
                })
                if (!r) continue
                accepted++
                expect(r.free).toBeLessThan(1e-6)
                expect(r.caught).toBeGreaterThan(1e-3)
                expect(r.lifted).toBeLessThan(1e-6)
                expect(r.out).toBeLessThan(1e-6)
              }
            }
          }
        }
      }
      expect(accepted).toBeGreaterThan(40)
    }
  )
})

describe("saved format", () => {
  it("round-trips and refuses a wrong field", () => {
    const snap = snapshotPart(
      { kind: "drawers", params: { ...DEFAULT_DRAWERS, rows: [2, 6] } },
      { now: new Date("2026-12-10T00:00:00Z") }
    )
    expect(snap.name).toBe("Gaveteiro 4×3, 2 gavetas")
    expect(decodePartSnapshot(JSON.parse(JSON.stringify(snap)))).toEqual(snap)
    expect(() =>
      decodePartSnapshot({ ...snap, params: { ...snap.params, floor: "mesh" } })
    ).toThrow(/params\.floor/)
    expect(() =>
      decodePartSnapshot({ ...snap, params: { ...snap.params, rows: "3" } })
    ).toThrow(/params\.rows/)
  })
})

describe("sweep", () => {
  it(
    "floors × stop × columns × mixed rows, both qualities: closed, genus 0, no warning",
    { tags: ["deep"] },
    () => {
      for (const floor of ["grid", "flat"] as const) {
        for (const stop of [true, false]) {
          for (const columns of [1, 2, 3]) {
            for (const preview of [true, false]) {
              const p = withDrawersBedArea(
                {
                  ...DEFAULT_DRAWERS,
                  cellsX: 2,
                  cellsY: 2,
                  floor,
                  stop,
                  columns,
                  rows: [1, 2, 6],
                },
                { bedWidth: 400, bedDepth: 400 }
              )
              for (const piece of parts(p, preview)) {
                expect(piece.solid.genus()).toBe(0)
                const { mesh, warning } = exportMesh(
                  piece.solid,
                  wasm,
                  "operations",
                  !preview
                )
                expect(isClosedManifold(mesh)).toBe(true)
                expect(warning).toBeUndefined()
              }
            }
          }
        }
      }
    }
  )
})

describe("construction equivalence", () => {
  function referenceDrawerFloor(p: DrawersParams, res = PREVIEW_RESOLUTION): Manifold {
    const plan = drawersPlan(p)
    const c = p.stopHeight + 2 * p.chestClearance
    const x = plan.outerW / 2
    const yf = -plan.outerD / 2
    const block = own(roundedPrism(wasm, plan.outerW, plan.outerD, plan.outerRadius, 0, plan.floorTop, res))
    const cutters: Manifold[] = []
    if (p.stop) {
      const cs = own(new wasm.CrossSection([[[x - c - 1, -1], [x + 1, -1], [x + 1, c + 1]]]))
      const right = own(own(own(cs.extrude(plan.shoulder + 1)).rotate([90, 0, 0])).translate([0, yf + plan.shoulder, 0]))
      cutters.push(right, own(right.mirror([1, 0, 0])))
    }
    if (p.floor === "grid") {
      const cell = own(loftSections(wasm, receiverSections(0.35, p.drawerWall), res))
      for (let ix = 0; ix < p.cellsX; ix++) {
        for (let iy = 0; iy < p.cellsY; iy++) {
          cutters.push(
            own(cell.translate([(ix - (p.cellsX - 1) / 2) * 42, (iy - (p.cellsY - 1) / 2) * 42, 0]))
          )
        }
      }
    }
    return cutters.length ? own(block.subtract(own(wasm.Manifold.union(cutters)))) : block
  }

  function referenceDrawer(p: DrawersParams, u: number, res = PREVIEW_RESOLUTION): Manifold {
    const floor = referenceDrawerFloor(p, res)
    return own(buildDrawer(wasm, p, u, res, floor))
  }

  it.each<[string, Partial<DrawersParams>, typeof PREVIEW_RESOLUTION]>([
    ["heavy grid mixed heights (preview)", { cellsX: 5, cellsY: 4, rows: [2, 3, 4, 6] }, PREVIEW_RESOLUTION],
    ["heavy grid mixed heights (export)", { cellsX: 3, cellsY: 2, rows: [2, 4, 6] }, EXPORT_RESOLUTION],
    ["short 1u drawer + tall drawer", { cellsX: 2, cellsY: 2, rows: [1, 3, 5] }, PREVIEW_RESOLUTION],
    ["zero binClearance", { cellsX: 2, cellsY: 2, binClearance: 0, rows: [2, 4] }, PREVIEW_RESOLUTION],
    ["stop chamfer reaching grid", { cellsX: 2, cellsY: 2, chestClearance: 0, stopHeight: 2.5, rows: [2, 4] }, PREVIEW_RESOLUTION],
    ["flat floor without stop", { cellsX: 2, cellsY: 2, floor: "flat", stop: false, rows: [2, 5] }, PREVIEW_RESOLUTION],
  ])("matches the previous reference drawer by symmetric difference and genus: %s", (_, patch, res) => {
    const p = bed260(patch)
    const floorFast = own(buildDrawerFloor(wasm, p, res))
    const floorRef = referenceDrawerFloor(p, res)
    expect(floorFast.status()).toBe("NoError")
    expect(floorFast.genus()).toBe(floorRef.genus())
    expect(xorVolume(floorFast, floorRef) / floorRef.volume()).toBeLessThan(1e-6)

    const built = parts(p, false)
    for (const u of new Set(p.rows)) {
      const idx = p.rows.indexOf(u)
      const fast = built[1 + idx * p.columns].solid
      const ref = referenceDrawer(p, u, res)
      // Export resolution matches `built` directly; for preview resolution compare via buildDrawersParts(..., true)
      if (res === EXPORT_RESOLUTION) {
        expect(fast.status()).toBe("NoError")
        expect(fast.genus()).toBe(ref.genus())
        expect(xorVolume(fast, ref) / ref.volume()).toBeLessThan(1e-6)
      }
      const single = own(buildDrawer(wasm, p, u, res))
      expect(single.status()).toBe("NoError")
      expect(single.genus()).toBe(ref.genus())
      expect(xorVolume(single, ref) / ref.volume()).toBeLessThan(1e-6)
    }
    // Check warped heights via buildDrawersParts at the requested resolution
    const assembled = buildDrawersParts(wasm, p, res, false)
    for (const piece of assembled) own(piece.solid)
    for (const u of new Set(p.rows)) {
      const idx = p.rows.indexOf(u)
      const fast = assembled[1 + idx * p.columns].solid
      const ref = referenceDrawer(p, u, res)
      expect(fast.status()).toBe("NoError")
      expect(fast.genus()).toBe(ref.genus())
      expect(xorVolume(fast, ref) / ref.volume()).toBeLessThan(1e-6)
    }
  })

  it("preview reuses identical drawer meshes with exact bay offsets", () => {
    const p = withDrawersBedArea(
      { ...DEFAULT_DRAWERS, cellsX: 2, cellsY: 2, columns: 2, rows: [3, 3, 5] },
      { bedWidth: 400, bedDepth: 400 }
    )
    // Literal bay spacing for 2×2 cells: outerW = 84 + 0.25 + 4 = 88.25, bayW = 88.75, stepX = 88.75 + 2 = 90.75;
    // 3u height = 2 + 0.25 + 21 + 4.4 + 0.25 = 27.9, bayH = 29.9, stepZ = 29.9 + 2 = 31.9.
    const expectedDx = 90.75
    const expectedDz = 31.9

    const built = buildPart(wasm, { part: { kind: "drawers", params: p }, quality: "preview" })
    const assembled = buildDrawersParts(wasm, p, PREVIEW_RESOLUTION, true)
    for (const piece of assembled) own(piece.solid)

    // 1 chest + 6 drawers: the four 3u drawers share one mesh, the two 5u drawers share one mesh.
    const drawers = built.parts.slice(1)
    expect(drawers).toHaveLength(6)
    expect(drawers[1].mesh).toBe(drawers[0].mesh)
    expect(drawers[2].mesh).toBe(drawers[0].mesh)
    expect(drawers[3].mesh).toBe(drawers[0].mesh)
    expect(drawers[5].mesh).toBe(drawers[4].mesh)
    expect(drawers[0].offset).toBeUndefined()
    expect(drawers[1].offset).toEqual([expectedDx, 0, 0])
    expect(drawers[2].offset).toEqual([0, 0, expectedDz])
    expect(drawers[3].offset).toEqual([expectedDx, 0, expectedDz])
    expect(drawers[4].offset).toBeUndefined()
    expect(drawers[5].offset).toEqual([expectedDx, 0, 0])

    // Reconstruct every displayed drawer solid at (mesh + offset) and verify exact match to assembled solids and zero mutual overlap.
    const displayed = drawers.map((d) => {
      const m = own(rawManifold(wasm, d.mesh, "untrusted"))
      return d.offset ? own(m.translate(d.offset)) : m
    })
    for (let i = 0; i < displayed.length; i++) {
      const ref = assembled[1 + i].solid
      expect(xorVolume(displayed[i], ref) / ref.volume()).toBeLessThan(1e-5)
      for (let j = i + 1; j < displayed.length; j++) {
        expect(own(displayed[i].intersect(displayed[j])).volume()).toBeLessThan(1e-6)
      }
    }

    // Verify exact 0.5 mm PULL_DROP directly on the warped 5u drawer (0.49 mm stays rim-only; 0.51 mm hits the pull).
    const plan = drawersPlan(p)
    const warped5u = assembled[5].solid
    const zTop5 = plan.rowZ[2] + plan.heights[2]
    const rimArea = area(warped5u, zTop5 - 0.1)
    expect(area(warped5u, zTop5 - 0.49)).toBeCloseTo(rimArea, 4)
    expect(area(warped5u, zTop5 - 0.51)).toBeGreaterThan(rimArea + 50)
  })

  it("reuses the cached reference drawer solid across upward and downward height edits and invalidates on structural changes", () => {
    const cache: DrawersRefCache = {}
    const caches = createBuildCaches()
    try {
      const base = bed260({ cellsX: 4, cellsY: 3, rows: [3, 4, 5] })
      const taller = bed260({ cellsX: 4, cellsY: 3, rows: [3, 6, 5] })
      const shorter = bed260({ cellsX: 4, cellsY: 3, rows: [2, 3, 4] })
      const wider = bed260({ cellsX: 5, cellsY: 3, rows: [2, 3, 4] })

      const first = buildDrawersParts(wasm, base, PREVIEW_RESOLUTION, true, cache)
      for (const piece of first) own(piece.solid)
      const firstRef = cache.solid
      expect(firstRef).toBeDefined()

      // Upward warp from cached 3u reference (reuses same Manifold handle).
      const up = buildDrawersParts(wasm, taller, PREVIEW_RESOLUTION, true, cache)
      for (const piece of up) own(piece.solid)
      expect(cache.solid).toBe(firstRef)
      const upFresh = buildDrawersParts(wasm, taller, PREVIEW_RESOLUTION, true)
      for (const piece of upFresh) own(piece.solid)
      for (let i = 1; i < up.length; i++) {
        expect(up[i].solid.genus()).toBe(upFresh[i].solid.genus())
        expect(xorVolume(up[i].solid, upFresh[i].solid) / upFresh[i].solid.volume()).toBeLessThan(1e-6)
      }

      // Downward warp from cached 3u reference down to 2u (still stretchable above floorTop/stopChamfer).
      const down = buildDrawersParts(wasm, shorter, PREVIEW_RESOLUTION, true, cache)
      for (const piece of down) own(piece.solid)
      expect(cache.solid).toBe(firstRef)
      const downFresh = buildDrawersParts(wasm, shorter, PREVIEW_RESOLUTION, true)
      for (const piece of downFresh) own(piece.solid)
      for (let i = 1; i < down.length; i++) {
        expect(down[i].solid.genus()).toBe(downFresh[i].solid.genus())
        expect(xorVolume(down[i].solid, downFresh[i].solid) / downFresh[i].solid.volume()).toBeLessThan(1e-6)
      }

      // Structural change (cellsX 4 → 5) replaces and disposes the previous reference solid.
      const wide = buildDrawersParts(wasm, wider, PREVIEW_RESOLUTION, true, cache)
      for (const piece of wide) own(piece.solid)
      expect(cache.solid).not.toBe(firstRef)

      // Worker buildPart pipeline produces identical mesh buffers with BuildCaches warm vs cold.
      const warm1 = buildPart(wasm, { part: { kind: "drawers", params: base }, quality: "preview" }, caches)
      const warm2 = buildPart(wasm, { part: { kind: "drawers", params: taller }, quality: "preview" }, caches)
      const cold2 = buildPart(wasm, { part: { kind: "drawers", params: taller }, quality: "preview" })
      expect(warm1.parts).toHaveLength(4)
      expect(warm2.parts).toHaveLength(cold2.parts.length)
      for (let i = 0; i < warm2.parts.length; i++) {
        expect(Array.from(warm2.parts[i].mesh.positions)).toEqual(Array.from(cold2.parts[i].mesh.positions))
        expect(Array.from(warm2.parts[i].mesh.indices)).toEqual(Array.from(cold2.parts[i].mesh.indices))
      }
    } finally {
      disposeDrawersRefCache(cache)
      disposeBuildCaches(caches)
    }
    expect(cache.solid).toBeUndefined()
    expect(caches.drawers.solid).toBeUndefined()
  })
})
