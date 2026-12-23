import type { ReactElement, ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import * as THREE from "three"
import { describe, expect, it, vi } from "vitest"
import { messageText } from "@/i18n/testing"

import {
  CutoutPopoverView,
  INITIAL_CUTOUT_GESTURE,
  bindOutsideCanvasDeselect,
  buildCutoutWallPlanes,
  computeCutoutDragPatch,
  isFiniteCutoutShape,
  createCutoutDragController,
  cutoutHandles,
  cutoutOutline3D,
  dividerWallPlane,
  geoToWallLocal,
  cutoutDragMapping,
  cutoutUsableHeight,
  mapCutoutDrag,
  pointerGeoRay,
  projectGeoToClient,
  type CutoutView,
  outerWallPlane,
  resolveCutoutWallClick,
  sameCutoutTarget,
  stepCutoutGesture,
  wallLocalToGeo,
  type CutoutDragStart,
  type CutoutPopoverViewProps,
} from "./CutoutOverlay"
import { ClickGestureTracker } from "@/shared/ui/clickGesture"
import { DragController, type DragEffect } from "@/shared/ui/dragSession"
import { computeCameraPose } from "@/shared/ui/Viewport"
import { shouldMountCutoutOverlay } from "./viewportModes"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { certified } from "@/tools/gridfinity/core/project/diagnostics"
import { preflight } from "@/tools/gridfinity/core/project/preflight"
import { analyze } from "@/tools/gridfinity/core/project/rules"
import { historyReducer, type State as HistoryState } from "@/shared/ui/useHistory"
import {
  DEFAULT_BIN,
  binEnvelope,
  cavityContext,
  cutoutFrame,
  dividerCutoutFrame,
  dividerTop,
  plateTop,
  vaseBodyParams,
  withDividerCutout,
  withWallCutout,
  withWallMode,
  type BinParams,
} from "@/tools/gridfinity/core/bin"
import { DEFAULT_MIN_WALL } from "@/tools/gridfinity/core/conventions"
import { DEFAULT_WALL_CUTOUT, WALL_SIDES, cutoutShape, type WallCutout } from "@/tools/gridfinity/core/cutouts"
import { splitEqual, walls, withIds } from "@/tools/gridfinity/core/layout"

// Views here are also called as plain functions, outside a render: their translator can't read a provider.
vi.mock("next-intl", async (load) => {
  const intl = await load<typeof import("next-intl")>()
  const { default: messages } = await import("../../../../messages/pt-BR")
  return { ...intl, useTranslations: (namespace?: string) => intl.createTranslator({ locale: "pt-BR", messages, namespace: namespace as never }) }
})


type AnyElement = ReactElement<Record<string, unknown>>

function collect(node: ReactNode, pred: (el: AnyElement) => boolean, out: AnyElement[] = []): AnyElement[] {
  if (!node || typeof node !== "object") return out
  if (Array.isArray(node)) {
    for (const child of node) collect(child, pred, out)
    return out
  }
  const el = node as AnyElement
  if (typeof el.type === "function") {
    const rendered = (el.type as (props: Record<string, unknown>) => ReactNode)(el.props)
    return collect(rendered, pred, out)
  }
  if (pred(el)) out.push(el)
  collect(el.props.children as ReactNode, pred, out)
  return out
}

function makeDividedBin(): BinParams {
  const base: BinParams = { ...DEFAULT_BIN, cellsX: 2, cellsY: 2, heightUnits: 6 }
  const ctx = cavityContext(base)
  const layout = splitEqual(withIds(base.layout), [], "x", 2, ctx)
  const [w] = walls(layout, ctx)
  return withDividerCutout({ ...base, layout }, w.id, { ...DEFAULT_WALL_CUTOUT, enabled: true })
}

describe("CutoutOverlay frames & coordinate transforms", () => {
  it("builds outer wall frames matching bin.ts cutoutFrame and +X/+Y uAxis conventions", () => {
    const bin = withWallCutout({ ...DEFAULT_BIN, cellsX: 3, cellsY: 2, heightUnits: 5 }, "front", {
      ...DEFAULT_WALL_CUTOUT,
      enabled: true,
      offset: 6,
    })
    const env = binEnvelope(bin)

    for (const side of WALL_SIDES) {
      const plane = outerWallPlane(bin, side)
      expect(plane.frame).toEqual(cutoutFrame(bin, side))
      expect(plane.isPlate).toBe(false)
      if (side === "front") {
        expect(plane.origin).toEqual([0, -env.y / 2, 0])
        expect(plane.uAxis).toEqual([1, 0, 0])
        expect(plane.nAxis).toEqual([0, -1, 0])
      } else if (side === "back") {
        expect(plane.origin).toEqual([0, env.y / 2, 0])
        expect(plane.uAxis).toEqual([1, 0, 0])
        expect(plane.nAxis).toEqual([0, 1, 0])
      } else if (side === "right") {
        expect(plane.origin).toEqual([env.x / 2, 0, 0])
        expect(plane.uAxis).toEqual([0, 1, 0])
        expect(plane.nAxis).toEqual([1, 0, 0])
      } else {
        expect(plane.origin).toEqual([-env.x / 2, 0, 0])
        expect(plane.uAxis).toEqual([0, 1, 0])
        expect(plane.nAxis).toEqual([-1, 0, 0])
      }

      const pt = wallLocalToGeo(plane, 11.5, 19.25, 0.75)
      const back = geoToWallLocal(plane, pt)
      expect(back.u).toBeCloseTo(11.5, 6)
      expect(back.z).toBeCloseTo(19.25, 6)
    }
  })

  it("builds internal divider frames for fixed and removable walls and omits dividers in vaseMode", () => {
    const bin = makeDividedBin()
    const ctx = cavityContext(bin)
    const layout = withIds(bin.layout)
    const [wall] = walls(layout, ctx)

    const fixedPlane = dividerWallPlane(bin, wall, ctx, false)
    expect(fixedPlane.frame).toEqual(dividerCutoutFrame(bin, wall, false))
    expect(fixedPlane.frame.top).toBeCloseTo(dividerTop(bin), 6)
    expect(fixedPlane.frame.floorTop).toBeCloseTo(bin.floorTop, 6)
    expect(fixedPlane.uAxis).toEqual([0, 1, 0])

    const removableBin = withWallMode(bin, wall.id, true)
    const platePlane = dividerWallPlane(removableBin, wall, ctx, true)
    expect(platePlane.frame).toEqual(dividerCutoutFrame(removableBin, wall, true))
    expect(platePlane.frame.top).toBeCloseTo(plateTop(removableBin), 6)
    expect(platePlane.frame.floorTop).toBeCloseTo(removableBin.floorTop + DEFAULT_MIN_WALL, 6)
    expect(platePlane.isPlate).toBe(true)

    const pt = wallLocalToGeo(fixedPlane, -7.25, 22.5, 0.5)
    const local = geoToWallLocal(fixedPlane, pt)
    expect(local.u).toBeCloseTo(-7.25, 6)
    expect(local.z).toBeCloseTo(22.5, 6)

    expect(buildCutoutWallPlanes(bin, layout, ctx, new Set()).length).toBe(5)
    const vaseBin: BinParams = { ...bin, vaseMode: true }
    expect(buildCutoutWallPlanes(vaseBin, layout, ctx, new Set()).length).toBe(4)
  })

  it("projects the notch and its edit handles onto the wall", () => {
    const bin = withWallCutout({ ...DEFAULT_BIN, cellsX: 2, cellsY: 2, heightUnits: 6 }, "front", {
      ...DEFAULT_WALL_CUTOUT,
      enabled: true,
      widthUnit: "mm",
      width: 24,
      depthUnit: "mm",
      depth: 14,
      offset: 4,
    })
    const plane = outerWallPlane(bin, "front")
    const shape = cutoutShape(plane.cutout, plane.frame, bin.wallCutoutAngle)
    const outline = cutoutOutline3D(plane, shape)
    expect(outline.length).toBeGreaterThan(4)
    expect(outline[0][1]).toBeCloseTo(plane.origin[1] - 0.3, 4)

    const handles = cutoutHandles(plane, shape)
    const byKind = Object.fromEntries(handles.map((h) => [h.kind, h]))
    expect(byKind).toMatchObject({ offset: {}, "width-left": {}, "width-right": {}, depth: {} })
    expect(byKind["width-left"].u).toBeCloseTo(shape.centre - shape.bottomWidth / 2, 6)
    expect(byKind["width-right"].u).toBeCloseTo(shape.centre + shape.bottomWidth / 2, 6)
    expect(byKind.depth.u).toBeCloseTo(shape.centre, 6)
    expect(byKind.depth.z).toBeCloseTo(shape.zBottom, 6)
    expect(byKind.offset.u).toBeCloseTo(shape.centre, 6)
    expect(byKind.offset.z).toBeGreaterThan(byKind.depth.z + 2)
  })

  it("uses vaseBodyParams frame and wall thickness for outer walls in vase mode", () => {
    const vaseBin: BinParams = withWallCutout(
      {
        ...DEFAULT_BIN,
        cellsX: 2,
        cellsY: 2,
        heightUnits: 6,
        wallThickness: 2.4,
        floorTop: 12,
        vaseMode: true,
        vaseExtrusionWidth: 0.6,
      },
      "front",
      { ...DEFAULT_WALL_CUTOUT, enabled: true, widthUnit: "fraction", width: 0.5, depthUnit: "fraction", depth: 0.5 }
    )
    const plane = outerWallPlane(vaseBin, "front")
    const expectedFrame = cutoutFrame(vaseBodyParams(vaseBin), "front")
    expect(plane.frame).toEqual(expectedFrame)
    expect(plane.thickness).toBeCloseTo(vaseBodyParams(vaseBin).wallThickness, 6)
    expect(plane.frame.inner).not.toBeCloseTo(cutoutFrame(vaseBin, "front").inner, 4)
    expect(plane.frame.floorTop).not.toBeCloseTo(cutoutFrame(vaseBin, "front").floorTop, 4)
  })
})

describe("CutoutOverlay drag math (offset, width, depth, mm & fraction, Alt snap)", () => {
  function makeDrag(cutout: WallCutout, handle: CutoutDragStart["handle"], startU = 0, startZ = 20): CutoutDragStart {
    const bin = withWallCutout({ ...DEFAULT_BIN, cellsX: 2, cellsY: 2, heightUnits: 6 }, "front", cutout)
    const plane = outerWallPlane(bin, "front")
    const shape = cutoutShape(plane.cutout, plane.frame, bin.wallCutoutAngle)
    return {
      target: plane.target,
      handle,
      plane,
      initialCutout: plane.cutout,
      initialShape: shape,
      startU,
      startZ,
      mapping: { kind: "none" },
    }
  }

  it("maps offset drags with 0.5 mm snap normally and 0.1 mm with Alt", () => {
    const base: WallCutout = { ...DEFAULT_WALL_CUTOUT, enabled: true, offset: 0 }
    const drag = makeDrag(base, "offset", 0, 25)

    const snapped = computeCutoutDragPatch(drag, 5.28, 25, false)
    expect(snapped.patch).toEqual({ offset: 5.5 })
    expect(snapped.readout).toContain("5,5 mm")

    const free = computeCutoutDragPatch(drag, 5.28, 25, true)
    expect(free.patch).toEqual({ offset: 5.3 })
    expect(free.readout).toContain("5,3 mm")

    const clamped = computeCutoutDragPatch(drag, 500, 25, false)
    expect(clamped.patch.offset).toBeLessThanOrEqual(drag.plane.frame.outer / 2)
  })

  it("maps symmetric width drags in both mm and fraction modes with and without Alt", () => {
    const mmCutout: WallCutout = { ...DEFAULT_WALL_CUTOUT, enabled: true, widthUnit: "mm", width: 20 }
    const rightDrag = makeDrag(mmCutout, "width-right", 10, 20)
    // Shoulder +3.12 mm widens by 6.24 mm → 26.24 mm.
    expect(computeCutoutDragPatch(rightDrag, 13.12, 20, false).patch).toEqual({ width: 26 })
    expect(computeCutoutDragPatch(rightDrag, 13.12, 20, true).patch).toEqual({ width: 26.2 })

    const leftDrag = makeDrag(mmCutout, "width-left", -10, 20)
    expect(computeCutoutDragPatch(leftDrag, -13, 20, false).patch).toEqual({ width: 26 })
    expect(computeCutoutDragPatch(leftDrag, 50, 20, false).patch).toEqual({ width: 2 })

    const fracCutout: WallCutout = { ...DEFAULT_WALL_CUTOUT, enabled: true, widthUnit: "fraction", width: 0.5 }
    const fracDrag = makeDrag(fracCutout, "width-right", 20, 20)
    const inner = fracDrag.plane.frame.inner
    const wider = computeCutoutDragPatch(fracDrag, 20 + inner * 0.05, 20, false)
    expect(wider.patch.width).toBeCloseTo(0.6, 4)
    expect(wider.readout).toContain("60%")
    expect(wider.readout).toContain("mm")
    // Alt: 1 % steps.
    const fine = computeCutoutDragPatch(fracDrag, 20 + inner * 0.016, 20, true)
    expect(fine.patch.width).toBeCloseTo(0.53, 4)
  })

  it("maps vertical depth drags in both mm and fraction modes respecting [min, max]", () => {
    const mmCutout: WallCutout = { ...DEFAULT_WALL_CUTOUT, enabled: true, depthUnit: "mm", depth: 10 }
    const drag = makeDrag(mmCutout, "depth", 0, 30)
    // 4.24 mm down → depth 14.24 mm.
    expect(computeCutoutDragPatch(drag, 0, 25.76, false).patch).toEqual({ depth: 14 })
    expect(computeCutoutDragPatch(drag, 0, 25.76, true).patch).toEqual({ depth: 14.2 })
    expect(computeCutoutDragPatch(drag, 0, 200, false).patch).toEqual({ depth: 1 })
    const usableH = drag.plane.frame.bodyTop - drag.plane.frame.floorTop
    expect(computeCutoutDragPatch(drag, 0, -200, false).patch.depth).toBeLessThanOrEqual(usableH)

    const fracCutout: WallCutout = { ...DEFAULT_WALL_CUTOUT, enabled: true, depthUnit: "fraction", depth: 0.5 }
    const fDrag = makeDrag(fracCutout, "depth", 0, 25)
    const deeper = computeCutoutDragPatch(fDrag, 0, 25 - usableH * 0.2, false)
    expect(deeper.patch.depth).toBeCloseTo(0.7, 4)
    expect(deeper.readout).toContain("70%")
    expect(computeCutoutDragPatch(fDrag, 0, -200, false).patch.depth).toBe(1)
    expect(computeCutoutDragPatch(fDrag, 0, 200, false).patch.depth).toBe(0.05)
  })
})

describe("CutoutOverlay gesture isolation, DragController & Escape revert", () => {
  it("isolates multi-touch pointers and never leaves OrbitControls disabled after session end", () => {
    let s = INITIAL_CUTOUT_GESTURE
    s = stepCutoutGesture(s, { type: "orbitStart" })
    expect(s.owner).toBe("orbit")
    expect(stepCutoutGesture(s, { type: "handleDown", pointerId: 1 }).controlsDisabledByOverlay).toBe(false)
    s = stepCutoutGesture(s, { type: "orbitEnd" })
    expect(s.owner).toBe("none")

    s = stepCutoutGesture(s, { type: "handleDown", pointerId: 7 })
    expect(s.owner).toBe("handle")
    expect(s.controlsDisabledByOverlay).toBe(true)
    s = stepCutoutGesture(s, { type: "dragStart", pointerId: 7 })
    expect(s.dragging).toBe(true)

    const ignored = stepCutoutGesture(s, { type: "sessionEnd", pointerId: 8 })
    expect(ignored).toBe(s)
    expect(ignored.controlsDisabledByOverlay).toBe(true)

    s = stepCutoutGesture(s, { type: "sessionEnd", pointerId: 7 })
    expect(s.owner).toBe("none")
    expect(s.dragging).toBe(false)
    expect(s.controlsDisabledByOverlay).toBe(false)
  })

  it("unmounting mid-drag (a switch to Selecionar before pointerup) reverts, so the offset is not saved", () => {
    let h: HistoryState<BinParams> = { past: [], present: DEFAULT_BIN, future: [], base: undefined, lastKey: undefined, lastAt: 0 }
    const ctrl = createCutoutDragController()
    ctrl.setHandlers(
      (fx) => {
        if (fx === "begin") h = historyReducer(h, { type: "begin" })
        if (fx === "commit") h = historyReducer(h, { type: "commit" })
        if (fx === "revert") h = historyReducer(h, { type: "cancel" })
      },
      () => {}
    )
    ctrl.down(10, 10, 1, new EventTarget())
    expect(ctrl.move(40, 10)).toBe("dragging")
    h = historyReducer(h, { type: "set", update: (p) => withWallCutout(p, "front", { enabled: true, offset: 6 }), at: 1 })
    expect(h.present.wallCutouts?.front?.offset).toBe(6)
    ctrl.dispose() // the overlay's unmount cleanup
    expect(h.present).toBe(DEFAULT_BIN)
    expect(h.past).toEqual([])
    expect(h.base).toBeUndefined()
  })

  it("reverts cleanly on Escape and commits once on pointerup via DragController", () => {
    const target = new EventTarget()
    const effects: DragEffect[] = []
    let idleCalls = 0
    const ctrl = new DragController(
      (fx) => effects.push(fx),
      () => {
        idleCalls += 1
      }
    )

    ctrl.down(10, 10, 1, target)
    expect(ctrl.move(25, 10)).toBe("dragging")
    ctrl.escape()
    expect(effects).toEqual(["begin", "revert"])
    expect(idleCalls).toBe(1)

    effects.length = 0
    ctrl.down(10, 10, 2, target)
    expect(ctrl.move(30, 10)).toBe("dragging")
    const up = new Event("pointerup") as Event & { pointerId: number }
    up.pointerId = 2
    target.dispatchEvent(up)
    expect(effects).toEqual(["begin", "commit"])
    expect(idleCalls).toBe(2)
  })

  it("compares cutout targets by side or wall id (click tracking: rimClick.test.ts)", () => {
    expect(sameCutoutTarget({ kind: "outer", side: "front" }, { kind: "outer", side: "front" })).toBe(true)
    expect(sameCutoutTarget({ kind: "outer", side: "front" }, { kind: "divider", wallId: "w1" })).toBe(false)
  })
})

describe("CutoutPopoverView", () => {
  function makeProps(overrides: Partial<CutoutPopoverViewProps> = {}): CutoutPopoverViewProps {
    const bin = withWallCutout({ ...DEFAULT_BIN, cellsX: 2, cellsY: 2, heightUnits: 6 }, "front", {
      ...DEFAULT_WALL_CUTOUT,
      enabled: true,
      radius: 2,
      offset: 3,
    })
    const plane = outerWallPlane(bin, "front")
    const shape = cutoutShape(plane.cutout, plane.frame, bin.wallCutoutAngle)
    return {
      label: messageText(plane.label),
      cutout: plane.cutout,
      shape,
      frame: plane.frame,
      onChangeRadius: vi.fn(),
      onDisable: vi.fn(),
      onOpenPanel: vi.fn(),
      onClose: vi.fn(),
      ...overrides,
    }
  }

  it("renders a sleek single-line cutout bar in pt-BR and isolates pointer/click/wheel events", () => {
    const props = makeProps()
    const html = renderToStaticMarkup(<CutoutPopoverView {...props} />)
    expect(html).toContain("Parede frente")
    expect(html).toContain("mm")
    expect(html).toContain("Raio")
    expect(html).toContain('aria-label="Abrir no painel"')
    expect(html).toContain('aria-label="Desativar recorte"')

    const tree = CutoutPopoverView(props) as AnyElement
    const stopPointer = vi.fn()
    const stopClick = vi.fn()
    const stopWheel = vi.fn()
    ;(tree.props.onPointerDown as (e: { stopPropagation: () => void }) => void)({ stopPropagation: stopPointer })
    ;(tree.props.onClick as (e: { stopPropagation: () => void }) => void)({ stopPropagation: stopClick })
    ;(tree.props.onWheel as (e: { stopPropagation: () => void }) => void)({ stopPropagation: stopWheel })
    expect(stopPointer).toHaveBeenCalledTimes(1)
    expect(stopClick).toHaveBeenCalledTimes(1)
    expect(stopWheel).toHaveBeenCalledTimes(1)

    const buttons = collect(tree, (el) => el.type === "button")
    const byLabel = (label: string) => buttons.find((b) => b.props["aria-label"] === label)

    ;(byLabel("Aumentar raio")!.props.onClick as () => void)()
    ;(byLabel("Diminuir raio")!.props.onClick as () => void)()
    ;(byLabel("Abrir no painel")!.props.onClick as () => void)()
    ;(byLabel("Desativar recorte")!.props.onClick as () => void)()
    ;(byLabel("Fechar")!.props.onClick as () => void)()

    expect(props.onChangeRadius).toHaveBeenNthCalledWith(1, 2.5)
    expect(props.onChangeRadius).toHaveBeenNthCalledWith(2, 1.5)
    expect(props.onOpenPanel).toHaveBeenCalledTimes(1)
    expect(props.onDisable).toHaveBeenCalledTimes(1)
    expect(props.onClose).toHaveBeenCalledTimes(1)
  })

  it("point-and-click wall flow enables inactive walls, switches active walls, and toggles off the same selected wall", () => {
    const frontOff = outerWallPlane(DEFAULT_BIN, "front")
    const frontOn = outerWallPlane(withWallCutout(DEFAULT_BIN, "front", { enabled: true }), "front")
    const backOn = outerWallPlane(withWallCutout(DEFAULT_BIN, "back", { enabled: true }), "back")

    expect(resolveCutoutWallClick(null, frontOff)).toBe("enable-and-select")
    expect(resolveCutoutWallClick(null, frontOn)).toBe("select")
    expect(resolveCutoutWallClick({ kind: "outer", side: "front" }, frontOn)).toBe("deselect")
    expect(resolveCutoutWallClick({ kind: "outer", side: "front" }, backOn)).toBe("select")
  })
})

describe("CutoutOverlay drag mapping with the app's cameras (one mapping per gesture)", () => {
  const RECT = { left: 0, top: 0, width: 900, height: 600 }

  function appView(position: THREE.Vector3, target: THREE.Vector3, up?: THREE.Vector3): CutoutView {
    const camera = new THREE.PerspectiveCamera(35, RECT.width / RECT.height, 1, 5000)
    if (up) camera.up.copy(up)
    camera.position.copy(position)
    camera.lookAt(target)
    camera.updateMatrixWorld()
    return { camera, groupMatrixWorld: new THREE.Matrix4().makeRotationX(-Math.PI / 2), rect: RECT }
  }

  function topView(bin: BinParams): CutoutView {
    const env = binEnvelope(bin)
    const pose = computeCameraPose({ min: [-env.x / 2, -env.y / 2, 0], max: [env.x / 2, env.y / 2, env.z] }, "top", 35, RECT.width / RECT.height)
    return appView(pose.position, pose.target)
  }

  const bin6x1 = withWallCutout({ ...DEFAULT_BIN, cellsX: 6, cellsY: 1 }, "front", { ...DEFAULT_WALL_CUTOUT, enabled: true })

  function press(view: CutoutView, bin: BinParams, kind: "offset" | "width-right" | "depth") {
    const plane = outerWallPlane(bin, "front")
    const shape = cutoutShape(plane.cutout, plane.frame, bin.wallCutoutAngle)
    const handle = cutoutHandles(plane, shape).find((h) => h.kind === kind)!
    const pointer = projectGeoToClient(view, handle.position)!
    const ray = pointerGeoRay(view, ...pointer)!
    const mapping = cutoutDragMapping(kind, plane, ray, handle.position, pointer, (p) => projectGeoToClient(view, p))
    const start = { u: handle.u, z: handle.z }
    const startHit = mapping.kind === "plane" ? mapCutoutDrag(mapping, plane, start, ray, pointer)! : start
    const drag: CutoutDragStart = { target: plane.target, handle: kind, plane, initialCutout: plane.cutout, initialShape: shape, startU: startHit.u, startZ: startHit.z, mapping }
    const at = (x: number, y: number) => {
      const r = pointerGeoRay(view, x, y)
      return r && mapCutoutDrag(mapping, plane, { u: drag.startU, z: drag.startZ }, r, [x, y])
    }
    return { plane, shape, handle, pointer, ray, mapping, drag, at }
  }

  it("near top view, centre and width follow the cursor along the wall's screen axis (the wall-plane ray is ill-conditioned)", () => {
    const view = topView(bin6x1)
    const g = press(view, bin6x1, "offset")
    // |normal · ray| ≈ 0.06 < 0.08: the screen-mapping case.
    expect(Math.abs(g.ray.dir[0] * g.plane.nAxis[0] + g.ray.dir[1] * g.plane.nAxis[1])).toBeLessThan(0.08)
    expect(g.mapping.kind).toBe("screen")
    const dx = 0.01 * RECT.width // 0.01 NDC... and more
    for (const step of [dx / 2, 20, 60]) {
      const hit = g.at(g.pointer[0] + step, g.pointer[1])
      expect(hit).not.toBeNull()
      const drawn = projectGeoToClient(view, wallLocalToGeo(g.plane, hit!.u, g.handle.z, 0.75))!
      expect(Math.abs(drawn[0] - (g.pointer[0] + step))).toBeLessThan(0.5)
      const res = computeCutoutDragPatch(g.drag, hit!.u, hit!.z, true)
      expect(res.patch.offset).toBeCloseTo(snapTo(hit!.u - g.drag.startU, 0.1), 6)
    }

    const w = press(view, bin6x1, "width-right")
    expect(w.mapping.kind).toBe("screen")
    const hit = w.at(w.pointer[0] + 30, w.pointer[1])!
    const res = computeCutoutDragPatch(w.drag, hit.u, hit.z, false)
    expect(res.patch.width).toBeGreaterThan(w.plane.cutout.width)
  })

  it("keeps the depth plane chosen at the press: no Z jump when the ray crosses the grazing threshold mid-gesture", () => {
    const bin = withWallCutout({ ...DEFAULT_BIN, cellsX: 2, cellsY: 1, heightUnits: 6 }, "front", { ...DEFAULT_WALL_CUTOUT, enabled: true, depthUnit: "mm", depth: 12 })
    const plane = outerWallPlane(bin, "front")
    const shape = cutoutShape(plane.cutout, plane.frame, bin.wallCutoutAngle)
    const handle = cutoutHandles(plane, shape).find((h) => h.kind === "depth")!
    // A camera 85° up over the front wall puts the press ray just above the 0.08 threshold.
    const target = new THREE.Vector3(...handle.position)
    const el = (85.2 * Math.PI) / 180
    const position = target.clone().add(new THREE.Vector3(0, -Math.cos(el), Math.sin(el)).multiplyScalar(150))
    const camera = new THREE.PerspectiveCamera(35, RECT.width / RECT.height, 1, 5000)
    camera.up.set(0, 0, 1)
    camera.position.copy(position)
    camera.lookAt(target)
    camera.updateMatrixWorld()
    const view: CutoutView = { camera, groupMatrixWorld: new THREE.Matrix4(), rect: RECT }
    const pointer = projectGeoToClient(view, handle.position)!
    const ray = pointerGeoRay(view, ...pointer)!
    const dot = (r: { dir: number[] }) => Math.abs(r.dir[1])
    expect(dot(ray)).toBeGreaterThan(0.08)
    const mapping = cutoutDragMapping("depth", plane, ray, handle.position, pointer, (p) => projectGeoToClient(view, p))
    expect(mapping.kind).toBe("plane")
    const start = mapCutoutDrag(mapping, plane, handle, ray, pointer)!

    // The fixed mapping is continuous: a finer step shrinks the largest Z change, while a mapping
    // re-chosen at every move jumps at the crossing whatever the step.
    const sweep = (step: number, fixed: boolean) => {
      let crossed = false
      let prev = start.z
      let worst = 0
      for (let y = step; y <= 30; y += step) {
        const p: [number, number] = [pointer[0], pointer[1] + y]
        const r = pointerGeoRay(view, ...p)!
        if (dot(r) < 0.08) crossed = true
        const m = fixed ? mapping : cutoutDragMapping("depth", plane, r, handle.position, p, (q) => projectGeoToClient(view, q))
        const hit = mapCutoutDrag(m, plane, start, r, p)!
        worst = Math.max(worst, Math.abs(hit.z - prev))
        prev = hit.z
      }
      expect(crossed).toBe(true)
      return worst
    }
    expect(sweep(0.1, true)).toBeLessThan(sweep(1, true) / 5)
    expect(sweep(0.1, false)).toBeGreaterThan(5)
  })

  it("rejects rays that miss the gesture's plane or are non-finite", () => {
    const plane = outerWallPlane(bin6x1, "front")
    const mapping = { kind: "plane" as const, point: [...plane.origin] as [number, number, number], normal: [0, -1, 0] as [number, number, number] }
    const start = { u: 0, z: 10 }
    expect(mapCutoutDrag(mapping, plane, start, { origin: [0, plane.origin[1] - 50, 10], dir: [0, -1, 0] }, [0, 0])).toBeNull()
    expect(mapCutoutDrag(mapping, plane, start, { origin: [0, plane.origin[1] - 50, 10], dir: [1, 0, 0] }, [0, 0])).toBeNull()
    expect(mapCutoutDrag(mapping, plane, start, { origin: [NaN, 0, 0], dir: [0, 1, 0] }, [0, 0])).toBeNull()
    expect(mapCutoutDrag({ kind: "none" }, plane, start, { origin: [0, 0, 0], dir: [0, 1, 0] }, [0, 0])).toBeNull()
    const screen = { kind: "screen" as const, axis: "u" as const, x0: 0, y0: 0, px: [2, 0] as [number, number] }
    expect(mapCutoutDrag(screen, plane, start, { origin: [0, 0, 0], dir: [0, 1, 0] }, [Infinity, 0])).toBeNull()
    expect(mapCutoutDrag(screen, plane, start, { origin: [0, 0, 0], dir: [0, 1, 0] }, [10, 0])).toEqual({ u: 5, z: 10 })
  })

  it("converts fractional depth with the exact usable height (1-u bin, 6.8 mm floor) and hides the depth handle without one", () => {
    const bin = withWallCutout({ ...DEFAULT_BIN, cellsX: 1, cellsY: 1, heightUnits: 1, floorTop: 6.8 }, "front", { ...DEFAULT_WALL_CUTOUT, enabled: true, depthUnit: "fraction", depth: 0.8 })
    const plane = outerWallPlane(bin, "front")
    const usableH = cutoutUsableHeight(plane.frame)
    expect(usableH).toBeGreaterThan(0)
    expect(usableH).toBeLessThan(1) // the case a 1 mm floor of the conversion got wrong
    const shape = cutoutShape(plane.cutout, plane.frame, bin.wallCutoutAngle)
    const depthHandle = cutoutHandles(plane, shape).find((h) => h.kind === "depth")!
    const drag: CutoutDragStart = { target: plane.target, handle: "depth", plane, initialCutout: plane.cutout, initialShape: shape, startU: 0, startZ: depthHandle.z, mapping: { kind: "none" } }
    // Unchanged Z keeps 80 %; 10 % of the usable height down gives 90 %.
    expect(computeCutoutDragPatch(drag, 7, depthHandle.z, false).patch).toEqual({ depth: 0.8 })
    const deeper = computeCutoutDragPatch(drag, 0, depthHandle.z - usableH * 0.1, false)
    expect(deeper.patch.depth).toBeCloseTo(0.9, 9)
    const after = cutoutShape({ ...plane.cutout, ...deeper.patch }, plane.frame, bin.wallCutoutAngle)
    expect(shape.zBottom - after.zBottom).toBeCloseTo(usableH * 0.1, 9)

    const flat = withWallCutout({ ...bin, floorTop: plane.frame.bodyTop }, "front", plane.cutout)
    const flatPlane = outerWallPlane(flat, "front")
    expect(cutoutUsableHeight(flatPlane.frame)).toBeLessThanOrEqual(0)
    expect(cutoutHandles(flatPlane, cutoutShape(flatPlane.cutout, flatPlane.frame, flat.wallCutoutAngle)).map((h) => h.kind)).not.toContain("depth")
  })
})

function snapTo(v: number, step: number) {
  return Number((Math.round(v / step) * step).toFixed(4))
}

describe("An invalid cutout stays editable", () => {
  it("re-enabling a saved 100 mm front cutout: a diagnostic, yet the overlay, its plane and the popover actions remain", () => {
    const saved = withWallCutout(DEFAULT_BIN, "front", { ...DEFAULT_WALL_CUTOUT, enabled: false, widthUnit: "mm", width: 100 })
    expect(certified(analyze({ kind: "bin", params: saved }, DEFAULT_BED_AREA), "preview")).toBe(true)
    const enabled = withWallCutout(saved, "front", { enabled: true })
    const analysis = analyze({ kind: "bin", params: enabled }, DEFAULT_BED_AREA)
    expect(certified(analysis, "preview")).toBe(false)
    expect(analysis.diagnostics.some((d) => d.severity === "error" && /cutout/.test(d.rule))).toBe(true)

    expect(shouldMountCutoutOverlay({ kind: "bin", solid: false, binOver: preflight({ kind: "bin", params: enabled }).length > 0, hasBinPreview: true, mode: "cutouts" })).toBe(true)
    const plane = buildCutoutWallPlanes(enabled, withIds(enabled.layout), cavityContext(enabled), new Set()).find((pl) => sameCutoutTarget(pl.target, { kind: "outer", side: "front" }))!
    expect(plane.cutout.enabled).toBe(true)
    const shape = cutoutShape(plane.cutout, plane.frame, enabled.wallCutoutAngle)
    expect(isFiniteCutoutShape(shape)).toBe(true)
    expect(cutoutHandles(plane, shape).length).toBeGreaterThan(0)

    const onDisable = vi.fn()
    const onOpenPanel = vi.fn()
    const view = CutoutPopoverView({ label: messageText(plane.label), cutout: plane.cutout, shape, frame: plane.frame, onChangeRadius: vi.fn(), onDisable, onOpenPanel, onClose: vi.fn() })
    const buttons = collect(view, (el) => typeof el.props.onClick === "function")
    const press = (aria: string) => (buttons.find((b) => String(b.props["aria-label"] ?? "").includes(aria))!.props.onClick as () => void)()
    press("Desativar")
    press("Abrir no painel")
    expect(onDisable).toHaveBeenCalledOnce()
    expect(onOpenPanel).toHaveBeenCalledOnce()
  })

  it("drops planes it cannot project and shows the actions without measurements for a non-finite draft", () => {
    const bad = withWallCutout(DEFAULT_BIN, "front", { ...DEFAULT_WALL_CUTOUT, enabled: true, widthUnit: "mm", width: Number.NaN })
    const plane = outerWallPlane(bad, "front")
    const shape = cutoutShape(plane.cutout, plane.frame, bad.wallCutoutAngle)
    expect(isFiniteCutoutShape(shape)).toBe(false)
    const html = renderToStaticMarkup(
      <CutoutPopoverView label={messageText(plane.label)} cutout={plane.cutout} shape={null} frame={plane.frame} onChangeRadius={vi.fn()} onDisable={vi.fn()} onOpenPanel={vi.fn()} onClose={vi.fn()} />
    )
    expect(html).toContain("Desativar recorte")
    expect(html).toContain("Abrir no painel")
    expect(html).not.toContain("NaN")

    const brokenWall = { ...bad, wallThickness: Number.NaN }
    expect(buildCutoutWallPlanes(brokenWall, withIds(brokenWall.layout), cavityContext(DEFAULT_BIN), new Set()).every((pl) => Number.isFinite(pl.frame.inner))).toBe(true)
  })

  it("deselects on stationary empty-canvas clicks, while handle taps, wall clicks and orbits keep selection", () => {
    const win = new EventTarget()
    const wrapper = new EventTarget()
    const canvas = new EventTarget()
    const tracker = new ClickGestureTracker()
    let hitTarget = false
    const onDeselect = vi.fn()

    // Simulate R3F's listeners registered on wrapper BEFORE CutoutOverlay mounts.
    let mode: "empty" | "handle" | "wall" = "empty"
    wrapper.addEventListener("pointerdown", () => {
      if (mode === "handle") hitTarget = true
    })
    wrapper.addEventListener("click", () => {
      if (mode === "wall") hitTarget = true
    })

    const winAddSpy = vi.spyOn(win, "addEventListener")
    const detach = bindOutsideCanvasDeselect({
      win,
      targetEl: wrapper,
      canvas,
      tracker,
      wasTargetHit: () => hitTarget,
      resetTargetHit: () => {
        hitTarget = false
      },
      canDeselect: () => true,
      onDeselect,
    })
    // Pin window capture phase so resetTargetHit always precedes R3F's bubble pointerdown listener in a real DOM.
    expect(winAddSpy).toHaveBeenCalledWith("pointerdown", expect.any(Function), true)

    const fire = (target: EventTarget, type: string, init: Record<string, unknown>) => {
      const ev = new Event(type)
      Object.defineProperty(ev, "target", { value: canvas })
      Object.assign(ev, init)
      target.dispatchEvent(ev)
    }
    const pointerDownOnCanvas = (pointerId: number, clientX: number, clientY: number) => {
      // Browser DOM dispatches window capture before wrapper bubble.
      fire(win, "pointerdown", { button: 0, pointerId, clientX, clientY })
      fire(wrapper, "pointerdown", { button: 0, pointerId, clientX, clientY })
    }

    // 1. Tapping a handle without dragging: window capture reset runs before R3F sets hitTarget, so selection survives.
    mode = "handle"
    pointerDownOnCanvas(1, 100, 100)
    fire(wrapper, "click", { button: 0, clientX: 100, clientY: 100 })
    expect(onDeselect).not.toHaveBeenCalled()

    // 2. Clicking a wall: R3F bubble click sets hitTarget before outside bubble click runs.
    mode = "wall"
    pointerDownOnCanvas(2, 120, 120)
    fire(wrapper, "click", { button: 0, clientX: 120, clientY: 120 })
    expect(onDeselect).not.toHaveBeenCalled()

    // 3. Orbiting on empty canvas: travel cancels the click.
    mode = "empty"
    pointerDownOnCanvas(3, 200, 200)
    fire(win, "pointermove", { pointerId: 3, clientX: 240, clientY: 200 })
    fire(wrapper, "click", { button: 0, clientX: 240, clientY: 200 })
    expect(onDeselect).not.toHaveBeenCalled()

    // 4. Stationary click on empty canvas: deselects.
    mode = "empty"
    pointerDownOnCanvas(4, 50, 50)
    fire(wrapper, "click", { button: 0, clientX: 50, clientY: 50 })
    expect(onDeselect).toHaveBeenCalledOnce()

    detach()
  })
})
