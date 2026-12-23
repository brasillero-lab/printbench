import { renderToStaticMarkup as renderToStaticMarkupRaw } from "react-dom/server"
import { IntlProvider, messageText } from "@/i18n/testing"
import { shownText } from "@/tools/gridfinity/core/textTesting"
import * as THREE from "three"
import { describe, expect, it } from "vitest"

import { BaseplatePanelView } from "./BaseplatePanel"
import { DiagnosticsContext, type DiagnosticsUI } from "./diagnosticsContext"
import { DragController } from "@/shared/ui/dragSession"
import { activePruneNotice, reconcilePruneNotice, type PruneNoticeState } from "./platePrune"
import type { Message } from "@/shared/message"

const shown = (m: Message | null) => m && messageText(m)
import { pickResizeHandle, resizeHandleShown } from "./ResizeOverlay"
import {
  RESIZE_DRAG_POLICY,
  applyPlateResize,
  commitPlateResize,
  MIN_RESIZE_STEP_PX,
  formatPlateResizeReadout,
  plateHandleAlong,
  plateResizeCells,
  plateResizeModel,
  resizeFrameBounds,
  resizeGrip,
  resizeHandleUsable,
  resizeHandles,
  resizeRelease,
  resizeTop,
  resizeTravel,
  type ResizeGesture,
  type ResizeHandleSpec,
} from "./resizeHandles"
import { GEOMETRY_ROTATION, resolveSection } from "@/shared/ui/sectionPlane"
import { historyReducer, type State } from "@/shared/ui/useHistory"
import {
  PLATE_RESIZE_HINT,
  RESIZE_HINT,
  RESIZE_NO_HANDLE_HINT,
  plateCutsModeTitle,
  plateResizeModeTitle,
  plateViewportModeHint,
  resizeModeHint,
  shouldMountCompartmentOverlay,
  shouldMountCutOverlay,
  shouldMountCutoutOverlay,
  shouldMountDividerOverlay,
  shouldMountPlateResizeOverlay,
  shouldMountResizeOverlay,
  type PlateViewportMode,
} from "./viewportModes"
import type { CutoutView, GeoRay } from "./CutoutOverlay"
import { DEFAULT_BASEPLATE, baseplateSplit, withBedArea, type BaseplateParams } from "@/tools/gridfinity/core/baseplate"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { analyze } from "@/tools/gridfinity/core/project/rules"

// 42 mm per cell (spec, no clearance on the plate); Frame 0,35 + 4,65 = 5 mm tall (spec).

/** 126 × 84 mm, 5 mm tall. */
const PLATE: BaseplateParams = { ...DEFAULT_BASEPLATE, cellsX: 3, cellsY: 2 }
const handle = (p: BaseplateParams, key: ResizeHandleSpec["key"]) => resizeHandles(plateResizeModel(p)).find((h) => h.key === key)!

/** 2 px per mm, looking straight down. */
const TOP_PROJECT = (q: readonly number[]): [number, number] => [300 + 2 * q[0], 300 - 2 * q[1]]
const downAt = (x: number, y: number): GeoRay => ({ origin: [x, y, 500], dir: [0, 0, -1] })
const DOWN = [0, 0, -1]

function dragFromAbove(p: BaseplateParams, key: ResizeHandleSpec["key"], dx: number, dy: number): number {
  const m = plateResizeModel(p)
  const h = handle(p, key)
  const [x, y] = h.position
  const grip = resizeGrip(downAt(x, y), TOP_PROJECT([x, y]), TOP_PROJECT, h, resizeTop(m), m.step(h.axis), DOWN)!
  expect(grip.mapping.kind).toBe("plane")
  const du = resizeTravel(grip, h, resizeTop(m), downAt(x + dx, y + dy), TOP_PROJECT([x + dx, y + dy]), TOP_PROJECT)!
  return m.snap(h.axis, m.values[h.axis], du)
}

describe("baseplate handles: where they sit and how they snap", () => {
  it("sit at the face midpoints of the centred plate (126 × 84 mm), on its top (5 mm); no height handle", () => {
    const m = plateResizeModel(PLATE)
    // spec: 0,35 + 4,65 = 5 mm.
    expect(resizeTop(m)).toBeCloseTo(5, 9)
    expect(m.fields).toEqual(["cellsX", "cellsY", null])
    expect(resizeHandles(m).map((h) => [h.key, h.position, shown(h.label)])).toEqual([
      ["x+", [63, 0], "Redimensionar largura"],
      ["x-", [-63, 0], "Redimensionar largura"],
      ["y+", [0, 42], "Redimensionar profundidade"],
      ["y-", [0, -42], "Redimensionar profundidade"],
    ])
    // 6,4 floor + 5.
    expect(resizeTop(plateResizeModel({ ...PLATE, style: "weighted" }))).toBeCloseTo(11.4, 9)
  })

  it("21 mm outward on either face is one cell (42 mm) on the whole width, both ways, one cell at least", () => {
    // Half a cell (21 mm) per face is one cell.
    expect(dragFromAbove(PLATE, "x+", 21, 0)).toBe(4)
    expect(dragFromAbove(PLATE, "x-", -21, 0)).toBe(4)
    expect(dragFromAbove(PLATE, "x+", -21, 0)).toBe(2)
    expect(dragFromAbove(PLATE, "y-", 0, 21)).toBe(1)
    expect(dragFromAbove(PLATE, "y+", 0, 63)).toBe(5)
    // 10,4 mm = 0,495 cell; 10,6 mm = 0,505.
    expect(plateResizeCells(3, 10.4)).toBe(3)
    expect(plateResizeCells(3, 10.6)).toBe(4)
    expect(plateResizeCells(3, -10.6)).toBe(2)
    expect(dragFromAbove(PLATE, "x+", -500, 0)).toBe(1)
    expect(plateResizeCells(20, 210)).toBe(30)
    expect(plateResizeCells(2.5, 0)).toBe(2.5)
  })

  it("the readout: cells and the grid in mm (42n), singular for one cell, 'grade' with a drawer fit", () => {
    const m = plateResizeModel(PLATE)
    expect(shown(m.readout([3, 2, 5], 0))).toBe("3 × 2 células · 126 × 84 mm")
    expect(shown(m.readout([10, 8, 5], 1))).toBe("10 × 8 células · 420 × 336 mm")
    expect(shown(formatPlateResizeReadout([1, 1]))).toBe("1 × 1 célula · 42 × 42 mm")
    expect(shown(plateResizeModel({ ...PLATE, fitDepth: 100 }).readout([4, 2, 5], 0))).toBe("4 × 2 células · grade 168 × 84 mm")
  })
})

describe("baseplate handles: drawer fit", () => {
  it("a zero usable dimension still belongs to the drawer editor", () => {
    expect(resizeHandles(plateResizeModel({ ...PLATE, sizing: "drawer", fitWidth: 0, fitDepth: 84 }))).toEqual([])
  })

  it("an axis fitted to the drawer has no handle; the other keeps its own, and the outline is the drawer's", () => {
    const fitW = plateResizeModel({ ...PLATE, fitWidth: 150 })
    expect(fitW.fields).toEqual([null, "cellsY", null])
    expect(resizeHandles(fitW).map((h) => h.key)).toEqual(["y+", "y-"])
    // The fitted outside (150), not the grid (126).
    expect(fitW.size(0, 3)).toBe(150)
    expect(resizeFrameBounds(null, fitW)).toEqual({ min: [-75, -42, 0], max: [75, 42, 5] })
    const fitD = plateResizeModel({ ...PLATE, fitDepth: 100 })
    expect(resizeHandles(fitD).map((h) => h.key)).toEqual(["x+", "x-"])
    expect(resizeHandles(fitD)[0].position).toEqual([63, 0])
    expect(resizeHandles(plateResizeModel({ ...PLATE, fitWidth: 150, fitDepth: 100 }))).toEqual([])
  })

  it("the hint and the tooltip say a fitted axis is edited in the panel", () => {
    expect(plateViewportModeHint("resize", { fit: { x: false, y: false } })).toBe(PLATE_RESIZE_HINT)
    expect(shown(PLATE_RESIZE_HINT)).toBe("Arraste uma alça: as células entram ou saem do lado arrastado · Esc cancela")
    expect(shown(plateResizeModeTitle({ fit: { x: false, y: false } }))).toBe(
      "Arrastar alças para mudar a largura e a profundidade da base em células. A alça muda as células do lado arrastado; os campos do painel mudam pela direita e pelo fundo."
    )
    expect(shown(plateViewportModeHint("resize", { fit: { x: true, y: false } }))).toBe("Arraste uma alça: as células entram ou saem do lado arrastado · largura ajustada à gaveta: no painel · Esc cancela")
    expect(shown(plateViewportModeHint("resize", { fit: { x: false, y: true } }))).toMatch(/profundidade ajustada à gaveta: no painel/)
    expect(shown(plateViewportModeHint("resize", { fit: { x: true, y: true } }))).toBe("Largura e profundidade ajustadas à gaveta: mude as células no painel")
    expect(shown(plateResizeModeTitle({ fit: { x: true, y: false } }))).toMatch(/largura ajustada à gaveta: no painel/)
    expect(plateViewportModeHint("none", { fit: { x: true, y: true } })).toBeNull()
  })
})

function editor(params: BaseplateParams) {
  let h: State<BaseplateParams> = { past: [], present: params, future: [], base: undefined, lastKey: undefined, lastAt: 0 }
  const keys: (string | undefined)[] = []
  let notice: PruneNoticeState | null = null
  const dispatch = (a: Parameters<typeof historyReducer<BaseplateParams>>[1]) => (h = historyReducer(h, a))
  const set = (update: (p: BaseplateParams) => BaseplateParams, mergeKey?: string) => {
    keys.push(mergeKey)
    dispatch({ type: "set", update, mergeKey, at: 0 })
  }
  const render = () => (notice = reconcilePruneNotice(notice, h.present))
  return {
    get h() {
      return h
    },
    keys,
    set,
    history: { begin: () => dispatch({ type: "begin" }), commit: () => dispatch({ type: "commit" }) },
    notify: (n: PruneNoticeState | null) => (notice = n),
    notice: () => (render(), { viewport: shown(activePruneNotice(notice, h.present, "viewport")), panel: shown(activePruneNotice(notice, h.present, "panel")), state: notice }),
    undo: () => dispatch({ type: "undo" }),
    redo: () => dispatch({ type: "redo" }),
  }
}

function gesture(ed: ReturnType<typeof editor>, g: ResizeGesture, currentRevision: () => number) {
  const target = new EventTarget()
  const ctrl = new DragController(
    (fx) => {
      if (fx !== "commit") return
      const edit = resizeRelease(g, currentRevision())
      if (edit) commitPlateResize(ed.history, ed.set, ed.h.present, edit, ed.notify)
    },
    () => {},
    RESIZE_DRAG_POLICY
  )
  ctrl.down(0, 0, 1, target)
  return {
    ctrl,
    to: (value: number) => {
      ctrl.move(40, 0)
      g.value = value
    },
    end: (type: "pointerup" | "pointercancel" | "lostpointercapture" = "pointerup") => target.dispatchEvent(Object.assign(new Event(type), { pointerId: 1 })),
  }
}

/** 5 × 4; cuts after column 2, column 4 and row 3; off cells in the last column and the last row. */
const MASKED: BaseplateParams = {
  ...DEFAULT_BASEPLATE,
  cellsX: 5,
  cellsY: 4,
  splitMode: "manual",
  cutsX: [2, 4],
  cutsY: [3],
  offCells: [
    [3, 0],
    [4, 0],
    [1, 3],
  ],
}

describe("baseplate handles: pruning on release", () => {
  it("shrinking then growing back within one gesture keeps the cells and cuts of the final grid (nothing is edited during it)", () => {
    const ed = editor(MASKED)
    const d = gesture(ed, { field: "cellsX", initial: 5, value: 5, revision: 1, side: 1 }, () => 1)
    d.to(3)
    d.to(2)
    d.to(4)
    expect(ed.h.present).toBe(MASKED)
    d.end()
    expect(ed.h.present.cellsX).toBe(4)
    expect(ed.h.present.cutsX).toEqual([2])
    expect(ed.h.present.offCells).toEqual([
      [3, 0],
      [1, 3],
    ])
    // Pruning each step would also lose the cut after column 2 and the cell in column 4.
    const stepwise = applyPlateResize(applyPlateResize(applyPlateResize(MASKED, { field: "cellsX", value: 3 }).next, { field: "cellsX", value: 2 }).next, { field: "cellsX", value: 4 }).next
    expect(stepwise.cutsX).toEqual([])
    expect(stepwise.offCells).toEqual([[1, 3]])
    expect(ed.notice().viewport).toBe("Redimensionamento removeu 1 corte manual e 1 célula desligada fora da grade.")
  })

  it("mask cells and manual cuts are pruned in the release's single undo step, with the notice under the viewport only", () => {
    const ed = editor(MASKED)
    const d = gesture(ed, { field: "cellsY", initial: 4, value: 4, revision: 1, side: 1 }, () => 1)
    d.to(3)
    d.end()
    expect(ed.h.present).toMatchObject({ cellsY: 3, cutsY: [], offCells: [[3, 0], [4, 0]] })
    expect(ed.h.past).toHaveLength(1)
    expect(ed.keys).toEqual(["cellsY"])
    const n = ed.notice()
    expect(n.viewport).toBe("Redimensionamento removeu 1 corte manual e 1 célula desligada fora da grade.")
    expect(n.panel).toBeNull()
    const ui = { analysis: analyze({ kind: "baseplate", params: ed.h.present }, DEFAULT_BED_AREA), focus: null, requestFocus: () => {}, claim: () => () => {}, applyRepair: () => {}, leaveVase: () => {}, dragging: false } as unknown as DiagnosticsUI
    const panel = renderToStaticMarkupRaw(
      <IntlProvider>
        <DiagnosticsContext.Provider value={ui}>
          <BaseplatePanelView params={ed.h.present} summary={null} onChange={() => {}} bedArea={DEFAULT_BED_AREA} pruneNotice={n.state} onPruneNotice={() => {}} />
        </DiagnosticsContext.Provider>
      </IntlProvider>
    )
    expect(panel).not.toContain("Redimensionamento removeu")
    ed.undo()
    expect(ed.h.present).toBe(MASKED)
    expect(ed.notice().viewport).toBeNull()
    ed.redo()
    expect(ed.h.present).toMatchObject({ cellsY: 3, cutsY: [], offCells: [[3, 0], [4, 0]] })
    expect(ed.notice().viewport).toBeNull()
  })

  it("cells come and go at the face that moved: a − face shifts the mask and the cuts, a + face keeps them", () => {
    const left = applyPlateResize(MASKED, { field: "cellsX", value: 4, side: -1 })
    expect(left.next).toMatchObject({ cellsX: 4, cutsX: [1, 3], offCells: [[2, 0], [3, 0], [0, 3]] })
    expect([left.droppedCuts, left.droppedOffCells]).toEqual([0, 0])
    const left2 = applyPlateResize(MASKED, { field: "cellsX", value: 3, side: -1 })
    expect(left2.next).toMatchObject({ cutsX: [2], offCells: [[1, 0], [2, 0]] })
    expect([left2.droppedCuts, left2.droppedOffCells]).toEqual([1, 1])
    const front = applyPlateResize(MASKED, { field: "cellsY", value: 5, side: -1 })
    expect(front.next).toMatchObject({ cellsY: 5, cutsY: [4], offCells: [[3, 1], [4, 1], [1, 4]] })
    const right = applyPlateResize(MASKED, { field: "cellsX", value: 4, side: 1 })
    expect(right.next).toMatchObject({ cutsX: [2], offCells: [[3, 0], [1, 3]] })
    expect(resizeRelease({ field: "cellsX", initial: 5, value: 4, revision: 1, side: -1 }, 1)).toEqual({ field: "cellsX", value: 4, side: -1 })
  })

  it("an empty or disconnected outline after a shrink is diagnosed (no clamp), and the handles frame the request", () => {
    const empty = applyPlateResize({ ...PLATE, cellsY: 1, offCells: [[0, 0], [1, 0]] }, { field: "cellsX", value: 2, side: 1 }).next
    expect(empty).toMatchObject({ cellsX: 2, offCells: [[0, 0], [1, 0]] })
    const errors = (p: BaseplateParams) => analyze({ kind: "baseplate", params: p }, DEFAULT_BED_AREA).diagnostics.filter((x) => x.severity === "error").map((x) => shownText(x.message))
    expect(errors(empty)).toContain("Ligue pelo menos uma célula da base.")
    const islands = applyPlateResize({ ...PLATE, offCells: [[1, 0]] }, { field: "cellsY", value: 1, side: 1 }).next
    expect(islands).toMatchObject({ cellsY: 1, offCells: [[1, 0]] })
    expect(errors(islands)).toContain("As células ligadas precisam formar uma peça só, vizinhas pelos lados (célula só encostando no canto não liga).")
    expect(shouldMountPlateResizeOverlay({ kind: "baseplate", hasPlatePreview: true, mode: "resize" })).toBe(true)
    const shown = { min: [-63, -42, 0] as [number, number, number], max: [63, 42, 5] as [number, number, number] }
    expect(resizeFrameBounds(shown, plateResizeModel({ ...PLATE, cellsX: 20 }))).toEqual({ min: [-420, -42, 0], max: [420, 42, 5] })
  })

  it("the automatic split is planned again for the new size; manual cuts out of the grid go", () => {
    // 10 × 8 on a 260 × 260 bed: four 5 × 4 pieces; 13 × 8 needs three columns.
    const plan = (p: BaseplateParams) => baseplateSplit(withBedArea(p, DEFAULT_BED_AREA))
    const big: BaseplateParams = { ...DEFAULT_BASEPLATE, cellsX: 10, cellsY: 8, splitMode: "auto" }
    expect(plan(big).pieces).toHaveLength(4)
    const grown = applyPlateResize(big, { field: "cellsX", value: 13, side: 1 })
    expect([grown.droppedCuts, grown.droppedOffCells]).toEqual([0, 0])
    const after = plan(grown.next)
    expect(after.cutsX).toHaveLength(2)
    expect(after.pieces).toHaveLength(6)
    expect(after.pieces.every((x) => x.fits)).toBe(true)
    // 6 × 8 = 252 mm wide fits the bed.
    expect(plan(applyPlateResize(big, { field: "cellsX", value: 6, side: 1 }).next).cutsX).toEqual([])
  })
})

describe("baseplate handles: the release rules", () => {
  it("one changed release is one undo step with the field as its merge key", () => {
    const ed = editor(PLATE)
    const d = gesture(ed, { field: "cellsX", initial: 3, value: 3, revision: 1, side: 1 }, () => 1)
    d.to(4)
    expect(ed.h.present.cellsX).toBe(3)
    d.end()
    expect(ed.h.present.cellsX).toBe(4)
    expect(ed.h.past).toHaveLength(1)
    expect(ed.keys).toEqual(["cellsX"])
    expect(ed.notice().state).toBeNull()
  })

  it("Escape, pointercancel, a lost capture, an unmount, an unchanged release and a stale revision record nothing", () => {
    const ed = editor(MASKED)
    const g = (): ResizeGesture => ({ field: "cellsX", initial: 5, value: 5, revision: 1, side: -1 })
    const esc = gesture(ed, g(), () => 1)
    esc.to(2)
    esc.ctrl.escape()
    const cancel = gesture(ed, g(), () => 1)
    cancel.to(2)
    cancel.end("pointercancel")
    const lost = gesture(ed, g(), () => 1)
    lost.to(2)
    lost.end("lostpointercapture")
    const gone = gesture(ed, g(), () => 1)
    gone.to(2)
    gone.ctrl.dispose()
    const back = gesture(ed, g(), () => 1)
    back.to(2)
    back.to(5)
    back.end()
    let revision = 1
    const stale = gesture(ed, g(), () => revision)
    stale.to(2)
    revision = 2
    stale.end()
    expect(ed.h.past).toHaveLength(0)
    expect(ed.h.present).toBe(MASKED)
    expect(ed.keys).toEqual([])
    expect(ed.notice().state).toBeNull()
  })
})

describe("baseplate modes: cut editor and handles", () => {
  const modes: PlateViewportMode[] = ["cuts", "resize"]
  const flags = [true, false]

  it("the cut editor and the handles are never mounted together; the bin's overlays never on the baseplate", () => {
    for (const mode of modes)
      for (const valid of flags) {
        const cut = shouldMountCutOverlay({ kind: "baseplate", hasPlatePreview: true, valid, hasSummary: true, canCut: true, maskIssue: false, split: false, mode })
        const handles = shouldMountPlateResizeOverlay({ kind: "baseplate", hasPlatePreview: true, mode })
        expect(cut && handles).toBe(false)
      }
    expect(shouldMountCutOverlay({ kind: "baseplate", hasPlatePreview: true, valid: true, hasSummary: true, canCut: true, maskIssue: false, split: false, mode: "cuts" })).toBe(true)
    expect(shouldMountCutOverlay({ kind: "baseplate", hasPlatePreview: true, valid: true, hasSummary: true, canCut: true, maskIssue: false, split: false, mode: "resize" })).toBe(false)
    expect(shouldMountPlateResizeOverlay({ kind: "baseplate", hasPlatePreview: true, mode: "cuts" })).toBe(false)
    expect(shouldMountResizeOverlay({ kind: "baseplate", hasBinPreview: false, mode: "resize" })).toBe(false)
    expect(shouldMountPlateResizeOverlay({ kind: "bin", hasPlatePreview: false, mode: "resize" })).toBe(false)
    expect(shouldMountCutoutOverlay({ kind: "baseplate", solid: false, binOver: false, hasBinPreview: false, mode: "cutouts" })).toBe(false)
    expect(shouldMountDividerOverlay({ kind: "baseplate", solid: false, binOver: false, hasBinPreview: false, valid: true, dividerDragging: false, mode: "dividers" })).toBe(false)
    expect(shouldMountCompartmentOverlay({ kind: "baseplate", solid: false, binOver: false, hasBinPreview: false, valid: true, mode: "select" })).toBe(false)
    expect(shouldMountCutOverlay({ kind: "baseplate", hasPlatePreview: true, valid: true, hasSummary: true, canCut: false, maskIssue: false, split: false, mode: "cuts" })).toBe(false)
    expect(shown(plateCutsModeTitle({ canCut: false }))).toBe("Ligue duas células vizinhas para cortar")
    expect(shown(plateCutsModeTitle({ canCut: false, maskIssue: true }))).toBe("Corrija as células antes de cortar")
  })
})

describe("resize mode with no usable handle in the view", () => {
  it("257 × 2 cells framed from above in 1000 px: every step is under 6 px, and the hint points to the way back", () => {
    const wide = { ...PLATE, cellsX: 257 }
    const m = plateResizeModel(wide)
    // 257 · 42 = 10 794 mm in 1000 px: one 21 mm step is under 1,95 px.
    const k = 1000 / 10794
    const project = (q: readonly number[]): [number, number] => [500 + k * q[0], 500 - k * q[1]]
    expect(MIN_RESIZE_STEP_PX).toBe(6)
    const usable = resizeHandles(m).map((h) => resizeHandleUsable(project, h, 5, m.step(h.axis), DOWN))
    expect(usable).toEqual([false, false, false, false])
    expect(resizeModeHint(PLATE_RESIZE_HINT, { handlesSeen: usable.some(Boolean), editable: true })).toBe(RESIZE_NO_HANDLE_HINT)
    expect(shown(RESIZE_NO_HANDLE_HINT)).toBe("Nenhuma alça visível nesta vista · use Desfazer ou o painel")
  })

  it("the mode's own hint while a handle is seen, and for a plate with no handle at all (both axes fitted to the drawer)", () => {
    expect(resizeModeHint(PLATE_RESIZE_HINT, { handlesSeen: true, editable: true })).toBe(PLATE_RESIZE_HINT)
    expect(resizeModeHint(RESIZE_HINT, { handlesSeen: false, editable: true })).toBe(RESIZE_NO_HANDLE_HINT)
    expect(resizeModeHint(RESIZE_HINT, { handlesSeen: true, editable: true })).toBe(RESIZE_HINT)
    const fitted = plateResizeModeTitle({ fit: { x: true, y: true } })
    expect(shown(resizeModeHint(fitted, { handlesSeen: false, editable: false }))).toBe("Largura e profundidade ajustadas à gaveta: mude as células no painel")
  })
})

describe("baseplate handles on a custom outline", () => {
  /** 2 × 3 (x −42…42, y −63…63), first two left-column cells off: an L. */
  const L: BaseplateParams = { ...PLATE, cellsX: 2, cellsY: 3, offCells: [[0, 0], [0, 1]] }

  it("each handle sits at the middle of the on cells of its edge (−X was at (−42, 0), over empty space)", () => {
    expect(resizeHandles(plateResizeModel(L)).map((h) => [h.key, h.position])).toEqual([
      ["x+", [42, 0]],
      // Only the back cell (y 21…63) is on.
      ["x-", [-42, 42]],
      ["y+", [0, 63]],
      // Only the right cell (x 0…42) is on.
      ["y-", [21, -63]],
    ])
  })

  it("only the anchor moves: the travel and the snap stay along the axis, 21 mm a cell", () => {
    expect(dragFromAbove(L, "x-", -21, 0)).toBe(3)
    expect(dragFromAbove(L, "y-", 0, -21)).toBe(4)
    expect(dragFromAbove(L, "x-", 21, 0)).toBe(1)
  })

  it("several runs: the longest, then the one nearest the face's centre, then the first", () => {
    // 1 × 5 (y −105…105), row 2 off: runs −105…−63 and −21…105; the longer wins.
    expect(plateHandleAlong({ ...PLATE, cellsX: 1, cellsY: 5, offCells: [[0, 1]] }, "x-")).toBe(42)
    // 1 × 7, rows 3 and 6 off: runs with mids −105 and 21 tie; 21 is nearer.
    expect(plateHandleAlong({ ...PLATE, cellsX: 1, cellsY: 7, offCells: [[0, 2], [0, 5]] }, "x+")).toBe(21)
    // 1 × 5, row 3 off: mids −63 and 63 tie in length and distance; the first.
    expect(plateHandleAlong({ ...PLATE, cellsX: 1, cellsY: 5, offCells: [[0, 2]] }, "x-")).toBe(-63)
  })

  it("a run on an edge cell takes the drawer padding, as the plate's outline does", () => {
    // 146 mm deep for 3 cells (126): 10 mm padding front and back; the back cell spans 21…73.
    expect(plateHandleAlong({ ...L, fitDepth: 146 }, "x-")).toBe(47)
  })

  it("an edge with every cell off keeps the face midpoint (the outline there is the grid's envelope)", () => {
    const h = resizeHandles(plateResizeModel({ ...PLATE, offCells: [[0, 0], [0, 1]] })).find((s) => s.key === "x-")!
    expect(h.position).toEqual([-63, 0])
    expect(["x+", "x-", "y+", "y-"].map((k) => plateHandleAlong(PLATE, k as "x+"))).toEqual([0, 0, 0, 0])
  })
})

describe("baseplate handles under the section plane", () => {
  const bounds = { min: [-63, -42, 0] as [number, number, number], max: [63, 42, 5] as [number, number, number] }
  const view: CutoutView = {
    camera: (() => {
      const c = new THREE.OrthographicCamera(-150, 150, 150, -150, 0.1, 2000)
      c.position.set(0, 500, 0)
      c.up.set(0, 0, -1)
      c.lookAt(0, 0, 0)
      c.updateMatrixWorld()
      return c
    })(),
    groupMatrixWorld: new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...GEOMETRY_ROTATION)),
    rect: { left: 0, top: 0, width: 600, height: 600 },
  }
  const slots = resizeHandles(plateResizeModel(PLATE))
  const z = 5

  it("a handle whose anchor is cut away is neither shown nor picked; the pick radius never reaches across the plane", () => {
    const keepLeft = resolveSection({ enabled: true, settings: { axis: "x", position: 50, flip: false } }, bounds)
    const shown = slots.map((h) => resizeHandleShown(h, true, z, keepLeft))
    expect(shown).toEqual([false, true, true, true])
    // The +X anchor (63 mm) is at client x 426.
    expect(pickResizeHandle(view, slots, shown, z, 426, 300, "mouse", keepLeft)).toBeNull()
    // Keep x ≤ 64 (2 px past the +X face): 3 px left of the anchor grabs, 3 px right does not.
    const tight = resolveSection({ enabled: true, settings: { axis: "x", position: 64, flip: false } }, { ...bounds, max: [80, 42, 5] })
    const kept = slots.map((h) => resizeHandleShown(h, true, z, tight))
    expect(kept[0]).toBe(true)
    expect(pickResizeHandle(view, slots, kept, z, 423, 300, "mouse", tight)).toBe(0)
    expect(pickResizeHandle(view, slots, kept, z, 429.5, 300, "mouse", tight)).toBeNull()
    const low = resolveSection({ enabled: true, settings: { axis: "z", position: 3, flip: false } }, bounds)
    expect(slots.map((h) => resizeHandleShown(h, true, z, low))).toEqual([false, false, false, false])
    expect(slots.map((h) => resizeHandleShown(h, true, 0, low))).toEqual([true, true, true, true])
  })
})
