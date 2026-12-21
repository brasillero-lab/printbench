import type { Manifold, ManifoldToplevel } from "manifold-3d"
import { afterEach, beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { EXPORT_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import {
  DEFAULT_BIN,
  binEnvelope,
  binParamErrors,
  binTabs,
  bodyHeight,
  buildBin,
  dividerMaxTop,
  limitFloorToHeight,
  seatedFootZOnBin,
  withHeightMode,
  withHeightUnits,
  type BinParams,
} from "./bin"
import { buildBinParts } from "./vase"

// Spec: height unit 7, foot included, lip excluded; lip 4.4 − 0.6 = 3.8, floor 7 (convention);
// vase floor 4.75 + 3 × 0.35 = 5.8.
let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})
const owned: Manifold[] = []
afterEach(() => {
  for (const m of owned.splice(0)) m.delete()
})
const p = (patch: Partial<BinParams>): BinParams => ({ ...DEFAULT_BIN, cellsX: 1, ...patch })

describe("height modes", () => {
  it("units: 7·N; external: foot bottom to body top; internal: floor top to body top", () => {
    expect(bodyHeight(p({ heightUnits: 3 }))).toBe(21)
    expect(bodyHeight(p({ heightMode: "external", heightMm: 24.5 }))).toBe(24.5)
    expect(bodyHeight(p({ heightMode: "internal", heightMm: 14 }))).toBe(21)
    expect(bodyHeight(p({ heightMode: "internal", heightMm: 14, floorTop: 9 }))).toBe(23)
    expect(bodyHeight(p({ heightMode: "internal", heightMm: 14, vaseMode: true }))).toBeCloseTo(19.8, 9)
    expect(bodyHeight(p({ heightMode: "external", heightMm: 30, heightUnits: 9 }))).toBe(30)
  })

  it("snapping rounds UP to the next 7 mm; exact multiples stay", () => {
    expect(bodyHeight(p({ heightMode: "external", heightMm: 24.5, heightSnap: true }))).toBe(28)
    expect(bodyHeight(p({ heightMode: "external", heightMm: 21.0000000001, heightSnap: true }))).toBe(21)
    expect(bodyHeight(p({ heightMode: "external", heightMm: 21, heightSnap: true }))).toBe(21)
    expect(bodyHeight(p({ heightMode: "internal", heightMm: 13, heightSnap: true }))).toBe(21) // 13 + 7 = 20 → 21
    expect(bodyHeight(p({ heightUnits: 3, heightSnap: true }))).toBe(21)
  })

  it("everything follows the body height: envelope, lip, caps, tabs, seating", () => {
    const q = p({ heightMode: "external", heightMm: 24.5, tabStyle: "full" })
    expect(binEnvelope(q).z).toBeCloseTo(24.5 + 3.8, 9)
    expect(seatedFootZOnBin(q)).toBeCloseTo(24.5 - 0.35, 6)
    expect(dividerMaxTop(q)).toBeCloseTo(24.5 - 0.35, 6)
    for (const t of binTabs(q).tabs) expect(t.zTop).toBeCloseTo(24.5 - 0.35, 6)
    const m = buildBin(wasm, q, EXPORT_RESOLUTION)
    owned.push(m)
    expect(m.status()).toBe("NoError")
    expect(m.boundingBox().max[2]).toBeCloseTo(28.3, 6)
    // 36.3 lip opening just above the 24.5 body top.
    const slice = m.slice(24.5 + 1e-3)
    const holes = slice.toPolygons().map((poly) => {
      const xs = poly.map((v) => v[0])
      return Math.max(...xs) - Math.min(...xs)
    })
    slice.delete()
    expect(Math.min(...holes)).toBeCloseTo(36.3, 2)
  })

  it("vase mode uses the same body height", () => {
    const parts = buildBinParts(wasm, p({ vaseMode: true, heightMode: "external", heightMm: 24.5 }), EXPORT_RESOLUTION)
    for (const part of parts) owned.push(part.solid)
    expect(parts[0].solid.boundingBox().max[2]).toBeCloseTo(28.3, 6)
  })

  it("switching modes keeps the height", () => {
    const units = p({ heightUnits: 4 })
    const ext = withHeightMode(units, "external")
    expect(ext).toMatchObject({ heightMode: "external", heightMm: 28 })
    const int = withHeightMode(ext, "internal")
    expect(int).toMatchObject({ heightMode: "internal", heightMm: 21 })
    expect(bodyHeight(int)).toBe(28)
    expect(withHeightMode({ ...int, heightMm: 18.5 }, "units").heightUnits).toBe(4) // 25.5 → nearest unit
  })

  const modes = ["units", "external", "internal"] as const
  const starts: [string, Partial<BinParams>][] = [
    ["external 24.37", { heightMode: "external", heightMm: 24.37 }],
    ["internal 17.123 above floor 6.85", { heightMode: "internal", heightMm: 17.123, floorTop: 6.85 }],
    ["external 33.3 snapped", { heightMode: "external", heightMm: 33.3, heightSnap: true }],
    ["units 5", { heightMode: "units", heightUnits: 5, heightMm: 12.7 }],
  ]
  for (const [name, patch] of starts) {
    it(`round trips from ${name}`, () => {
      const start = p(patch)
      for (const a of modes) {
        for (const b of modes) {
          const there = withHeightMode(withHeightMode(start, a), b)
          const back = withHeightMode(there, start.heightMode)
          expect(back.heightMode).toBe(start.heightMode)
          if (start.heightMode === "units") expect(back.heightUnits).toBe(start.heightUnits)
          else expect(back.heightMm).toBeCloseTo(start.heightMm, 9)
          expect(bodyHeight(back)).toBeCloseTo(bodyHeight(start), 9)
          if (start.heightMode !== "units" && a !== "units" && b !== "units") expect(bodyHeight(there)).toBeCloseTo(bodyHeight(start), 9)
        }
      }
    })
  }

  it("external 24.5 → units → external is 24.5 (was 28); mm ↔ mm keeps every decimal", () => {
    const ext = p({ heightMode: "external", heightMm: 24.5 })
    const units = withHeightMode(ext, "units")
    expect(units.heightUnits).toBe(4)
    expect(withHeightMode(units, "external").heightMm).toBe(24.5)
    expect(withHeightMode({ ...units, heightUnits: 5 }, "external").heightMm).toBe(35)
    const fine = p({ heightMode: "external", heightMm: 24.3456 })
    expect(withHeightMode(fine, "internal").heightMm).toBeCloseTo(24.3456 - 7, 12)
    expect(withHeightMode(withHeightMode(fine, "internal"), "external").heightMm).toBeCloseTo(24.3456, 12)
  })

  it("the requested floor survives external → internal → external (limited floor)", () => {
    const ext = p({ heightMode: "external", heightMm: 10, floorTop: 25 })
    const int = withHeightMode(ext, "internal")
    expect(int.floorTop).toBe(25)
    expect(bodyHeight(int)).toBe(10)
    expect(limitFloorToHeight(int).params.floorTop).toBe(10)
    const back = withHeightMode(int, "external")
    expect(back).toMatchObject({ heightMode: "external", heightMm: 10, floorTop: 25 })
    expect(back.internalFloorCap).toBeUndefined()
    const raised = { ...back, heightMm: 35 }
    expect(limitFloorToHeight(raised)).toMatchObject({ floorLimited: false, params: { floorTop: 25 } })
    const edited = { ...int, heightMm: 20 }
    expect(bodyHeight(edited)).toBe(30)
    expect(limitFloorToHeight(edited).params.floorTop).toBe(10)
    expect(edited.floorTop).toBe(25)
  })

  it("editing the units drops the remembered millimetres", () => {
    const units = withHeightMode(p({ heightMode: "external", heightMm: 24.5 }), "units")
    expect(withHeightMode(units, "external").heightMm).toBe(24.5)
    const edited = withHeightUnits(withHeightUnits(units, 5), 4)
    expect(edited.heightUnits).toBe(4)
    expect(withHeightMode(edited, "external").heightMm).toBe(28)
  })

  it("internal is measured from the floor as built (a floor limited to the top)", () => {
    const ext = p({ heightMode: "external", heightMm: 10, floorTop: 25 })
    expect(binParamErrors(limitFloorToHeight(ext).params)).toEqual([])
    const int = withHeightMode(ext, "internal")
    expect(int).toMatchObject({ heightMode: "internal", heightMm: 0, floorTop: 25, internalFloorCap: 10 })
    expect(bodyHeight(int)).toBe(10)
    expect(binParamErrors(limitFloorToHeight(int).params)).toEqual([])
    expect(withHeightMode(int, "external").heightMm).toBe(10)
    expect(binParamErrors(limitFloorToHeight({ ...int, lip: false }).params)).not.toHaveLength(0)
    expect(binParamErrors({ ...int, heightMm: -1 })).not.toHaveLength(0)
  })

  it("validation", () => {
    expect(binParamErrors(p({ heightMode: "external", heightMm: 24.5 }))).toEqual([])
    expect(binParamErrors(p({ heightMode: "external", heightMm: 0 }))).not.toHaveLength(0)
    expect(binParamErrors(p({ heightMode: "external", heightMm: 4 }))).not.toHaveLength(0)
    expect(binParamErrors(p({ heightMode: "units", heightUnits: 2.5 }))).not.toHaveLength(0)
    expect(binParamErrors(p({ heightMode: "external", heightMm: 24.5, heightUnits: 2.5 }))).toEqual([])
    expect(binParamErrors(p({ heightMode: "sideways" as never }))).not.toHaveLength(0)
    expect(JSON.parse(JSON.stringify(DEFAULT_BIN))).toEqual(DEFAULT_BIN)
  })
})
