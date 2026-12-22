import { describe, expect, it } from "vitest"

import {
  PULSE_MS,
  buildDiagnosticHighlights,
  diagnosticHighlightFromFocus,
  highlightPulse,
  resolveActiveDiagnosticHighlight,
  type DiagnosticHighlightState,
} from "./DiagnosticHighlightOverlay"
import { baseplateSummary } from "@/tools/gridfinity/core/assembly"
import { DEFAULT_BASEPLATE, cellCentre, withBedArea, type BaseplateParams } from "@/tools/gridfinity/core/baseplate"
import {
  DEFAULT_BIN,
  cavityContext,
  vaseBodyParams,
  withDividerCutout,
  withWallCutout,
  type BinParams,
} from "@/tools/gridfinity/core/bin"
import { DEFAULT_WALL_CUTOUT, WALL_SIDES } from "@/tools/gridfinity/core/cutouts"
import { compartments, splitEqual, walls, withIds } from "@/tools/gridfinity/core/layout"
import { DEFAULT_LID } from "@/tools/gridfinity/core/lid"
import { cellIndex } from "@/tools/gridfinity/core/outline"
import { DEFAULT_POCKET_FILL, DEFAULT_POCKET_ITEM } from "@/tools/gridfinity/core/pockets"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { cellEntities } from "@/tools/gridfinity/core/project/baseKit"
import type { Analysis, Diagnostic } from "@/tools/gridfinity/core/project/diagnostics"
import { analyze } from "@/tools/gridfinity/core/project/rules"

function makeAnalysis(diagnostics: Diagnostic[]): Analysis {
  return {
    revision: 1,
    diagnostics,
    repairs: [],
    availability: {},
    readiness: "ready",
    pending: [],
  }
}

describe("buildDiagnosticHighlights — bin entities", () => {
  it("highlights outer wall sides and includes the notch outline when a cutout field is active", () => {
    const bin = withWallCutout({ ...DEFAULT_BIN, cellsX: 2, cellsY: 2, heightUnits: 6 }, "front", {
      ...DEFAULT_WALL_CUTOUT,
      enabled: true,
    })

    for (const side of WALL_SIDES) {
      const prims = buildDiagnosticHighlights({
        part: { kind: "bin", params: bin },
        entities: [{ kind: "side", id: side }],
        fieldKey: "bin.wallCutouts",
      })
      const slab = prims.find((p) => p.kind === "wallSlab" && p.tag === `side:${side}`)
      expect(slab).toBeDefined()
      if (side === "front") {
        expect(prims.some((p) => p.kind === "line" && p.tag === "sideCutout:front")).toBe(true)
      }
    }
  })

  it("highlights internal divider wall and divider cutout outline", () => {
    const base: BinParams = { ...DEFAULT_BIN, cellsX: 2, cellsY: 2, heightUnits: 6 }
    const ctx = cavityContext(base)
    const layout = splitEqual(withIds(base.layout), [], "x", 2, ctx)
    const [w] = walls(layout, ctx)
    const bin = withDividerCutout({ ...base, layout }, w.id, { ...DEFAULT_WALL_CUTOUT, enabled: true })

    const prims = buildDiagnosticHighlights({
      part: { kind: "bin", params: bin },
      entities: [{ kind: "wall", id: w.id }],
      fieldKey: "bin.dividerCutouts",
    })
    const slab = prims.find((p) => p.kind === "wallSlab" && p.tag === `wall:${w.id}`)
    expect(slab).toBeDefined()
    if (slab?.kind === "wallSlab") {
      expect(slab.center[0]).toBeCloseTo(w.pos, 5)
    }
    expect(prims.some((p) => p.kind === "line" && p.tag === `wallCutout:${w.id}`)).toBe(true)
  })

  it("highlights a compartment by its rectangle bounds", () => {
    const base: BinParams = { ...DEFAULT_BIN, cellsX: 2, cellsY: 1, heightUnits: 5 }
    const ctx = cavityContext(base)
    const layout = splitEqual(withIds(base.layout), [], "x", 2, ctx)
    const [c1, c2] = compartments(layout, ctx)
    const bin: BinParams = { ...base, layout }

    const prims = buildDiagnosticHighlights({
      part: { kind: "bin", params: bin },
      entities: [{ kind: "compartment", id: c2.id }],
      fieldKey: "bin.tabOverrides",
    })
    const box = prims.find((p) => p.kind === "box" && p.tag === `compartment:${c2.id}`)
    expect(box).toBeDefined()
    if (box?.kind === "box") {
      expect(box.center[0]).toBeCloseTo((c2.rect.x0 + c2.rect.x1) / 2, 5)
      expect(box.center[1]).toBeCloseTo((c2.rect.y0 + c2.rect.y1) / 2, 5)
      expect(box.center[0]).toBeGreaterThan((c1.rect.x0 + c1.rect.x1) / 2)
    }
  })

  it("highlights free pockets and compartment fill pockets via pocketEntity", () => {
    const base: BinParams = {
      ...DEFAULT_BIN,
      cellsX: 2,
      cellsY: 2,
      heightUnits: 6,
      floorTop: 14,
      pocketItems: [{ ...DEFAULT_POCKET_ITEM, id: "p1", x: 10, y: -5, depth: 5 }],
    }
    const ctx = cavityContext(base)
    const layout = withIds(base.layout)
    const [comp] = compartments(layout, ctx)
    const bin: BinParams = {
      ...base,
      layout,
      pocketFills: {
        [comp.id]: { ...DEFAULT_POCKET_FILL, depth: 5, countX: 2, countY: 2 },
      },
    }

    const freePrims = buildDiagnosticHighlights({
      part: { kind: "bin", params: bin },
      entities: [{ kind: "pocket", id: "p1" }],
      fieldKey: "bin.pocketItems",
    })
    const freeFp = freePrims.find((p) => p.kind === "footprint" && p.tag === "pocket:p1")
    expect(freeFp).toBeDefined()
    if (freeFp?.kind === "footprint") {
      expect(freeFp.loops.length).toBeGreaterThan(0)
    }

    const fillPrims = buildDiagnosticHighlights({
      part: { kind: "bin", params: bin },
      entities: [{ kind: "pocket", id: `fill:${comp.id}` }],
      fieldKey: "bin.pocketFills",
    })
    const fillFp = fillPrims.find((p) => p.kind === "footprint" && p.tag === `pocket:fill:${comp.id}`)
    expect(fillFp).toBeDefined()
    if (fillFp?.kind === "footprint") {
      expect(fillFp.loops.length).toBeGreaterThan(0)
    }
  })

  it("uses pocket width and length (not depth) for fallback free-pocket rings, with rotation", () => {
    const bin: BinParams = {
      ...DEFAULT_BIN,
      cellsX: 2,
      cellsY: 2,
      heightUnits: 6,
      vaseMode: true,
      pocketItems: [
        {
          ...DEFAULT_POCKET_ITEM,
          id: "rect-bad",
          shape: "rect",
          x: 0,
          y: 0,
          width: 30,
          length: 12,
          depth: 80,
          clearance: 0,
          rotation: 0,
        },
        {
          ...DEFAULT_POCKET_ITEM,
          id: "rect-rot",
          shape: "rect",
          x: 0,
          y: 0,
          width: 30,
          length: 12,
          depth: 80,
          clearance: 0,
          rotation: 90,
        },
        {
          ...DEFAULT_POCKET_ITEM,
          id: "circ-bad",
          shape: "circle",
          x: 10,
          y: -5,
          width: 16,
          length: 4,
          depth: 90,
          clearance: 0,
          rotation: 0,
        },
      ],
    }

    const rectPrims = buildDiagnosticHighlights({
      part: { kind: "bin", params: bin },
      entities: [{ kind: "pocket", id: "rect-bad" }],
      fieldKey: "bin.pocketItems",
    })
    const rectRing = rectPrims.find((p) => p.kind === "ring" && p.tag === "pocket:rect-bad")
    expect(rectRing).toBeDefined()
    if (rectRing?.kind === "ring") {
      const xs = rectRing.points.map((pt) => pt[0])
      const ys = rectRing.points.map((pt) => pt[1])
      expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(30, 4)
      expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(12, 4)
    }

    const rotPrims = buildDiagnosticHighlights({
      part: { kind: "bin", params: bin },
      entities: [{ kind: "pocket", id: "rect-rot" }],
      fieldKey: "bin.pocketItems",
    })
    const rotRing = rotPrims.find((p) => p.kind === "ring" && p.tag === "pocket:rect-rot")
    expect(rotRing).toBeDefined()
    if (rotRing?.kind === "ring") {
      const xs = rotRing.points.map((pt) => pt[0])
      const ys = rotRing.points.map((pt) => pt[1])
      expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(12, 4)
      expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(30, 4)
    }

    const circPrims = buildDiagnosticHighlights({
      part: { kind: "bin", params: bin },
      entities: [{ kind: "pocket", id: "circ-bad" }],
      fieldKey: "bin.pocketItems",
    })
    const circRing = circPrims.find((p) => p.kind === "ring" && p.tag === "pocket:circ-bad")
    expect(circRing).toBeDefined()
    if (circRing?.kind === "ring") {
      const xs = circRing.points.map((pt) => pt[0])
      const ys = circRing.points.map((pt) => pt[1])
      expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(16, 4)
      expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(16, 4)
    }
  })

  it("uses vaseBodyParams thickness for vase-mode side highlights and never emits NaN on invalid/over-budget params", () => {
    const vaseBin = withWallCutout(
      {
        ...DEFAULT_BIN,
        cellsX: 2,
        cellsY: 2,
        heightUnits: 6,
        wallThickness: 3.0,
        vaseMode: true,
        vaseExtrusionWidth: 0.9,
      },
      "front",
      { ...DEFAULT_WALL_CUTOUT, enabled: true }
    )
    const vasePrims = buildDiagnosticHighlights({
      part: { kind: "bin", params: vaseBin },
      entities: [{ kind: "side", id: "front" }],
      fieldKey: "bin.wallCutouts",
    })
    const slab = vasePrims.find((p) => p.kind === "wallSlab" && p.tag === "side:front")
    expect(slab?.kind).toBe("wallSlab")
    if (slab?.kind === "wallSlab") {
      expect(slab.size[1]).toBeCloseTo(vaseBodyParams(vaseBin).wallThickness, 6)
    }

    const nanBin: BinParams = { ...DEFAULT_BIN, cellsX: Number.NaN, wallThickness: Number.NaN }
    const nanPrims = buildDiagnosticHighlights({
      part: { kind: "bin", params: nanBin },
      entities: [{ kind: "side", id: "front" }],
      fieldKey: "bin.wallThickness",
    })
    expect(nanPrims.length).toBeGreaterThan(0)
    for (const prim of nanPrims) {
      if (prim.kind === "box" || prim.kind === "wallSlab") {
        expect(prim.center.every(Number.isFinite)).toBe(true)
        expect(prim.size.every(Number.isFinite)).toBe(true)
      } else if (prim.kind === "ring" || prim.kind === "line") {
        expect(prim.points.every((pt) => pt.every(Number.isFinite))).toBe(true)
      }
    }

    const hugeBin: BinParams = { ...DEFAULT_BIN, cellsX: 500, cellsY: 500 }
    const hugePrims = buildDiagnosticHighlights({
      part: { kind: "bin", params: hugeBin },
      entities: [{ kind: "compartment", id: "0" }],
      fieldKey: "bin.layout",
    })
    expect(hugePrims.length).toBeGreaterThan(0)
  })
})

describe("buildDiagnosticHighlights — baseplate & lid entities (cell, piece, seam)", () => {
  it("matches exact 0-based cell coordinates emitted by cellEntities in baseKit/baseRules", () => {
    const plateParams: BaseplateParams = {
      ...DEFAULT_BASEPLATE,
      cellsX: 4,
      cellsY: 3,
      style: "weighted",
      fitWidth: 180,
      alignX: "start",
    }
    const plate = withBedArea(plateParams, DEFAULT_BED_AREA)
    const idx = cellIndex(plate, 2, 1)
    const entities = cellEntities(plate, [idx])
    expect(entities).toEqual([{ kind: "cell", x: 2, y: 1 }])

    const [expectedX, expectedY] = cellCentre(plate, idx)
    const prims = buildDiagnosticHighlights({
      part: { kind: "baseplate", params: plate },
      entities,
      fieldKey: "baseplate.weightPocketDepth",
      plateSummary: baseplateSummary(plate),
    })
    const box = prims.find((p) => p.kind === "box" && p.tag === "cell:2,1")
    expect(box).toBeDefined()
    if (box?.kind === "box") {
      expect(box.center[0]).toBeCloseTo(expectedX, 6)
      expect(box.center[1]).toBeCloseTo(expectedY, 6)
    }
  })

  it("highlights split baseplate pieces and seams accurately", () => {
    const plateParams: BaseplateParams = {
      ...DEFAULT_BASEPLATE,
      cellsX: 6,
      cellsY: 4,
      splitMode: "manual",
      cutsX: [3],
      cutsY: [2],
    }
    const plate = withBedArea(plateParams, DEFAULT_BED_AREA)
    const summary = baseplateSummary(plate)
    expect(summary.plan.pieces.length).toBe(4)
    const piece2 = summary.plan.pieces.find((pc) => pc.number === 2)!
    const seam12 = summary.joints.ctx.seams.find((s) => s.a.number === 1 && s.b.number === 2)!
    expect(seam12).toBeDefined()

    const pieceNormal = buildDiagnosticHighlights({
      part: { kind: "baseplate", params: plate },
      entities: [{ kind: "piece", id: "2" }],
      fieldKey: "baseplate.splitMode",
      plateSummary: summary,
    })
    const boxN = pieceNormal.find((p) => p.kind === "box" && p.tag === "piece:2")
    expect(boxN?.kind).toBe("box")
    if (boxN?.kind === "box") {
      expect(boxN.center[0]).toBeCloseTo((piece2.x0 + piece2.x1) / 2, 6)
      expect(boxN.center[1]).toBeCloseTo((piece2.y0 + piece2.y1) / 2, 6)
    }

    const seamNormal = buildDiagnosticHighlights({
      part: { kind: "baseplate", params: plate },
      entities: [{ kind: "seam", id: "1-2" }],
      fieldKey: "baseplate.joinMethod",
      plateSummary: summary,
    })
    const slabN = seamNormal.find((p) => p.kind === "wallSlab" && p.tag === "seam:1-2")
    expect(slabN?.kind).toBe("wallSlab")
    expect(seamNormal.some((p) => p.kind === "line" && p.tag === "seamLine:1-2")).toBe(true)
  })

  it("highlights lid cells accurately", () => {
    const lid = { ...DEFAULT_LID, cellsX: 2, cellsY: 2 }
    const prims = buildDiagnosticHighlights({
      part: { kind: "lid", params: lid },
      entities: [{ kind: "cell", x: 1, y: 0 }],
      fieldKey: "lid.magnetHoles",
    })
    const box = prims.find((p) => p.kind === "box" && p.tag === "cell:1,0")
    expect(box).toBeDefined()
    if (box?.kind === "box") {
      expect(box.center[0]).toBeCloseTo(21, 5)
      expect(box.center[1]).toBeCloseTo(-21, 5)
    }
  })
})

describe("buildDiagnosticHighlights — fallbacks when entities are empty", () => {
  it("routes floorTop, lip, wallThickness, and general fields to distinct visual zones", () => {
    const part = { kind: "bin" as const, params: DEFAULT_BIN }

    const floorPrims = buildDiagnosticHighlights({ part, entities: [], fieldKey: "bin.floorTop" })
    expect(floorPrims.some((p) => p.tag === "fallback:floor")).toBe(true)

    const lipPrims = buildDiagnosticHighlights({ part, entities: [], fieldKey: "bin.lip" })
    expect(lipPrims.some((p) => p.tag === "fallback:top")).toBe(true)

    const wallPrims = buildDiagnosticHighlights({ part, entities: [], fieldKey: "bin.wallThickness" })
    expect(wallPrims.filter((p) => p.kind === "wallSlab").length).toBe(4)

    const generalPrims = buildDiagnosticHighlights({ part, entities: [], fieldKey: "bin.cellsX" })
    expect(generalPrims.some((p) => p.tag === "fallback:bounds")).toBe(true)
  })
})

describe("diagnosticHighlight lifecycle (activation, resolution auto-clear, kind switch)", () => {
  it("activates from diagnostic focus and auto-clears when resolved or when switching part kind", () => {
    const invalidBin: BinParams = withWallCutout({ ...DEFAULT_BIN, slidingLid: true }, "front", {
      ...DEFAULT_WALL_CUTOUT,
      enabled: true,
    })
    const badAnalysis = analyze({ kind: "bin", params: invalidBin }, DEFAULT_BED_AREA, { revision: 1 })
    const errDiag = badAnalysis.diagnostics.find((d) => d.severity === "error")!
    expect(errDiag).toBeDefined()

    const active = diagnosticHighlightFromFocus(
      "bin",
      "bin.wallCutouts",
      { kind: "side", id: "front" },
      {
        entities: errDiag.entities,
        label: "Conflito de recorte",
        severity: "error",
        diagnostic: { rule: errDiag.rule, instance: errDiag.instance },
      },
      badAnalysis
    )
    expect(active).not.toBeNull()
    expect(active!.severity).toBe("error")
    expect(active!.entities).toEqual(errDiag.entities)

    expect(resolveActiveDiagnosticHighlight(active, "bin", badAnalysis, false)).toEqual(active)

    expect(resolveActiveDiagnosticHighlight(active, "baseplate", badAnalysis, false)).toBeNull()

    const fixedBin = withWallCutout(invalidBin, "front", { enabled: false })
    const goodAnalysis = analyze({ kind: "bin", params: fixedBin }, DEFAULT_BED_AREA, { revision: 2 })
    expect(resolveActiveDiagnosticHighlight(active, "bin", goodAnalysis, true)).toBeNull()

    const suppressed = diagnosticHighlightFromFocus(
      "bin",
      "bin.wallCutouts",
      { kind: "side", id: "front" },
      { highlight: false },
      badAnalysis
    )
    expect(suppressed).toBeNull()
  })

  it("keeps warning highlights active while warning persists and clears them when warning disappears", () => {
    const warnDiag: Diagnostic = {
      rule: "bin.thinWall",
      instance: "warn",
      severity: "warning",
      fields: [{ part: "bin", field: "wallThickness" }],
      entities: [],
      message: { key: "gridfinity.fields.raw", values: { field: "Parede fina" } },
    }
    const withWarn = makeAnalysis([warnDiag])
    const withoutWarn = makeAnalysis([])

    const highlight: DiagnosticHighlightState = {
      kind: "bin",
      fieldKey: "bin.wallThickness",
      entities: [],
      severity: "warning",
      diagnostic: { rule: "bin.thinWall", instance: "warn" },
    }
    expect(resolveActiveDiagnosticHighlight(highlight, "bin", withWarn, true)).toEqual(highlight)
    expect(resolveActiveDiagnosticHighlight(highlight, "bin", withoutWarn, true)).toBeNull()
  })

  it("activates from matching diagnostic even without explicit opts and clears cleanly on Escape", () => {
    const invalidBin: BinParams = withWallCutout({ ...DEFAULT_BIN, slidingLid: true }, "front", {
      ...DEFAULT_WALL_CUTOUT,
      enabled: true,
    })
    const badAnalysis = analyze({ kind: "bin", params: invalidBin }, DEFAULT_BED_AREA, { revision: 1 })

    let state: DiagnosticHighlightState | null = diagnosticHighlightFromFocus(
      "bin",
      "bin.wallCutouts",
      { kind: "side", id: "front" },
      undefined,
      badAnalysis
    )
    expect(state).not.toBeNull()
    expect(state!.severity).toBe("error")

    state = null
    expect(resolveActiveDiagnosticHighlight(state, "bin", badAnalysis, false)).toBeNull()
  })
})

describe("diagnostic highlight robustness and idling", () => {
  it("an invalid free polygon (2³² sides) falls back to the generic ring instead of throwing", () => {
    const bin: BinParams = {
      ...DEFAULT_BIN,
      cellsX: 2,
      cellsY: 2,
      heightUnits: 6,
      floorTop: 14,
      pocketItems: [{ ...DEFAULT_POCKET_ITEM, id: "p1", x: 10, y: -5, depth: 5, shape: "polygon", sides: 4294967296 }],
    }
    const prims = buildDiagnosticHighlights({ part: { kind: "bin", params: bin }, entities: [{ kind: "pocket", id: "p1" }], fieldKey: "bin.pocketItems" })
    expect(prims.some((p) => p.kind === "footprint")).toBe(false)
    const ring = prims.find((p) => p.kind === "ring" && p.tag === "pocket:p1")
    expect(ring).toBeDefined()
    if (ring?.kind === "ring") expect(ring.points.flat().every(Number.isFinite)).toBe(true)
  })

  it("pulses for a finite time, then asks for no more frames (the canvas renders on demand)", () => {
    let frames = 0
    let t = 0
    let last = highlightPulse(0)
    while (last.more && frames < 10_000) {
      frames++
      t += 16
      last = highlightPulse(t)
    }
    expect(frames).toBeLessThanOrEqual(Math.ceil(PULSE_MS / 16) + 1)
    expect(last.more).toBe(false)
    expect(highlightPulse(PULSE_MS * 10)).toEqual(last)
    expect(last.opacity).toBeGreaterThan(0)
  })
})
