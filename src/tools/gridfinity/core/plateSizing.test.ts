import type { ManifoldToplevel } from "manifold-3d"
import { beforeAll, describe, expect, it } from "vitest"
import { messageText } from "@/i18n/testing"

import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { loadKernel } from "@/shared/geometry/kernel"
import { exportMesh, isClosedManifold } from "@/shared/geometry/mesh"
import { PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import {
  DEFAULT_BASEPLATE,
  baseplateCellCentres,
  baseplateEnvelope,
  baseplateParamErrors,
  baseplateSplit,
  buildBaseplate,
  withBedArea,
  type BaseplateParams,
} from "./baseplate"
import {
  applyDrawerFill,
  drawerInterior,
  enterDrawerSizing,
  exitDrawerSizing,
  plateSizingSummary,
  setDrawerCells,
  setDrawerClearance,
  setDrawerFill,
  setDrawerInterior,
} from "./plateSizing"
import { fieldLabel } from "./project/messages"
import { analyze } from "./project/rules"
import { applyPatch, diagnosticKey } from "./project/diagnostics"
import { decodeBaseplateParams } from "./project/schema"
import { decodePartSnapshot, snapshotPart } from "./project/snapshot"
import { addEntry, decodeSet, emptySet, encodeSet } from "./project/set"
import type { StoredPart } from "./project/part"

// Literal expected values; 42 mm pitch from spec.
const errs = (p: BaseplateParams) => baseplateParamErrors(withBedArea(p)).map((m) => messageText(m))

/** A drawer of `w × d` mm interior, entered from the default plate. */
function drawer(w: number, d: number, clearance = 0, patch: Partial<BaseplateParams> = {}): BaseplateParams {
  const inside = setDrawerClearance(enterDrawerSizing({ ...DEFAULT_BASEPLATE, ...patch }), clearance)
  return setDrawerInterior(inside, { width: w, depth: d })
}

describe("drawer sizing: the brief's examples", () => {
  it("450 × 380 with no clearance → 10 × 9, grid 420 × 378, leftover 30 × 2", () => {
    const p = drawer(450, 380)
    expect([p.cellsX, p.cellsY, p.fitWidth, p.fitDepth]).toEqual([10, 9, 450, 380])
    const s = plateSizingSummary(p)
    expect(s.sizing).toBe("drawer")
    expect(s.fill).toBe("auto")
    expect(s.interior).toEqual({ width: 450, depth: 380 })
    expect(s.base).toEqual({ width: 450, depth: 380 })
    expect(s.grid).toEqual({ width: 420, depth: 378 })
    expect(s.leftover).toEqual({ x: 30, y: 2 })
    expect(s.sides).toEqual({ left: 15, right: 15, front: 1, back: 1 })
    expect(s.fits).toBe(true)
    expect(errs(p)).toEqual([])
  })

  it("1 mm per side → base 448 × 378, still 10 × 9, leftover 28 × 0", () => {
    const p = drawer(450, 380, 1)
    expect([p.cellsX, p.cellsY, p.fitWidth, p.fitDepth]).toEqual([10, 9, 448, 378])
    const s = plateSizingSummary(p)
    expect(s.interior).toEqual({ width: 450, depth: 380 })
    expect(s.clearance).toBe(1)
    expect(s.base).toEqual({ width: 448, depth: 378 })
    expect(s.leftover).toEqual({ x: 28, y: 0 })
    expect(errs(p)).toEqual([])
  })

  it("the alignment moves the leftover to one side", () => {
    const s = plateSizingSummary({ ...drawer(450, 380), alignX: "start", alignY: "end" })
    expect(s.sides).toEqual({ left: 0, right: 30, front: 2, back: 0 })
  })
})

describe("drawer sizing: automatic fill", () => {
  it("recomputes the grid on every interior or clearance edit", () => {
    let p = drawer(450, 380)
    p = setDrawerInterior(p, { width: 461.9 })
    expect(p.cellsX).toBe(10)
    p = setDrawerInterior(p, { width: 462 })
    expect(p.cellsX).toBe(11)
    // 380 − 2 × 1.1 = 377.8 < 9 × 42 = 378
    p = setDrawerClearance(p, 1.1)
    expect([p.cellsX, p.cellsY, p.fitDepth]).toEqual([10, 8, 377.8])
    expect(drawerInterior(p)).toEqual({ width: 462, depth: 380 })
  })

  it("stops at 20 cells and reports the cap", () => {
    const p = drawer(1000, 100)
    expect([p.cellsX, p.cellsY]).toEqual([20, 2])
    const s = plateSizingSummary(p)
    expect(s.capacity.x).toBe(23)
    expect(s.capped).toEqual({ x: true, y: false })
    expect(s.leftover.x).toBe(160)
    expect(errs(p)).toEqual([])
  })

  it("keeps decimal clearances exact", () => {
    const p = drawer(450, 380, 0.2)
    expect([p.fitWidth, p.fitDepth]).toEqual([449.6, 379.6])
    expect(drawerInterior(p)).toEqual({ width: 450, depth: 380 })
  })
})

describe("drawer sizing: manual count", () => {
  it("keeps the count when the drawer changes and reports when it no longer fits", () => {
    let p = setDrawerCells(drawer(450, 380), { x: 8 })
    expect(p.drawerFill).toBe("manual")
    p = setDrawerInterior(p, { width: 335 })
    expect(p.cellsX).toBe(8)
    // 8 × 42 = 336 > 335
    expect(errs(p)).toEqual(["8 células (336 mm) não cabem na largura interna da gaveta (335 mm). Cabem no máximo 7: reduza a quantidade ou use o preenchimento automático."])
    expect(plateSizingSummary(p).fits).toBe(false)
    expect(plateSizingSummary(p).leftover.x).toBe(-1)
    expect(errs(setDrawerInterior(p, { width: 336 }))).toEqual([])
  })

  it("names the clearance when it is what costs the cell", () => {
    const p = setDrawerClearance(setDrawerCells(drawer(336, 380), { x: 8 }), 0.5)
    expect(p.cellsX).toBe(8)
    expect(errs(p)[0]).toBe("8 células (336 mm) não cabem na largura interna da gaveta (336 mm). Com 0,5 mm de folga por lado, sobram 335 mm. Cabem no máximo 7: reduza a quantidade ou use o preenchimento automático.")
  })

  it("going back to automatic fills the drawer again", () => {
    const p = setDrawerFill(setDrawerCells(drawer(450, 380), { x: 3, y: 2 }), "auto")
    expect([p.cellsX, p.cellsY]).toEqual([10, 9])
  })
})

describe("drawer sizing: entering and leaving", () => {
  it("the default plate enters with the same size and stays automatic", () => {
    const p = enterDrawerSizing(DEFAULT_BASEPLATE)
    expect(p).toMatchObject({ sizing: "drawer", fitWidth: 126, fitDepth: 84, cellsX: 3, cellsY: 2, drawerFill: "auto" })
    expect(errs(p)).toEqual([])
  })

  it("a plate fitted on one axis keeps its plate and cells; the fill turns manual since 3 is not the most that fits", () => {
    const old: BaseplateParams = { ...DEFAULT_BASEPLATE, cellsX: 3, fitWidth: 170, alignX: "end" }
    const p = enterDrawerSizing(old)
    // 170 holds 4 cells.
    expect(p).toMatchObject({ fitWidth: 170, fitDepth: 84, cellsX: 3, cellsY: 2, drawerFill: "manual" })
    expect(baseplateEnvelope(p)).toEqual(baseplateEnvelope(old))
    expect(baseplateCellCentres(p)).toEqual(baseplateCellCentres(old))
    expect(errs(p)).toEqual([])
    const back = exitDrawerSizing(p)
    expect(back).toMatchObject({ sizing: "grid", fitWidth: 170, fitDepth: 0 })
    expect(baseplateEnvelope(back)).toEqual(baseplateEnvelope(old))
  })

  it("a remembered clearance comes back without changing the plate", () => {
    const out = exitDrawerSizing(drawer(450, 380, 1))
    expect(out).toMatchObject({ sizing: "grid", fitWidth: 448, fitDepth: 0, drawerClearance: 1, cellsX: 10, cellsY: 9 })
    const again = enterDrawerSizing(out)
    expect(again).toMatchObject({ fitWidth: 448, fitDepth: 378, drawerFill: "auto" })
    expect(drawerInterior(again)).toEqual({ width: 450, depth: 380 })
  })

  it("leaving an invalid drawer falls back to the grid", () => {
    const out = exitDrawerSizing(setDrawerCells(drawer(300, 380), { x: 10 }))
    expect(out).toMatchObject({ fitWidth: 0, cellsX: 10 })
    expect(errs(out)).toEqual([])
  })
})

describe("drawer sizing: values that must not turn into a grid plate", () => {
  it("a non-finite interior or clearance changes nothing", () => {
    const p = drawer(450, 380, 1)
    expect(setDrawerInterior(p, { width: Number.NaN, depth: Number.POSITIVE_INFINITY })).toBe(p)
    expect(setDrawerClearance(p, Number.NaN)).toBe(p)
  })

  it("an interior below one cell stays a drawer, keeps the cells and blocks the build", () => {
    const p = setDrawerInterior(drawer(450, 380), { width: 41 })
    expect(p.sizing).toBe("drawer")
    expect(p.cellsX).toBe(10)
    expect(errs(p)).toEqual(["A largura interna da gaveta (41 mm) não comporta uma célula de 42 mm. Aumente a largura."])
    const zero = setDrawerInterior(drawer(450, 380, 1), { width: 2 })
    expect(zero.fitWidth).toBe(0)
    expect(errs(zero)).toEqual(["A largura interna da gaveta (2 mm) não comporta uma célula de 42 mm. Com 1 mm de folga por lado, sobram 0 mm. Aumente a largura ou diminua a folga."])
    expect(plateSizingSummary(zero).fits).toBe(false)
  })

  it("a negative clearance is refused", () => {
    expect(errs(setDrawerClearance(drawer(450, 380), -0.5))).toEqual(["A folga por lado deve ser um número maior ou igual a 0 mm."])
  })

  it("a stale automatic fill (hand-edited file) is reported, never silently changed", () => {
    const p = { ...drawer(450, 380), cellsX: 4 }
    expect(applyDrawerFill(p).cellsX).toBe(10)
    expect(errs(p)).toEqual(["O preenchimento automático da largura está desatualizado: a gaveta comporta 10 células e a base tem 4. Recalcule ou passe para quantidade manual."])
  })

  it("grid mode keeps the clearance dormant", () => {
    const p = setDrawerClearance(DEFAULT_BASEPLATE, -1)
    expect(p).toMatchObject({ drawerClearance: -1, fitWidth: 0 })
    expect(errs(p)).toEqual([])
  })
})

describe("drawer sizing: diagnostics repairs keep the drawer", () => {
  const part = (p: BaseplateParams): StoredPart => ({ kind: "baseplate", params: p })
  const repairsOf = (p: BaseplateParams) => {
    const a = analyze(part(p), DEFAULT_BED_AREA)
    const d = a.diagnostics.find((x) => x.rule === "baseplate.drawer")
    expect(d).toBeDefined()
    return { d: d!, repairs: a.repairs.filter((r) => r.resolves.some((x) => diagnosticKey(x) === diagnosticKey(d!))) }
  }
  const apply = (p: BaseplateParams, id: string) => {
    const { repairs } = repairsOf(p)
    const r = repairs.find((x) => x.id === id)
    expect(r, `${id} in ${repairs.map((x) => x.id).join(", ")}`).toBeDefined()
    return applyPatch(part(p), r!.patch).params as BaseplateParams
  }

  it("uses the visible dimension and count names in repair actions", () => {
    const grid = repairsOf({ ...DEFAULT_BASEPLATE, fitWidth: 100 })
    expect(messageText(fieldLabel(grid.d.fields[0], "grid"))).toBe("Largura externa")
    expect(grid.repairs.map((r) => messageText(r.label))).toContain("Usar largura externa de 126 mm")
    const manual = repairsOf(setDrawerCells(drawer(126, 84), { x: 4 }))
    expect(messageText(fieldLabel(manual.d.fields[0], "drawer"))).toBe("Colunas")
    expect(manual.repairs.map((r) => messageText(r.label))).toContain("Usar 3 colunas")
    const depth = repairsOf(setDrawerCells(drawer(126, 42), { y: 2 }))
    expect(messageText(fieldLabel(depth.d.fields[0], "drawer"))).toBe("Linhas")
    expect(depth.repairs.map((r) => messageText(r.label))).toContain("Usar 1 linha")
    expect(depth.repairs.map((r) => messageText(r.label, "en"))).toContain("Use 1 row")
    expect(messageText(fieldLabel({ part: "baseplate", field: "fitDepth" }, "drawer"))).toBe("Profundidade interna")
  })

  it("a manual count that doesn't fit offers fewer cells, the automatic fill and less clearance, never a smaller drawer", () => {
    const p = setDrawerClearance(setDrawerCells(drawer(336, 380, 0, { splitMode: "auto" }), { x: 8 }), 0.5)
    const ids = repairsOf(p).repairs.map((r) => r.id)
    expect(ids).toEqual(["baseplate.cellsX=7", "baseplate.drawerFill=auto", "baseplate.drawerClearance=0"])
    for (const id of ids) {
      const q = apply(p, id)
      expect(drawerInterior(q)).toEqual({ width: 336, depth: 380 })
      expect(errs(q)).toEqual([])
    }
    expect(apply(p, "baseplate.drawerClearance=0")).toMatchObject({ drawerClearance: 0, fitWidth: 336, fitDepth: 380, cellsX: 8 })
  })

  it("a stale automatic fill offers to recompute or keep the cells as manual", () => {
    const p = { ...drawer(450, 380, 0, { splitMode: "auto" }), cellsX: 4 }
    expect(apply(p, "baseplate.drawerFill=auto")).toMatchObject({ cellsX: 10, drawerFill: "auto" })
    expect(apply(p, "baseplate.drawerFill=manual")).toMatchObject({ cellsX: 4, drawerFill: "manual", fitWidth: 450 })
  })

  it("no split repair drops the drawer padding", () => {
    const p = { ...drawer(600, 100, 0, { splitMode: "auto", alignX: "start" }), drawerFill: "manual" as const, cellsX: 7 }
    const a = analyze(part(p), DEFAULT_BED_AREA)
    expect(a.diagnostics.some((d) => d.rule === "baseplate.split")).toBe(true)
    expect(a.repairs.map((r) => r.id)).not.toContain("baseplate.fitWidth=0")
  })
})

describe("drawer sizing: saved, drafted and in the Conjunto", () => {
  it("round-trips through the schema, a snapshot and a set", () => {
    const p = setDrawerCells(drawer(450, 380, 1, { alignX: "start" }), { y: 8 })
    const json = JSON.parse(JSON.stringify(p))
    expect(decodeBaseplateParams(json)).toEqual(p)
    const snap = decodePartSnapshot(JSON.parse(JSON.stringify(snapshotPart({ kind: "baseplate", params: p }))))
    expect(snap.params).toEqual(p)
    const set = decodeSet(JSON.parse(JSON.stringify(encodeSet(addEntry(emptySet(), snap)))))
    expect(set.entries[0].part.params).toEqual(p)
  })

  it("parameters saved before the drawer mode still open as a grid plate", () => {
    const old = { ...DEFAULT_BASEPLATE, fitWidth: 150 } as Record<string, unknown>
    for (const k of ["sizing", "drawerClearance", "drawerFill"]) delete old[k]
    const p = decodeBaseplateParams(JSON.parse(JSON.stringify(old)))
    expect(p.sizing).toBeUndefined()
    expect(plateSizingSummary(p)).toMatchObject({ sizing: "grid", fill: "auto", clearance: 0, interior: null, base: { width: 150, depth: 84 }, leftover: { x: 24, y: 0 } })
  })

  it("refuses an unknown mode", () => {
    expect(() => decodeBaseplateParams({ ...DEFAULT_BASEPLATE, sizing: "gaveta" })).toThrow(/sizing/)
    expect(() => decodeBaseplateParams({ ...DEFAULT_BASEPLATE, drawerClearance: "1" })).toThrow(/drawerClearance/)
  })
})

describe("drawer sizing: a real plate", () => {
  let wasm: ManifoldToplevel
  beforeAll(async () => {
    wasm = await loadKernel()
  })

  it("450 × 380 drawer, 1 mm per side, aligned to the front-left: the solid is 448 × 378 with the grid in the corner", () => {
    const p = withBedArea(drawer(450, 380, 1, { alignX: "start", alignY: "start", splitMode: "auto" }))
    const m = buildBaseplate(wasm, p, PREVIEW_RESOLUTION)
    try {
      expect(m.status()).toBe("NoError")
      // One opening per cell: 10 × 9.
      expect(m.genus()).toBe(90)
      const { min, max } = m.boundingBox()
      expect(max[0] - min[0]).toBeCloseTo(448, 6)
      expect(max[1] - min[1]).toBeCloseTo(378, 6)
      // First cell centre: −448/2 + 21; last column 9 × 42 further.
      const xs = baseplateCellCentres(p).map(([x]) => x)
      expect(Math.min(...xs)).toBeCloseTo(-224 + 21, 9)
      expect(Math.max(...xs)).toBeCloseTo(-224 + 21 + 9 * 42, 9)
      const { mesh, warning } = exportMesh(m, wasm, "operations")
      expect(warning).toBeUndefined()
      expect(isClosedManifold(mesh)).toBe(true)
    } finally {
      m.delete()
    }
  })

  it("splits for the 260 mm bed with the padding in the last column and every piece fitting", () => {
    const p = withBedArea(drawer(450, 380, 1, { alignX: "start", alignY: "start", splitMode: "auto" }))
    const plan = baseplateSplit(p)
    expect(plan.pieces.every((x) => x.fits)).toBe(true)
    expect(Math.min(...plan.pieces.map((x) => x.x0))).toBeCloseTo(-224, 9)
    expect(Math.max(...plan.pieces.map((x) => x.x1))).toBeCloseTo(224, 9)
    expect(Math.max(...plan.pieces.map((x) => x.y1))).toBeCloseTo(189, 9)
    // The leftover 28 mm lies past the last grid line (−224 + 420 = 196).
    const last = plan.pieces.filter((x) => x.cellX[1] === 10)
    expect(last.length).toBeGreaterThan(0)
    for (const x of last) expect(x.x1 - (-224 + 420)).toBeCloseTo(28, 9)
  })
})
