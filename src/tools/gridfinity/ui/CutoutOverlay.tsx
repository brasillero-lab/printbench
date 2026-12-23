import { Html } from "@react-three/drei"
import { useTranslations } from "next-intl"
import { message, type Message } from "@/shared/message"
import { HtmlIntl, useHtmlIntl } from "./HtmlIntl"
import { useMessageText } from "./messageText"
import { useThree, type ThreeEvent } from "@react-three/fiber"
import { Delete02Icon, SlidersHorizontalIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type Ref } from "react"
import * as THREE from "three"

import { OverlayLine } from "@/shared/ui/OverlayLine"
import { ClickGestureTracker, acceptClick, trackPointerTravel } from "@/shared/ui/clickGesture"
import { clampPopoverPosition, popoverBounds } from "./CompartmentOverlay"
import { DragController } from "@/shared/ui/dragSession"
import { keptRaycast, retains, sectionKey, useSection, type SectionPlane } from "@/shared/ui/sectionPlane"
import type { Controls } from "@/shared/ui/Viewport"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { formatMm, formatNumber } from "@/shared/format"
import { PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import {
  binEnvelope,
  cutoutFrame,
  dividerCutoutFrame,
  vaseBodyParams,
  type BinParams,
} from "@/tools/gridfinity/core/bin"
import {
  DEFAULT_WALL_CUTOUT,
  WALL_SIDES,
  cutoutShape,
  notchOutline,
  type CutoutFrame,
  type CutoutShape,
  type WallCutout,
  type WallSide,
} from "@/tools/gridfinity/core/cutouts"
import { span, walls as listWalls, type Layout, type LayoutContext, type Wall } from "@/tools/gridfinity/core/layout"

export type CutoutTarget =
  | { kind: "outer"; side: WallSide }
  | { kind: "divider"; wallId: string }

export type CutoutSelection = CutoutTarget | null

export type CutoutHandleKind = "offset" | "width-left" | "width-right" | "depth"

export interface CutoutWallPlane {
  target: CutoutTarget
  label: Message
  origin: [number, number, number]
  uAxis: [number, number, number]
  nAxis: [number, number, number]
  thickness: number
  frame: CutoutFrame
  spanHalf: number
  isPlate: boolean
  cutout: WallCutout
}

export interface CutoutHandleSpec {
  kind: CutoutHandleKind
  u: number
  z: number
  position: [number, number, number]
}

export interface CutoutDragStart {
  target: CutoutTarget
  handle: CutoutHandleKind
  plane: CutoutWallPlane
  initialCutout: WallCutout
  initialShape: CutoutShape
  startU: number
  startZ: number
  mapping: CutoutDragMapping
}

export interface CutoutDragResult {
  patch: Partial<WallCutout>
  readout: string
  /** Under `gridfinity.ui.cutoutOverlay.drag`. */
  label: "center" | "width" | "depth"
}

export type CutoutGestureOwner = "none" | "orbit" | "handle"

export interface CutoutGestureState {
  owner: CutoutGestureOwner
  pointerId: number | null
  dragging: boolean
  controlsDisabledByOverlay: boolean
}

export const INITIAL_CUTOUT_GESTURE: CutoutGestureState = {
  owner: "none",
  pointerId: null,
  dragging: false,
  controlsDisabledByOverlay: false,
}

const LIFT = 0.3
const HANDLE_LIFT = 0.75
const POPOVER_DEFAULT_H = 44
const MAX_RADIUS_MM = 15

const CUTOUT_CONE_GEOM = new THREE.ConeGeometry(1.55, 2.5, 16)
const CUTOUT_SHAFT_GEOM = new THREE.CylinderGeometry(0.6, 0.6, 3.2, 12)
const CUTOUT_DIAMOND_GEOM = new THREE.OctahedronGeometry(1.45, 0)
const CUTOUT_HIT_GEOM = new THREE.BoxGeometry(5.2, 5.2, 5.2)
const CUTOUT_HIT_MAT = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, depthTest: false })

export type CutoutWallClickAction = "enable-and-select" | "select" | "deselect"

/** Point-and-click flow: clicking an inactive wall enables & selects; another active wall selects; the same selected wall toggles off. */
export function resolveCutoutWallClick(
  currentSelection: CutoutSelection,
  plane: Pick<CutoutWallPlane, "target" | "cutout">
): CutoutWallClickAction {
  if (!plane.cutout.enabled) return "enable-and-select"
  if (sameCutoutTarget(currentSelection, plane.target)) return "deselect"
  return "select"
}

const COLORS = {
  rimIdle: "#94a3b8",
  rimActive: "#38bdf8",
  rimHover: "#fde68a",
  rimSelected: "#f59e0b",
  outline: "#f59e0b",
  outlineIdle: "#38bdf8",
  handleOffset: "#f59e0b",
  handleWidth: "#38bdf8",
  handleDepth: "#34d399",
  handleHover: "#ffffff",
}

export function cutoutTargetKey(t: CutoutTarget): string {
  return t.kind === "outer" ? `outer:${t.side}` : `divider:${t.wallId}`
}

export function sameCutoutTarget(a: CutoutTarget | null, b: CutoutTarget | null): boolean {
  if (!a || !b) return a === b
  return a.kind === "outer" ? b.kind === "outer" && a.side === b.side : b.kind === "divider" && a.wallId === b.wallId
}

export function snapValue(value: number, step: number): number {
  if (!(step > 0) || !Number.isFinite(value)) return value
  return Number((Math.round(value / step) * step).toFixed(4))
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v))
}

export function outerWallPlane(params: BinParams, side: WallSide): CutoutWallPlane {
  const effective = params.vaseMode ? vaseBodyParams(params) : params
  const env = binEnvelope(params)
  const frame = cutoutFrame(effective, side)
  const cutout = params.wallCutouts?.[side] ?? DEFAULT_WALL_CUTOUT
  const label = message("gridfinity.ui.cutoutOverlay.outer", { side })
  const thickness = Math.max(effective.wallThickness, 0.8)
  if (side === "front") {
    return {
      target: { kind: "outer", side },
      label,
      origin: [0, -env.y / 2, 0],
      uAxis: [1, 0, 0],
      nAxis: [0, -1, 0],
      thickness,
      frame,
      spanHalf: env.x / 2,
      isPlate: false,
      cutout,
    }
  }
  if (side === "back") {
    return {
      target: { kind: "outer", side },
      label,
      origin: [0, env.y / 2, 0],
      uAxis: [1, 0, 0],
      nAxis: [0, 1, 0],
      thickness,
      frame,
      spanHalf: env.x / 2,
      isPlate: false,
      cutout,
    }
  }
  if (side === "right") {
    return {
      target: { kind: "outer", side },
      label,
      origin: [env.x / 2, 0, 0],
      uAxis: [0, 1, 0],
      nAxis: [1, 0, 0],
      thickness,
      frame,
      spanHalf: env.y / 2,
      isPlate: false,
      cutout,
    }
  }
  return {
    target: { kind: "outer", side },
    label,
    origin: [-env.x / 2, 0, 0],
    uAxis: [0, 1, 0],
    nAxis: [-1, 0, 0],
    thickness,
    frame,
    spanHalf: env.y / 2,
    isPlate: false,
    cutout,
  }
}

export function dividerWallPlane(
  params: BinParams,
  wall: Wall,
  ctx: LayoutContext,
  isPlate: boolean
): CutoutWallPlane {
  const frame = dividerCutoutFrame(params, wall, isPlate)
  const cutout = params.dividerCutouts?.[wall.id] ?? DEFAULT_WALL_CUTOUT
  const mid = (wall.from + wall.to) / 2
  const relPos = wall.pos - span(ctx.rect, wall.axis)[0]
  const label = message("gridfinity.ui.cutoutOverlay.divider", { axis: wall.axis.toUpperCase(), position: formatMm(relPos) })
  const thickness = Math.max(params.dividerThickness, 0.8)
  const origin: [number, number, number] = wall.axis === "y" ? [mid, wall.pos, 0] : [wall.pos, mid, 0]
  const uAxis: [number, number, number] = wall.axis === "y" ? [1, 0, 0] : [0, 1, 0]
  const nAxis: [number, number, number] = wall.axis === "y" ? [0, -1, 0] : [1, 0, 0]
  return {
    target: { kind: "divider", wallId: wall.id },
    label,
    origin,
    uAxis,
    nAxis,
    thickness,
    frame,
    spanHalf: (wall.to - wall.from) / 2,
    isPlate,
    cutout,
  }
}

const finiteNumbers = (o: object) => Object.values(o).every((v) => typeof v !== "number" || Number.isFinite(v))

export function isFiniteCutoutShape(shape: CutoutShape): boolean {
  return finiteNumbers(shape)
}

/** Also called on invalid drafts: an unresolvable layout gives no planes, a non-finite frame drops its plane. */
export function buildCutoutWallPlanes(
  params: BinParams,
  layout: Layout,
  ctx: LayoutContext,
  removableSet: ReadonlySet<string>
): CutoutWallPlane[] {
  let out: CutoutWallPlane[]
  try {
    out = WALL_SIDES.map((side) => outerWallPlane(params, side))
    if (!params.vaseMode) {
      for (const w of listWalls(layout, ctx)) {
        out.push(dividerWallPlane(params, w, ctx, removableSet.has(w.id)))
      }
    }
  } catch {
    return []
  }
  return out.filter((pl) => finiteNumbers(pl.frame) && [...pl.origin, pl.spanHalf, pl.thickness].every(Number.isFinite))
}

export function wallLocalToGeo(
  plane: Pick<CutoutWallPlane, "origin" | "uAxis" | "nAxis">,
  u: number,
  z: number,
  lift = 0
): [number, number, number] {
  return [
    plane.origin[0] + plane.uAxis[0] * u + plane.nAxis[0] * lift,
    plane.origin[1] + plane.uAxis[1] * u + plane.nAxis[1] * lift,
    z,
  ]
}

export function geoToWallLocal(
  plane: Pick<CutoutWallPlane, "origin" | "uAxis">,
  pt: readonly [number, number, number]
): { u: number; z: number } {
  const dx = pt[0] - plane.origin[0]
  const dy = pt[1] - plane.origin[1]
  return {
    u: dx * plane.uAxis[0] + dy * plane.uAxis[1],
    z: pt[2],
  }
}

type Vec3 = [number, number, number]

export interface GeoRay {
  origin: Vec3
  dir: Vec3
}

export type CutoutDragMapping =
  | { kind: "plane"; point: Vec3; normal: Vec3 }
  | { kind: "screen"; axis: "u" | "z"; x0: number; y0: number; px: [number, number] }
  | { kind: "none" }

/** Below this |cos| between the ray and a plane's normal the intersection is ill-conditioned. */
export const GRAZING_DOT = 0.08
export const MIN_SCREEN_PX_PER_MM = 0.05

const finite3 = (v: readonly number[]) => v.every(Number.isFinite)

export function cutoutDragMapping(
  handle: CutoutHandleKind,
  plane: Pick<CutoutWallPlane, "origin" | "uAxis" | "nAxis">,
  ray: GeoRay,
  anchor: Vec3,
  pointer: [number, number],
  project: (p: Vec3) => [number, number] | null
): CutoutDragMapping {
  if (handle === "depth") return verticalDragMapping(ray, anchor, pointer, project)
  const [dx, dy] = ray.dir
  if (Math.abs(dx * plane.nAxis[0] + dy * plane.nAxis[1]) >= GRAZING_DOT) {
    return { kind: "plane", point: [...plane.origin], normal: [plane.nAxis[0], plane.nAxis[1], 0] }
  }
  return screenDragMapping("u", anchor, [anchor[0] + plane.uAxis[0], anchor[1] + plane.uAxis[1], anchor[2]], pointer, project)
}

export function verticalDragMapping(ray: GeoRay, anchor: Vec3, pointer: [number, number], project: (p: Vec3) => [number, number] | null): CutoutDragMapping {
  const [dx, dy] = ray.dir
  const h = Math.hypot(dx, dy)
  if (h >= GRAZING_DOT) return { kind: "plane", point: [...anchor], normal: [dx / h, dy / h, 0] }
  return screenDragMapping("z", anchor, [anchor[0], anchor[1], anchor[2] + 1], pointer, project)
}

function screenDragMapping(axis: "u" | "z", anchor: Vec3, step: Vec3, pointer: [number, number], project: (p: Vec3) => [number, number] | null): CutoutDragMapping {
  const a = project(anchor)
  const b = project(step)
  if (!a || !b) return { kind: "none" }
  const px: [number, number] = [b[0] - a[0], b[1] - a[1]]
  if (!finite3([...px, ...pointer]) || Math.hypot(px[0], px[1]) < MIN_SCREEN_PX_PER_MM) return { kind: "none" }
  return { kind: "screen", axis, x0: pointer[0], y0: pointer[1], px }
}

export function mapCutoutDrag(
  mapping: CutoutDragMapping,
  plane: Pick<CutoutWallPlane, "origin" | "uAxis">,
  start: { u: number; z: number },
  ray: GeoRay,
  pointer: [number, number]
): { u: number; z: number } | null {
  if (mapping.kind === "none") return null
  if (mapping.kind === "screen") {
    const [px, py] = mapping.px
    const s = ((pointer[0] - mapping.x0) * px + (pointer[1] - mapping.y0) * py) / (px * px + py * py)
    const out = mapping.axis === "u" ? { u: start.u + s, z: start.z } : { u: start.u, z: start.z + s }
    return Number.isFinite(out.u) && Number.isFinite(out.z) ? out : null
  }
  const { point, normal } = mapping
  const { origin: o, dir: d } = ray
  const denom = d[0] * normal[0] + d[1] * normal[1] + d[2] * normal[2]
  if (!(Math.abs(denom) > 1e-9)) return null
  const t = ((point[0] - o[0]) * normal[0] + (point[1] - o[1]) * normal[1] + (point[2] - o[2]) * normal[2]) / denom
  if (!Number.isFinite(t) || t < 0) return null
  const hit = geoToWallLocal(plane, [o[0] + t * d[0], o[1] + t * d[1], o[2] + t * d[2]])
  return Number.isFinite(hit.u) && Number.isFinite(hit.z) ? hit : null
}

export interface CutoutView {
  camera: THREE.Camera
  groupMatrixWorld: THREE.Matrix4
  rect: { left: number; top: number; width: number; height: number }
}

export function pointerGeoRay(view: CutoutView, clientX: number, clientY: number): GeoRay | null {
  const { rect } = view
  if (!(rect.width > 0 && rect.height > 0)) return null
  const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -(((clientY - rect.top) / rect.height) * 2 - 1))
  const raycaster = new THREE.Raycaster()
  raycaster.setFromCamera(ndc, view.camera)
  const ray = raycaster.ray.clone().applyMatrix4(view.groupMatrixWorld.clone().invert())
  ray.direction.normalize()
  const origin: Vec3 = [ray.origin.x, ray.origin.y, ray.origin.z]
  const dir: Vec3 = [ray.direction.x, ray.direction.y, ray.direction.z]
  return finite3(origin) && finite3(dir) ? { origin, dir } : null
}

export function projectGeoToClient(view: CutoutView, p: Vec3): [number, number] | null {
  const v = new THREE.Vector3(...p).applyMatrix4(view.groupMatrixWorld).project(view.camera)
  if (!finite3([v.x, v.y, v.z]) || v.z > 1 || v.z < -1) return null
  return [view.rect.left + ((v.x + 1) / 2) * view.rect.width, view.rect.top + ((1 - v.y) / 2) * view.rect.height]
}

export function cutoutOutline3D(plane: CutoutWallPlane, shape: CutoutShape, lift?: number): [number, number, number][] {
  const actualLift = lift ?? (plane.target.kind === "outer" ? LIFT : 0)
  return notchOutline(shape, plane.frame.top, PREVIEW_RESOLUTION).map(([u, z]) => wallLocalToGeo(plane, u, z, actualLift))
}

export function cutoutHandles(plane: CutoutWallPlane, shape: CutoutShape): CutoutHandleSpec[] {
  const lift = plane.target.kind === "outer" ? HANDLE_LIFT : 0
  const halfBottom = Math.max(0, shape.bottomWidth / 2)
  const notchH = Math.max(0, plane.frame.top - shape.zBottom)
  const shoulderZ = Math.min(plane.frame.top, shape.zBottom + Math.min(2.2, notchH * 0.22))
  const offsetZ = Math.min(plane.frame.top + 1.2, Math.max(shape.zBottom + 3.6, shape.zBottom + notchH * 0.55))

  const specs: Array<{ kind: CutoutHandleKind; u: number; z: number }> = [
    { kind: "offset", u: shape.centre, z: offsetZ },
    { kind: "width-left", u: shape.centre - halfBottom, z: shoulderZ },
    { kind: "width-right", u: shape.centre + halfBottom, z: shoulderZ },
    { kind: "depth", u: shape.centre, z: shape.zBottom },
  ]
  return specs
    .filter((h) => h.kind !== "depth" || cutoutUsableHeight(plane.frame) > 0)
    .map((h) => ({
      ...h,
      position: wallLocalToGeo(plane, h.u, h.z, lift),
    }))
}

const NO_HITS = () => null

export function cutoutHandleShown(handle: CutoutHandleSpec, section: SectionPlane | null): boolean {
  return retains(section, handle.position)
}

export function cutoutUsableHeight(frame: CutoutFrame): number {
  return frame.bodyTop - frame.floorTop
}

/** Snapping applies to the converted result only; no travel along the handle's axis keeps the value. */
export function computeCutoutDragPatch(
  drag: CutoutDragStart,
  currentU: number,
  currentZ: number,
  alt: boolean
): CutoutDragResult {
  const { handle, plane, initialCutout, initialShape, startU, startZ } = drag
  const frame = plane.frame
  const du = currentU - startU
  const dz = currentZ - startZ

  if (handle === "offset") {
    const maxOffset = Math.max(1, Number((frame.outer / 2).toFixed(2)))
    const snapped = du === 0 ? initialCutout.offset : clamp(snapValue(clamp(initialCutout.offset + du, -maxOffset, maxOffset), alt ? 0.1 : 0.5), -maxOffset, maxOffset)
    const offset = Object.is(snapped, -0) ? 0 : snapped
    return {
      patch: { offset },
      label: "center",
      readout: `${formatNumber(offset, 1)} mm`,
    }
  }

  if (handle === "width-left" || handle === "width-right") {
    const sign = handle === "width-right" ? 1 : -1
    const rawBottomMm = initialShape.bottomWidth + 2 * sign * du
    const maxMm = Math.max(2, frame.inner)
    if (initialCutout.widthUnit === "mm") {
      const width = du === 0 ? initialCutout.width : clamp(snapValue(clamp(rawBottomMm, 2, maxMm), alt ? 0.1 : 0.5), 2, maxMm)
      return {
        patch: { width },
        label: "width",
        readout: `${formatNumber(width, 1)} mm`,
      }
    }
    const width = du === 0 || !(frame.inner > 0) ? initialCutout.width : clamp(snapValue(clamp(rawBottomMm / frame.inner, 0.05, 1), alt ? 0.01 : 0.05), 0.05, 1)
    return {
      patch: { width },
      label: "width",
      readout: `${formatNumber(width * frame.inner, 1)} mm (${Math.round(width * 100)}%)`,
    }
  }

  const usableH = cutoutUsableHeight(frame)
  const rawDepthMm = frame.bodyTop - initialShape.zBottom - dz
  if (initialCutout.depthUnit === "mm") {
    const depth = dz === 0 ? initialCutout.depth : clamp(snapValue(clamp(rawDepthMm, 1, usableH), alt ? 0.1 : 0.5), Math.min(1, usableH), usableH)
    return {
      patch: { depth },
      label: "depth",
      readout: `${formatNumber(depth, 1)} mm`,
    }
  }
  const depth = dz === 0 || !(usableH > 0) ? initialCutout.depth : clamp(snapValue(clamp(rawDepthMm / usableH, 0.05, 1), alt ? 0.01 : 0.05), 0.05, 1)
  return {
    patch: { depth },
    label: "depth",
    readout: `${formatNumber(depth * usableH, 1)} mm (${Math.round(depth * 100)}%)`,
  }
}

export function stepCutoutGesture(
  state: CutoutGestureState,
  event:
    | { type: "orbitStart" }
    | { type: "orbitEnd" }
    | { type: "handleDown"; pointerId: number }
    | { type: "dragStart"; pointerId: number }
    | { type: "sessionEnd"; pointerId?: number }
): CutoutGestureState {
  switch (event.type) {
    case "orbitStart":
      if (state.owner === "handle") return state
      return { ...state, owner: "orbit", pointerId: null }
    case "orbitEnd":
      return state.owner === "orbit" ? { ...state, owner: "none" } : state
    case "handleDown":
      if (state.owner === "orbit") return state
      if (state.owner === "handle" && state.pointerId !== null && state.pointerId !== event.pointerId) {
        return state
      }
      return {
        owner: "handle",
        pointerId: event.pointerId,
        dragging: state.dragging,
        controlsDisabledByOverlay: true,
      }
    case "dragStart":
      if (state.owner !== "handle") return state
      if (state.pointerId !== null && state.pointerId !== event.pointerId) return state
      return { ...state, dragging: true, controlsDisabledByOverlay: true }
    case "sessionEnd":
      if (event.pointerId !== undefined && state.pointerId !== null && event.pointerId !== state.pointerId) {
        return state
      }
      return {
        owner: state.owner === "orbit" ? "orbit" : "none",
        pointerId: null,
        dragging: false,
        controlsDisabledByOverlay: false,
      }
  }
}

/** drei binds the controls to R3F's element, so `start` follows every primary press, a stationary click included. */
export function bindRimClickTracking(
  win: EventTarget,
  controls: Pick<Controls, "addEventListener" | "removeEventListener"> | null,
  tracker: ClickGestureTracker,
  dispatch: (e: { type: "orbitStart" } | { type: "orbitEnd" }) => void
): () => void {
  const detachTravel = trackPointerTravel(win, tracker)
  if (!controls?.addEventListener || !controls.removeEventListener) return detachTravel
  const onStart = () => dispatch({ type: "orbitStart" })
  const onEnd = () => dispatch({ type: "orbitEnd" })
  controls.addEventListener("start", onStart)
  controls.addEventListener("end", onEnd)
  return () => {
    detachTravel()
    controls.removeEventListener?.("start", onStart)
    controls.removeEventListener?.("end", onEnd)
  }
}

export function acceptRimClick(
  tracker: ClickGestureTracker,
  gesture: CutoutGestureState,
  e: { delta: number; nativeEvent: { button: number; clientX: number; clientY: number } }
): boolean {
  if (gesture.owner === "handle") return false
  return acceptClick(tracker, e)
}

export function bindOutsideCanvasDeselect(opts: {
  win: EventTarget
  targetEl: EventTarget
  canvas: EventTarget
  tracker: ClickGestureTracker
  wasTargetHit: () => boolean
  resetTargetHit: () => void
  canDeselect: () => boolean
  onDeselect: () => void
}): () => void {
  const detachTravel = trackPointerTravel(opts.win, opts.tracker)
  // Window capture phase guarantees resetTargetHit runs before R3F's pointerdown listener even if targetEl === canvas.
  const onDown = (e: Event) => {
    const pe = e as PointerEvent
    if (pe.button !== 0 || pe.target !== opts.canvas) return
    opts.resetTargetHit()
    opts.tracker.down(pe.pointerId, pe.clientX, pe.clientY)
  }
  // Bubble phase on R3F's connected element (registered after R3F) so wall/handle clicks mark targetHit before this runs.
  const onClick = (e: Event) => {
    const me = e as MouseEvent
    const hitTarget = opts.wasTargetHit()
    opts.resetTargetHit()
    if (hitTarget || me.button !== 0 || me.target !== opts.canvas || !opts.canDeselect()) {
      opts.tracker.cancel()
      return
    }
    if (opts.tracker.consumeClick(me.clientX, me.clientY)) {
      opts.onDeselect()
    }
  }
  opts.win.addEventListener("pointerdown", onDown, true)
  opts.targetEl.addEventListener("click", onClick)
  return () => {
    detachTravel()
    opts.win.removeEventListener("pointerdown", onDown, true)
    opts.targetEl.removeEventListener("click", onClick)
  }
}

/** Unmounting mid-drag reverts the drag instead of saving a half-made edit. */
export function createCutoutDragController(): DragController {
  return new DragController(undefined, undefined, { unmount: "revert" })
}

export interface CutoutPopoverViewProps {
  label: string
  cutout: WallCutout
  shape: CutoutShape | null
  frame: CutoutFrame
  containerRef?: Ref<HTMLDivElement>
  style?: CSSProperties
  onChangeRadius: (radius: number) => void
  onDisable: () => void
  onOpenPanel: () => void
  onClose: () => void
}

export function CutoutPopoverView({
  label,
  cutout,
  shape,
  frame,
  containerRef,
  style,
  onChangeRadius,
  onDisable,
  onOpenPanel,
  onClose,
}: CutoutPopoverViewProps) {
  const t = useTranslations("gridfinity.ui.cutoutOverlay")
  const depthMm = shape ? Math.max(0, frame.bodyTop - shape.zBottom) : null
  const currentRadius = Number.isFinite(cutout.radius) ? Number(cutout.radius.toFixed(2)) : 0
  const formattedRadius = formatNumber(currentRadius)

  const commitRadius = (input: HTMLInputElement) => {
    const parsed = Number(input.value.replace(",", "."))
    if (Number.isFinite(parsed)) {
      const clamped = clamp(snapValue(parsed, 0.5), 0, MAX_RADIUS_MM)
      onChangeRadius(clamped)
      input.value = formatNumber(clamped)
    } else {
      input.value = formattedRadius
    }
  }

  const stepRadius = (delta: number) => {
    const next = clamp(snapValue(currentRadius + delta, 0.5), 0, MAX_RADIUS_MM)
    onChangeRadius(next)
  }

  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation()
  const compactDims =
    shape && depthMm !== null
      ? `${formatNumber(shape.bottomWidth, 1)} × ${formatNumber(depthMm, 1)} mm`
      : null

  return (
    <div
      ref={containerRef}
      style={style}
      className="inline-flex max-w-full items-center gap-1.5 rounded-lg border bg-popover/95 px-2 py-1 text-xs whitespace-nowrap text-popover-foreground shadow-md backdrop-blur-xs"
      role="dialog"
      aria-label={t("label", { label })}
      onPointerDown={stop}
      onClick={stop}
      onWheel={stop}
    >
      <span className="max-w-32 truncate font-semibold text-foreground" title={label}>
        {label}
      </span>
      {compactDims && (
        <span
          className="text-muted-foreground tabular-nums"
          title={t("dims", { width: formatNumber(shape!.bottomWidth, 1), depth: formatNumber(depthMm!, 1), offset: formatNumber(cutout.offset, 1) })}
        >
          {compactDims}
        </span>
      )}

      <span className="h-4 border-l" aria-hidden="true" />

      <div className="flex items-center gap-0.5" role="group" aria-label={t("radiusGroup")}>
        <span className="mr-0.5 text-muted-foreground">{t("radius")}</span>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          className="h-6 w-5 px-0"
          aria-label={t("radiusDown")}
          disabled={currentRadius <= 0}
          onClick={() => stepRadius(-0.5)}
        >
          −
        </Button>
        <Input
          key={formattedRadius}
          aria-label={t("radiusInput")}
          className="h-6 w-12 px-1 text-right text-xs tabular-nums"
          inputMode="decimal"
          defaultValue={formattedRadius}
          onBlur={(e) => commitRadius(e.currentTarget)}
          onKeyDown={(e) => {
            if (e.key === "Enter") commitRadius(e.currentTarget)
            if (e.key === "Escape") {
              e.currentTarget.value = formattedRadius
              onClose()
            }
            e.stopPropagation()
          }}
        />
        <Button
          type="button"
          size="xs"
          variant="ghost"
          className="h-6 w-5 px-0"
          aria-label={t("radiusUp")}
          disabled={currentRadius >= MAX_RADIUS_MM}
          onClick={() => stepRadius(0.5)}
        >
          +
        </Button>
        <span className="text-muted-foreground">mm</span>
      </div>

      <span className="h-4 border-l" aria-hidden="true" />

      <Button
        type="button"
        size="xs"
        variant="ghost"
        className="h-6 gap-1 px-1.5"
        aria-label={t("openPanel")}
        title={t("openPanelTitle")}
        onClick={onOpenPanel}
      >
        <HugeiconsIcon icon={SlidersHorizontalIcon} className="size-3.5" />
        <span>{t("panel")}</span>
      </Button>
      <Button
        type="button"
        size="xs"
        variant="ghost"
        className="h-6 w-6 px-0 text-destructive hover:bg-destructive/10 hover:text-destructive"
        aria-label={t("disable")}
        title={t("disableTitle")}
        onClick={onDisable}
      >
        <HugeiconsIcon icon={Delete02Icon} className="size-3.5" />
      </Button>
      <button
        type="button"
        className="inline-flex h-6 w-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground"
        onClick={onClose}
        aria-label={t("close")}
        title={t("closeTitle")}
      >
        ×
      </button>
    </div>
  )
}

interface Props {
  params: BinParams
  layout: Layout
  ctx: LayoutContext
  removableSet: ReadonlySet<string>
  selection: CutoutSelection
  topInset?: number
  onSelect: (target: CutoutSelection) => void
  onEnableCutout: (target: CutoutTarget) => void
  onChangeCutout: (target: CutoutTarget, patch: Partial<WallCutout>) => void
  onDisableCutout: (target: CutoutTarget) => void
  onOpenInPanel: (target: CutoutTarget) => void
  onDragStart: () => void
  onDragEnd: (mode: "commit" | "revert") => void
}

interface ActiveDragView {
  handle: CutoutHandleKind
  label: CutoutDragResult["label"]
  readout: string
  position: [number, number, number]
}

export function CutoutOverlay({
  params,
  layout,
  ctx,
  removableSet,
  selection,
  topInset = 0,
  onSelect,
  onEnableCutout,
  onChangeCutout,
  onDisableCutout,
  onOpenInPanel,
  onDragStart,
  onDragEnd,
}: Props) {
  const t = useTranslations("gridfinity.ui.cutoutOverlay")
  const text = useMessageText()
  const intl = useHtmlIntl()
  const get = useThree((s) => s.get)
  const size = useThree((s) => s.size)
  const hasControls = useThree((s) => s.controls !== null)

  const groupRef = useRef<THREE.Group>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const tmpProj = useMemo(() => new THREE.Vector3(), [])

  const planes = useMemo(
    () => buildCutoutWallPlanes(params, layout, ctx, removableSet),
    [params, layout, ctx, removableSet]
  )

  const [hoverTargetKey, setHoverTargetKey] = useState<string | null>(null)
  const [hoverHandle, setHoverHandle] = useState<CutoutHandleKind | null>(null)
  const section = useSection()
  const planeKey = sectionKey(section)
  const [hoverPlane, setHoverPlane] = useState(planeKey)
  if (hoverPlane !== planeKey) {
    setHoverPlane(planeKey)
    setHoverTargetKey(null)
    setHoverHandle(null)
  }
  const [activeDrag, setActiveDrag] = useState<ActiveDragView | null>(null)
  const [gesture, setGesture] = useState<CutoutGestureState>(INITIAL_CUTOUT_GESTURE)

  const gestureRef = useRef<CutoutGestureState>(INITIAL_CUTOUT_GESTURE)
  const clickTrackerRef = useRef(new ClickGestureTracker())
  const outsideTrackerRef = useRef(new ClickGestureTracker())
  const hitTargetOnClickRef = useRef(false)
  const selectionRef = useRef(selection)
  const dragStartRef = useRef<CutoutDragStart | null>(null)
  const dragPointerIdRef = useRef<number | null>(null)
  const ownedControlsRef = useRef(false)
  const ownedCursorRef = useRef(false)
  const captureRef = useRef<{ canvas: HTMLCanvasElement; pointerId: number } | null>(null)

  const latest = useRef({
    onSelect,
    onEnableCutout,
    onChangeCutout,
    onDisableCutout,
    onOpenInPanel,
    onDragStart,
    onDragEnd,
  })
  useEffect(() => {
    selectionRef.current = selection
    latest.current = {
      onSelect,
      onEnableCutout,
      onChangeCutout,
      onDisableCutout,
      onOpenInPanel,
      onDragStart,
      onDragEnd,
    }
  })

  const releaseCapture = useCallback(() => {
    const cap = captureRef.current
    captureRef.current = null
    if (!cap) return
    try {
      if (cap.canvas.hasPointerCapture?.(cap.pointerId)) {
        cap.canvas.releasePointerCapture(cap.pointerId)
      }
    } catch {
      // The pointer may already have lost capture.
    }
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
    (event: Parameters<typeof stepCutoutGesture>[1]) => {
      const next = stepCutoutGesture(gestureRef.current, event)
      gestureRef.current = next
      if (next.owner !== "handle") releaseCapture()
      applyControls(next.controlsDisabledByOverlay)
      setGesture(next)
      return next
    },
    [applyControls, releaseCapture]
  )

  const currentView = useCallback((): CutoutView => {
    const state = get()
    const group = groupRef.current
    group?.updateWorldMatrix(true, false)
    return { camera: state.camera, groupMatrixWorld: group?.matrixWorld ?? new THREE.Matrix4(), rect: state.gl.domElement.getBoundingClientRect() }
  }, [get])

  const [controller] = useState(createCutoutDragController)

  useEffect(() => {
    controller.setHandlers(
      (fx) => {
        if (fx === "begin") {
          const pointerId = dragPointerIdRef.current ?? gestureRef.current.pointerId ?? -1
          dispatchGesture({ type: "dragStart", pointerId })
          latest.current.onDragStart()
        }
        if (fx === "commit") latest.current.onDragEnd("commit")
        if (fx === "revert") latest.current.onDragEnd("revert")
      },
      () => {
        dragStartRef.current = null
        dragPointerIdRef.current = null
        setActiveDrag(null)
        releaseCapture()
        dispatchGesture({ type: "sessionEnd" })
      }
    )
    return () => {
      releaseCapture()
      controller.dispose()
      if (ownedControlsRef.current) {
        const controls = get().controls as Controls | null
        if (controls) controls.enabled = true
        ownedControlsRef.current = false
      }
    }
  }, [controller, dispatchGesture, releaseCapture, get])

  useEffect(
    () => bindRimClickTracking(window, get().controls as Controls | null, clickTrackerRef.current, dispatchGesture),
    [get, hasControls, dispatchGesture]
  )

  // Click on empty canvas (without orbiting) deselects the active cutout.
  useEffect(() => {
    const state = get()
    const canvas = state.gl.domElement
    const targetEl = (state.events.connected as HTMLElement | null) ?? canvas
    return bindOutsideCanvasDeselect({
      win: window,
      targetEl,
      canvas,
      tracker: outsideTrackerRef.current,
      wasTargetHit: () => hitTargetOnClickRef.current,
      resetTargetHit: () => {
        hitTargetOnClickRef.current = false
      },
      canDeselect: () => Boolean(selectionRef.current) && gestureRef.current.owner !== "handle",
      onDeselect: () => latest.current.onSelect(null),
    })
  }, [get])

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const ds = dragStartRef.current
      if (!ds || dragPointerIdRef.current !== e.pointerId) return
      const phase = controller.move(e.clientX, e.clientY)
      if (phase !== "dragging") return
      const ray = pointerGeoRay(currentView(), e.clientX, e.clientY)
      const hit = ray && mapCutoutDrag(ds.mapping, ds.plane, { u: ds.startU, z: ds.startZ }, ray, [e.clientX, e.clientY])
      if (!hit) return
      const res = computeCutoutDragPatch(ds, hit.u, hit.z, e.altKey)
      latest.current.onChangeCutout(ds.target, res.patch)
      const lift = ds.plane.target.kind === "outer" ? HANDLE_LIFT : 0
      setActiveDrag({
        handle: ds.handle,
        label: res.label,
        readout: res.readout,
        position: wallLocalToGeo(ds.plane, ds.handle === "depth" ? ds.startU : hit.u, clamp(hit.z, ds.plane.frame.floorTop, ds.plane.frame.top + 3), lift),
      })
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && controller.phase !== "idle") {
        e.stopImmediatePropagation()
        e.stopPropagation()
        controller.escape()
      }
    }
    const onBlur = () => {
      clickTrackerRef.current.cancel()
      if (controller.phase !== "idle") controller.escape()
    }
    window.addEventListener("pointermove", onPointerMove, true)
    window.addEventListener("keydown", onKeyDown, true)
    window.addEventListener("blur", onBlur)
    return () => {
      window.removeEventListener("pointermove", onPointerMove, true)
      window.removeEventListener("keydown", onKeyDown, true)
      window.removeEventListener("blur", onBlur)
    }
  }, [controller, currentView])

  useEffect(() => {
    const canvas = get().gl.domElement
    let cursor = ""
    if (activeDrag) {
      cursor = activeDrag.handle === "depth" ? "ns-resize" : "ew-resize"
    } else if (hoverHandle) {
      cursor = hoverHandle === "depth" ? "ns-resize" : "ew-resize"
    } else if (hoverTargetKey) {
      cursor = "pointer"
    }
    if (cursor) {
      canvas.style.cursor = cursor
      ownedCursorRef.current = true
    } else if (ownedCursorRef.current) {
      canvas.style.cursor = ""
      ownedCursorRef.current = false
    }
  }, [activeDrag, hoverHandle, hoverTargetKey, get])

  useEffect(
    () => () => {
      if (ownedCursorRef.current) {
        get().gl.domElement.style.cursor = ""
        ownedCursorRef.current = false
      }
    },
    [get]
  )

  const selectedPlane = useMemo(
    () => (selection ? planes.find((pl) => sameCutoutTarget(pl.target, selection)) ?? null : null),
    [planes, selection]
  )

  const selectedShape = useMemo(() => {
    if (!selectedPlane || !selectedPlane.cutout.enabled) return null
    const shape = cutoutShape(selectedPlane.cutout, selectedPlane.frame, params.wallCutoutAngle)
    return isFiniteCutoutShape(shape) ? shape : null
  }, [selectedPlane, params.wallCutoutAngle])

  const selectedHandles = useMemo(() => {
    if (!selectedPlane || !selectedShape) return []
    return cutoutHandles(selectedPlane, selectedShape)
  }, [selectedPlane, selectedShape])
  const sectionRaycast = useMemo(() => keptRaycast(section), [section])

  const calculatePopoverPos = useCallback(
    (el: THREE.Object3D, camera: THREE.Camera, viewport: { width: number; height: number }) => {
      tmpProj.setFromMatrixPosition(el.matrixWorld).project(camera)
      const anchorX = (tmpProj.x * 0.5 + 0.5) * viewport.width
      const anchorY = (-tmpProj.y * 0.5 + 0.5) * viewport.height
      const bounds = popoverBounds(viewport.width, viewport.height, topInset)
      const panelW = popoverRef.current?.offsetWidth || bounds.maxWidth
      const panelH = popoverRef.current?.offsetHeight || Math.min(POPOVER_DEFAULT_H, bounds.maxHeight)
      return clampPopoverPosition(anchorX, anchorY, viewport.width, viewport.height, panelW, panelH, topInset)
    },
    [tmpProj, topInset]
  )

  const popoverStyle = useMemo<CSSProperties>(() => {
    const bounds = popoverBounds(size.width, size.height, topInset)
    return {
      maxWidth: Math.max(bounds.maxWidth, size.width - 16),
      maxHeight: bounds.maxHeight,
    }
  }, [size.width, size.height, topInset])

  const selectedKey = selectedPlane ? cutoutTargetKey(selectedPlane.target) : null
  useEffect(() => {
    if (!selectedKey) return
    get().invalidate()
    if (typeof requestAnimationFrame !== "function") return
    const raf = requestAnimationFrame(() => get().invalidate())
    return () => cancelAnimationFrame(raf)
  }, [selectedKey, topInset, size.width, size.height, get])

  const handleWallPointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.nativeEvent.button !== 0 || gestureRef.current.owner === "handle") return
    clickTrackerRef.current.down(e.pointerId, e.nativeEvent.clientX, e.nativeEvent.clientY)
  }

  const handleWallClick = (plane: CutoutWallPlane, e: ThreeEvent<MouseEvent>) => {
    if (!acceptRimClick(clickTrackerRef.current, gestureRef.current, e)) return
    hitTargetOnClickRef.current = true
    e.stopPropagation()
    const action = resolveCutoutWallClick(selectionRef.current, plane)
    if (action === "enable-and-select") {
      latest.current.onEnableCutout(plane.target)
      latest.current.onSelect(plane.target)
    } else if (action === "select") {
      latest.current.onSelect(plane.target)
    } else {
      latest.current.onSelect(null)
    }
  }

  const handleGizmoPointerDown = (
    plane: CutoutWallPlane,
    shape: CutoutShape,
    handle: CutoutHandleSpec,
    e: ThreeEvent<PointerEvent>
  ) => {
    if (e.nativeEvent.button !== 0) return
    if (gestureRef.current.owner === "orbit") return
    if (gestureRef.current.owner === "handle" && gestureRef.current.pointerId !== e.pointerId) return
    hitTargetOnClickRef.current = true
    e.stopPropagation()
    clickTrackerRef.current.cancel()

    // Fix the mapping at the press: switching mid-drag jumps at the grazing threshold.
    const view = currentView()
    const pointer: [number, number] = [e.nativeEvent.clientX, e.nativeEvent.clientY]
    const ray = pointerGeoRay(view, ...pointer)
    const mapping: CutoutDragMapping = ray ? cutoutDragMapping(handle.kind, plane, ray, handle.position, pointer, (p) => projectGeoToClient(view, p)) : { kind: "none" }
    const handleStart = { u: handle.u, z: handle.z }
    const startHit = mapping.kind === "plane" && ray ? mapCutoutDrag(mapping, plane, handleStart, ray, pointer) : null
    const startU = startHit?.u ?? handle.u
    const startZ = startHit?.z ?? handle.z

    const next = dispatchGesture({ type: "handleDown", pointerId: e.pointerId })
    if (next.owner !== "handle") return

    const canvas = get().gl.domElement
    try {
      canvas.setPointerCapture(e.pointerId)
      captureRef.current = { canvas, pointerId: e.pointerId }
    } catch {
      // Window capture listeners still end the drag if capture fails.
    }

    dragPointerIdRef.current = e.pointerId
    dragStartRef.current = {
      target: plane.target,
      handle: handle.kind,
      plane,
      initialCutout: { ...plane.cutout },
      initialShape: { ...shape },
      startU,
      startZ,
      mapping: mapping.kind === "plane" && !startHit ? { kind: "none" } : mapping,
    }
    controller.down(e.nativeEvent.clientX, e.nativeEvent.clientY, e.pointerId, window)
  }

  return (
    <group ref={groupRef}>
      {planes.map((plane) => {
        const key = cutoutTargetKey(plane.target)
        const isSelected = selectedPlane ? sameCutoutTarget(selectedPlane.target, plane.target) : false
        const isHovered = hoverTargetKey === key && !gesture.dragging
        const enabled = plane.cutout.enabled
        const rimColor = isSelected
          ? COLORS.rimSelected
          : isHovered
            ? COLORS.rimHover
            : enabled
              ? COLORS.rimActive
              : COLORS.rimIdle

        const stripCenter = wallLocalToGeo(
          plane,
          0,
          plane.frame.top + LIFT,
          plane.target.kind === "outer" ? -plane.thickness / 2 : 0
        )
        const stripSizeX = plane.uAxis[0] !== 0 ? plane.spanHalf * 2 : Math.max(plane.thickness + 2.4, 3.6)
        const stripSizeY = plane.uAxis[1] !== 0 ? plane.spanHalf * 2 : Math.max(plane.thickness + 2.4, 3.6)
        const rimStart = wallLocalToGeo(plane, -plane.spanHalf, plane.frame.top + LIFT, plane.target.kind === "outer" ? LIFT : 0)
        const rimEnd = wallLocalToGeo(plane, plane.spanHalf, plane.frame.top + LIFT, plane.target.kind === "outer" ? LIFT : 0)
        const shape = enabled ? cutoutShape(plane.cutout, plane.frame, params.wallCutoutAngle) : null
        const notchPts = shape && isFiniteCutoutShape(shape) ? cutoutOutline3D(plane, shape) : null

        return (
          <group key={key}>
            <mesh
              position={[stripCenter[0], stripCenter[1], stripCenter[2] - 1.4]}
              raycast={sectionRaycast}
              onPointerOver={(e) => {
                if (gestureRef.current.owner !== "none") return
                e.stopPropagation()
                setHoverTargetKey(key)
              }}
              // R3F fires pointer-over once per entry; a plane step drops the hover under a still pointer, so the next move restores it.
              onPointerMove={(e) => {
                if (gestureRef.current.owner !== "none") return
                e.stopPropagation()
                setHoverTargetKey((prev) => (prev === key ? prev : key))
              }}
              onPointerOut={(e) => {
                e.stopPropagation()
                setHoverTargetKey((prev) => (prev === key ? null : prev))
              }}
              onPointerDown={handleWallPointerDown}
              onClick={(e) => handleWallClick(plane, e)}
            >
              <boxGeometry args={[stripSizeX, stripSizeY, 3.4]} />
              <meshBasicMaterial
                color={rimColor}
                transparent
                opacity={isSelected ? 0.14 : isHovered ? 0.22 : 0}
                depthWrite={false}
                depthTest={false}
              />
            </mesh>

            <OverlayLine
              points={[rimStart, rimEnd]}
              color={rimColor}
              lineWidth={isSelected ? 3 : isHovered ? 2.5 : enabled ? 2 : 1.25}
              dashed={!enabled && !isHovered}
              dashSize={2.5}
              gapSize={2}
              transparent
              opacity={isSelected || isHovered || enabled ? 0.95 : 0.45}
              depthTest={false}
              renderOrder={10}
            />

            {notchPts && notchPts.length >= 2 && (
              <OverlayLine
                points={notchPts}
                color={isSelected ? COLORS.outline : COLORS.outlineIdle}
                lineWidth={isSelected ? 3.5 : 2}
                depthTest={false}
                renderOrder={11}
              />
            )}
          </group>
        )
      })}

      {selectedPlane &&
        selectedShape &&
        selectedHandles.map((h) => {
          const shown = cutoutHandleShown(h, section)
          const isActive = activeDrag?.handle === h.kind
          const isHovered = hoverHandle === h.kind && !activeDrag
          const baseColor =
            h.kind === "offset"
              ? COLORS.handleOffset
              : h.kind === "depth"
                ? COLORS.handleDepth
                : COLORS.handleWidth
          const color = isActive || isHovered ? COLORS.handleHover : baseColor
          const scale = isActive ? 1.25 : isHovered ? 1.15 : 1
          const uAngle = Math.atan2(selectedPlane.uAxis[1], selectedPlane.uAxis[0])

          return (
            <group
              key={h.kind}
              position={h.position}
              rotation={[0, 0, uAngle]}
              scale={scale}
              visible={shown}
            >
              {/* Generous invisible hit box keeps directional arrow tips easy to grab. */}
              <mesh
                geometry={CUTOUT_HIT_GEOM}
                material={CUTOUT_HIT_MAT}
                renderOrder={13}
                raycast={shown ? sectionRaycast : NO_HITS}
                dispose={null}
                onPointerOver={(e) => {
                  if (gestureRef.current.owner === "orbit") return
                  e.stopPropagation()
                  setHoverHandle(h.kind)
                }}
                onPointerMove={(e) => {
                  if (gestureRef.current.owner !== "none") return
                  e.stopPropagation()
                  setHoverHandle((prev) => (prev === h.kind ? prev : h.kind))
                }}
                onPointerOut={(e) => {
                  e.stopPropagation()
                  setHoverHandle((prev) => (prev === h.kind ? null : prev))
                }}
                onPointerDown={(e) => handleGizmoPointerDown(selectedPlane, selectedShape, h, e)}
              />

              {h.kind === "depth" ? (
                <>
                  <mesh geometry={CUTOUT_SHAFT_GEOM} rotation={[Math.PI / 2, 0, 0]} renderOrder={14} raycast={NO_HITS} dispose={null}>
                    <meshBasicMaterial color={color} depthTest={false} toneMapped={false} />
                  </mesh>
                  <mesh geometry={CUTOUT_CONE_GEOM} position={[0, 0, 2.0]} rotation={[Math.PI / 2, 0, 0]} renderOrder={14} raycast={NO_HITS} dispose={null}>
                    <meshBasicMaterial color={color} depthTest={false} toneMapped={false} />
                  </mesh>
                  <mesh geometry={CUTOUT_CONE_GEOM} position={[0, 0, -2.0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={14} raycast={NO_HITS} dispose={null}>
                    <meshBasicMaterial color={color} depthTest={false} toneMapped={false} />
                  </mesh>
                </>
              ) : h.kind === "offset" ? (
                <>
                  <mesh geometry={CUTOUT_DIAMOND_GEOM} renderOrder={15} raycast={NO_HITS} dispose={null}>
                    <meshBasicMaterial color={isActive || isHovered ? baseColor : color} depthTest={false} toneMapped={false} />
                  </mesh>
                  <mesh geometry={CUTOUT_CONE_GEOM} position={[2.2, 0, 0]} rotation={[0, 0, -Math.PI / 2]} scale={0.78} renderOrder={14} raycast={NO_HITS} dispose={null}>
                    <meshBasicMaterial color={color} depthTest={false} toneMapped={false} />
                  </mesh>
                  <mesh geometry={CUTOUT_CONE_GEOM} position={[-2.2, 0, 0]} rotation={[0, 0, Math.PI / 2]} scale={0.78} renderOrder={14} raycast={NO_HITS} dispose={null}>
                    <meshBasicMaterial color={color} depthTest={false} toneMapped={false} />
                  </mesh>
                </>
              ) : (
                <>
                  <mesh geometry={CUTOUT_SHAFT_GEOM} rotation={[0, 0, Math.PI / 2]} scale={[1, 0.75, 1]} renderOrder={14} raycast={NO_HITS} dispose={null}>
                    <meshBasicMaterial color={color} depthTest={false} toneMapped={false} />
                  </mesh>
                  <mesh
                    geometry={CUTOUT_CONE_GEOM}
                    position={[h.kind === "width-right" ? 1.8 : -1.8, 0, 0]}
                    rotation={[0, 0, h.kind === "width-right" ? -Math.PI / 2 : Math.PI / 2]}
                    renderOrder={14}
                    raycast={NO_HITS}
                    dispose={null}
                  >
                    <meshBasicMaterial color={color} depthTest={false} toneMapped={false} />
                  </mesh>
                </>
              )}
            </group>
          )
        })}

      {activeDrag && (
        <Html position={activeDrag.position} center zIndexRange={[35, 0]} style={{ pointerEvents: "none" }}>
          <div className="rounded bg-background/95 px-2 py-0.5 text-xs font-medium whitespace-nowrap text-foreground tabular-nums shadow-md ring-1 ring-border">
            {t("readout", { label: t(`drag.${activeDrag.label}`), value: activeDrag.readout })}
          </div>
        </Html>
      )}

      {selectedPlane && selectedPlane.cutout.enabled && !activeDrag && (
        <Html
          position={wallLocalToGeo(
            selectedPlane,
            selectedShape?.centre ?? (Number.isFinite(selectedPlane.cutout.offset) ? selectedPlane.cutout.offset : 0),
            selectedPlane.frame.top + 1.5,
            selectedPlane.target.kind === "outer" ? HANDLE_LIFT : 0
          )}
          zIndexRange={[30, 0]}
          calculatePosition={calculatePopoverPos}
        >
          <HtmlIntl intl={intl}>
            <CutoutPopoverView
              label={text(selectedPlane.label)}
              cutout={selectedPlane.cutout}
              shape={selectedShape}
              frame={selectedPlane.frame}
              containerRef={popoverRef}
              style={popoverStyle}
              onChangeRadius={(radius) => onChangeCutout(selectedPlane.target, { radius })}
              onDisable={() => onDisableCutout(selectedPlane.target)}
              onOpenPanel={() => onOpenInPanel(selectedPlane.target)}
              onClose={() => onSelect(null)}
            />
          </HtmlIntl>
        </Html>
      )}
    </group>
  )
}
