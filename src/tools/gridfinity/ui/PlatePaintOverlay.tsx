import { useFrame, useThree } from "@react-three/fiber"
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import * as THREE from "three"

import {
  hoverRepick,
  paintGrid,
  paintTint,
  pickCell,
  releaseStroke,
  shownMask,
  startStroke,
  strokeTo,
  topHit,
  type HoverAnchor,
  type PaintGrid,
  type PaintStroke,
  type ShownPlate,
} from "./cellPaint"
import { INITIAL_CUTOUT_GESTURE, pointerGeoRay, stepCutoutGesture, type CutoutGestureState, type CutoutView } from "./CutoutOverlay"
import { CellPaintLayer } from "@/shared/ui/CellPaintLayer"
import { detachedCellIndices } from "@/shared/ui/cellPaintGrid"
import { DragController } from "@/shared/ui/dragSession"
import { RESIZE_DRAG_POLICY } from "./resizeHandles"
import { resizeViewChanged, resizeViewKey } from "./ResizeOverlay"
import { sectionKey, useSection } from "@/shared/ui/sectionPlane"
import type { Controls } from "@/shared/ui/Viewport"
import { occupiedMask, type BaseplateParams } from "@/tools/gridfinity/core/baseplate"
import { MAX_FEET } from "@/tools/gridfinity/core/project/preflight"

interface Props {
  params: BaseplateParams
  /** Null when there is nothing to compare with: an empty plate, or a request that does not build (stale mesh). */
  shown: ShownPlate | null
  revision: number
  /** Off: only the loose-island alerts, no picking. */
  interactive: boolean
  onPainting?: (active: boolean) => void
  onPaint: (offCells: [number, number][]) => void
}

/** preflight bounds the plate to MAX_FEET cells, so the instance buffer never grows. */
const CAPACITY = MAX_FEET

interface Drag {
  pointerId: number
  viewKey: number[]
  stroke: PaintStroke
  grid: PaintGrid
}

export function PlatePaintOverlay({ params, shown, revision, interactive, onPainting, onPaint }: Props) {
  const get = useThree((s) => s.get)
  const invalidate = useThree((s) => s.invalidate)
  const hasControls = useThree((s) => s.controls !== null)
  const section = useSection()
  const groupRef = useRef<THREE.Group>(null)
  const gestureRef = useRef<CutoutGestureState>(INITIAL_CUTOUT_GESTURE)
  const dragRef = useRef<Drag | null>(null)
  const ownedControlsRef = useRef(false)
  const ownedCursorRef = useRef(false)
  const captureRef = useRef<number | null>(null)
  const anchorRef = useRef<HoverAnchor | null>(null)
  const [draft, setDraft] = useState<{ mask: readonly boolean[]; brush: boolean } | null>(null)
  const [hover, setHover] = useState<number | null>(null)
  const [controller] = useState(() => new DragController(undefined, undefined, RESIZE_DRAG_POLICY))

  const grid = useMemo(() => paintGrid(params), [params])
  const stored = useMemo(() => occupiedMask(params), [params])
  const latest = useRef({ grid, stored, revision, onPaint, onPainting, section, interactive })
  useEffect(() => {
    latest.current = { grid, stored, revision, onPaint, onPainting, section, interactive }
  })

  const currentView = useCallback((): CutoutView => {
    const state = get()
    const group = groupRef.current
    group?.updateWorldMatrix(true, false)
    return { camera: state.camera, groupMatrixWorld: group?.matrixWorld ?? new THREE.Matrix4(), rect: state.gl.domElement.getBoundingClientRect() }
  }, [get])

  const applyControls = useCallback(
    (disable: boolean) => {
      const controls = get().controls as Controls | null
      if (disable) {
        if (controls) {
          controls.enabled = false
          ownedControlsRef.current = true
        }
      } else if (ownedControlsRef.current) {
        if (controls) controls.enabled = true
        ownedControlsRef.current = false
      }
    },
    [get]
  )

  const dispatchGesture = useCallback(
    (event: Parameters<typeof stepCutoutGesture>[1]) => {
      const next = stepCutoutGesture(gestureRef.current, event)
      gestureRef.current = next
      applyControls(next.controlsDisabledByOverlay)
    },
    [applyControls]
  )

  const pick = useCallback((clientX: number, clientY: number) => pickCell(latest.current.grid, pointerGeoRay(currentView(), clientX, clientY), latest.current.section), [currentView])

  // A view change cancels a stroke at the next frame; with no stroke it picks the hover again.
  useFrame(() => {
    const view = currentView()
    const key = resizeViewKey(view)
    const d = dragRef.current
    if (d) {
      if (resizeViewChanged(d.viewKey, key)) controller.escape()
      return
    }
    if (gestureRef.current.owner !== "none" || !latest.current.interactive) return
    const at = hoverRepick(anchorRef.current, key)
    if (!at) return
    anchorRef.current = { pointer: at, viewKey: key }
    const next = pickCell(latest.current.grid, pointerGeoRay(view, at[0], at[1]), latest.current.section)?.index ?? null
    setHover((prev) => (prev === next ? prev : next))
  })

  useEffect(() => {
    const release = () => {
      const d = dragRef.current
      if (!d) return
      const view = currentView()
      if (resizeViewChanged(d.viewKey, resizeViewKey(view))) return
      const at = controller.releasePoint
      const ray = at ? pointerGeoRay(view, at[0], at[1]) : null
      const off = releaseStroke(d.stroke, d.grid, ray ? topHit(ray, d.grid.top) : null, latest.current.section, latest.current.revision)
      if (off) latest.current.onPaint(off)
    }
    controller.setHandlers(
      (fx) => {
        const d = dragRef.current
        if (fx === "begin" && d) dispatchGesture({ type: "dragStart", pointerId: d.pointerId })
        // A press released without moving ("select") is a one-cell stroke.
        if (fx === "commit" || fx === "select") release()
      },
      () => {
        dragRef.current = null
        setDraft(null)
        latest.current.onPainting?.(false)
        // After the controller detached its listeners, so this lostpointercapture ends nothing.
        const id = captureRef.current
        captureRef.current = null
        const dom = get().gl.domElement
        if (id !== null) {
          try {
            if (dom.hasPointerCapture?.(id)) dom.releasePointerCapture(id)
          } catch {
            // A pointerup releases it implicitly.
          }
        }
        dispatchGesture({ type: "sessionEnd" })
      }
    )
    return () => controller.dispose()
  }, [controller, dispatchGesture, currentView, get])

  useEffect(() => {
    const controls = get().controls as Controls | null
    if (!controls?.addEventListener || !controls.removeEventListener) return
    const onStart = () => dispatchGesture({ type: "orbitStart" })
    const onEnd = () => dispatchGesture({ type: "orbitEnd" })
    controls.addEventListener("start", onStart)
    controls.addEventListener("end", onEnd)
    return () => {
      controls.removeEventListener?.("start", onStart)
      controls.removeEventListener?.("end", onEnd)
    }
  }, [get, hasControls, dispatchGesture])

  // Capture phase: a cell takes the pointer before OrbitControls sees it.
  useEffect(() => {
    const dom = get().gl.domElement
    const onCaptureDown = (e: PointerEvent) => {
      if (!latest.current.interactive || e.button !== 0 || e.target !== dom || gestureRef.current.owner !== "none" || controller.phase !== "idle") return
      const hit = pick(e.clientX, e.clientY)
      if (!hit) return
      const { grid: g, stored: base, revision: rev } = latest.current
      const stroke = startStroke(base, g.cellsX, hit.index, hit.point, rev)
      dispatchGesture({ type: "handleDown", pointerId: e.pointerId })
      dragRef.current = { pointerId: e.pointerId, viewKey: resizeViewKey(currentView()), stroke, grid: g }
      setDraft({ mask: stroke.draft, brush: stroke.brush })
      latest.current.onPainting?.(true)
      setHover(hit.index)
      controller.down(e.clientX, e.clientY, e.pointerId, window)
      try {
        dom.setPointerCapture(e.pointerId)
        captureRef.current = e.pointerId
      } catch {
        // The window listeners still end the stroke.
      }
    }
    dom.addEventListener("pointerdown", onCaptureDown, true)
    return () => dom.removeEventListener("pointerdown", onCaptureDown, true)
  }, [get, controller, pick, currentView, dispatchGesture])

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current
      if (!d || e.pointerId !== d.pointerId) return
      const view = currentView()
      if (resizeViewChanged(d.viewKey, resizeViewKey(view))) {
        controller.escape()
        return
      }
      controller.move(e.clientX, e.clientY)
      const ray = pointerGeoRay(view, e.clientX, e.clientY)
      const point = ray ? topHit(ray, d.grid.top) : null
      if (strokeTo(d.stroke, d.grid, point, latest.current.section)) setDraft({ mask: d.stroke.draft, brush: d.stroke.brush })
      const under = pickCell(d.grid, ray, latest.current.section)?.index ?? null
      setHover((prev) => (prev === under ? prev : under))
      anchorRef.current = { pointer: [e.clientX, e.clientY], viewKey: resizeViewKey(view) }
    }
    window.addEventListener("pointermove", onMove, true)
    return () => window.removeEventListener("pointermove", onMove, true)
  }, [controller, currentView])

  useEffect(() => {
    const dom = get().gl.domElement
    const onHover = (e: PointerEvent) => {
      if (dragRef.current) return
      anchorRef.current = { pointer: [e.clientX, e.clientY], viewKey: resizeViewKey(currentView()) }
      if (gestureRef.current.owner !== "none" || !latest.current.interactive) return
      const next = pick(e.clientX, e.clientY)?.index ?? null
      setHover((prev) => (prev === next ? prev : next))
    }
    const onLeave = () => {
      if (dragRef.current) return
      anchorRef.current = null
      setHover(null)
    }
    dom.addEventListener("pointermove", onHover)
    dom.addEventListener("pointerleave", onLeave)
    return () => {
      dom.removeEventListener("pointermove", onHover)
      dom.removeEventListener("pointerleave", onLeave)
    }
  }, [get, pick, currentView])

  // Escape runs before the page's, which clears selections.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || controller.phase === "idle") return
      e.stopPropagation()
      controller.escape()
    }
    const onBlur = () => {
      if (controller.phase !== "idle") controller.escape()
    }
    window.addEventListener("keydown", onKey, true)
    window.addEventListener("blur", onBlur)
    return () => {
      window.removeEventListener("keydown", onKey, true)
      window.removeEventListener("blur", onBlur)
    }
  }, [controller])

  useEffect(() => {
    if (controller.phase !== "idle") controller.escape()
  }, [revision, controller])

  useEffect(() => {
    if (!interactive && controller.phase !== "idle") controller.escape()
  }, [interactive, controller])

  const planeKey = sectionKey(section)
  useEffect(() => {
    if (dragRef.current) return
    setHover(null)
    const a = anchorRef.current
    if (a) {
      anchorRef.current = { pointer: a.pointer, viewKey: [] }
      invalidate()
    }
  }, [planeKey, grid, invalidate])

  const hovered = interactive && hover !== null && hover < grid.cellsX * grid.cellsY ? hover : null
  const cursor = hovered !== null ? "crosshair" : ""
  useEffect(() => {
    const dom = get().gl.domElement
    if (cursor) {
      dom.style.cursor = cursor
      ownedCursorRef.current = true
    } else if (ownedCursorRef.current) {
      dom.style.cursor = ""
      ownedCursorRef.current = false
    }
  }, [get, cursor])
  useEffect(
    () => () => {
      if (dragRef.current) latest.current.onPainting?.(false)
      applyControls(false)
      const dom = get().gl.domElement
      if (ownedCursorRef.current) dom.style.cursor = ""
      ownedCursorRef.current = false
      delete dom.dataset.paintAdd
      delete dom.dataset.paintRemove
      delete dom.dataset.paintOn
      delete dom.dataset.paintDetached
    },
    [get, applyControls]
  )

  const target = draft?.mask ?? stored
  const meshMask = useMemo(() => shownMask(grid, shown), [grid, shown])
  // During a stroke only the stroke is tinted; after it, the request against the mesh until the new mesh arrives.
  const tint = useMemo(() => paintTint(target, draft ? stored : (meshMask ?? stored)), [target, draft, stored, meshMask])
  const detached = useMemo(() => detachedCellIndices(stored, grid.cellsX, grid.cellsY), [stored, grid.cellsX, grid.cellsY])
  const empty = !stored.some(Boolean)
  const showGrid = interactive || empty

  useLayoutEffect(() => {
    // Read by the smoke and the bench.
    const dom = get().gl.domElement
    dom.dataset.paintAdd = String(tint.add.length)
    dom.dataset.paintRemove = String(tint.remove.length)
    dom.dataset.paintOn = String(tint.add.length + tint.on.length)
    dom.dataset.paintDetached = String(detached.length)
  }, [tint, detached, get])

  const hoverState = useMemo(
    () =>
      hovered !== null
        ? { index: hovered, adds: draft !== null ? draft.brush : !stored[hovered], showFill: draft === null }
        : null,
    [hovered, draft, stored]
  )

  return (
    <group ref={groupRef}>
      <CellPaintLayer
        grid={grid}
        tint={tint}
        capacity={CAPACITY}
        showGrid={showGrid}
        showOff={showGrid}
        detached={draft ? undefined : detached}
        hover={hoverState}
      />
    </group>
  )
}
