import { Html } from "@react-three/drei"
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import * as THREE from "three"
import { useTranslations } from "next-intl"

import { OverlayLine } from "@/shared/ui/OverlayLine"
import { isCameraAbovePlane } from "./CompartmentOverlay"
import { mapCutoutDrag, pointerGeoRay, projectGeoToClient, type CutoutDragMapping, type CutoutView, type GeoRay } from "./CutoutOverlay"
import { DragController } from "@/shared/ui/dragSession"
import {
  HANDLE_HALF,
  formatPocketReadout,
  handlePickRadius,
  pickPocketHandle,
  pocketDragMapping,
  pocketHandleValue,
  pocketHandles,
  type PocketHandleKind,
  type PocketHandleSpec,
} from "./PocketEditor"
import type { PocketSelection } from "./PocketPanel"
import { retains, sectionKey, useSection, type SectionPlane, type Vec3 } from "@/shared/ui/sectionPlane"
import type { Controls } from "@/shared/ui/Viewport"
import type { Rect } from "@/tools/gridfinity/core/layout"
import { drawableFootprint, partGap, partOutline, partsBox, type Part, type PlacedPocket, type PocketShape, type PocketShapeKind } from "@/tools/gridfinity/core/pockets"

interface Props {
  pockets: readonly PlacedPocket[]
  z: number
  width: number
  depth: number
  selection: PocketSelection
  interactive: boolean
  onSelect: (s: PocketSelection) => void
  onMove: (id: string, x: number, y: number) => void
  onResize?: (id: string, patch: Partial<PocketShape>, key: string) => void
  onDragStart: () => void
  onDragEnd: (mode: "commit" | "revert") => void
}

const LIFT = 0.15
const SEG = 24
const COLORS = { pocket: "#38bdf8", selected: "#f59e0b", hover: "#fde68a", handle: "#34d399", handleHover: "#ffffff" }

type PocketDrag =
  | { mode: "move"; id: string; pointerId: number; dx: number; dy: number }
  | {
      mode: "resize"
      id: string
      pointerId: number
      kind: PocketHandleKind
      shape: PocketShapeKind
      cursor: string
      axis: [number, number]
      centre: [number, number]
      /** Reach minus half the nominal size: half the clearance plus the chamfer. */
      grow: number
      initial: number
      value: number
      startU: number
      mapping: CutoutDragMapping
    }

/** The screen mapping reads only the pointer. */
const NO_RAY = { origin: [0, 0, 0] as [number, number, number], dir: [0, 0, -1] as [number, number, number] }

const targetOf = (p: PlacedPocket): NonNullable<PocketSelection> =>
  p.source.kind === "fill" ? { kind: "fill", id: p.source.compartmentId } : { kind: "item", id: p.source.id }
const sameTarget = (a: PocketSelection, b: PocketSelection) => !!a && !!b && a.kind === b.kind && a.id === b.id

/** Hit order: free pockets first (they sit on the compartment grids), then placement order. */
export interface PocketHitIndex {
  footprints: readonly (Part[] | null)[]
  boxes: readonly (Rect | null)[]
  order: readonly number[]
  outlines: readonly (readonly [number, number][])[][]
}

export function buildPocketHitIndex(pockets: readonly PlacedPocket[]): PocketHitIndex {
  const footprints = pockets.map(drawableFootprint)
  const boxes = footprints.map((f) => (f ? partsBox(f) : null))
  const free = pockets.flatMap((p, i) => (p.source.kind === "item" ? [i] : []))
  const grid = pockets.flatMap((p, i) => (p.source.kind === "item" ? [] : [i]))
  const outlines = footprints.map((f) =>
    (f ?? []).map((part) => {
      const loop = partOutline(part, 0, SEG)
      return [...loop, loop[0]]
    })
  )
  return { footprints, boxes, order: [...free, ...grid], outlines }
}

export function hitTestIndex(index: PocketHitIndex, x: number, y: number): number | null {
  const pt: Part = { core: [[x, y]], r: 0 }
  for (const i of index.order) {
    const b = index.boxes[i]
    if (!b || x < b.x0 || x > b.x1 || y < b.y0 || y > b.y1) continue
    if (index.footprints[i]!.some((part) => partGap(part, pt) === 0)) return i
  }
  return null
}

export function pocketAtHit(index: PocketHitIndex, x: number, y: number, z: number, section: SectionPlane | null): number | null {
  return retains(section, [x, y, z]) ? hitTestIndex(index, x, y) : null
}

export function pocketHandleShown(h: PocketHandleSpec, z: number, section: SectionPlane | null): boolean {
  return retains(section, [h.position[0], h.position[1], z])
}

/** With the plane edge-on or behind the camera, the ray's point nearest the anchor stands in. */
export function pointerOnHandlePlane(ray: GeoRay, z: number, anchor: Vec3): Vec3 {
  const { origin: o, dir: d } = ray
  const t = Math.abs(d[2]) > 1e-9 ? (z - o[2]) / d[2] : -1
  if (t >= 0 && Number.isFinite(t)) return [o[0] + d[0] * t, o[1] + d[1] * t, z]
  const s = Math.max(0, (anchor[0] - o[0]) * d[0] + (anchor[1] - o[1]) * d[1] + (anchor[2] - o[2]) * d[2])
  return [o[0] + d[0] * s, o[1] + d[1] * s, o[2] + d[2] * s]
}

/** The pick radius reaches past a handle's anchor, so the point under the pointer must also be kept by the section. */
export function pickShownPocketHandle(
  view: CutoutView,
  handles: readonly Pick<PocketHandleSpec, "position">[],
  shown: readonly boolean[],
  z: number,
  clientX: number,
  clientY: number,
  radius: number,
  section: SectionPlane | null
): number | null {
  const screen = handles.map((h, i) => (shown[i] ? projectGeoToClient(view, [h.position[0], h.position[1], z]) : null))
  const index = pickPocketHandle(screen, clientX, clientY, radius)
  if (index === null || !section) return index
  const ray = pointerGeoRay(view, clientX, clientY)
  const h = handles[index]
  return ray && retains(section, pointerOnHandlePlane(ray, z, [h.position[0], h.position[1], z])) ? index : null
}

export function attachPointerEndCleanup(
  target: EventTarget,
  pointerId: number,
  onEnd: () => void
): () => void {
  let active = true
  const opts = { capture: true } as const
  const detach = () => {
    if (!active) return
    active = false
    target.removeEventListener("pointerup", handle, opts)
    target.removeEventListener("pointercancel", handle, opts)
  }
  const handle = (ev: Event) => {
    if (!active || (ev as Event & { pointerId?: number }).pointerId !== pointerId) return
    detach()
    onEnd()
  }
  target.addEventListener("pointerup", handle, opts)
  target.addEventListener("pointercancel", handle, opts)
  return detach
}

export type GestureOwner = "none" | "orbit" | "pocket"

export interface PocketGestureState {
  owner: GestureOwner
  pointerId: number | null
  hover: number | null
  dragging: boolean
  controlsDisabledByOverlay: boolean
}

export const INITIAL_POCKET_GESTURE: PocketGestureState = {
  owner: "none",
  pointerId: null,
  hover: null,
  dragging: false,
  controlsDisabledByOverlay: false,
}

export function stepPocketGesture(
  state: PocketGestureState,
  event:
    | { type: "orbitStart" }
    | { type: "orbitEnd" }
    | { type: "hover"; index: number | null; interactive: boolean }
    | { type: "pocketDown"; index: number; draggable: boolean; pointerId: number }
    | { type: "dragStart"; pointerId: number }
    | { type: "sessionEnd"; pointerId?: number }
    | { type: "setInteractive"; interactive: boolean }
): PocketGestureState {
  switch (event.type) {
    case "orbitStart":
      if (state.owner === "pocket") return state
      return { ...state, owner: "orbit", pointerId: null, hover: null }
    case "orbitEnd":
      return state.owner === "orbit" ? { ...state, owner: "none" } : state
    case "hover":
      if (!event.interactive || state.owner !== "none") return state
      return state.hover === event.index ? state : { ...state, hover: event.index }
    case "pocketDown":
      if (state.owner === "orbit") return state
      if (state.owner === "pocket" && state.pointerId !== null && state.pointerId !== event.pointerId) {
        return state
      }
      if (!event.draggable) return { ...state, hover: event.index }
      return {
        owner: "pocket",
        pointerId: event.pointerId,
        hover: event.index,
        dragging: state.dragging,
        controlsDisabledByOverlay: true,
      }
    case "dragStart":
      if (state.owner !== "pocket") return state
      if (state.pointerId !== null && state.pointerId !== event.pointerId) return state
      return { ...state, dragging: true, controlsDisabledByOverlay: true }
    case "sessionEnd":
      if (event.pointerId !== undefined && state.pointerId !== null && event.pointerId !== state.pointerId) {
        return state
      }
      return {
        owner: state.owner === "orbit" ? "orbit" : "none",
        pointerId: null,
        hover: null,
        dragging: false,
        controlsDisabledByOverlay: false,
      }
    case "setInteractive":
      if (event.interactive) return state
      return {
        owner: state.owner === "orbit" ? "orbit" : "none",
        pointerId: null,
        hover: null,
        dragging: false,
        controlsDisabledByOverlay: false,
      }
  }
}

export function PocketOverlay({ pockets, z, width, depth, selection, interactive, onSelect, onMove, onResize, onDragStart, onDragEnd }: Props) {
  const t = useTranslations("gridfinity.ui.pocket")
  const get = useThree((s) => s.get)
  const hasControls = useThree((s) => s.controls !== null)
  const plane = useRef<THREE.Mesh>(null)
  const groupRef = useRef<THREE.Group>(null)
  const raycaster = useMemo(() => new THREE.Raycaster(), [])
  const ndc = useMemo(() => new THREE.Vector2(), [])
  const zl = z + LIFT
  const hitIndex = useMemo(() => buildPocketHitIndex(pockets), [pockets])
  const outlines = useMemo(() => hitIndex.outlines.map((loops) => loops.map((loop) => loop.map(([x, y]) => [x, y, zl] as [number, number, number]))), [hitIndex, zl])
  const [gesture, setGesture] = useState<PocketGestureState>(INITIAL_POCKET_GESTURE)
  const gestureRef = useRef<PocketGestureState>(INITIAL_POCKET_GESTURE)
  const dragRef = useRef<PocketDrag | null>(null)
  const captureReleaseCleanupRef = useRef<(() => void) | null>(null)
  const ownedControlsRef = useRef(false)
  const ownedCursorRef = useRef(false)
  const selectedIndex = useMemo(
    () => (selection?.kind === "item" ? pockets.findIndex((p) => p.source.kind === "item" && p.source.id === selection.id) : -1),
    [pockets, selection]
  )
  const section = useSection()
  const handles = useMemo<PocketHandleSpec[]>(() => {
    const p = pockets[selectedIndex]
    return p ? pocketHandles({ ...p.shape, x: p.x, y: p.y, rotation: p.rotation }) : []
  }, [pockets, selectedIndex])
  // Hidden, not unmounted: remounting as the plane passes links the programs again.
  const shown = useMemo(() => handles.map((h) => pocketHandleShown(h, zl, section)), [handles, zl, section])
  const [fromAbove, setFromAbove] = useState(true)
  const fromAboveRef = useRef(true)
  const tmpCam = useMemo(() => new THREE.Vector3(), [])
  const [hoverHandle, setHoverHandle] = useState<{ index: number; cursor: string } | null>(null)
  const [readout, setReadout] = useState<{ kind: PocketHandleKind; cursor: string; text: string; position: [number, number, number] } | null>(null)
  const latest = useRef({ pockets, hitIndex, interactive, onSelect, onMove, onResize, onDragStart, onDragEnd, handles, shown, selectedIndex, zl, section })
  useEffect(() => {
    latest.current = { pockets, hitIndex, interactive, onSelect, onMove, onResize, onDragStart, onDragEnd, handles, shown, selectedIndex, zl, section }
  })

  // From below the handles would sit behind the floor.
  useFrame(({ camera }) => {
    const g = groupRef.current
    if (!g) return
    const above = isCameraAbovePlane(g.worldToLocal(tmpCam.copy(camera.position)).z, zl)
    if (above !== fromAboveRef.current) {
      fromAboveRef.current = above
      setFromAbove(above)
      if (!above) setHoverHandle(null)
    }
  })

  const currentView = useCallback((): CutoutView => {
    const state = get()
    const group = groupRef.current
    group?.updateWorldMatrix(true, false)
    return { camera: state.camera, groupMatrixWorld: group?.matrixWorld ?? new THREE.Matrix4(), rect: state.gl.domElement.getBoundingClientRect() }
  }, [get])

  const pickHandle = useCallback(
    (clientX: number, clientY: number, pointerType: string): { index: number; cursor: string } | null => {
      const { handles: hs, shown: sh, pockets: ps, selectedIndex: si, zl: hz, section: sec } = latest.current
      if (!hs.length || !fromAboveRef.current || !ps[si]) return null
      const view = currentView()
      const index = pickShownPocketHandle(view, hs, sh, hz, clientX, clientY, handlePickRadius(pointerType), sec)
      if (index === null) return null
      const c = projectGeoToClient(view, [ps[si].x, ps[si].y, hz])
      const s = projectGeoToClient(view, [hs[index].position[0], hs[index].position[1], hz])
      if (!s) return null
      const cursor = c && Math.abs(s[1] - c[1]) > Math.abs(s[0] - c[0]) ? "ns-resize" : "ew-resize"
      return { index, cursor }
    },
    [currentView]
  )

  const clearCaptureRelease = useCallback(() => {
    captureReleaseCleanupRef.current?.()
    captureReleaseCleanupRef.current = null
  }, [])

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
    (event: Parameters<typeof stepPocketGesture>[1]) => {
      const next = stepPocketGesture(gestureRef.current, event)
      gestureRef.current = next
      if (next.owner !== "pocket") clearCaptureRelease()
      applyControls(next.controlsDisabledByOverlay)
      setGesture(next)
      return next
    },
    [applyControls, clearCaptureRelease]
  )

  const [controller] = useState(() => new DragController())
  useEffect(() => {
    controller.setHandlers(
      (fx) => {
        if (fx === "begin") {
          const pointerId = dragRef.current?.pointerId ?? gestureRef.current.pointerId ?? -1
          dispatchGesture({ type: "dragStart", pointerId })
          latest.current.onDragStart()
        }
        if (fx === "commit") {
          const drag = dragRef.current
          const unchanged = drag?.mode === "resize" && drag.value === drag.initial
          latest.current.onDragEnd(unchanged ? "revert" : "commit")
        }
        if (fx === "revert") latest.current.onDragEnd("revert")
      },
      () => {
        dragRef.current = null
        setReadout(null)
        clearCaptureRelease()
        dispatchGesture({ type: "sessionEnd" })
      }
    )
    return () => {
      clearCaptureRelease()
      controller.dispose()
    }
  }, [controller, dispatchGesture, clearCaptureRelease])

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

  // Capture phase: claims the pointer before OrbitControls processes it, so a free pocket needs no prior hover.
  useEffect(() => {
    const dom = get().gl.domElement
    const onCaptureDown = (e: PointerEvent) => {
      if (!latest.current.interactive || e.button !== 0 || e.target !== dom) return
      if (gestureRef.current.owner !== "none") return
      const picked = latest.current.onResize ? pickHandle(e.clientX, e.clientY, e.pointerType) : null
      const target = picked ? latest.current.pockets[latest.current.selectedIndex] : undefined
      if (picked && target?.source.kind === "item") {
        const h = latest.current.handles[picked.index]
        const hz = latest.current.zl
        const view = currentView()
        const pointer: [number, number] = [e.clientX, e.clientY]
        const ray = pointerGeoRay(view, ...pointer)
        const anchor: [number, number, number] = [h.position[0], h.position[1], hz]
        const mapping = ray ? pocketDragMapping(ray, anchor, h.axis, pointer, (p) => projectGeoToClient(view, p)) : ({ kind: "none" } as const)
        const axisPlane = { origin: [target.x, target.y, 0] as [number, number, number], uAxis: [h.axis[0], h.axis[1], 0] as [number, number, number] }
        const startHit = mapping.kind === "plane" && ray ? mapCutoutDrag(mapping, axisPlane, { u: h.reach, z: hz }, ray, pointer) : null
        const initial = h.kind === "width" ? target.shape.width : target.shape.length
        if (mapping.kind === "none" || (mapping.kind === "plane" && !startHit)) return
        dispatchGesture({ type: "pocketDown", index: latest.current.selectedIndex, draggable: true, pointerId: e.pointerId })
        dragRef.current = {
          mode: "resize",
          id: target.source.id,
          pointerId: e.pointerId,
          kind: h.kind,
          shape: target.shape.shape,
          cursor: picked.cursor,
          axis: h.axis,
          centre: [target.x, target.y],
          grow: h.reach - initial / 2,
          initial,
          value: initial,
          startU: startHit?.u ?? h.reach,
          mapping,
        }
        controller.down(e.clientX, e.clientY, e.pointerId, window)
        return
      }
      const mesh = plane.current
      if (!mesh) return
      const rect = dom.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return
      ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1)
      raycaster.setFromCamera(ndc, get().camera)
      const hits = raycaster.intersectObject(mesh, false)
      if (!hits.length) return
      const p = mesh.worldToLocal(hits[0].point.clone())
      // three's raycaster ignores material clipping.
      const idx = pocketAtHit(latest.current.hitIndex, p.x, p.y, latest.current.zl, latest.current.section)
      if (idx !== null && latest.current.pockets[idx]?.source.kind === "item") {
        dispatchGesture({ type: "pocketDown", index: idx, draggable: true, pointerId: e.pointerId })
        clearCaptureRelease()
        captureReleaseCleanupRef.current = attachPointerEndCleanup(window, e.pointerId, () => {
          captureReleaseCleanupRef.current = null
          if (controller.phase === "idle" && gestureRef.current.owner === "pocket" && gestureRef.current.pointerId === e.pointerId) {
            dispatchGesture({ type: "sessionEnd", pointerId: e.pointerId })
          }
        })
      }
    }
    dom.addEventListener("pointerdown", onCaptureDown, true)
    return () => {
      dom.removeEventListener("pointerdown", onCaptureDown, true)
      clearCaptureRelease()
    }
  }, [get, raycaster, ndc, controller, dispatchGesture, clearCaptureRelease, pickHandle, currentView])

  useEffect(() => {
    const onMoveResize = (e: PointerEvent) => {
      const d = dragRef.current
      if (!d || d.mode !== "resize" || e.pointerId !== d.pointerId) return
      const pointer: [number, number] = [e.clientX, e.clientY]
      const ray = d.mapping.kind === "screen" ? NO_RAY : pointerGeoRay(currentView(), ...pointer)
      const axisPlane = { origin: [d.centre[0], d.centre[1], 0] as [number, number, number], uAxis: [d.axis[0], d.axis[1], 0] as [number, number, number] }
      const hit = ray && mapCutoutDrag(d.mapping, axisPlane, { u: d.startU, z: latest.current.zl }, ray, pointer)
      if (!hit) return
      const value = pocketHandleValue(d.initial, hit.u - d.startU, e.altKey)
      if (value === d.value || controller.move(e.clientX, e.clientY) !== "dragging") return
      d.value = value
      latest.current.onResize?.(d.id, { [d.kind]: value }, d.kind)
      const reach = value / 2 + d.grow
      setReadout({ kind: d.kind, cursor: d.cursor, text: formatPocketReadout(t, d.kind, d.shape, value), position: [d.centre[0] + d.axis[0] * reach, d.centre[1] + d.axis[1] * reach, latest.current.zl] })
    }
    window.addEventListener("pointermove", onMoveResize, true)
    return () => window.removeEventListener("pointermove", onMoveResize, true)
  }, [controller, currentView, t])

  const planeKey = sectionKey(section)
  useEffect(() => {
    if (gestureRef.current.owner !== "none") return
    setHoverHandle(null)
    dispatchGesture({ type: "hover", index: null, interactive: latest.current.interactive })
  }, [planeKey, dispatchGesture])

  // Runs before the window listener that clears the selection.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && (controller.phase !== "idle" || gestureRef.current.owner === "pocket")) {
        e.stopPropagation()
        clearCaptureRelease()
        if (controller.phase !== "idle") controller.escape()
        else dispatchGesture({ type: "sessionEnd" })
      }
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
  }, [controller, clearCaptureRelease, dispatchGesture])

  useEffect(() => {
    if (!interactive) {
      clearCaptureRelease()
      if (controller.phase !== "idle") controller.escape()
      dispatchGesture({ type: "setInteractive", interactive: false })
    }
  }, [interactive, controller, dispatchGesture, clearCaptureRelease])

  const activeHover = interactive && gesture.owner !== "orbit" ? gesture.hover : null
  const dragging = interactive && gesture.dragging
  const showHandles = interactive && fromAbove && !!onResize && selectedIndex >= 0 && (!dragging || !!readout)
  const handleHover = showHandles && hoverHandle && hoverHandle.index < handles.length ? hoverHandle : null

  useEffect(() => {
    const dom = get().gl.domElement
    if (!interactive) {
      if (ownedCursorRef.current) {
        dom.style.cursor = ""
        ownedCursorRef.current = false
      }
      return
    }
    const cursor = readout
      ? readout.cursor
      : dragging
      ? "grabbing"
      : handleHover
        ? handleHover.cursor
        : activeHover !== null
        ? pockets[activeHover]?.source.kind === "item"
          ? "grab"
          : "pointer"
        : ""
    if (cursor) {
      dom.style.cursor = cursor
      ownedCursorRef.current = true
    } else if (ownedCursorRef.current) {
      dom.style.cursor = ""
      ownedCursorRef.current = false
    }
  }, [get, activeHover, dragging, interactive, pockets, handleHover, readout])

  useEffect(
    () => () => {
      clearCaptureRelease()
      applyControls(false)
      if (ownedCursorRef.current) {
        get().gl.domElement.style.cursor = ""
        ownedCursorRef.current = false
      }
    },
    [get, applyControls, clearCaptureRelease]
  )

  const local = (e: ThreeEvent<PointerEvent | MouseEvent>) => {
    const p = plane.current!.worldToLocal(e.point.clone())
    return { x: p.x, y: p.y }
  }

  function onPointerMove(e: ThreeEvent<PointerEvent>) {
    const { x, y } = local(e)
    const d = dragRef.current
    if (d) {
      if (d.mode !== "move" || e.pointerId !== d.pointerId) return
      if (controller.move(e.nativeEvent.clientX, e.nativeEvent.clientY) === "dragging") {
        latest.current.onMove(d.id, +(x - d.dx).toFixed(2), +(y - d.dy).toFixed(2))
      }
      return
    }
    if (gestureRef.current.owner !== "none") return
    const handle = latest.current.onResize ? pickHandle(e.nativeEvent.clientX, e.nativeEvent.clientY, e.nativeEvent.pointerType) : null
    setHoverHandle((prev) => (prev?.index === handle?.index && prev?.cursor === handle?.cursor ? prev : handle))
    const index = handle ? selectedIndex : pocketAtHit(hitIndex, x, y, zl, section)
    if (index !== gestureRef.current.hover) dispatchGesture({ type: "hover", index, interactive })
  }

  function onPointerDown(e: ThreeEvent<PointerEvent>) {
    if (e.nativeEvent.button !== 0 || gestureRef.current.owner === "orbit") return
    if (dragRef.current?.mode === "resize") {
      e.stopPropagation()
      return
    }
    if (gestureRef.current.owner === "pocket" && gestureRef.current.pointerId !== null && gestureRef.current.pointerId !== e.pointerId) {
      return
    }
    if (dragRef.current && dragRef.current.pointerId !== e.pointerId) return
    const { x, y } = local(e)
    const idx = pocketAtHit(hitIndex, x, y, zl, section)
    if (idx === null) {
      if (gestureRef.current.owner === "pocket" && gestureRef.current.pointerId === e.pointerId && controller.phase === "idle") {
        dispatchGesture({ type: "sessionEnd", pointerId: e.pointerId })
      }
      return
    }
    e.stopPropagation()
    const p = pockets[idx]
    onSelect(targetOf(p))
    if (p.source.kind !== "item") {
      dispatchGesture({ type: "pocketDown", index: idx, draggable: false, pointerId: e.pointerId })
      return
    }
    dispatchGesture({ type: "pocketDown", index: idx, draggable: true, pointerId: e.pointerId })
    dragRef.current = { mode: "move", id: p.source.id, pointerId: e.pointerId, dx: x - p.x, dy: y - p.y }
    controller.down(e.nativeEvent.clientX, e.nativeEvent.clientY, e.pointerId, window)
  }

  const centre = pockets[selectedIndex]

  return (
    <group ref={groupRef}>
      {interactive && (
        <mesh
          ref={plane}
          position={[0, 0, zl]}
          onPointerMove={onPointerMove}
          onPointerDown={onPointerDown}
          onPointerLeave={() => {
            if (!dragRef.current && gestureRef.current.owner === "none") {
              setHoverHandle(null)
              dispatchGesture({ type: "hover", index: null, interactive })
            }
          }}
        >
          <planeGeometry args={[width + 100, depth + 100]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        </mesh>
      )}
      {outlines.map((parts, i) => {
        const p = pockets[i]
        const selected = sameTarget(selection, targetOf(p))
        const color = selected ? COLORS.selected : activeHover === i ? COLORS.hover : COLORS.pocket
        return parts.map((points, j) => (
          <OverlayLine key={`${i}-${j}`} points={points} color={color} lineWidth={selected ? 2 : 1.25} depthTest={false} renderOrder={9} />
        ))
      })}
      {showHandles &&
        centre &&
        handles.map((h, i) => {
          const active = readout?.kind === h.kind
          const hot = active || (!readout && handleHover?.index === i)
          const color = hot ? COLORS.handleHover : COLORS.handle
          return (
            <group key={h.kind} visible={shown[i]}>
              <OverlayLine points={[[centre.x, centre.y, zl], [h.position[0], h.position[1], zl]]} color={color} lineWidth={1} dashed dashSize={1.2} gapSize={0.8} depthTest={false} renderOrder={10} />
              <mesh position={[h.position[0], h.position[1], zl]} rotation={[0, 0, Math.atan2(h.axis[1], h.axis[0])]} scale={hot ? 1.2 : 1} renderOrder={11}>
                <boxGeometry args={[2 * HANDLE_HALF, 2 * HANDLE_HALF, HANDLE_HALF]} />
                <meshBasicMaterial color={color} depthTest={false} toneMapped={false} />
              </mesh>
            </group>
          )
        })}
      {readout && (
        <Html position={readout.position} center zIndexRange={[35, 0]} style={{ pointerEvents: "none" }}>
          <div className="rounded bg-background/95 px-2 py-0.5 text-xs font-medium whitespace-nowrap text-foreground tabular-nums shadow-md ring-1 ring-border">
            {readout.text}
          </div>
        </Html>
      )}
    </group>
  )
}
