import { message, type Message } from "@/shared/message"
import { GRAZING_DOT, mapCutoutDrag, verticalDragMapping, type CutoutDragMapping, type GeoRay } from "./CutoutOverlay"
import { pocketDragMapping } from "./PocketEditor"
import { formatPruneNotice, pruneCutsWithReport, type PruneNoticeState, type PruneReport } from "./platePrune"
import { formatNumber } from "@/shared/format"
import { baseplateEnvelope, baseplateHeight, gridOrigin, gridSize, type BaseplateParams } from "@/tools/gridfinity/core/baseplate"
import { bodyHeight, lipHeight, snapCellsToFeet, withHeightUnits, type BinParams } from "@/tools/gridfinity/core/bin"
import { HEIGHT_UNIT, PITCH, binNominalHeight, binOuterSize } from "@/tools/gridfinity/core/spec"

type Vec3 = [number, number, number]

/** 0 = X (width), 1 = Y (depth), 2 = Z (height, from the foot bottom up). */
export type ResizeAxis = 0 | 1 | 2
export type PlanAxis = 0 | 1
export type SizeField = "cellsX" | "cellsY" | "heightUnits"
export type ResizeValues = readonly [number, number, number]

export interface ResizeModel {
  /** Z is the body height, lip excluded. */
  values: ResizeValues
  /** Also the history merge key; null for an axis with no handle. */
  fields: readonly [SizeField | null, SizeField | null, SizeField | null]
  /** mm: X and Y the full outer size, Z the body height above the foot bottom (z = 0). */
  size: (axis: ResizeAxis, value: number) => number
  /** On X and Y the part stays centred (size grows by 2·du); on Z the foot stays at z = 0. */
  snap: (axis: ResizeAxis, initial: number, du: number) => number
  /** mm */
  step: (axis: ResizeAxis) => number
  readout: (values: ResizeValues, axis: ResizeAxis) => Message
  /** mm above the body top: the lip as built, 0 without one. */
  lip: number
  /** mm along the face (Y for ±X, X for ±Y); only the anchor moves, travel and snap stay along the axis. */
  along?: (key: PlanHandleKey) => number
}

export type PlanHandleKey = "x+" | "x-" | "y+" | "y-"

/** `side`: +1 the + face, −1 the − face. */
export interface ResizeEdit {
  field: SizeField
  value: number
  side?: 1 | -1
}

export function resizeTop(model: Pick<ResizeModel, "values" | "size" | "lip">, values: ResizeValues = model.values): number {
  return model.size(2, values[2]) + model.lip
}

export type ResizeHandleKey = PlanHandleKey | "z+"

export interface ResizeHandleSpec {
  key: ResizeHandleKey
  axis: ResizeAxis
  dir: Vec3
  /** Half the outer size from the centre (X, Y), the body height from the foot bottom (Z). */
  reach: number
  position: [number, number]
  /** Null for the plan handles, which sit on the overlay's plane. */
  z: number | null
  label: Message
}

export const RESIZE_LABELS: Record<ResizeAxis, Message> = {
  0: message("gridfinity.ui.resize.handle.0"),
  1: message("gridfinity.ui.resize.handle.1"),
  2: message("gridfinity.ui.resize.handle.2"),
}

const SIDES: readonly { key: PlanHandleKey; axis: PlanAxis; dir: Vec3 }[] = [
  { key: "x+", axis: 0, dir: [1, 0, 0] },
  { key: "x-", axis: 0, dir: [-1, 0, 0] },
  { key: "y+", axis: 1, dir: [0, 1, 0] },
  { key: "y-", axis: 1, dir: [0, -1, 0] },
]

export type ResizeCorner = readonly [1 | -1, 1 | -1]
/** The corner the 3/4 view ("Enquadrar em 3D") looks at. */
export const DEFAULT_RESIZE_CORNER: ResizeCorner = [1, -1]

export function resizeHandles(model: ResizeModel, values: ResizeValues = model.values, corner: ResizeCorner = DEFAULT_RESIZE_CORNER): ResizeHandleSpec[] {
  const out: ResizeHandleSpec[] = []
  for (const s of SIDES) {
    if (!model.fields[s.axis]) continue
    const reach = model.size(s.axis, values[s.axis]) / 2
    if (!(Number.isFinite(reach) && reach > 0)) continue
    const a = model.along?.(s.key) ?? 0
    const across = Number.isFinite(a) ? a : 0
    const position: [number, number] = s.axis === 0 ? [s.dir[0] * reach, across] : [across, s.dir[1] * reach]
    out.push({ ...s, reach, position, z: null, label: RESIZE_LABELS[s.axis] })
  }
  const h = model.size(2, values[2])
  const hx = model.size(0, values[0]) / 2
  const hy = model.size(1, values[1]) / 2
  if (model.fields[2] && [h, hx, hy].every((v) => Number.isFinite(v) && v > 0)) {
    out.push({ key: "z+", axis: 2, dir: [0, 0, 1], reach: h, position: [corner[0] * hx, corner[1] * hy], z: h, label: RESIZE_LABELS[2] })
  }
  return out
}

const CORNERS: readonly ResizeCorner[] = [DEFAULT_RESIZE_CORNER, [1, 1], [-1, -1], [-1, 1]]

/** Nearest the camera in plan, so it is on the near rim; a cut-away corner gives way to the nearest kept one. */
export function resizeCorner(camera: readonly [number, number], half: readonly [number, number], kept: (c: ResizeCorner) => boolean = () => true): ResizeCorner {
  const dist = (c: ResizeCorner) => Math.hypot(camera[0] - c[0] * half[0], camera[1] - c[1] * half[1])
  const order = [...CORNERS].sort((a, b) => dist(a) - dist(b))
  return order.find(kept) ?? order[0]
}

export function handleAnchor(h: Pick<ResizeHandleSpec, "position" | "z">, z: number): Vec3 {
  return [h.position[0], h.position[1], h.z ?? z]
}

/** 42 mm per grid unit; snapped by the sidebar's rule (snapCellsToFeet). No travel keeps the stored value. */
export function binResizeCells(initial: number, du: number, division = 1): number {
  if (du === 0 || !Number.isFinite(du) || !Number.isFinite(initial)) return initial
  return snapCellsToFeet(initial + (2 * du) / PITCH, division)
}

/** 7 mm per unit (spec), one unit at least, no upper bound. No travel keeps the stored value. */
export function binResizeUnits(initial: number, du: number): number {
  if (du === 0 || !Number.isFinite(du) || !Number.isFinite(initial)) return initial
  return Math.max(1, Math.round(initial + du / HEIGHT_UNIT))
}

/** Outer envelope 42n − 0,5. */
export function formatBinResizeReadout(values: readonly [number, number]): Message {
  const [x, y] = values
  return message("gridfinity.ui.resize.bin", { x: formatNumber(x), y: formatNumber(y), width: formatNumber(binOuterSize(x)), depth: formatNumber(binOuterSize(y)) })
}

export function formatBinHeightReadout(units: number, lip: number): Message {
  const body = { units: formatNumber(units), body: formatNumber(binNominalHeight(units)) }
  return lip > 0 ? message("gridfinity.ui.resize.heightLip", { ...body, lip: formatNumber(lip) }) : message("gridfinity.ui.resize.height", body)
}

export function binResizeModel(p: BinParams): ResizeModel {
  const k = p.footDivision ?? 1
  const units = p.heightMode === "units"
  const lip = lipHeight(p)
  return {
    values: [p.cellsX, p.cellsY, units ? p.heightUnits : bodyHeight(p)],
    fields: ["cellsX", "cellsY", units ? "heightUnits" : null],
    size: (axis, v) => (axis === 2 ? (units ? binNominalHeight(v) : v) : binOuterSize(v)),
    snap: (axis, initial, du) => (axis === 2 ? (units ? binResizeUnits(initial, du) : initial) : binResizeCells(initial, du, k)),
    step: (axis) => (axis === 2 ? HEIGHT_UNIT : PITCH / k / 2),
    readout: (v, axis) => (axis === 2 ? formatBinHeightReadout(v[2], lip) : formatBinResizeReadout([v[0], v[1]])),
    lip,
  }
}

/** The requested floor is never touched: the build limits it, so a later taller height brings it back. */
export function applyBinResize(p: BinParams, edit: ResizeEdit): BinParams {
  return edit.field === "heightUnits" ? withHeightUnits(p, edit.value) : { ...p, [edit.field]: edit.value }
}

/** 42 mm per cell (spec), grid centred; one cell at least, no upper bound. No travel keeps the stored value. */
export function plateResizeCells(initial: number, du: number): number {
  if (du === 0 || !Number.isFinite(du) || !Number.isFinite(initial)) return initial
  return Math.max(1, Math.round(initial + (2 * du) / PITCH))
}

/** With a drawer fit the millimetres are the grid's (42n, spec), not the outside. */
export function formatPlateResizeReadout(values: readonly [number, number], fitted = false): Message {
  const [x, y] = values
  return message(fitted ? "gridfinity.ui.resize.plateFitted" : "gridfinity.ui.resize.plate", {
    x: formatNumber(x),
    y: formatNumber(y),
    one: x === 1 && y === 1 ? "yes" : "no",
    width: formatNumber(gridSize(x)),
    depth: formatNumber(gridSize(y)),
  })
}

export function plateFittedAxes(p: Pick<BaseplateParams, "fitWidth" | "fitDepth" | "sizing">): { x: boolean; y: boolean } {
  if (p.sizing === "drawer") return { x: true, y: true }
  return { x: p.fitWidth > 0, y: p.fitDepth > 0 }
}

/** Far past the budget's 256 cells. */
const MAX_EDGE_WALK = 4096

/**
 * The midpoint of the occupied cells on that edge, so on a custom outline the handle sits on solid. Among runs,
 * the longest; ties go to the midpoint nearest the face's centre, then the first.
 */
export function plateHandleAlong(p: BaseplateParams, key: PlanHandleKey): number {
  const onX = key[0] === "x"
  const n = onX ? p.cellsY : p.cellsX
  const cells = onX ? p.cellsX : p.cellsY
  if (![n, cells].every((v) => Number.isInteger(v) && v > 0) || n > MAX_EDGE_WALK) return 0
  const edge = key[1] === "+" ? cells - 1 : 0
  const off = new Set<number>()
  for (const c of p.offCells ?? []) {
    if (!Array.isArray(c)) continue
    const [ix, iy] = c
    const [at, k] = onX ? [ix, iy] : [iy, ix]
    if (at === edge && Number.isInteger(k) && k >= 0 && k < n) off.add(k)
  }
  if (!off.size || off.size === n) return 0
  const env = baseplateEnvelope(p)
  const size = onX ? env.y : env.x
  const g0 = onX ? gridOrigin(p).y : gridOrigin(p).x
  const line = (k: number) => (k === 0 ? -size / 2 : k === n ? size / 2 : g0 + k * PITCH)
  let best: { len: number; mid: number } | null = null
  for (let k = 0; k < n; ) {
    if (off.has(k)) {
      k++
      continue
    }
    let end = k
    while (end < n && !off.has(end)) end++
    const run = { len: end - k, mid: (line(k) + line(end)) / 2 }
    if (!best || run.len > best.len || (run.len === best.len && Math.abs(run.mid) < Math.abs(best.mid))) best = run
    k = end
  }
  return best ? best.mid : 0
}

export function plateResizeModel(p: BaseplateParams): ResizeModel {
  const fit = plateFittedAxes(p)
  const along: Record<PlanHandleKey, number> = { "x+": plateHandleAlong(p, "x+"), "x-": plateHandleAlong(p, "x-"), "y+": plateHandleAlong(p, "y+"), "y-": plateHandleAlong(p, "y-") }
  return {
    along: (key) => along[key],
    values: [p.cellsX, p.cellsY, baseplateHeight(p)],
    fields: [fit.x ? null : "cellsX", fit.y ? null : "cellsY", null],
    size: (axis, v) => (axis === 2 ? v : axis === 0 ? baseplateEnvelope({ ...p, cellsX: v }).x : baseplateEnvelope({ ...p, cellsY: v }).y),
    snap: (axis, initial, du) => (axis === 2 ? initial : plateResizeCells(initial, du)),
    step: (axis) => (axis === 2 ? HEIGHT_UNIT : PITCH / 2),
    readout: (v) => formatPlateResizeReadout([v[0], v[1]], fit.x || fit.y),
    lip: 0,
  }
}

/**
 * The off cells and manual cuts stay with the face opposite the dragged one; indices count from −X / the front,
 * so a − face shifts them. Only the final value is applied, so a gesture that shrank and grew back loses nothing.
 */
export function applyPlateResize(p: BaseplateParams, edit: ResizeEdit): PruneReport {
  if (edit.field !== "cellsX" && edit.field !== "cellsY") return { next: p, droppedCuts: 0, droppedOffCells: 0 }
  const x = edit.field === "cellsX"
  const shift = edit.side === -1 ? edit.value - (x ? p.cellsX : p.cellsY) : 0
  if (!shift || !Number.isFinite(shift)) return pruneCutsWithReport({ ...p, [edit.field]: edit.value })
  const offCells = p.offCells.map(([ix, iy]): [number, number] => (x ? [ix + shift, iy] : [ix, iy + shift]))
  const moved = x ? { ...p, cellsX: edit.value, offCells, cutsX: p.cutsX.map((k) => k + shift) } : { ...p, cellsY: edit.value, offCells, cutsY: p.cutsY.map((k) => k + shift) }
  return pruneCutsWithReport(moved)
}

/** Reuses the pruned parameters when the plate is still `from`, so the notice activates on exactly that commit. */
export function commitPlateResize(
  history: { begin: () => void; commit: () => void },
  set: (update: (p: BaseplateParams) => BaseplateParams, mergeKey?: string) => void,
  from: BaseplateParams,
  edit: ResizeEdit,
  notify: (notice: PruneNoticeState | null) => void
): void {
  const report = applyPlateResize(from, edit)
  const text = formatPruneNotice(report.droppedCuts, report.droppedOffCells)
  notify(text ? { phase: "pending", from, target: report.next, text, origin: "viewport" } : null)
  commitResize(history, set, edit, (p) => (p === from ? report.next : applyPlateResize(p, edit).next))
}

/** Includes the requested envelope: an invalid size keeps the last valid mesh, and framing only it could leave the handles off-canvas. */
export function resizeFrameBounds(
  shown: { min: Vec3; max: Vec3 } | null,
  model: Pick<ResizeModel, "values" | "size" | "lip">
): { min: Vec3; max: Vec3 } | null {
  const w = model.size(0, model.values[0])
  const d = model.size(1, model.values[1])
  const h = resizeTop(model)
  if (![w, d, h].every((v) => Number.isFinite(v) && v > 0)) return shown
  const min: Vec3 = [-w / 2, -d / 2, 0]
  const max: Vec3 = [w / 2, d / 2, h]
  if (!shown) return { min, max }
  return {
    min: [Math.min(min[0], shown.min[0]), Math.min(min[1], shown.min[1]), Math.min(min[2], shown.min[2])],
    max: [Math.max(max[0], shown.max[0]), Math.max(max[1], shown.max[1]), Math.max(max[2], shown.max[2])],
  }
}

/** An axis seen nearly end-on would turn a pixel into a whole foot. */
export const MIN_RESIZE_STEP_PX = 6

export function resizeStepPx(project: (p: Vec3) => [number, number] | null, anchor: Vec3, dir: Vec3, step: number): number {
  const a = project(anchor)
  const b = project([anchor[0] + dir[0] * step, anchor[1] + dir[1] * step, anchor[2] + dir[2] * step])
  if (!a || !b) return 0
  const d = Math.hypot(b[0] - a[0], b[1] - a[1])
  return Number.isFinite(d) ? d : 0
}

/**
 * Degrees. Near ±Z, +Z points at the camera and in perspective its step runs sideways or down, inverting the drag
 * near the poles. At 20° the vanishing point of +Z is above the 35° view (17,5° half-angle).
 */
export const MIN_HEIGHT_VIEW_TILT_DEG = 20

export function heightViewTilted(forward: readonly number[]): boolean {
  const len = Math.hypot(forward[0], forward[1], forward[2])
  return Number.isFinite(len) && len > 0 && Math.abs(forward[2]) / len <= Math.cos((MIN_HEIGHT_VIEW_TILT_DEG * Math.PI) / 180)
}

/** The height must also run predominantly up the screen, so dragging up always grows the part. */
function stepSeen(project: (p: Vec3) => [number, number] | null, at: Vec3, dir: Vec3, step: number, axis: ResizeAxis): boolean {
  if (axis !== 2) return resizeStepPx(project, at, dir, step) >= MIN_RESIZE_STEP_PX
  const a = project(at)
  const b = project([at[0] + dir[0] * step, at[1] + dir[1] * step, at[2] + dir[2] * step])
  if (!a || !b) return false
  const up = a[1] - b[1]
  const side = Math.abs(b[0] - a[0])
  return Number.isFinite(up) && Number.isFinite(side) && up >= MIN_RESIZE_STEP_PX && up > side
}

export function resizeHandleUsable(
  project: (p: Vec3) => [number, number] | null,
  handle: Pick<ResizeHandleSpec, "axis" | "position" | "z" | "dir">,
  z: number,
  step: number,
  forward: readonly number[]
): boolean {
  if (handle.axis === 2 && !heightViewTilted(forward)) return false
  return stepSeen(project, handleAnchor(handle, z), handle.dir, step, handle.axis)
}

const axisPlane = (dir: Vec3) => ({ origin: [0, 0, 0] as Vec3, uAxis: [dir[0], dir[1], 0] as Vec3 })
const along = (axis: ResizeAxis, hit: { u: number; z: number }) => (axis === 2 ? hit.z : hit.u)
const startAt = (axis: ResizeAxis, startU: number, z: number) => (axis === 2 ? { u: 0, z: startU } : { u: startU, z })
/** The screen mapping reads only the pointer. */
const NO_RAY: GeoRay = { origin: [0, 0, 0], dir: [0, 0, -1] }

/** In perspective the plane hit runs away hyperbolically near the horizon; 4 is a hit about twice as far as the grabbed face. */
export const MAX_RESIZE_TRAVEL_GAIN = 4

export interface ResizeGrip {
  mapping: Exclude<CutoutDragMapping, { kind: "none" }>
  startU: number
  /** client px */
  press: [number, number]
  /** px of 1 mm outward along the axis at the press (the jump guard's yardstick). */
  rate: [number, number]
  /** mm always accepted on top of the gain bound: one snap step. */
  slack: number
}

/** A horizontal plane cannot carry Z, so the height handle maps on the vertical plane facing the camera. */
export function resizeGrip(
  ray: GeoRay,
  pointer: [number, number],
  project: (p: Vec3) => [number, number] | null,
  handle: ResizeHandleSpec,
  z: number,
  step: number,
  forward: readonly number[]
): ResizeGrip | null {
  if (!resizeHandleUsable(project, handle, z, step, forward)) return null
  const anchor = handleAnchor(handle, z)
  const a = project(anchor)
  const b = project([anchor[0] + handle.dir[0], anchor[1] + handle.dir[1], anchor[2] + handle.dir[2]])
  if (!a || !b) return null
  const rate: [number, number] = [b[0] - a[0], b[1] - a[1]]
  const mapping = handle.axis === 2 ? verticalDragMapping(ray, anchor, pointer, project) : pocketDragMapping(ray, anchor, [handle.dir[0], handle.dir[1]], pointer, project)
  if (mapping.kind === "none") return null
  const base = { press: [pointer[0], pointer[1]] as [number, number], rate, slack: step }
  if (mapping.kind === "screen") return { mapping, startU: handle.reach, ...base }
  const start = mapCutoutDrag(mapping, axisPlane(handle.dir), startAt(handle.axis, handle.reach, z), ray, pointer)
  return start ? { mapping, startU: along(handle.axis, start), ...base } : null
}

function screenTravel(grip: ResizeGrip, pointer: [number, number]): number {
  const [px, py] = grip.rate
  return ((pointer[0] - grip.press[0]) * px + (pointer[1] - grip.press[1]) * py) / (px * px + py * py)
}

/**
 * Null (the caller keeps the last value) when a plane move fails the press's rules: grazing angle, runaway gain, or
 * outward growth where one step is no longer seen. Inward travel skips the last rule: a face just past 6 px would
 * otherwise refuse to shrink at all.
 */
export function resizeTravel(
  grip: ResizeGrip,
  handle: Pick<ResizeHandleSpec, "axis" | "dir" | "position" | "z">,
  z: number,
  ray: GeoRay | null,
  pointer: [number, number],
  project: (p: Vec3) => [number, number] | null
): number | null {
  if (grip.mapping.kind === "plane") {
    if (!ray) return null
    const n = grip.mapping.normal
    if (!(Math.abs(ray.dir[0] * n[0] + ray.dir[1] * n[1] + ray.dir[2] * n[2]) >= GRAZING_DOT)) return null
  }
  const hit = mapCutoutDrag(grip.mapping, axisPlane(handle.dir), startAt(handle.axis, grip.startU, z), ray ?? NO_RAY, pointer)
  if (!hit) return null
  const du = along(handle.axis, hit) - grip.startU
  if (grip.mapping.kind === "screen") return du
  if (!(Math.abs(du) <= MAX_RESIZE_TRAVEL_GAIN * Math.abs(screenTravel(grip, pointer)) + grip.slack)) return null
  if (du <= 0) return du
  const a = handleAnchor(handle, z)
  const face: Vec3 = [a[0] + handle.dir[0] * du, a[1] + handle.dir[1] * du, a[2] + handle.dir[2] * du]
  return stepSeen(project, face, handle.dir, grip.slack, handle.axis) ? du : null
}

/** Unlike wall and cut drags, unmount and lost capture revert: a touch whose capture the system releases must not resize. */
export const RESIZE_DRAG_POLICY = { unmount: "revert", lost: "revert" } as const

export interface ResizeGesture {
  field: SizeField
  initial: number
  value: number
  revision: number
  /** The baseplate anchors its cells to the other face. */
  side?: 1 | -1
}

/** None when the editor revision moved underneath the gesture. */
export function resizeRelease(g: ResizeGesture, revision: number): ResizeEdit | null {
  if (g.revision !== revision || Object.is(g.value, g.initial) || !Number.isFinite(g.value)) return null
  return g.side ? { field: g.field, value: g.value, side: g.side } : { field: g.field, value: g.value }
}

/** Two quick drags (or a drag right after the sidebar's field) never merge into one step. */
export function commitResize<T>(
  history: { begin: () => void; commit: () => void },
  set: (update: (p: T) => T, mergeKey?: string) => void,
  edit: ResizeEdit,
  apply: (p: T, edit: ResizeEdit) => T
): void {
  history.begin()
  set((p) => apply(p, edit), edit.field)
  history.commit()
}
