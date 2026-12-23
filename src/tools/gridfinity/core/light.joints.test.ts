// Own file so it runs in parallel with light.test.ts.
// Literals: minimum wall 0.9 (two perimeters); the weighted cut starts 2.85 in from the cell edge (spec);
// corner pads 3.25 + 2 about (±13, ±13), arm ends 2 · (13 − 5.25 − 2) = 11.5.
import type { CrossSection, Manifold, ManifoldToplevel } from "manifold-3d"
import { afterEach, beforeAll, describe, expect, it } from "vitest"
import { messageText } from "@/i18n/testing"

import { loadKernel } from "@/shared/geometry/kernel"
import { exportMesh, isClosedManifold } from "@/shared/geometry/mesh"
import { PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { xorVolume } from "@/shared/test/geometry"
import { baseplateErrors, buildBaseplateParts } from "./assembly"
import { DEFAULT_BASEPLATE_BUILD, baseplateMountHoles, buildPlateSolid, plateGrid, plateOutlinePrism, type BaseplateBuild } from "./baseplate"
import { jointCutBox, jointCutter, jointInsert, planJoints, screwLayout, seamCutters } from "./joints"
import { grow } from "./obstacles"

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
const interVol = (a: Manifold, b: Manifold) => own(a.intersect(b)).volume()
const RES = PREVIEW_RESOLUTION

describe("split and joins on a lightweight plate", () => {
  const IRR = plate({
    cellsX: 5,
    cellsY: 4,
    offCells: [[4, 0], [3, 3]],
    style: "weighted",
    magnetHoles: true,
    lightweight: true,
    fitWidth: 230,
    fitDepth: 190,
    splitMode: "manual",
    cutsX: [2],
    cutsY: [2],
  })

  for (const [name, p] of [
    ["butterflies", IRR],
    ["pins", { ...IRR, joinMethod: "pins" as const }],
    ["clips", { ...IRR, joinMethod: "clip" as const }],
    ["screws", { ...IRR, joinMethod: "screws" as const }],
    ["Frame, butterflies in the padding", { ...IRR, style: "frame" as const, joinMethod: "butterfly" as const, magnetHoles: false }],
    ["mounting holes in cells and padding", { ...IRR, mountStyle: "countersink" as const, mountCells: "corners" as const }],
  ] as [string, BaseplateBuild][]) {
    it(`${name}: no connector in removed material, walls ≥ 0.9, no overlap; pieces put together = the plate`, () => {
      expect(baseplateErrors(p)).toEqual([])
      const jp = planJoints(p)
      expect(jp.joints.length).toBeGreaterThan(0)
      // Edge midpoints fall in the cut.
      if (p.style === "weighted" && p.mountCells === "none" && (jp.ctx.method === "butterfly" || jp.ctx.method === "pins")) expect(jp.joints.every((j) => j.kind !== "midpoint")).toBe(true)
      const holes = baseplateMountHoles(p)
      const keep = jp.joints.map((j) => grow(jointCutBox(jp.ctx, j), p.minWall))
      const cutters = jp.joints.map((j) => own(jointCutter(wasm, jp.ctx, j, RES)))
      const plain = own(buildPlateSolid(wasm, p, RES, holes, [], undefined, undefined, keep))
      const block = own(plateOutlinePrism(wasm, plateGrid(p), null, plain.boundingBox().max[2], RES))
      for (const j of jp.joints) {
        if (j.method === "clip") continue // the cut is below the floor
        let grown = own(jointCutter(wasm, jp.ctx, j, RES, { grow: 0.89 }))
        if (j.method === "screws") {
          const r = screwLayout(p).reach - 0.01
          const box = own(wasm.Manifold.cube(j.axis === "x" ? [2 * r, 1000, 100] : [1000, 2 * r, 100], true))
          grown = own(grown.intersect(own(box.translate([j.x, j.y, 0]))))
        }
        expect(Math.abs(interVol(grown, block) - interVol(grown, plain))).toBeLessThan(1e-4)
      }
      const inserts = jp.joints.map((j) => own(jointInsert(wasm, jp.ctx, j, PREVIEW_RESOLUTION)))
      for (let a = 0; a < inserts.length; a++) for (let b = a + 1; b < inserts.length; b++) expect(interVol(inserts[a], inserts[b])).toBeLessThan(1e-9)
      const parts = buildBaseplateParts(wasm, p, RES)
      for (const x of parts) own(x.solid)
      const pieces = parts.filter((x) => x.role === "piece").map((x) => x.solid)
      const all = [...cutters, ...seamCutters(wasm, jp.ctx).map(own)]
      const expected = all.length ? own(plain.subtract(own(wasm.Manifold.union(all)))) : plain
      const together = own(wasm.Manifold.union(pieces))
      expect(xorVolume(together, expected)).toBeLessThan(1e-3)
      expect(Math.abs(pieces.reduce((s, x) => s + x.volume(), 0) - together.volume())).toBeLessThan(1e-3)
      for (const x of parts) if (x.role !== "hardware") expect(isClosedManifold(exportMesh(x.solid, wasm, "operations").mesh)).toBe(true)
    })
  }

  it("screws: at the edge midpoint, 2.85 into the cut; up to two per edge fit between the pads (straight arm end 2 · (7.75 − 2))", () => {
    const p = { ...IRR, joinMethod: "screws" as const }
    expect(screwLayout(p)).toMatchObject({ offsets: [0], error: null })
    expect(screwLayout(p).reach).toBeCloseTo(2.85, 9)
    expect(screwLayout({ ...p, screwsPerCell: 2 }).error).toBeNull()
    const three = screwLayout({ ...p, screwsPerCell: 3 })
    expect(messageText(three.error!)).toMatch(/cabem 2 parafusos por lado de célula/)
    expect(messageText(three.error!, "en")).toMatch(/2 screws fit per cell side/)
    expect(three.fix).toEqual({ screwsPerCell: 2 })
    expect(screwLayout({ ...p, weightedFloor: 4 }).fix).toEqual({ weightedFloor: 5.2 })
  })
})

