import { messageText } from "@/i18n/testing"
import type { Manifold, ManifoldToplevel } from "manifold-3d"
import { beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { exportMesh, isClosedManifold } from "@/shared/geometry/mesh"
import { scoped, type Scope } from "@/shared/geometry/scope"
import { loadAllFonts } from "@/shared/text/fonts"
import { DEFAULT_BASEPLATE_BUILD, buildBaseplate, seatedFootZOnBaseplate } from "./baseplate"
import { DEFAULT_BIN, binParamErrors as binParamMessages, buildBin, seatedFootZOnBin, type BinParams } from "./bin"
import { DEFAULT_POCKET_ITEM } from "./pockets"
import { decodePartSnapshot, snapshotPart } from "./project/snapshot"
import { EXPORT_RESOLUTION, PREVIEW_RESOLUTION } from "./resolution"

const binParamErrors = (...args: Parameters<typeof binParamMessages>) => binParamMessages(...args).map((m) => messageText(m))

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})

const one: BinParams = { ...DEFAULT_BIN, floorStyle: "recessed", cellsX: 1, cellsY: 1 }

function checkMesh(m: Manifold) {
  expect(m.status()).toBe("NoError")
  expect(m.genus()).toBe(0)
  const { mesh, warning } = exportMesh(m, wasm, "operations")
  expect(warning).toBeUndefined()
  expect(isClosedManifold(mesh)).toBe(true)
}

function squares(s: Scope, m: Manifold, z: number, width: number, count = 1) {
  const slice = s.own(m.slice(z))
  expect(slice.area()).toBeCloseTo(count * width ** 2, 4)
  const loops = slice.toPolygons()
  expect(loops).toHaveLength(count)
  for (const loop of loops) {
    for (const axis of [0, 1]) {
      const coords = loop.map((point) => point[axis])
      expect(Math.max(...coords) - Math.min(...coords)).toBeCloseTo(width, 5)
    }
  }
}

describe("recessed feet", () => {
  it("leaves a fixed 4 mm band and closes the 45° slopes at 4 mm without changing the interior", () => {
    scoped((s) => {
      const plain = s.own(buildBin(wasm, { ...one, floorStyle: "solid" }, EXPORT_RESOLUTION))
      const m = s.own(buildBin(wasm, one, EXPORT_RESOLUTION))
      checkMesh(m)
      expect(s.own(m.subtract(plain)).volume()).toBeCloseTo(0, 6)
      const removed = s.own(plain.subtract(m))
      squares(s, removed, 0, 27.6)
      squares(s, removed, 2, 23.6)
      squares(s, removed, 3.99, 19.62)
      expect(removed.boundingBox().max[2]).toBeCloseTo(4, 6)
      expect(removed.volume()).toBeCloseTo(2249.173333, 4)
      expect(s.own(m.slice(0)).area()).toBeCloseTo(505.05, 1)
      expect(s.own(m.slice(4.01)).numContour()).toBe(1)
      expect(s.own(m.slice(6.99)).numContour()).toBe(1)
      expect(s.own(m.slice(7.01)).numContour()).toBe(2)
    })
  })

  it("keeps a solid organizer closed under its pockets and around the magnets", () => {
    scoped((s) => {
      const p: BinParams = { ...one, solid: true, heightUnits: 2, holes: "magnet", pocketItems: [{ ...DEFAULT_POCKET_ITEM, depth: 8 }] }
      const m = s.own(buildBin(wasm, p, EXPORT_RESOLUTION))
      checkMesh(m)
      expect(s.own(m.slice(0.01)).numContour()).toBe(6)
      expect(s.own(m.slice(2.39)).numContour()).toBe(6)
      expect(s.own(m.slice(2.41)).numContour()).toBe(2)
      expect(s.own(m.slice(4.01)).numContour()).toBe(1)
      expect(s.own(m.slice(5.99)).numContour()).toBe(1)
      expect(s.own(m.slice(6.01)).numContour()).toBe(2)
    })
  })

  it("retains the engraving on its own pad and leaves the adjacent foot open", async () => {
    await loadAllFonts()
    expect(binParamErrors({ ...one, footDivision: 2, textSizeLine: true, textFree: "Peça" }).join(" ")).toMatch(/todo o rebaixo/)
    scoped((s) => {
      const p = { ...one, cellsX: 2, textFree: "H", textSize: 4 }
      const m = s.own(buildBin(wasm, p, PREVIEW_RESOLUTION))
      checkMesh(m)
      const area = (z: number) => s.own(m.slice(z)).area()
      const blank = s.own(buildBin(wasm, { ...p, textFree: "" }, PREVIEW_RESOLUTION))
      const extra = (z: number) => area(z) - s.own(blank.slice(z)).area()
      expect(extra(0.29)).toBeGreaterThan(5)
      expect(extra(0.31) - extra(0.29)).toBeGreaterThan(1)
      expect(s.own(m.slice(1)).numContour()).toBe(5)
    })
  })

  it("uses a fixed 3 mm depth on every half foot without saving either dimension", () => {
    const params = { ...one, footDivision: 2 }
    const saved = decodePartSnapshot(snapshotPart({ kind: "bin", params }))
    expect(saved.params).toEqual(params)
    expect(saved.params).not.toHaveProperty("recessRim")
    expect(saved.params).not.toHaveProperty("recessDepth")
    scoped((s) => {
      const plain = s.own(buildBin(wasm, { ...params, floorStyle: "solid" }, PREVIEW_RESOLUTION))
      const m = s.own(buildBin(wasm, params, PREVIEW_RESOLUTION))
      checkMesh(m)
      const removed = s.own(plain.subtract(m))
      squares(s, removed, 0, 6.6, 4)
      squares(s, removed, 2.99, 0.62, 4)
      expect(removed.boundingBox().max[2]).toBeCloseTo(3, 6)
    })
  })

  it("refuses pads that together cover the opening, but keeps a gap between them", () => {
    const p: BinParams = { ...one, cellsX: 0.5, cellsY: 0.5, footDivision: 2, holes: "screw", magnetChamfer: 0 }
    for (const magnetChamfer of [0.1, 0.4]) {
      expect(binParamErrors({ ...p, magnetChamfer }).join(" ")).toMatch(/todo o rebaixo/)
    }
    scoped((s) => {
      const plain = s.own(buildBin(wasm, { ...p, floorStyle: "solid" }, EXPORT_RESOLUTION))
      const m = s.own(buildBin(wasm, p, EXPORT_RESOLUTION))
      checkMesh(m)
      const removed = s.own(plain.subtract(m))
      expect(removed.volume()).toBeCloseTo(4.2, 5)
      expect(s.own(removed.slice(0.01)).area()).toBeCloseTo(2.592, 5)
    })
  })

  it.each([1, 2])("seats on a baseplate and a lip and collides 0.05 mm lower (division %i)", (footDivision) => {
    scoped((s) => {
      const m = s.own(buildBin(wasm, { ...one, footDivision }, PREVIEW_RESOLUTION))
      const p = { ...DEFAULT_BASEPLATE_BUILD, cellsX: 1, cellsY: 1 }
      const plate = s.own(buildBaseplate(wasm, p, PREVIEW_RESOLUTION))
      for (const [base, seat] of [[plate, seatedFootZOnBaseplate(p)], [m, seatedFootZOnBin(one)]] as const) {
        const overlap = (z: number) => s.own(base.intersect(s.own(m.translate([0, 0, z])))).volume()
        expect(overlap(seat)).toBeLessThan(1e-3)
        expect(overlap(seat - 0.05)).toBeGreaterThan(0.1)
      }
    })
  })

  it("requires enough contact and a solid roof above the fixed recess", () => {
    const errors = (patch: Partial<BinParams>) => binParamErrors({ ...one, ...patch }).join(" ")
    for (const footDivision of [3, 4]) {
      expect(errors({ footDivision })).toMatch(/faixa fixa de 4 mm/)
    }
    expect(errors({ footDivision: 2, floorTop: 4.8 })).toBe("")
    expect(errors({ cellsX: 2, thumbscrew: true })).toBe("")
    expect(errors({ floorTop: 4.89 })).toMatch(/acima do rebaixo/)
    expect(errors({ floorTop: 4.9 })).toBe("")
    expect(errors({ solid: true, lip: false, heightMode: "external", heightMm: 4.8 })).toMatch(/acima do rebaixo/)
    expect(errors({ floorPattern: { ...one.floorPattern, enabled: true } })).toMatch(/interrompem a ponte/)
    expect(errors({ vaseMode: true })).toMatch(/piso econômico/)
    expect(errors({ floorStyle: "solid", floorTop: 4.8 })).toBe("")
  })
})
