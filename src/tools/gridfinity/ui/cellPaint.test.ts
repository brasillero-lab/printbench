import { describe, expect, it } from "vitest"
import { shownText } from "@/tools/gridfinity/core/textTesting"

import {
  cellAt,
  cellsAlong,
  commitPaint,
  gridSegments,
  hoverRepick,
  offCellsOf,
  paintCells,
  paintGrid,
  paintTint,
  pickCell,
  releaseStroke,
  sameGrid,
  shownMask,
  shownPlateOf,
  startStroke,
  strokeBrush,
  strokeRelease,
  strokeTo,
  topHit,
  type PaintStroke,
} from "./cellPaint"
import type { GeoRay } from "./CutoutOverlay"
import { DragController } from "@/shared/ui/dragSession"
import { RESIZE_DRAG_POLICY } from "./resizeHandles"
import { resolveSection } from "@/shared/ui/sectionPlane"
import { historyReducer, type State } from "@/shared/ui/useHistory"
import {
  PLATE_CUTS_HINT,
  PLATE_PAINT_HINT,
  PLATE_PAINT_OVER_BUDGET_HINT,
  plateCellsModeTitle,
  plateViewportModeHint,
  shouldMountCutOverlay,
  shouldMountPlatePaintOverlay,
  shouldMountPlateResizeOverlay,
  type PlateViewportMode,
} from "./viewportModes"
import { DEFAULT_BASEPLATE, normalizeOffCells, occupiedMask, type BaseplateParams } from "@/tools/gridfinity/core/baseplate"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { preflight } from "@/tools/gridfinity/core/project/preflight"
import { analyze } from "@/tools/gridfinity/core/project/rules"
import { certified } from "@/tools/gridfinity/core/project/diagnostics"
import type { Message } from "@/shared/message"

const shown = (m: Message | null) => m && shownText(m)

// 42 mm per cell (spec, no clearance on the plate); Frame top 0,35 + 4,65 = 5 mm (spec).

const plate = (patch: Partial<BaseplateParams>): BaseplateParams => ({ ...DEFAULT_BASEPLATE, ...patch })
const down = (x: number, y: number): GeoRay => ({ origin: [x, y, 500], dir: [0, 0, -1] })
const ON = true
const OFF = false

describe("cells: where the pointer lands", () => {
  it("the top plane is the plate's top (Frame 5 mm, Weighted 11,4 mm), seen from above only", () => {
    expect(paintGrid(plate({})).top).toBeCloseTo(5, 9)
    expect(paintGrid(plate({ style: "weighted" })).top).toBeCloseTo(11.4, 9)
    expect(topHit(down(10, -20), 5)).toEqual([10, -20])
    // |cos| 0,05 < 0,08 to the normal: grazing.
    expect(topHit({ origin: [0, 0, -50], dir: [0, 0, 1] }, 5)).toBeNull()
    const g = Math.sqrt(1 - 0.05 ** 2)
    expect(topHit({ origin: [0, 0, 50], dir: [g, 0, -0.05] }, 5)).toBeNull()
    const ok = Math.sqrt(1 - 0.09 ** 2)
    expect(topHit({ origin: [0, 0, 50], dir: [ok, 0, -0.09] }, 5)?.[0]).toBeCloseTo((45 / 0.09) * ok, 6)
    expect(topHit({ origin: [0, 0, 3], dir: [0, 0, -1] }, 5)).toBeNull()
  })

  it("asymmetric drawer padding: an edge cell takes its padding, the corner cell its corner, nothing past the envelope", () => {
    // 3 × 2 cells (126 × 84) in a 150 × 100 drawer, grid at start/end: lines X −75 | −33 | 9 | 75; Y −50 | 8 | 50.
    const p = plate({ cellsX: 3, cellsY: 2, fitWidth: 150, fitDepth: 100, alignX: "start", alignY: "end" })
    const g = paintGrid(p)
    expect(g.xs).toEqual([-75, -33, 9, 75])
    expect(g.ys).toEqual([-50, 8, 50])
    expect(cellAt(g, 70, 30)).toBe(5)
    expect(cellAt(g, 0, -49)).toBe(1)
    expect(cellAt(g, 74, -49)).toBe(2)
    expect(cellAt(g, 75.5, 0)).toBeNull()
    expect(cellAt(g, 0, -50.5)).toBeNull()
    expect(pickCell(g, down(74, -49), null)).toEqual({ index: 2, point: [74, -49] })
    expect(pickCell(g, down(80, 0), null)).toBeNull()
  })

  it("an off cell is picked too (a press there turns it back on)", () => {
    const p = plate({ cellsX: 2, cellsY: 1, offCells: [[1, 0]] })
    const g = paintGrid(p)
    const hit = pickCell(g, down(21, 0), null)!
    expect(hit.index).toBe(1)
    expect(strokeBrush(occupiedMask(p), hit.index)).toBe(ON)
  })
})

describe("cells: a stroke", () => {
  /** x −210…210: cell k is centred at −189 + 42k. */
  const STRIP = plate({ cellsX: 10, cellsY: 1 })
  const g = paintGrid(STRIP)
  const at = (k: number): [number, number] => [-189 + 42 * k, 0]

  it("a fast sweep crossing nine cells in one sample paints all ten", () => {
    const s = startStroke(occupiedMask(STRIP), 10, 0, at(0), 1)
    expect(s.brush).toBe(OFF)
    expect(strokeTo(s, g, at(9), null)).toBe(true)
    expect(s.draft.every((v) => v === OFF)).toBe(true)
    expect(cellsAlong(g, at(0), at(9), null)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
    expect(cellsAlong(g, at(7), at(2), null)).toEqual([7, 6, 5, 4, 3, 2])
  })

  it("a diagonal sweep crosses the cells along its line only", () => {
    // 3 × 3: lines −63 | −21 | 21 | 63.
    const sq = paintGrid(plate({ cellsX: 3, cellsY: 3 }))
    expect(cellsAlong(sq, [-42, -42], [42, 42], null)).toEqual([0, 4, 8])
    expect(cellsAlong(sq, [-42, -42], [42, 0], null)).toEqual([0, 1, 4, 5])
  })

  it("repeat visits within a stroke change nothing (the same draft, no redraw)", () => {
    const s = startStroke(occupiedMask(STRIP), 10, 3, at(3), 1)
    strokeTo(s, g, at(5), null)
    const once = s.draft
    expect(strokeTo(s, g, at(3), null)).toBe(false)
    expect(strokeTo(s, g, at(5), null)).toBe(false)
    expect(s.draft).toBe(once)
    expect(offCellsOf(s.draft, 10)).toEqual([[3, 0], [4, 0], [5, 0]])
    expect(paintCells(once, [3, 4, 5], OFF)).toBeNull()
  })

  it("the brush is the first cell's opposite for the whole stroke: on cells crossed by a 'turn on' stroke stay on", () => {
    const p = plate({ cellsX: 10, cellsY: 1, offCells: [[2, 0], [4, 0], [8, 0]] })
    const s = startStroke(occupiedMask(p), 10, 2, at(2), 1)
    expect(s.brush).toBe(ON)
    strokeTo(s, g, at(5), null)
    expect(offCellsOf(s.draft, 10)).toEqual([[8, 0]])
  })

  it("out of the grid the stroke keeps going and paints nothing; a grazing or underside sample paints no line it never showed", () => {
    const s = startStroke(occupiedMask(STRIP), 10, 0, at(0), 1)
    strokeTo(s, g, [-260, 0], null)
    expect(offCellsOf(s.draft, 10)).toEqual([[0, 0]])
    strokeTo(s, g, at(1), null)
    expect(offCellsOf(s.draft, 10)).toEqual([[0, 0], [1, 0]])
    strokeTo(s, g, null, null)
    strokeTo(s, g, at(6), null)
    expect(offCellsOf(s.draft, 10)).toEqual([[0, 0], [1, 0], [6, 0]])
  })

  it("the section plane: a press on the removed side is refused, a sweep across it paints only the kept cells", () => {
    // 4 × 1: x −84…84.
    const four = plate({ cellsX: 4, cellsY: 1 })
    const g4 = paintGrid(four)
    const keepLeft = resolveSection({ enabled: true, settings: { axis: "x", position: 0, flip: false } }, { min: [-84, -21, 0], max: [84, 21, 5] })
    expect(pickCell(g4, down(63, 0), keepLeft)).toBeNull()
    expect(pickCell(g4, down(-63, 0), keepLeft)?.index).toBe(0)
    // Cell 1 is x −42…0.
    expect(pickCell(g4, down(-1, 0), keepLeft)?.index).toBe(1)
    expect(pickCell(g4, down(1, 0), keepLeft)).toBeNull()
    const s = startStroke(occupiedMask(four), 4, 0, [-63, 0], 1)
    strokeTo(s, g4, [63, 0], keepLeft)
    expect(offCellsOf(s.draft, 4)).toEqual([[0, 0], [1, 0]])
    expect(cellsAlong(g4, [63, 0], [-10, 0], keepLeft)).toEqual([1])
    const low = resolveSection({ enabled: true, settings: { axis: "z", position: 3, flip: false } }, { min: [-84, -21, 0], max: [84, 21, 5] })
    expect(pickCell(g4, down(-63, 0), low)).toBeNull()
    const high = resolveSection({ enabled: true, settings: { axis: "z", position: 5, flip: false } }, { min: [-84, -21, 0], max: [84, 21, 5] })
    expect(pickCell(g4, down(-63, 0), high)?.index).toBe(0)
  })

  it("the section plane through a cell: a sweep paints the cell whose kept sliver it crosses", () => {
    // Lines X −75 | −33 | 9 | 75: the plane at −30 cuts cell 1 3 mm in.
    const g = paintGrid(plate({ cellsX: 3, cellsY: 2, fitWidth: 150, fitDepth: 100, alignX: "start", alignY: "end" }))
    const keep = resolveSection({ enabled: true, settings: { axis: "x", position: -30, flip: false } }, { min: [-75, -50, 0], max: [75, 50, 5] })
    // The same cell, kept at x −31 and cut away at x −29.
    expect(pickCell(g, down(-31, -20), keep)?.index).toBe(1)
    expect(pickCell(g, down(-29, -20), keep)).toBeNull()
    // Unsplit, the piece's midpoint (x −12) is cut away and cell 1 would be skipped.
    expect(cellsAlong(g, [-50, -20], [50, -20], keep)).toEqual([0, 1])
    expect(cellsAlong(g, [50, -20], [-50, -20], keep)).toEqual([1, 0])
  })
})

function editor(params: BaseplateParams) {
  let h: State<BaseplateParams> = { past: [], present: params, future: [], base: undefined, lastKey: undefined, lastAt: 0 }
  const keys: (string | undefined)[] = []
  const dispatch = (a: Parameters<typeof historyReducer<BaseplateParams>>[1]) => (h = historyReducer(h, a))
  return {
    get h() {
      return h
    },
    keys,
    set: (update: (p: BaseplateParams) => BaseplateParams, mergeKey?: string) => {
      keys.push(mergeKey)
      dispatch({ type: "set", update, mergeKey, at: 0 })
    },
    history: { begin: () => dispatch({ type: "begin" }), commit: () => dispatch({ type: "commit" }) },
    undo: () => dispatch({ type: "undo" }),
  }
}

function stroke(ed: ReturnType<typeof editor>, press: number, revision: () => number, rev = 1) {
  const p = ed.h.present
  const g = paintGrid(p)
  const centre = (i: number): [number, number] => {
    const ix = i % p.cellsX
    const iy = Math.floor(i / p.cellsX)
    return [(g.xs[ix] + g.xs[ix + 1]) / 2, (g.ys[iy] + g.ys[iy + 1]) / 2]
  }
  const s: PaintStroke = startStroke(occupiedMask(p), p.cellsX, press, centre(press), rev)
  const target = new EventTarget()
  // Client px are plan mm here (the overlay maps them through the view's ray).
  const ctrl = new DragController(
    (fx) => {
      if (fx !== "commit" && fx !== "select") return
      const at = ctrl.releasePoint
      const off = releaseStroke(s, g, at ? [at[0], at[1]] : null, null, revision())
      if (off) commitPaint(ed.history, ed.set, off)
    },
    () => {},
    RESIZE_DRAG_POLICY
  )
  ctrl.down(...centre(press), 1, target)
  let last = centre(press)
  return {
    s,
    ctrl,
    to: (i: number) => {
      last = centre(i)
      ctrl.move(...last)
      strokeTo(s, g, last, null)
    },
    end: (type: "pointerup" | "pointercancel" | "lostpointercapture" = "pointerup", at?: number) => {
      const [clientX, clientY] = at === undefined ? last : centre(at)
      target.dispatchEvent(Object.assign(new Event(type), { pointerId: 1, clientX, clientY }))
    },
  }
}

describe("cells: the release", () => {
  const P = plate({ cellsX: 4, cellsY: 2 })

  it("a stroke edits nothing until the release, then one undo step with the offCells merge key, normalized", () => {
    const ed = editor(P)
    const d = stroke(ed, 4, () => 1)
    d.to(7)
    expect(ed.h.present).toBe(P)
    d.end()
    expect(ed.h.present.offCells).toEqual([[0, 1], [1, 1], [2, 1], [3, 1]])
    expect(ed.h.past).toHaveLength(1)
    expect(ed.keys).toEqual(["offCells"])
    expect(normalizeOffCells(ed.h.present)).toBe(ed.h.present)
  })

  it("a press released without moving toggles that one cell", () => {
    const ed = editor(P)
    stroke(ed, 2, () => 1).end()
    expect(ed.h.present.offCells).toEqual([[2, 0]])
  })

  it("a press released on another cell with no move between paints every cell to the release (the release is sampled)", () => {
    const ed = editor(P)
    stroke(ed, 0, () => 1).end("pointerup", 3)
    expect(ed.h.present.offCells).toEqual([[0, 0], [1, 0], [2, 0], [3, 0]])
    const ed2 = editor(P)
    const d = stroke(ed2, 0, () => 1)
    d.to(1)
    d.end("pointerup", 3)
    expect(ed2.h.present.offCells).toEqual([[0, 0], [1, 0], [2, 0], [3, 0]])
  })

  it("the release sample: a stale revision samples nothing; an unusable release point paints no line to it", () => {
    const g = paintGrid(P)
    const base = occupiedMask(P)
    const stale = startStroke(base, 4, 0, [-63, -21], 1)
    expect(releaseStroke(stale, g, [63, -21], null, 2)).toBeNull()
    expect(offCellsOf(stale.draft, 4)).toEqual([[0, 0]])
    const blind = startStroke(base, 4, 0, [-63, -21], 1)
    expect(releaseStroke(blind, g, null, null, 1)).toEqual([[0, 0]])
    const keepLeft = resolveSection({ enabled: true, settings: { axis: "x", position: 0, flip: false } }, { min: [-84, -42, 0], max: [84, 42, 5] })
    const cut = startStroke(base, 4, 0, [-63, -21], 1)
    expect(releaseStroke(cut, g, [63, -21], keepLeft, 1)).toEqual([[0, 0], [1, 0]])
  })

  it("two quick strokes are two undo steps (a transaction never merges, even with the same key at the same instant)", () => {
    const ed = editor(P)
    const a = stroke(ed, 0, () => 1)
    a.to(1)
    a.end()
    const b = stroke(ed, 3, () => 1)
    b.end()
    expect(ed.h.present.offCells).toEqual([[0, 0], [1, 0], [3, 0]])
    expect(ed.h.past).toHaveLength(2)
    ed.undo()
    expect(ed.h.present.offCells).toEqual([[0, 0], [1, 0]])
    ed.undo()
    expect(ed.h.present).toBe(P)
  })

  it("Escape, pointercancel, a lost capture and an unmount record nothing, pressed or dragging", () => {
    const ed = editor(P)
    for (const moved of [false, true]) {
      const esc = stroke(ed, 0, () => 1)
      if (moved) esc.to(3)
      esc.ctrl.escape()
      const cancel = stroke(ed, 0, () => 1)
      if (moved) cancel.to(3)
      cancel.end("pointercancel")
      const lost = stroke(ed, 0, () => 1)
      if (moved) lost.to(3)
      lost.end("lostpointercapture")
      const gone = stroke(ed, 0, () => 1)
      if (moved) gone.to(3)
      gone.ctrl.dispose()
    }
    expect(ed.h.past).toHaveLength(0)
    expect(ed.h.present).toBe(P)
    expect(ed.keys).toEqual([])
  })

  it("a stale revision (an undo or a sidebar edit under the stroke) records nothing, and an unchanged draft neither", () => {
    const ed = editor(P)
    let revision = 1
    const d = stroke(ed, 0, () => revision)
    d.to(2)
    revision = 2
    d.end()
    expect(ed.h.past).toHaveLength(0)
    const base = occupiedMask(P)
    expect(strokeRelease({ revision: 1, cellsX: 4, brush: OFF, base, draft: base, last: null }, 1)).toBeNull()
    expect(strokeRelease({ revision: 1, cellsX: 4, brush: OFF, base, draft: [...base], last: null }, 1)).toBeNull()
  })
})

describe("cells: an invalid request and its repair", () => {
  const errors = (p: BaseplateParams) => analyze({ kind: "baseplate", params: p }, DEFAULT_BED_AREA).diagnostics.filter((x) => x.severity === "error").map((x) => shownText(x.message))

  it("an empty request is diagnosed (no clamp), the painter stays mounted, and the next stroke repairs it", () => {
    const P = plate({ cellsX: 2, cellsY: 1 })
    const ed = editor(P)
    const d = stroke(ed, 0, () => 1)
    d.to(1)
    d.end()
    const empty = ed.h.present
    expect(empty.offCells).toEqual([[0, 0], [1, 0]])
    expect(errors(empty)).toContain("Ligue pelo menos uma célula da base.")
    const shown = occupiedMask(P)
    expect(paintTint(occupiedMask(empty), shown)).toEqual({ add: [], remove: [0, 1], off: [], on: [] })
    expect(preflight({ kind: "baseplate", params: empty })).toEqual([])
    expect(shouldMountPlatePaintOverlay({ kind: "baseplate", hasPlatePreview: true, overBudget: false, maskIssue: true, mode: "none" })).toBe(true)
    stroke(ed, 1, () => 1).end()
    expect(ed.h.present.offCells).toEqual([[0, 0]])
    expect(errors(ed.h.present)).toEqual([])
    expect(ed.h.past).toHaveLength(2)
    expect(paintTint(occupiedMask(ed.h.present), shown)).toEqual({ add: [], remove: [0], off: [], on: [1] })
  })

  it("a disconnected request (islands) is diagnosed, previewable but not exportable, and repaired by turning the gap back on", () => {
    const P = plate({ cellsX: 3, cellsY: 1 })
    const ed = editor(P)
    stroke(ed, 1, () => 1).end()
    expect(errors(ed.h.present)).toContain("As células ligadas precisam formar uma peça só, vizinhas pelos lados (célula só encostando no canto não liga).")
    const a = analyze({ kind: "baseplate", params: ed.h.present }, DEFAULT_BED_AREA)
    expect(certified(a, "preview")).toBe(true)
    expect(certified(a, "export")).toBe(false)
    stroke(ed, 1, () => 1).end()
    expect(ed.h.present.offCells).toEqual([])
    expect(errors(ed.h.present)).toEqual([])
  })

  it("the tint: added and removed against the base mask, faint guides on cells off in both, the rest on in both", () => {
    const shown = [ON, OFF, ON, OFF]
    expect(paintTint([ON, ON, OFF, OFF], shown)).toEqual({ add: [1], remove: [2], off: [3], on: [0] })
  })

  it("an invalid resize: over a mesh of another grid there is no difference to draw, over the same grid the mesh's cells", () => {
    const four = plate({ cellsX: 4, cellsY: 3, offCells: [[1, 0], [1, 1], [1, 2]] })
    const three = plate({ cellsX: 3, cellsY: 3, offCells: [[1, 0], [1, 1], [1, 2]] })
    const shown = shownPlateOf(plate({ cellsX: 4, cellsY: 3 }))
    // Spec: 42 mm cells centred.
    expect(shown.xs).toEqual([-84, -42, 0, 42, 84])
    expect(paintGrid(three).xs).toEqual([-63, -21, 21, 63])
    expect(shownMask(paintGrid(three), shown)).toBeNull()
    // The request's middle column (x −21…21) is the old mesh's third column.
    expect(cellAt(paintGrid(three), 10, 0)).toBe(4)
    expect(cellAt(shown, 10, 0)).toBe(6)
    const padded = plate({ cellsX: 4, cellsY: 3, fitWidth: 200, alignX: "start" })
    expect(shownMask(paintGrid(padded), shown)).toBeNull()
    expect(shownMask(paintGrid(plate({ cellsX: 4, cellsY: 3, style: "weighted" })), shown)).toBeNull()
    expect(sameGrid(paintGrid(padded), shown)).toBe(false)
    expect(shownMask(paintGrid(four), null)).toBeNull()
    expect(shownMask(paintGrid(four), shown)).toBe(shown.on)
    // 4 + 4 segments for 3 × 3, at the Frame top 5 mm (spec).
    const seg = gridSegments(paintGrid(three))
    expect(seg).toHaveLength(16)
    expect(seg.slice(0, 2)).toEqual([[-63, -63, 5], [-63, 63, 5]])
  })

  it("the hover under a still pointer: a view change picks it again at the pointer, the same view does not", () => {
    const key = [0, 0, 500, 0, 0, 0, 1]
    expect(hoverRepick({ pointer: [120, 80], viewKey: key }, [...key])).toBeNull()
    expect(hoverRepick({ pointer: [120, 80], viewKey: key }, [0, 0, 650, 0, 0, 0, 1])).toEqual([120, 80])
    expect(hoverRepick(null, [0, 0, 650, 0, 0, 0, 1])).toBeNull()
  })
})

describe("cells: the mode", () => {
  const modes: PlateViewportMode[] = ["none", "cuts", "resize", "cells"]
  const flags = [true, false]
  const base = { kind: "baseplate", hasPlatePreview: true } as const

  it("a clean preview by default; one editing overlay at a time; consolidated cuts and broken cells stay drawn, passive", () => {
    for (const mode of modes)
      for (const valid of flags) {
        const mounted = [
          shouldMountCutOverlay({ ...base, valid, hasSummary: true, canCut: true, maskIssue: false, split: false, mode }),
          shouldMountPlateResizeOverlay({ ...base, mode }),
          shouldMountPlatePaintOverlay({ ...base, overBudget: false, maskIssue: false, mode }),
        ]
        expect(mounted.filter(Boolean).length).toBe(mode === "none" || (mode === "cuts" && !valid) ? 0 : 1)
      }
    // A split plate keeps its cut lines on screen in every mode (interactive only in "cuts").
    for (const mode of modes) expect(shouldMountCutOverlay({ ...base, valid: true, hasSummary: true, canCut: true, maskIssue: false, split: true, mode })).toBe(true)
    // Broken cells: the painter shows the alert in every mode, and the cut lines go.
    for (const mode of modes) {
      expect(shouldMountPlatePaintOverlay({ ...base, overBudget: false, maskIssue: true, mode })).toBe(true)
      expect(shouldMountCutOverlay({ ...base, valid: true, hasSummary: true, canCut: true, maskIssue: true, split: true, mode })).toBe(false)
    }
    expect(shouldMountPlatePaintOverlay({ kind: "bin", hasPlatePreview: false, overBudget: false, maskIssue: false, mode: "cells" })).toBe(false)
    expect(shown(plateCellsModeTitle())).toBe("Ligue ou desligue células da base clicando ou arrastando no 3D")
  })

  it("the hints match openGrid's, and preflight: a grid past the budget mounts no painter and the hint sends to the panel", () => {
    expect(plateViewportModeHint("none", { fit: { x: false, y: false } })).toBeNull()
    expect(plateViewportModeHint("cells", { fit: { x: false, y: false } })).toBe(PLATE_PAINT_HINT)
    expect(shown(PLATE_PAINT_HINT)).toBe("Clique ou arraste para desligar (−) ou ligar (+) · Esc fecha")
    expect(plateViewportModeHint("cuts", { fit: { x: false, y: false }, canCut: true })).toBe(PLATE_CUTS_HINT)
    expect(shown(PLATE_CUTS_HINT)).toBe("Clique no tracejado para cortar ou na linha contínua para remover · Arraste para mover · Esc fecha")
    expect(plateViewportModeHint("cuts", { fit: { x: false, y: false }, canCut: false })).toBeNull()
    // Broken cells: the toolbar alert replaces the paint hint.
    expect(plateViewportModeHint("cells", { fit: { x: false, y: false }, maskIssue: true })).toBeNull()
    // 257 > 256 cells per axis.
    const wide = plate({ cellsX: 257, cellsY: 1 })
    expect(preflight({ kind: "baseplate", params: wide }).length).toBeGreaterThan(0)
    expect(shouldMountPlatePaintOverlay({ ...base, overBudget: true, maskIssue: true, mode: "cells" })).toBe(false)
    expect(plateViewportModeHint("cells", { fit: { x: false, y: false }, overBudget: true })).toBe(PLATE_PAINT_OVER_BUDGET_HINT)
    expect(shown(PLATE_PAINT_OVER_BUDGET_HINT)).toBe("Acima do limite de cálculo: ajuste a grade no painel")
  })
})
