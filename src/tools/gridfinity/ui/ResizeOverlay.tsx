import { Html } from "@react-three/drei"
import { useFrame, useThree } from "@react-three/fiber"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import * as THREE from "three"
import { useMessageText } from "./messageText"

import { useTheme } from "@/components/theme-provider"
import { INITIAL_CUTOUT_GESTURE, pointerGeoRay, projectGeoToClient, stepCutoutGesture, type CutoutGestureState, type CutoutView, type GeoRay } from "./CutoutOverlay"
import { DragController } from "@/shared/ui/dragSession"
import { OverlayLine } from "@/shared/ui/OverlayLine"
import { handlePickRadius, pickPocketHandle } from "./PocketEditor"
import { pointerOnHandlePlane } from "./PocketOverlay"
import {
  DEFAULT_RESIZE_CORNER,
  RESIZE_DRAG_POLICY,
  handleAnchor,
  resizeCorner,
  resizeGrip,
  resizeHandleUsable,
  resizeHandles,
  resizeRelease,
  resizeTop,
  resizeTravel,
  type ResizeAxis,
  type ResizeCorner,
  type ResizeEdit,
  type ResizeGesture,
  type ResizeGrip,
  type ResizeHandleKey,
  type ResizeHandleSpec,
  type ResizeModel,
  type ResizeValues,
} from "./resizeHandles"
import { retains, sectionKey, useSection, type SectionPlane } from "@/shared/ui/sectionPlane"
import { NO_RAYCAST, type Controls } from "@/shared/ui/Viewport"

interface Props {
  model: ResizeModel
  revision: number
  onResize: (edit: ResizeEdit) => void
  /** Called only when that changes, from the first frame on, and with true on unmount. */
  onHandlesSeen?: (seen: boolean) => void
}

/** Mounted for the overlay's lifetime, hidden, never remounted: no program linked again. */
const KEYS: readonly ResizeHandleKey[] = ["x+", "x-", "y+", "y-", "z+"]
const COLORS = { outline: "#94a3b8", live: "#f59e0b", hot: "#ffffff" }

/** CAD axis palette (X = red, Y = green, Z = blue), tuned for contrast on both viewport themes. */
export const RESIZE_AXIS_COLORS: Record<"light" | "dark", Record<ResizeAxis, string>> = {
  light: { 0: "#dc2626", 1: "#16a34a", 2: "#2563eb" },
  dark: { 0: "#f87171", 1: "#4ade80", 2: "#60a5fa" },
}

export function resizeHandleColor(axis: ResizeAxis, theme: "light" | "dark", hot: boolean): string {
  return hot ? COLORS.hot : RESIZE_AXIS_COLORS[theme][axis]
}

export function resizeHandleRotation(h: Pick<ResizeHandleSpec, "axis" | "dir"> | null): [number, number, number] {
  if (!h) return [0, 0, 0]
  // Local ±X aligns with the drag axis for all five handles (z+ rotates local +X up to +Z).
  if (h.axis === 2) return [0, -Math.PI / 2, 0]
  return [0, 0, Math.atan2(h.dir[1], h.dir[0])]
}

const SHAFT_GEOM = new THREE.CylinderGeometry(0.75, 0.75, 4.4, 14)
const CONE_GEOM = new THREE.ConeGeometry(1.85, 2.8, 16)
const COLLAR_GEOM = new THREE.SphereGeometry(1.25, 16, 12)

/** Scaled to the envelope by its group, so the points never change. */
const UNIT_BOX: [number, number, number][] = (() => {
  const c = (x: number, y: number, z: number): [number, number, number] => [x - 0.5, y - 0.5, z]
  const out: [number, number, number][] = []
  for (const z of [0, 1]) {
    out.push(c(0, 0, z), c(1, 0, z), c(1, 0, z), c(1, 1, z), c(1, 1, z), c(0, 1, z), c(0, 1, z), c(0, 0, z))
  }
  for (const [x, y] of [[0, 0], [1, 0], [1, 1], [0, 1]] as const) out.push(c(x, y, 0), c(x, y, 1))
  return out
})()
const UNIT_RING: [number, number, number][] = UNIT_BOX.slice(0, 8)

const READOUT_MARGIN_X = 110
const READOUT_TOP = 120
const READOUT_BOTTOM = 30
const tmpReadout = new THREE.Vector3()

export function readoutPosition(anchor: [number, number], size: { width: number; height: number }): [number, number] {
  const clamp = (v: number, lo: number, hi: number) => (hi < lo ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v)))
  return [clamp(anchor[0], READOUT_MARGIN_X, size.width - READOUT_MARGIN_X), clamp(anchor[1], READOUT_TOP, size.height - READOUT_BOTTOM)]
}

function clampedReadout(el: THREE.Object3D, camera: THREE.Camera, size: { width: number; height: number }): [number, number] {
  tmpReadout.setFromMatrixPosition(el.matrixWorld).project(camera)
  return readoutPosition([(tmpReadout.x * 0.5 + 0.5) * size.width, (-tmpReadout.y * 0.5 + 0.5) * size.height], size)
}

const tmpForward = new THREE.Vector3()
const tmpInverse = new THREE.Matrix4()

/** Read from the quaternion, which a camera fit sets at once (its matrices follow only at the next render). */
export function geoViewForward(view: Pick<CutoutView, "camera" | "groupMatrixWorld">): [number, number, number] {
  const d = tmpForward.set(0, 0, -1).applyQuaternion(view.camera.quaternion).transformDirection(tmpInverse.copy(view.groupMatrixWorld).invert())
  return [d.x, d.y, d.z]
}

export function resizeHandleShown(h: ResizeHandleSpec | null, usable: boolean, z: number, section: SectionPlane | null): boolean {
  return !!h && usable && retains(section, handleAnchor(h, z))
}

/** Looking straight down or up, or with the plane behind the camera, the ray's point nearest the anchor stands in. */
export function pointerOnVerticalPlane(ray: GeoRay, anchor: [number, number, number]): [number, number, number] {
  const { origin: o, dir: d } = ray
  const h = Math.hypot(d[0], d[1])
  const t = h > 1e-9 ? ((anchor[0] - o[0]) * d[0] + (anchor[1] - o[1]) * d[1]) / (h * h) : -1
  const s = t >= 0 && Number.isFinite(t) ? t : Math.max(0, (anchor[0] - o[0]) * d[0] + (anchor[1] - o[1]) * d[1] + (anchor[2] - o[2]) * d[2])
  return [o[0] + d[0] * s, o[1] + d[1] * s, o[2] + d[2] * s]
}

/** The radius reaches past an anchor, so the point under the pointer on the handle's drag plane must also be kept. */
export function pickResizeHandle(
  view: CutoutView,
  slots: readonly (ResizeHandleSpec | null)[],
  shown: readonly boolean[],
  z: number,
  clientX: number,
  clientY: number,
  pointerType: string,
  section: SectionPlane | null
): number | null {
  const screen = slots.map((h, i) => (h && shown[i] ? projectGeoToClient(view, handleAnchor(h, z)) : null))
  const index = pickPocketHandle(screen, clientX, clientY, handlePickRadius(pointerType))
  const h = index === null ? null : slots[index]
  if (index === null || !h) return null
  if (!section) return index
  const ray = pointerGeoRay(view, clientX, clientY)
  const anchor = handleAnchor(h, z)
  return ray && retains(section, h.z === null ? pointerOnHandlePlane(ray, z, anchor) : pointerOnVerticalPlane(ray, anchor)) ? index : null
}

/** Position and quaternion, which a camera fit sets at once (its matrices follow only at the next render). */
export function resizeViewKey(view: CutoutView): number[] {
  const c = view.camera
  const { left, top, width, height } = view.rect
  return [...c.position.toArray(), ...c.quaternion.toArray(), ...c.projectionMatrix.elements, ...view.groupMatrixWorld.elements, left, top, width, height]
}

/** The outline follows the live view, so mapping through the press's view could reverse the visible drag direction. */
export function resizeViewChanged(atPress: readonly number[], now: readonly number[]): boolean {
  return atPress.length !== now.length || atPress.some((v, i) => !Object.is(v, now[i]))
}

interface ResizeDrag {
  key: ResizeHandleKey
  handle: ResizeHandleSpec
  pointerId: number
  viewKey: number[]
  grip: ResizeGrip
  z: number
  cursor: string
  gesture: ResizeGesture
  drawn: boolean
}

type HandleFlags = Record<ResizeHandleKey, boolean>
const NONE_USABLE: HandleFlags = { "x+": false, "x-": false, "y+": false, "y-": false, "z+": false }

/** Otherwise its name and cursor float over empty canvas or jump to the new corner. */
export function keptResizeHover<H extends { key: ResizeHandleKey }>(hover: H | null, usable: Readonly<HandleFlags>, cornerMoved: boolean): H | null {
  if (!hover || !usable[hover.key] || (cornerMoved && hover.key === "z+")) return null
  return hover
}

export function shownResizeHover<H extends { key: ResizeHandleKey }>(hover: H | null, shown: readonly boolean[]): H | null {
  return hover && shown[KEYS.indexOf(hover.key)] ? hover : null
}

export function ResizeOverlay({ model, revision, onResize, onHandlesSeen }: Props) {
  const text = useMessageText()
  const { resolvedTheme } = useTheme()
  const get = useThree((s) => s.get)
  const hasControls = useThree((s) => s.controls !== null)
  const section = useSection()
  const groupRef = useRef<THREE.Group>(null)
  const [gesture, setGesture] = useState<CutoutGestureState>(INITIAL_CUTOUT_GESTURE)
  const gestureRef = useRef<CutoutGestureState>(INITIAL_CUTOUT_GESTURE)
  const dragRef = useRef<ResizeDrag | null>(null)
  const ownedControlsRef = useRef(false)
  const ownedCursorRef = useRef(false)
  const [live, setLive] = useState<{ key: ResizeHandleKey; axis: ResizeAxis; values: ResizeValues; cursor: string } | null>(null)
  const [hover, setHover] = useState<{ key: ResizeHandleKey; cursor: string } | null>(null)
  const [fromAbove, setFromAbove] = useState(true)
  const fromAboveRef = useRef(true)
  const [usable, setUsable] = useState<HandleFlags>(NONE_USABLE)
  const usableRef = useRef(usable)
  // Before the first frame every flag is false only for want of a measure.
  const [measured, setMeasured] = useState(false)
  const measuredRef = useRef(false)
  const [corner, setCorner] = useState<ResizeCorner>(DEFAULT_RESIZE_CORNER)
  const cornerRef = useRef(corner)
  const tmpCam = useMemo(() => new THREE.Vector3(), [])
  const [controller] = useState(() => new DragController(undefined, undefined, RESIZE_DRAG_POLICY))

  const values = live?.values ?? model.values
  const finiteTop = (v: number) => (Number.isFinite(v) && v > 0 ? v : 0)
  const top = finiteTop(resizeTop(model, values))
  const z = fromAbove ? top : 0
  const handles = useMemo(() => resizeHandles(model, values, corner), [model, values, corner])
  const slots = useMemo(() => KEYS.map((k) => handles.find((h) => h.key === k) ?? null), [handles])
  const shown = useMemo(() => slots.map((h) => resizeHandleShown(h, !!h && usable[h.key], z, section)), [slots, usable, section, z])
  const latest = useRef({ model, revision, onResize, slots, shown, z, section })
  useEffect(() => {
    latest.current = { model, revision, onResize, slots, shown, z, section }
  })

  const anyShown = shown.some(Boolean)
  const seenRef = useRef<{ report?: (seen: boolean) => void; last: boolean | null }>({ last: null })
  useEffect(() => {
    seenRef.current.report = onHandlesSeen
    if (!measured || !onHandlesSeen || seenRef.current.last === anyShown) return
    seenRef.current.last = anyShown
    onHandlesSeen(anyShown)
  }, [measured, anyShown, onHandlesSeen])
  useEffect(() => {
    const seen = seenRef.current
    return () => {
      if (seen.last === false) seen.report?.(true)
    }
  }, [])

  const currentView = useCallback((): CutoutView => {
    const state = get()
    const group = groupRef.current
    group?.updateWorldMatrix(true, false)
    return { camera: state.camera, groupMatrixWorld: group?.matrixWorld ?? new THREE.Matrix4(), rect: state.gl.domElement.getBoundingClientRect() }
  }, [get])

  useFrame(({ camera, size }) => {
    const g = groupRef.current
    if (!g) return
    // A view change under a gesture cancels it at the next frame.
    const d = dragRef.current
    if (d && resizeViewChanged(d.viewKey, resizeViewKey(currentView()))) controller.escape()
    const cam = g.worldToLocal(tmpCam.copy(camera.position))
    const above = cam.z > 0
    if (above !== fromAboveRef.current) {
      fromAboveRef.current = above
      setFromAbove(above)
      setHover(null)
    }
    const m = latest.current.model
    let cornerMoved = false
    // The corner follows the camera between gestures only: a drag keeps the corner it grabbed.
    if (!d && m.fields[2]) {
      const bodyTop = m.size(2, m.values[2])
      const half: [number, number] = [m.size(0, m.values[0]) / 2, m.size(1, m.values[1]) / 2]
      const sec = latest.current.section
      const next = resizeCorner([cam.x, cam.y], half, (c) => retains(sec, [c[0] * half[0], c[1] * half[1], bodyTop]))
      if (next[0] !== cornerRef.current[0] || next[1] !== cornerRef.current[1]) {
        cornerRef.current = next
        setCorner(next)
        cornerMoved = true
      }
    }
    g.updateWorldMatrix(true, false)
    const view: CutoutView = { camera, groupMatrixWorld: g.matrixWorld, rect: { left: 0, top: 0, width: size.width, height: size.height } }
    const project = (p: [number, number, number]) => projectGeoToClient(view, p)
    const forward = geoViewForward(view)
    const hz = above ? finiteTop(resizeTop(m)) : 0
    // From scratch, so a handle back after a mode switch never shows a stale flag.
    const next: HandleFlags = { ...NONE_USABLE }
    for (const h of resizeHandles(m, m.values, cornerRef.current)) next[h.key] = resizeHandleUsable(project, h, hz, m.step(h.axis), forward)
    const usableChanged = KEYS.some((k) => next[k] !== usableRef.current[k])
    if (usableChanged) {
      usableRef.current = next
      setUsable(next)
    }
    if (!measuredRef.current) {
      measuredRef.current = true
      setMeasured(true)
    }
    if (cornerMoved || usableChanged) setHover((prev) => keptResizeHover(prev, next, cornerMoved))
  })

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
      setGesture(next)
    },
    [applyControls]
  )

  const pick = useCallback(
    (clientX: number, clientY: number, pointerType: string): { index: number; cursor: string } | null => {
      const { slots: sl, shown: sh, z: hz, section: sec } = latest.current
      if (!sl.some(Boolean)) return null
      const view = currentView()
      const index = pickResizeHandle(view, sl, sh, hz, clientX, clientY, pointerType, sec)
      const h = index === null ? null : sl[index]
      if (index === null || !h) return null
      const at = handleAnchor(h, hz)
      const a = projectGeoToClient(view, at)
      const b = projectGeoToClient(view, [at[0] + h.dir[0], at[1] + h.dir[1], at[2] + h.dir[2]])
      const cursor = a && b && Math.abs(b[1] - a[1]) > Math.abs(b[0] - a[0]) ? "ns-resize" : "ew-resize"
      return { index, cursor }
    },
    [currentView]
  )

  useEffect(() => {
    controller.setHandlers(
      (fx) => {
        const d = dragRef.current
        if (fx === "begin" && d) dispatchGesture({ type: "dragStart", pointerId: d.pointerId })
        if (fx === "commit" && d) {
          // A release in the same tick as a view change, before any frame noticed it.
          if (resizeViewChanged(d.viewKey, resizeViewKey(currentView()))) return
          const edit = resizeRelease(d.gesture, latest.current.revision)
          if (edit) latest.current.onResize(edit)
        }
      },
      () => {
        dragRef.current = null
        setLive(null)
        dispatchGesture({ type: "sessionEnd" })
      }
    )
    return () => controller.dispose()
  }, [controller, dispatchGesture, currentView])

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

  // Capture phase: a handle takes the pointer before OrbitControls sees it.
  useEffect(() => {
    const dom = get().gl.domElement
    const onCaptureDown = (e: PointerEvent) => {
      if (e.button !== 0 || e.target !== dom || gestureRef.current.owner !== "none" || controller.phase !== "idle") return
      const picked = pick(e.clientX, e.clientY, e.pointerType)
      const h = picked ? latest.current.slots[picked.index] : null
      if (!picked || !h) return
      const { model: m, z: hz, revision: rev } = latest.current
      const field = m.fields[h.axis]
      if (!field) return
      const view = currentView()
      const pointer: [number, number] = [e.clientX, e.clientY]
      const ray = pointerGeoRay(view, ...pointer)
      const grip = ray ? resizeGrip(ray, pointer, (p) => projectGeoToClient(view, p), h, hz, m.step(h.axis), geoViewForward(view)) : null
      if (!grip) return
      const initial = m.values[h.axis]
      dispatchGesture({ type: "handleDown", pointerId: e.pointerId })
      dragRef.current = { key: h.key, handle: h, pointerId: e.pointerId, viewKey: resizeViewKey(view), grip, z: hz, cursor: picked.cursor, gesture: { field, initial, value: initial, revision: rev, side: h.dir[h.axis] < 0 ? -1 : 1 }, drawn: false }
      controller.down(e.clientX, e.clientY, e.pointerId, window)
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
      const pointer: [number, number] = [e.clientX, e.clientY]
      const ray = d.grip.mapping.kind === "screen" ? null : pointerGeoRay(view, ...pointer)
      const du = resizeTravel(d.grip, d.handle, d.z, ray, pointer, (p) => projectGeoToClient(view, p))
      if (du === null || controller.move(e.clientX, e.clientY) !== "dragging") return
      const { model: m } = latest.current
      const value = m.snap(d.handle.axis, d.gesture.initial, du)
      if (Object.is(value, d.gesture.value) && d.drawn) return
      d.gesture.value = value
      d.drawn = true
      const next: [number, number, number] = [m.values[0], m.values[1], m.values[2]]
      next[d.handle.axis] = value
      setLive({ key: d.key, axis: d.handle.axis, values: next, cursor: d.cursor })
    }
    window.addEventListener("pointermove", onMove, true)
    return () => window.removeEventListener("pointermove", onMove, true)
  }, [controller, currentView])

  useEffect(() => {
    const dom = get().gl.domElement
    const onHover = (e: PointerEvent) => {
      if (gestureRef.current.owner !== "none" || dragRef.current) return
      const p = pick(e.clientX, e.clientY, e.pointerType)
      const h = p ? latest.current.slots[p.index] : null
      const next = p && h ? { key: h.key, cursor: p.cursor } : null
      setHover((prev) => (prev?.key === next?.key && prev?.cursor === next?.cursor ? prev : next))
    }
    const onLeave = () => {
      if (!dragRef.current) setHover(null)
    }
    dom.addEventListener("pointermove", onHover)
    dom.addEventListener("pointerleave", onLeave)
    return () => {
      dom.removeEventListener("pointermove", onHover)
      dom.removeEventListener("pointerleave", onLeave)
    }
  }, [get, pick])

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

  const planeKey = sectionKey(section)
  useEffect(() => {
    if (!dragRef.current) setHover(null)
  }, [planeKey])

  const dragging = gesture.dragging && live !== null
  const hovered = shownResizeHover(hover, shown)
  const hot = dragging ? live.key : (hovered?.key ?? null)
  const cursor = live?.cursor ?? hovered?.cursor ?? ""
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
      applyControls(false)
      if (ownedCursorRef.current) {
        get().gl.domElement.style.cursor = ""
        ownedCursorRef.current = false
      }
    },
    [get, applyControls]
  )

  const positive = (v: number) => (Number.isFinite(v) && v > 0 ? v : 0.01)
  const envelope = (v: ResizeValues) => ({ scale: [positive(model.size(0, v[0])), positive(model.size(1, v[1])), positive(resizeTop(model, v))] as [number, number, number], body: positive(model.size(2, v[2])) })
  const base = envelope(model.values)
  const next = envelope(values)
  const hasLip = Number.isFinite(model.lip) && model.lip > 0
  const labelAt = hot ? slots[KEYS.indexOf(hot)] : null
  const shownLabel = dragging ? model.readout(live.values, live.axis) : labelAt?.label
  const labelText = shownLabel && text(shownLabel)

  return (
    <group ref={groupRef}>
      <group scale={base.scale}>
        <OverlayLine points={UNIT_BOX} segments color={COLORS.outline} lineWidth={1} transparent opacity={0.8} depthTest={false} renderOrder={9} />
      </group>
      <group position={[0, 0, base.body]} scale={[base.scale[0], base.scale[1], 1]} visible={hasLip}>
        <OverlayLine points={UNIT_RING} segments color={COLORS.outline} lineWidth={1} transparent opacity={0.5} depthTest={false} renderOrder={9} />
      </group>
      <group scale={next.scale} visible={dragging}>
        <OverlayLine points={UNIT_BOX} segments color={COLORS.live} lineWidth={2} depthTest={false} renderOrder={10} />
      </group>
      <group position={[0, 0, next.body]} scale={[next.scale[0], next.scale[1], 1]} visible={dragging && hasLip}>
        <OverlayLine points={UNIT_RING} segments color={COLORS.live} lineWidth={1} transparent opacity={0.7} depthTest={false} renderOrder={10} />
      </group>
      {KEYS.map((k, i) => {
        const h = slots[i]
        const axis: ResizeAxis = k === "z+" ? 2 : k.startsWith("y") ? 1 : 0
        const isHot = hot === k
        const axisColor = RESIZE_AXIS_COLORS[resolvedTheme][axis]
        const arrowColor = resizeHandleColor(axis, resolvedTheme, isHot)
        const at = h ? handleAnchor(h, z) : ([0, 0, z] as [number, number, number])
        return (
          <group key={k} visible={shown[i]} position={at} rotation={resizeHandleRotation(h)} scale={isHot ? 1.2 : 1}>
            <mesh geometry={SHAFT_GEOM} rotation={[0, 0, Math.PI / 2]} renderOrder={11} raycast={NO_RAYCAST} dispose={null}>
              <meshBasicMaterial color={arrowColor} depthTest={false} toneMapped={false} />
            </mesh>
            <mesh geometry={CONE_GEOM} position={[2.8, 0, 0]} rotation={[0, 0, -Math.PI / 2]} renderOrder={11} raycast={NO_RAYCAST} dispose={null}>
              <meshBasicMaterial color={arrowColor} depthTest={false} toneMapped={false} />
            </mesh>
            <mesh geometry={CONE_GEOM} position={[-2.8, 0, 0]} rotation={[0, 0, Math.PI / 2]} renderOrder={11} raycast={NO_RAYCAST} dispose={null}>
              <meshBasicMaterial color={arrowColor} depthTest={false} toneMapped={false} />
            </mesh>
            <mesh geometry={COLLAR_GEOM} renderOrder={12} raycast={NO_RAYCAST} dispose={null}>
              <meshBasicMaterial color={isHot ? axisColor : arrowColor} depthTest={false} toneMapped={false} />
            </mesh>
          </group>
        )
      })}
      {labelAt && labelText && (
        <Html position={handleAnchor(labelAt, z)} center calculatePosition={clampedReadout} zIndexRange={[35, 0]} style={{ pointerEvents: "none" }}>
          <div
            className="translate-y-[-150%] rounded bg-background/95 px-2 py-0.5 text-xs font-medium whitespace-nowrap text-foreground tabular-nums shadow-md ring-1 ring-border"
            role="status"
            data-resize-readout={dragging ? "" : undefined}
          >
            {labelText}
          </div>
        </Html>
      )}
    </group>
  )
}
