import { countPlan } from "./planCount"
import type { Manifold, ManifoldToplevel, Vec3 } from "manifold-3d"

import { formatMm } from "@/shared/format"
import { message, type Message, type MessageKey } from "@/shared/message"
import { Scope, scoped } from "@/shared/geometry/scope"

import {
  loftSections,
  type Resolution,
  type Section,
} from "@/shared/geometry/shapes"
import {
  DEFAULT_BASEPLATE_PROFILE_START,
  DEFAULT_BUTTERFLY_ANGLE,
  DEFAULT_BUTTERFLY_LENGTH,
  DEFAULT_BUTTERFLY_NECK,
  DEFAULT_BUTTERFLY_THICKNESS,
  DEFAULT_BUTTERFLY_TOLERANCE,
  DEFAULT_BUTTERFLY_WIDTH,
  DEFAULT_LIGHT_MIN_FLOOR,
  DEFAULT_LIGHT_RADIUS,
  DEFAULT_LIGHT_WALL,
  DEFAULT_CLIP_APERTO,
  DEFAULT_CLIP_CLEARANCE,
  DEFAULT_CLIP_SIZE,
  DEFAULT_JOIN_SCREW_DIAMETER,
  DEFAULT_MIN_WALL,
  DEFAULT_PIN_DEPTH,
  DEFAULT_PIN_HOLE_DIAMETER,
  DEFAULT_MAGNET_HOLE_DEPTH,
  DEFAULT_MAGNET_RIB_COUNT,
  DEFAULT_MAGNET_RIB_DIAMETER,
  DEFAULT_THUMBSCREW_CLEARANCE,
  DEFAULT_WEIGHTED_FLOOR,
  DEFAULT_WEIGHT_POCKET_DEPTH,
  DEFAULT_WEIGHT_POCKET_SIZE,
  DEFAULT_WEIGHT_SLOT_DEPTH,
  DEFAULT_WEIGHT_SLOT_LENGTH,
  DEFAULT_WEIGHT_SLOT_OFFSET,
  DEFAULT_WEIGHT_SLOT_WIDTH,
} from "./conventions"
import { magnetSection } from "./magnets"
import { nutMajor, plateThumbscrewHole } from "./thumbscrew"
import { cellSaving, lightArmHalf, lightCellSection, lightPaddingSection, type Rect2 } from "./light"
import { MOUNT_CELLS, MOUNT_STYLES, mountChecks, mountCutter, mountHead, mountHoles, type MountCells, type MountHole, type MountInput, type MountStyle } from "./mount"
import { check, messagesOf, type Check } from "./checks"
import { PartValidationError } from "./errors"
import { MessageError } from "@/shared/errors"
import { cellKey } from "./obstacles"
import { cellIndex, cellOf, cellsBounds, components, occupiedCells, outlineLoops, type PlateGrid } from "./outline"
import { DEFAULT_BED_AREA, type BedArea } from "@/shared/bed/bedArea"
import { footProfile, sectionsProfile, seatHeight } from "./seating"
import { splitErrors, splitPlan, type SplitInput, type SplitMode, type SplitPlan, type SplitPrefer } from "./split"
import {
  BASEPLATE_OUTER_RADIUS,
  BASEPLATE_PROFILE,
  FOOT_SECTIONS,
  HOLE_OFFSET,
  MAGNET_HOLE_DIAMETER,
  PITCH,
  SCREW_HOLE_DIAMETER,
} from "./spec"

export type BaseplateStyle = "frame" | "weighted"

export type PlateMagnetStyle = "round" | "ribs"

export const PLATE_MAGNET_STYLES: readonly PlateMagnetStyle[] = ["round", "ribs"]

export const BASEPLATE_STYLES: readonly BaseplateStyle[] = ["frame", "weighted"]

export type Align = "start" | "center" | "end"

export const ALIGNS: readonly Align[] = ["start", "center", "end"]

export type PlateSizing = "grid" | "drawer"
export const PLATE_SIZE_LABELS = {
  grid: {
    cellsX: "gridfinity.fields.plateSize.grid.cellsX",
    cellsY: "gridfinity.fields.plateSize.grid.cellsY",
    fitWidth: "gridfinity.fields.plateSize.grid.fitWidth",
    fitDepth: "gridfinity.fields.plateSize.grid.fitDepth",
  },
  drawer: {
    cellsX: "gridfinity.fields.plateSize.drawer.cellsX",
    cellsY: "gridfinity.fields.plateSize.drawer.cellsY",
    fitWidth: "gridfinity.fields.plateSize.drawer.fitWidth",
    fitDepth: "gridfinity.fields.plateSize.drawer.fitDepth",
  },
} as const satisfies Record<PlateSizing, Record<"cellsX" | "cellsY" | "fitWidth" | "fitDepth", MessageKey>>
export const PLATE_SIZINGS: readonly PlateSizing[] = ["grid", "drawer"]

export type DrawerFill = "auto" | "manual"
export const DRAWER_FILLS: readonly DrawerFill[] = ["auto", "manual"]

/** Cells per axis the editor offers; the automatic drawer fill stops there too. */
export const MAX_PLATE_CELLS = 20

/** Plain JSON so it can be saved as a preset. */
export interface BaseplateParams {
  cellsX: number
  cellsY: number
  /** mm; 0 = no padding. */
  fitWidth: number
  /** mm; 0 = no padding. */
  fitDepth: number
  /** start = −X side. */
  alignX: Align
  /** start = −Y side (front). */
  alignY: Align
  /** Absent = "grid". "drawer": fitWidth/fitDepth hold the drawer interior minus drawerClearance on both sides. */
  sizing?: PlateSizing
  /** mm per side between the plate and the drawer walls; "drawer" only. Absent = 0. */
  drawerClearance?: number
  /** "drawer" only. Absent = "auto": the most cells that fit, up to MAX_PLATE_CELLS. */
  drawerFill?: DrawerFill
  /** Cells [ix, iy] (0-based from the front-left) left out of the plate. */
  offCells: [number, number][]
  /** mm above the plate bottom, or above the floor when weighted. */
  profileStart: number
  style: BaseplateStyle
  /** mm */
  weightedFloor: number
  magnetHoles: boolean
  /** mm from the floor top. */
  magnetDepth: number
  /** "ribs": crush ribs. */
  magnetStyle: PlateMagnetStyle
  /** Extra radius at 45° (0 = none). */
  magnetChamfer: number
  magnetRibDiameter: number
  magnetRibCount: number
  thumbscrewHoles: boolean
  /** Ø = 15 + 4 × clearance (mm). */
  thumbscrewClearance: number
  screwHoles: boolean
  /** mm */
  weightPocketSize: number
  weightPocketDepth: number
  /** mm */
  weightSlotWidth: number
  weightSlotLength: number
  weightSlotDepth: number
  weightSlotOffset: number

  /**
   * Weighted: the floor is cut through under each cell instead of the weight pocket, keeping corner pads for the
   * holes. Any style: the drawer padding is cut through, keeping walls, ribs and material around holes and connectors.
   */
  lightweight: boolean
  /** mm, around the magnet position in the pads and along every padding edge. */
  lightWall: number
  /** mm */
  lightRadius: number
  /** mm under a magnet pocket. */
  lightMinFloor: number

  // The bed is the app-wide bed area, not a parameter: see BaseplateBuild.
  splitMode: SplitMode
  splitPrefer: SplitPrefer
  /** Grid-line indices (1 … cells − 1). */
  cutsX: number[]
  cutsY: number[]
  joinMethod: JoinMethod
  /** 0 = every position that fits. */
  joinMax: number
  /** mm; angle in degrees from the seam normal. */
  butterflyLength: number
  butterflyWidth: number
  butterflyNeck: number
  butterflyThickness: number
  butterflyAngle: number
  /** Per dimension (half per side in XY). */
  butterflyTolerance: number
  /** mm */
  clipSize: number
  /** mm per flank; clip only (the plate's pocket is fixed). */
  clipClearance: number
  /** mm per leg. */
  clipAperto: number
  /** mm */
  pinDepth: number
  pinHole: number
  /** mm; screws per cell edge apply on a tall Frame (1–3). */
  screwHole: number
  screwsPerCell: number
  /** mm (two perimeters). */
  minWall: number
  mountStyle: MountStyle
  mountCells: MountCells
  mountPadding: boolean
}

export type JoinMethod = "auto" | "none" | "butterfly" | "clip" | "pins" | "screws"
export const JOIN_METHODS: readonly JoinMethod[] = ["auto", "none", "butterfly", "clip", "pins", "screws"]

/** "auto": the clip on a Frame (its 4.3 mm walls can't hold a strong butterfly), the butterfly on a Weighted plate. */
export function joinMethodOf(p: Pick<BaseplateParams, "joinMethod" | "style">): Exclude<JoinMethod, "auto"> {
  if (p.joinMethod !== "auto") return p.joinMethod
  return p.style === "weighted" ? "butterfly" : "clip"
}

export const DEFAULT_BASEPLATE: BaseplateParams = {
  cellsX: 3,
  cellsY: 2,
  fitWidth: 0,
  fitDepth: 0,
  alignX: "center",
  alignY: "center",
  offCells: [],
  profileStart: DEFAULT_BASEPLATE_PROFILE_START,
  style: "frame",
  weightedFloor: DEFAULT_WEIGHTED_FLOOR,
  magnetHoles: false,
  magnetDepth: DEFAULT_MAGNET_HOLE_DEPTH,
  magnetStyle: "round",
  magnetChamfer: 0,
  magnetRibDiameter: DEFAULT_MAGNET_RIB_DIAMETER,
  magnetRibCount: DEFAULT_MAGNET_RIB_COUNT,
  thumbscrewHoles: false,
  thumbscrewClearance: DEFAULT_THUMBSCREW_CLEARANCE,
  screwHoles: false,
  weightPocketSize: DEFAULT_WEIGHT_POCKET_SIZE,
  weightPocketDepth: DEFAULT_WEIGHT_POCKET_DEPTH,
  weightSlotWidth: DEFAULT_WEIGHT_SLOT_WIDTH,
  weightSlotLength: DEFAULT_WEIGHT_SLOT_LENGTH,
  weightSlotDepth: DEFAULT_WEIGHT_SLOT_DEPTH,
  weightSlotOffset: DEFAULT_WEIGHT_SLOT_OFFSET,
  lightweight: false,
  lightWall: DEFAULT_LIGHT_WALL,
  lightRadius: DEFAULT_LIGHT_RADIUS,
  lightMinFloor: DEFAULT_LIGHT_MIN_FLOOR,
  splitMode: "off",
  splitPrefer: "equal",
  cutsX: [],
  cutsY: [],
  joinMethod: "auto",
  joinMax: 0,
  butterflyLength: DEFAULT_BUTTERFLY_LENGTH,
  butterflyWidth: DEFAULT_BUTTERFLY_WIDTH,
  butterflyNeck: DEFAULT_BUTTERFLY_NECK,
  butterflyThickness: DEFAULT_BUTTERFLY_THICKNESS,
  butterflyAngle: DEFAULT_BUTTERFLY_ANGLE,
  butterflyTolerance: DEFAULT_BUTTERFLY_TOLERANCE,
  clipSize: DEFAULT_CLIP_SIZE,
  clipClearance: DEFAULT_CLIP_CLEARANCE,
  clipAperto: DEFAULT_CLIP_APERTO,
  pinDepth: DEFAULT_PIN_DEPTH,
  pinHole: DEFAULT_PIN_HOLE_DIAMETER,
  screwHole: DEFAULT_JOIN_SCREW_DIAMETER,
  screwsPerCell: 1,
  minWall: DEFAULT_MIN_WALL,
  mountStyle: "none",
  mountCells: "none",
  mountPadding: true,
}

/** The editor and saved parts keep BaseplateParams; buildSpec adds the current bed area. */
export type BaseplateBuild = BaseplateParams & BedArea

export function withBedArea(p: BaseplateParams, bedArea: BedArea = DEFAULT_BED_AREA): BaseplateBuild {
  return { ...p, bedWidth: bedArea.bedWidth, bedDepth: bedArea.bedDepth }
}

export const DEFAULT_BASEPLATE_BUILD: BaseplateBuild = withBedArea(DEFAULT_BASEPLATE)

type HeightParams = Pick<BaseplateParams, "profileStart"> & Partial<Pick<BaseplateParams, "style" | "weightedFloor">>

export function plateFloor(p: HeightParams): number {
  return p.style === "weighted" ? (p.weightedFloor ?? DEFAULT_WEIGHTED_FLOOR) : 0
}

const { lowerChamfer, vertical, upperChamfer } = BASEPLATE_PROFILE

/** 0.7 + 1.8 + 2.15 = 4.65 (derived) */
export const BASEPLATE_PROFILE_HEIGHT = lowerChamfer + vertical + upperChamfer

/** 0.7 + 2.15 = 2.85 (derived) */
export const BASEPLATE_PROFILE_DEPTH = lowerChamfer + upperChamfer

/** Frame 0.35 + 4.65 = 5; Weighted 6.4 + 5 = 11.4. */
export function baseplateHeight(p: HeightParams): number {
  return plateFloor(p) + p.profileStart + BASEPLATE_PROFILE_HEIGHT
}

/**
 * spec segments; each section is an inward offset d of the 42×42 R4 cell with radius max(0, 4 − d) (our
 * derivation; 4 − 2.85 = 1.15). `size`: a lid's fractional cells, insets and radii kept.
 */
export function receiverSections(profileStart: number, floor = 0, size: [number, number] = [PITCH, PITCH]): Section[] {
  const s = profileStart
  const cell = (d: number, z: number): Section => ({
    z,
    width: size[0] - 2 * d,
    depth: size[1] - 2 * d,
    radius: Math.max(0, BASEPLATE_OUTER_RADIUS - d),
  })
  const d0 = BASEPLATE_PROFILE_DEPTH
  const d1 = d0 - lowerChamfer
  // Summed from the floor in the same order as baseplateHeight and clipBottom: a face an ulp off its neighbour leaves
  // slivers the mesh cannot close.
  const base = floor + s
  return [
    ...(s > 0 ? [cell(d0, floor)] : []),
    cell(d0, base),
    cell(d1, base + lowerChamfer),
    cell(d1, base + lowerChamfer + vertical),
    cell(0, base + BASEPLATE_PROFILE_HEIGHT),
  ]
}

/** The rigid foot slides down until its 45° faces bear on the receiver's, never below the floor. */
export function seatedFootZOnBaseplate(
  p: HeightParams = DEFAULT_BASEPLATE,
  bin: { cellsX: number; cellsY: number } = { cellsX: 1, cellsY: 1 }
): number {
  const floor = plateFloor(p)
  const sections = receiverSections(p.profileStart, floor)
  const top = baseplateHeight(p)
  const onChamfers = seatHeight(footProfile(), sectionsProfile([sections]), sections.map((s) => s.z), floor, top)
  if (bin.cellsX <= 1 && bin.cellsY <= 1) return onChamfers
  // A multi-cell bin's flat underside (4.75 above the foot bottom) rests on the ridges between cells first.
  return Math.max(onChamfers, top - FOOT_SECTIONS[FOOT_SECTIONS.length - 1].z)
}

/** No outer gap on frame cells. */
export function gridSize(cells: number): number {
  return PITCH * cells
}

/** Float slack (83.99999999 for 84), not a printing tolerance. */
export const FIT_EPS = 1e-6

export function maxCellsFor(size: number): number {
  if (!(size > 0)) return 0
  return Math.floor((size + FIT_EPS) / PITCH)
}

export const isDrawerSized = (p: Pick<BaseplateParams, "sizing">): boolean => p.sizing === "drawer"

export const drawerClearanceOf = (p: Pick<BaseplateParams, "drawerClearance">): number => p.drawerClearance ?? 0

export const drawerFillOf = (p: Pick<BaseplateParams, "drawerFill">): DrawerFill => p.drawerFill ?? "auto"

/** 0 when not even one cell fits. */
export const drawerAutoCells = (fit: number): number => Math.min(MAX_PLATE_CELLS, maxCellsFor(fit))

export function baseplateEnvelope(p: BaseplateParams): { x: number; y: number; z: number } {
  return {
    // max(): a fit within FIT_EPS below the grid is accepted as the grid.
    x: p.fitWidth > 0 ? Math.max(p.fitWidth, gridSize(p.cellsX)) : gridSize(p.cellsX),
    y: p.fitDepth > 0 ? Math.max(p.fitDepth, gridSize(p.cellsY)) : gridSize(p.cellsY),
    z: baseplateHeight(p),
  }
}

function gridOffset(outer: number, grid: number, align: Align): number {
  const slack = (outer - grid) / 2
  return align === "start" ? -slack : align === "end" ? slack : 0
}

export function baseplateCellCentres(p: BaseplateParams): [number, number][] {
  const env = baseplateEnvelope(p)
  const ox = gridOffset(env.x, gridSize(p.cellsX), p.alignX)
  const oy = gridOffset(env.y, gridSize(p.cellsY), p.alignY)
  const off = offSet(p)
  const out: [number, number][] = []
  for (let ix = 0; ix < p.cellsX; ix++) {
    for (let iy = 0; iy < p.cellsY; iy++) {
      if (off.has(cellIndex(p, ix, iy))) continue
      out.push([ox + (ix - (p.cellsX - 1) / 2) * PITCH, oy + (iy - (p.cellsY - 1) / 2) * PITCH])
    }
  }
  return out
}

export function cellCentre(p: BaseplateParams, i: number): [number, number] {
  const env = baseplateEnvelope(p)
  const [ix, iy] = cellOf(p, i)
  return [
    gridOffset(env.x, gridSize(p.cellsX), p.alignX) + (ix - (p.cellsX - 1) / 2) * PITCH,
    gridOffset(env.y, gridSize(p.cellsY), p.alignY) + (iy - (p.cellsY - 1) / 2) * PITCH,
  ]
}

/** Pairs outside the grid are ignored; validation reports them. */
function offSet(p: Pick<BaseplateParams, "cellsX" | "cellsY" | "offCells">): Set<number> {
  const out = new Set<number>()
  for (const c of p.offCells ?? []) {
    const [ix, iy] = c
    if (Number.isInteger(ix) && Number.isInteger(iy) && ix >= 0 && iy >= 0 && ix < p.cellsX && iy < p.cellsY) out.add(cellIndex(p, ix, iy))
  }
  return out
}

export function occupiedMask(p: Pick<BaseplateParams, "cellsX" | "cellsY" | "offCells">): boolean[] {
  const off = offSet(p)
  return Array.from({ length: p.cellsX * p.cellsY }, (_, i) => !off.has(i))
}

export function plateGrid(p: BaseplateParams): PlateGrid {
  const env = baseplateEnvelope(p)
  const o = gridOrigin(p)
  const line = (k: number, n: number, size: number, g0: number) => (k === 0 ? -size / 2 : k === n ? size / 2 : g0 + k * PITCH)
  return {
    cellsX: p.cellsX,
    cellsY: p.cellsY,
    xs: Array.from({ length: p.cellsX + 1 }, (_, k) => line(k, p.cellsX, env.x, o.x)),
    ys: Array.from({ length: p.cellsY + 1 }, (_, k) => line(k, p.cellsY, env.y, o.y)),
    on: occupiedMask(p),
  }
}

/** The panel applies it with every size change, in the same undo step. */
export function normalizeOffCells(p: BaseplateParams): BaseplateParams {
  const off = [...offSet(p)].sort((a, b) => a - b).map((i) => cellOf(p, i))
  const same = off.length === p.offCells.length && off.every(([x, y], k) => p.offCells[k][0] === x && p.offCells[k][1] === y)
  return same ? p : { ...p, offCells: off }
}

export type PlateCheck = Check<keyof BaseplateParams & string>

function plateMagnetChecks(p: BaseplateParams): PlateCheck[] {
  if (!PLATE_MAGNET_STYLES.includes(p.magnetStyle)) return [check("style", ["magnetStyle"], message("gridfinity.rules.baseplate.magnet.style"))]
  if (!(Number.isFinite(p.magnetChamfer) && p.magnetChamfer >= 0)) return [check("chamferNegative", ["magnetChamfer"], message("gridfinity.rules.baseplate.magnet.chamferNegative"))]
  if (!(p.magnetChamfer < p.magnetDepth)) {
    return [check("chamferDepth", ["magnetChamfer", "magnetDepth"], message("gridfinity.rules.baseplate.magnet.chamferDepth", { chamfer: fmt(p.magnetChamfer), depth: fmt(p.magnetDepth) }))]
  }
  if (p.magnetStyle === "ribs") {
    if (!(Number.isFinite(p.magnetRibDiameter) && p.magnetRibDiameter > 0 && p.magnetRibDiameter < MAGNET_HOLE_DIAMETER)) {
      return [check("ribDiameter", ["magnetRibDiameter"], message("gridfinity.rules.baseplate.magnet.ribDiameter", { hole: fmt(MAGNET_HOLE_DIAMETER) }))]
    }
    if (!(Number.isInteger(p.magnetRibCount) && p.magnetRibCount >= 3 && p.magnetRibCount <= 30)) return [check("ribCount", ["magnetRibCount"], message("gridfinity.rules.baseplate.magnet.ribCount"))]
  }
  return []
}

/** The screwed join conflicts only on a seam (joinParamChecks), so a whole plate keeps a dormant join choice. */
function plateThumbscrewChecks(p: BaseplateParams): PlateCheck[] {
  if (p.thumbscrewHoles !== true) return []
  if (!(Number.isFinite(p.thumbscrewClearance) && p.thumbscrewClearance >= 0)) return [check("clearance", ["thumbscrewClearance"], message("gridfinity.rules.baseplate.thumbscrew.clearance"))]
  const out: PlateCheck[] = []
  if (p.lightweight) out.push(check("light", ["thumbscrewHoles", "lightweight"], message("gridfinity.rules.baseplate.thumbscrew.light")))
  const d = nutMajor(p.thumbscrewClearance)
  if (!p.lightweight && !(d < p.weightPocketSize)) {
    out.push(check("pocket", ["thumbscrewClearance", "weightPocketSize"], message("gridfinity.rules.baseplate.thumbscrew.pocket", { hole: fmt(d), pocket: fmt(p.weightPocketSize) })))
  }
  const reach = Math.SQRT2 * HOLE_OFFSET - d / 2 - p.minWall
  const magnetR = p.magnetHoles ? MAGNET_HOLE_DIAMETER / 2 + p.magnetChamfer : 0
  const screwR = p.screwHoles ? SCREW_HOLE_DIAMETER / 2 : 0
  if (Math.max(magnetR, screwR) >= reach) out.push(check("holes", ["thumbscrewClearance", "magnetChamfer", "minWall"], message("gridfinity.rules.baseplate.thumbscrew.holes", { wall: fmt(p.minWall) })))
  if (p.mountCells !== "none" && p.mountStyle !== "none") out.push(check("mount", ["thumbscrewHoles", "mountCells"], message("gridfinity.rules.baseplate.thumbscrew.mount")))
  return out
}

export function lightChecks(p: BaseplateParams): PlateCheck[] {
  if (typeof p.lightweight !== "boolean") return [check("option", ["lightweight"], message("gridfinity.rules.baseplate.light.option"))]
  if (!p.lightweight) return []
  const magnets = p.style === "weighted" && p.magnetHoles
  const measures: (keyof BaseplateParams & string)[] = ["lightWall", "lightRadius", ...(magnets ? (["lightMinFloor"] as const) : [])]
  if (!measures.every((k) => Number.isFinite(p[k]) && (p[k] as number) > 0)) return [check("values", measures, message("gridfinity.rules.baseplate.light.values"))]
  const out: PlateCheck[] = []
  if (!(p.lightWall >= p.minWall - 1e-9)) out.push(check("wall", ["lightWall", "minWall"], message("gridfinity.rules.baseplate.light.wall", { wall: fmt(p.lightWall), min: fmt(p.minWall) })))
  if (p.style === "weighted") {
    if (!(lightArmHalf(p.lightWall) > p.lightRadius)) {
      out.push(check("window", ["lightWall", "lightRadius"], message("gridfinity.rules.baseplate.light.window", { wall: fmt(p.lightWall), radius: fmt(p.lightRadius) })))
    }
    if (magnets && !(p.weightedFloor - p.magnetDepth >= p.lightMinFloor - 1e-9)) {
      out.push(
        check(
          "magnetFloor",
          ["lightMinFloor", "weightedFloor", "magnetDepth"],
          message("gridfinity.rules.baseplate.light.magnetFloor", { left: fmt(p.weightedFloor - p.magnetDepth), min: fmt(p.lightMinFloor) })
        )
      )
    }
  }
  return out
}

export const lightErrors = (p: BaseplateParams): Message[] => messagesOf(lightChecks(p))

export function outlineChecks(p: BaseplateParams): PlateCheck[] {
  if (!Array.isArray(p.offCells) || p.offCells.some((c) => !Array.isArray(c) || c.length !== 2)) return [check("list", ["offCells"], message("gridfinity.rules.baseplate.outline.list"))]
  const outside = p.offCells.filter(([ix, iy]) => !(Number.isInteger(ix) && Number.isInteger(iy) && ix >= 0 && iy >= 0 && ix < p.cellsX && iy < p.cellsY))
  if (outside.length) return [check("outside", ["offCells"], message("gridfinity.rules.baseplate.outline.outside", { x: String(p.cellsX), y: String(p.cellsY), cells: outside.map(([x, y]) => `(${x + 1}, ${y + 1})`).join(", ") }))]
  const g = { cellsX: p.cellsX, cellsY: p.cellsY, xs: [], ys: [], on: occupiedMask(p) }
  const cells = occupiedCells(g)
  if (!cells.length) return [check("empty", ["offCells"], message("gridfinity.rules.baseplate.outline.empty"))]
  return []
}

/** After outlineChecks passes. Loose islands still build, so they block exports but never the preview. */
export function islandChecks(p: BaseplateParams): PlateCheck[] {
  const g = { cellsX: p.cellsX, cellsY: p.cellsY, xs: [], ys: [], on: occupiedMask(p) }
  if (components(g, occupiedCells(g)).length > 1) return [check("islands", ["offCells"], message("gridfinity.rules.baseplate.outline.islands"))]
  return []
}

export const outlineErrors = (p: BaseplateParams): Message[] => messagesOf(outlineChecks(p))

/** `allowIslands`: the preview builds a plate split into loose islands so the 3D follows the edit. */
export interface PlateValidation {
  allowIslands?: boolean
}

/** −X / front edge of the first cell. */
export function gridOrigin(p: BaseplateParams): { x: number; y: number } {
  const env = baseplateEnvelope(p)
  return {
    x: gridOffset(env.x, gridSize(p.cellsX), p.alignX) - gridSize(p.cellsX) / 2,
    y: gridOffset(env.y, gridSize(p.cellsY), p.alignY) - gridSize(p.cellsY) / 2,
  }
}

export function splitInput(p: BaseplateBuild): SplitInput {
  const env = baseplateEnvelope(p)
  const o = gridOrigin(p)
  return {
    cellsX: p.cellsX,
    cellsY: p.cellsY,
    width: env.x,
    depth: env.y,
    gridX0: o.x,
    gridY0: o.y,
    bedWidth: p.bedWidth,
    bedDepth: p.bedDepth,
    mode: p.splitMode,
    prefer: p.splitPrefer,
    cutsX: p.cutsX,
    cutsY: p.cutsY,
    on: occupiedMask(p),
  }
}

/** Memoized on splitInput: many callers ask on each revision. The result is shared; callers must not mutate it. */
export function baseplateSplit(p: BaseplateBuild): SplitPlan {
  const input = splitInput(p)
  const key = JSON.stringify(input)
  const hit = splitCache.get(key)
  if (hit) {
    splitCache.delete(key)
    splitCache.set(key, hit)
    return hit
  }
  countPlan("baseplateSplit")
  const plan = splitPlan(input)
  splitCache.set(key, plan)
  if (splitCache.size > 16) splitCache.delete(splitCache.keys().next().value!)
  return plan
}

const splitCache = new Map<string, SplitPlan>()

export function mountInput(p: BaseplateBuild, plan: SplitPlan = baseplateSplit(p)): MountInput {
  const s = splitInput(p)
  return {
    style: p.style,
    mountStyle: p.mountStyle,
    mountCells: p.mountCells,
    mountPadding: p.mountPadding,
    width: s.width,
    depth: s.depth,
    gridX0: s.gridX0,
    gridY0: s.gridY0,
    cellsX: p.cellsX,
    cellsY: p.cellsY,
    floor: plateFloor(p),
    height: baseplateHeight(p),
    pieces: plan.pieces,
  }
}

export function baseplateMountHoles(p: BaseplateBuild, plan?: SplitPlan): MountHole[] {
  return mountHoles(mountInput(p, plan))
}

export function solidCellKeys(holes: readonly MountHole[]): Set<string> {
  return new Set(holes.filter((h) => h.where === "cell").map((h) => cellKey([h.x, h.y])))
}

const fmt = (v: number) => formatMm(v)

const posInt = (v: number) => Number.isInteger(v) && v >= 1

// Only active features are validated: a value its option does not use stays dormant. baseplateParamErrors and the
// registry's rules run these groups in the same order and gating.
export function plateGridChecks(p: Pick<BaseplateParams, "cellsX" | "cellsY">): PlateCheck[] {
  return posInt(p.cellsX) && posInt(p.cellsY) ? [] : [check("cells", ["cellsX", "cellsY"], message("gridfinity.rules.baseplate.grid.cells"))]
}

export function plateValueChecks(p: BaseplateParams): PlateCheck[] {
  const out: PlateCheck[] = []
  const sizing = isDrawerSized(p) ? "drawer" : "grid"
  for (const k of ["fitWidth", "fitDepth", "profileStart"] as const) {
    if (!Number.isFinite(p[k])) out.push(check(k, [k], message(k === "profileStart" ? "gridfinity.rules.baseplate.values.invalid.profileStart" : `gridfinity.rules.baseplate.values.invalid.${k}.${sizing}`)))
  }
  const bad = [...(p.fitWidth > 0 && !ALIGNS.includes(p.alignX) ? (["alignX"] as const) : []), ...(p.fitDepth > 0 && !ALIGNS.includes(p.alignY) ? (["alignY"] as const) : [])]
  if (bad.length) out.push(check("align", bad, message("gridfinity.rules.baseplate.values.align")))
  if (!BASEPLATE_STYLES.includes(p.style)) out.push(check("style", ["style"], message("gridfinity.rules.baseplate.values.style")))
  if (p.sizing !== undefined && !PLATE_SIZINGS.includes(p.sizing)) out.push(check("sizing", ["sizing"], message("gridfinity.rules.baseplate.values.sizing")))
  return out
}

export function plateDrawerChecks(p: BaseplateParams): PlateCheck[] {
  const out: PlateCheck[] = isDrawerSized(p) ? drawerSizingChecks(p) : gridFitChecks(p)
  if (!(p.profileStart >= 0)) out.push(check("profileStart", ["profileStart"], message("gridfinity.rules.baseplate.drawer.profileStart")))
  return out
}

const AXES = [
  ["width", "fitWidth", "cellsX"],
  ["depth", "fitDepth", "cellsY"],
] as const

function gridFitChecks(p: BaseplateParams): PlateCheck[] {
  const out: PlateCheck[] = []
  for (const [name, fitF, cellsF] of AXES) {
    const fit = p[fitF]
    const cells = p[cellsF]
    if (fit !== 0 && fit < gridSize(cells) - FIT_EPS) {
      out.push(check(fitF, [fitF, cellsF], message(`gridfinity.rules.baseplate.drawer.fit.${name}`, { fit: fmt(fit), cells: String(cells), grid: fmt(gridSize(cells)), max: String(maxCellsFor(fit)) })))
    }
  }
  return out
}

// fitWidth/fitDepth are the drawer interior minus the clearance, so the messages speak of the interior the user typed.
function drawerSizingChecks(p: BaseplateParams): PlateCheck[] {
  const c = drawerClearanceOf(p)
  if (!(Number.isFinite(c) && c >= 0)) return [check("drawerClearance", ["drawerClearance"], message("gridfinity.rules.baseplate.drawer.clearance"))]
  if (!DRAWER_FILLS.includes(drawerFillOf(p))) return [check("drawerFill", ["drawerFill"], message("gridfinity.rules.baseplate.drawer.fill"))]
  const auto = drawerFillOf(p) === "auto"
  const out: PlateCheck[] = []
  for (const [name, fitF, cellsF] of AXES) {
    const fit = p[fitF]
    const cells = p[cellsF]
    const inner = fit + 2 * c
    const fields = c > 0 ? [fitF, "drawerClearance" as const] : [fitF]
    const variant = c > 0 ? "clearance" : "plain"
    const sizes = { inner: fmt(inner), clearance: fmt(c), fit: fmt(fit) }
    if (!(fit >= PITCH - FIT_EPS)) {
      out.push(check(`${fitF}.small`, fields, message(`gridfinity.rules.baseplate.drawer.small.${name}.${variant}`, sizes)))
      continue
    }
    const n = maxCellsFor(fit)
    if (auto) {
      const want = drawerAutoCells(fit)
      if (cells !== want) {
        out.push(check(`${fitF}.auto`, [cellsF, fitF], message(`gridfinity.rules.baseplate.drawer.auto.${name}`, { want: String(want), cells: fmtCells(cells) })))
      }
    } else if (fit < gridSize(cells) - FIT_EPS) {
      out.push(check(fitF, [cellsF, ...fields], message(`gridfinity.rules.baseplate.drawer.over.${name}.${variant}`, { ...sizes, cells: fmtCells(cells), grid: fmt(gridSize(cells)), max: String(n) })))
    }
  }
  return out
}

const fmtCells = (n: number) => (Number.isFinite(n) ? String(n) : "?")

/** All positive: the other Weighted checks need them. */
export function plateWeightedValueChecks(p: BaseplateParams): PlateCheck[] {
  if (p.style !== "weighted") return []
  const keys: (keyof BaseplateParams & string)[] = [
    "weightedFloor",
    ...(p.magnetHoles ? (["magnetDepth"] as const) : []),
    ...(p.lightweight ? [] : (["weightPocketSize", "weightPocketDepth", "weightSlotWidth", "weightSlotLength", "weightSlotDepth", "weightSlotOffset"] as const)),
  ]
  const bad = keys.filter((k) => !(Number.isFinite(p[k]) && (p[k] as number) > 0))
  return bad.length ? [check("values", bad, message("gridfinity.rules.baseplate.weighted.values"))] : []
}

export function plateWeightedChecks(p: BaseplateParams): PlateCheck[] {
  if (p.style !== "weighted") return []
  const out: PlateCheck[] = []
  const F = p.weightedFloor
  if (!p.lightweight && !(p.weightPocketDepth < F && p.weightSlotDepth < F)) {
    out.push(check("pocketDepth", ["weightPocketDepth", "weightSlotDepth", "weightedFloor"], message("gridfinity.rules.baseplate.weighted.pocketDepth", { depth: fmt(Math.max(p.weightPocketDepth, p.weightSlotDepth)), floor: fmt(F) })))
  }
  if (p.magnetHoles && !(p.magnetDepth < F)) out.push(check("magnetDepth", ["magnetDepth", "weightedFloor"], message("gridfinity.rules.baseplate.weighted.magnetDepth", { depth: fmt(p.magnetDepth), floor: fmt(F) })))
  if (!p.lightweight && !(p.weightPocketSize / 2 + 0 < PITCH / 2 && p.weightSlotOffset + p.weightSlotLength / 2 + p.weightSlotWidth / 2 < PITCH / 2)) {
    out.push(check("pocketSize", ["weightPocketSize", "weightSlotOffset", "weightSlotLength", "weightSlotWidth"], message("gridfinity.rules.baseplate.weighted.pocketSize")))
  }
  return out
}

export function plateMagnetHoleChecks(p: BaseplateParams): PlateCheck[] {
  return p.style === "weighted" && p.magnetHoles ? plateMagnetChecks(p) : []
}

export function plateThumbscrewHoleChecks(p: BaseplateParams): PlateCheck[] {
  return p.style === "weighted" ? plateThumbscrewChecks(p) : []
}

export function plateMountChecks(p: BaseplateBuild): PlateCheck[] {
  if (p.mountStyle === "none") return []
  if (!MOUNT_STYLES.includes(p.mountStyle) || !MOUNT_CELLS.includes(p.mountCells)) return [check("choice", ["mountStyle", "mountCells"], message("gridfinity.rules.baseplate.mount.choice"))]
  return mountChecks(mountInput(p))
}

export const plateGridErrors = (p: Pick<BaseplateParams, "cellsX" | "cellsY">) => messagesOf(plateGridChecks(p))
export const plateValueErrors = (p: BaseplateParams) => messagesOf(plateValueChecks(p))
export const plateDrawerErrors = (p: BaseplateParams) => messagesOf(plateDrawerChecks(p))
export const plateWeightedValueErrors = (p: BaseplateParams) => messagesOf(plateWeightedValueChecks(p))
export const plateWeightedErrors = (p: BaseplateParams) => messagesOf(plateWeightedChecks(p))
export const plateMagnetHoleErrors = (p: BaseplateParams) => messagesOf(plateMagnetHoleChecks(p))
export const plateThumbscrewHoleErrors = (p: BaseplateParams) => messagesOf(plateThumbscrewHoleChecks(p))
export const plateMountErrors = (p: BaseplateBuild) => messagesOf(plateMountChecks(p))

export function baseplateParamErrors(p: BaseplateBuild, opts: PlateValidation = {}): Message[] {
  const grid = plateGridErrors(p)
  if (grid.length) return grid
  const values = plateValueErrors(p)
  if (values.length) return values
  const outline = outlineErrors(p)
  if (outline.length) return outline
  const islands = opts.allowIslands ? [] : messagesOf(islandChecks(p))
  if (islands.length) return islands
  const weightedValues = plateWeightedValueErrors(p)
  const errors = [
    ...plateDrawerErrors(p),
    ...weightedValues,
    ...(weightedValues.length ? [] : [...plateWeightedErrors(p), ...plateMagnetHoleErrors(p), ...plateThumbscrewHoleErrors(p)]),
  ]
  if (errors.length) return errors
  const light = lightErrors(p)
  if (light.length) return light
  const split = splitErrors(splitInput(p))
  if (split.length) return split
  return plateMountErrors(p)
}

/** Cells meet in knife-edge ridges at the top, as in the original Frame. Caller owns the result. */
export function buildBaseplate(
  wasm: ManifoldToplevel,
  params: BaseplateBuild,
  res: Resolution
): Manifold {
  const errors = baseplateParamErrors(params)
  if (errors.length) throw new PartValidationError(errors)
  return buildPlateSolid(wasm, params, res, baseplateMountHoles(params), [])
}

/** Its outline is traced from these cells: rounded only where the whole plate is, straight along the cuts. */
export interface PlateRegion {
  cells: readonly number[]
}

/** mm; numeric slack, not a part tolerance. */
const REGION_EPS = 1e-6

function overlaps(bb: { min: ArrayLike<number>; max: ArrayLike<number> }, r: Rect2): boolean {
  return bb.max[0] > r.x0 + REGION_EPS && bb.min[0] < r.x1 - REGION_EPS && bb.max[1] > r.y0 + REGION_EPS && bb.min[1] < r.y1 - REGION_EPS
}

/**
 * The region's prism minus the cutters reaching it, so the regions together equal the whole plate cut along their
 * sides. `keep`: footprints the lightweight padding cut leaves solid. Caller owns the result; `extra` stays the caller's.
 */
export function buildPlateSolid(
  wasm: ManifoldToplevel,
  params: BaseplateParams,
  res: Resolution,
  holes: readonly MountHole[],
  extra: readonly Manifold[],
  cache?: PlateSolidCache,
  region?: PlateRegion,
  keep: readonly Rect2[] = []
): Manifold {
  const bounds = region && cellsBounds(plateGrid(params), region.cells)
  // Only the keep-outs reaching the region go in the key.
  const kept = params.lightweight ? (bounds ? keep.filter((k) => k.x1 > bounds.x0 && k.x0 < bounds.x1 && k.y1 > bounds.y0 && k.y0 < bounds.y1) : keep) : []
  const key = JSON.stringify([plateSolidKey(params, holes, res), region ?? null, kept])
  let base = cache?.entries?.get(key)
  const cached = !!base
  if (!base) {
    base = buildPlateBase(wasm, params, res, holes, region, kept)
    if (cache) (cache.entries ??= new Map()).set(key, base)
  }
  cache?.used?.add(key)
  try {
    const cutters = bounds ? extra.filter((m) => overlaps(m.boundingBox(), bounds)) : extra
    if (!cutters.length) return base.translate([0, 0, 0])
    const cut = wasm.Manifold.union([...cutters])
    try {
      return base.subtract(cut)
    } finally {
      cut.delete()
    }
  } finally {
    if (!cache && !cached) base.delete()
  }
}

/** Owns the plate regions before connector cuts across builds; endPlateBuild frees those a build did not use. */
export interface PlateSolidCache {
  entries?: Map<string, Manifold>
  used?: Set<string>
  /** Same lifetime rule. */
  clips?: Map<string, Manifold>
  clipsUsed?: Set<string>
}

export function beginPlateBuild(cache: PlateSolidCache): void {
  cache.used = new Set()
  cache.clipsUsed = new Set()
}

export function endPlateBuild(cache: PlateSolidCache): void {
  const used = cache.used
  const clipsUsed = cache.clipsUsed
  cache.used = undefined
  cache.clipsUsed = undefined
  for (const [entries, keep] of [
    [cache.entries, used],
    [cache.clips, clipsUsed],
  ] as const) {
    if (!keep || !entries) continue
    for (const [key, solid] of entries) {
      if (keep.has(key)) continue
      solid.delete()
      entries.delete(key)
    }
  }
}

export function disposePlateSolidCache(cache: PlateSolidCache): void {
  for (const solid of cache.entries?.values() ?? []) solid.delete()
  for (const solid of cache.clips?.values() ?? []) solid.delete()
  cache.entries = undefined
  cache.used = undefined
  cache.clips = undefined
  cache.clipsUsed = undefined
}

function plateSolidKey(p: BaseplateParams, holes: readonly MountHole[], res: Resolution): string {
  return JSON.stringify([
    p.cellsX,
    p.cellsY,
    p.fitWidth,
    p.fitDepth,
    p.alignX,
    p.alignY,
    p.offCells,
    p.profileStart,
    p.style,
    p.style === "weighted"
      ? [p.weightedFloor, p.magnetHoles, p.magnetDepth, p.magnetStyle, p.magnetChamfer, p.magnetRibDiameter, p.magnetRibCount, p.thumbscrewHoles, p.thumbscrewClearance, p.screwHoles, p.weightPocketSize, p.weightPocketDepth, p.weightSlotWidth, p.weightSlotLength, p.weightSlotDepth, p.weightSlotOffset]
      : null,
    p.mountStyle,
    holes.map((h) => [h.x, h.y, h.surface, h.where]),
    p.lightweight ? [p.lightWall, p.lightRadius] : null,
    res.arcStepDeg,
  ])
}

function buildPlateBase(wasm: ManifoldToplevel, params: BaseplateParams, res: Resolution, holes: readonly MountHole[], region: PlateRegion | undefined, keep: readonly Rect2[]): Manifold {
  const { Manifold } = wasm
  const s = new Scope()
  try {
    const env = baseplateEnvelope(params)
    const grid = plateGrid(params)
    const cells = region ? region.cells.filter((i) => grid.on[i]) : occupiedCells(grid)
    if (!cells.length) throw new MessageError(message("gridfinity.rules.baseplate.build.noCells"))
    const plate = s.own(plateOutlinePrism(wasm, grid, cells, env.z, res))
    const bounds = cellsBounds(grid, cells)
    const weighted = params.style === "weighted"
    const floor = plateFloor(params)

    // Capped exactly at the top: ~30% faster than flared, same solid (tests). The Frame's cutter runs 1 mm below the
    // bottom so it never shares that plane; the Weighted one stops at the floor top, which it creates.
    const sections = receiverSections(params.profileStart, floor)
    const cutterSections: Section[] = weighted ? sections : [{ ...sections[0], z: -1 }, ...sections]
    const receiver = s.own(loftSections(wasm, cutterSections, res))
    // Weighted cells holding a mounting screw keep a solid floor (mount.ts).
    const solid = solidCellKeys(holes)
    const withPocket = weighted ? s.own(weightedCellCutter(wasm, params, res, true)) : null
    const withoutPocket = weighted && solid.size ? s.own(weightedCellCutter(wasm, params, res, false)) : null
    const full = withPocket ? s.own(receiver.add(withPocket)) : receiver
    const bare = withoutPocket ? s.own(receiver.add(withoutPocket)) : receiver
    const cutters = cells.map((i) => {
      const [x, y] = cellCentre(params, i)
      return s.own((solid.has(cellKey([x, y])) ? bare : full).translate([x, y, 0]))
    })
    for (const h of holes) {
      const m = s.own(mountCutter(wasm, h, params.mountStyle, res))
      if (!region || overlaps(m.boundingBox(), bounds)) cutters.push(m)
    }
    const padding = params.lightweight ? lightPadding(wasm, params, grid, cells, holes, keep, res) : null
    if (padding) {
      s.own(padding)
      const prism = s.own(padding.extrude(env.z + 2))
      cutters.push(s.own(prism.translate([0, 0, -1])))
    }
    if (!cutters.length) return plate.translate([0, 0, 0])
    const cut = s.own(Manifold.union(cutters))
    return plate.subtract(cut)
  } finally {
    s.dispose()
  }
}

export function plateOutlinePrism(wasm: ManifoldToplevel, g: PlateGrid, cells: readonly number[] | null, height: number, res: Resolution): Manifold {
  const section = new wasm.CrossSection(outlineLoops(g, cells, res), "Positive")
  try {
    return section.extrude(height)
  } finally {
    section.delete()
  }
}

function lightPadding(
  wasm: ManifoldToplevel,
  p: BaseplateParams,
  grid: PlateGrid,
  cells: readonly number[],
  holes: readonly MountHole[],
  keep: readonly Rect2[],
  res: Resolution
) {
  const o = gridOrigin(p)
  const head = mountHead(p.mountStyle)
  return lightPaddingSection(
    wasm,
    { grid, cells, gridX0: o.x, gridY0: o.y, lightWall: p.lightWall, lightRadius: p.lightRadius, keep, discs: holes.map((h) => ({ x: h.x, y: h.y, r: head.radius })) },
    res
  )
}

/** mm³, before the connector cuts; 0 when not lightweight. */
export function lightSaving(
  wasm: ManifoldToplevel,
  p: BaseplateParams,
  res: Resolution,
  holes: readonly MountHole[],
  region?: PlateRegion,
  keep: readonly Rect2[] = []
): number {
  if (!p.lightweight) return 0
  const grid = plateGrid(p)
  const cells = region ? region.cells.filter((i) => grid.on[i]) : occupiedCells(grid)
  let saved = 0
  const padding = lightPadding(wasm, p, grid, cells, holes, keep, res)
  if (padding) {
    saved += padding.area() * baseplateHeight(p)
    padding.delete()
  }
  if (p.style === "weighted") {
    const solid = solidCellKeys(holes)
    const n = cells.filter((i) => !solid.has(cellKey(cellCentre(p, i)))).length
    if (n) saved += n * cellSaving(wasm, p, res)
  }
  return saved
}

/** A multiple of 4, so vertices land on the axes. */
function circleSegments(res: Resolution): number {
  return 4 * Math.ceil(360 / res.arcStepDeg / 4)
}

/** The chamfer's overlap above the floor stays at r + c: widening it further notches the receiver wall past c = 1.55. */
function plateMagnetHole(wasm: ManifoldToplevel, p: BaseplateParams, seg: number): Manifold {
  const F = p.weightedFloor
  return scoped((s) => {
    const shape = { style: p.magnetStyle, chamfer: p.magnetChamfer, ribDiameter: p.magnetRibDiameter, ribCount: p.magnetRibCount }
    const section = s.own(magnetSection(wasm, shape, seg))
    const prism = s.own(s.own(section.extrude(p.magnetDepth + 1)).translate([0, 0, F - p.magnetDepth]))
    const c = p.magnetChamfer
    if (!(c > 0)) return s.keep(prism)
    const r = MAGNET_HOLE_DIAMETER / 2
    // The cone and its overlap as one convex hull, vertices on the same angles as the hole (the axes included).
    const pts: Vec3[] = []
    for (const [z, rad] of [
      [F - c, r],
      [F, r + c],
      [F + 1, r + c],
    ] as const) {
      for (let i = 0; i < seg; i++) {
        const a = (2 * Math.PI * i) / seg
        pts.push([rad * Math.cos(a), rad * Math.sin(a), z])
      }
    }
    const cone = s.own(wasm.Manifold.hull(pts))
    return s.keep(s.own(wasm.Manifold.union([prism, cone])))
  })
}

/** Bottom cutters start 1 mm below z = 0 and holes reach 1 mm into the receiver opening: no cut shares a plane with the plate. */
function weightedCellCutter(wasm: ManifoldToplevel, p: BaseplateParams, res: Resolution, pocket: boolean): Manifold {
  const { Manifold } = wasm
  const F = p.weightedFloor
  const parts: Manifold[] = []
  const box = (sx: number, sy: number, z0: number, z1: number) => {
    const raw = Manifold.cube([sx, sy, z1 - z0], true)
    const placed = raw.translate([0, 0, (z0 + z1) / 2])
    raw.delete()
    return placed
  }
  const seg = circleSegments(res)
  if (pocket && p.lightweight) {
    const cut = lightCellSection(wasm, p.lightWall, p.lightRadius, res)
    const prism = cut.extrude(F + 1)
    parts.push(prism.translate([0, 0, -1]))
    prism.delete()
    cut.delete()
  } else if (pocket) {
    parts.push(box(p.weightPocketSize, p.weightPocketSize, -1, p.weightPocketDepth))
    // Build the slot pointing +Y and rotate copies to the other three sides.
    const r = p.weightSlotWidth / 2
    const y0 = p.weightSlotOffset - p.weightSlotLength / 2
    const y1 = p.weightSlotOffset + p.weightSlotLength / 2
    const pts: Vec3[] = []
    for (const z of [-1, p.weightSlotDepth]) {
      pts.push([-r, y0, z], [r, y0, z])
      for (let i = 0; i < seg; i++) {
        const a = (2 * Math.PI * i) / seg
        pts.push([r * Math.cos(a), y1 + r * Math.sin(a), z])
      }
    }
    const slot = Manifold.hull(pts)
    for (const deg of [0, 90, 180, 270]) parts.push(slot.rotate([0, 0, deg]))
    slot.delete()
    if (p.thumbscrewHoles) parts.push(plateThumbscrewHole(wasm, p.weightPocketDepth, F, p.thumbscrewClearance, seg))
  }

  const hole = (diameter: number, z0: number, z1: number) => {
    const raw = Manifold.cylinder(z1 - z0, diameter / 2, diameter / 2, seg)
    const placed = raw.translate([0, 0, z0])
    raw.delete()
    return placed
  }
  const holes: Manifold[] = []
  if (p.magnetHoles) holes.push(plateMagnetHole(wasm, p, seg))
  if (p.screwHoles) holes.push(hole(SCREW_HOLE_DIAMETER, -1, F + 1))
  for (const h of holes) {
    for (const [sx, sy] of [
      [-1, -1],
      [-1, 1],
      [1, -1],
      [1, 1],
    ]) {
      parts.push(h.translate([sx * HOLE_OFFSET, sy * HOLE_OFFSET, 0]))
    }
    h.delete()
  }
  const all = Manifold.union(parts)
  for (const m of parts) m.delete()
  return all
}
