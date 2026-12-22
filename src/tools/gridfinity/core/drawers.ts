import type {
  CrossSection,
  Manifold,
  ManifoldToplevel,
  Vec2,
} from "manifold-3d"

import { message, type Message } from "@/shared/message"
import { formatMm, formatNumber } from "@/shared/format"
import { scoped, type Scope } from "@/shared/geometry/scope"
import {
  loftSections,
  roundedPrism,
  type Resolution,
} from "@/shared/geometry/shapes"
import { translation, type Affine } from "@/shared/geometry/stl"
import type { BedArea } from "@/shared/bed/bedArea"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import {
  BASEPLATE_PROFILE_HEIGHT,
  receiverSections,
  seatedFootZOnBaseplate,
} from "./baseplate"
import { check, messagesOf, type Check } from "./checks"
import { PartValidationError } from "./errors"
import {
  DEFAULT_BASEPLATE_PROFILE_START,
  DEFAULT_CHEST_CLEARANCE,
  DEFAULT_CHEST_RAIL_WIDTH,
  DEFAULT_CHEST_WALL,
  DEFAULT_DRAWER_BIN_CLEARANCE,
  DEFAULT_DRAWER_HANDLE_DEPTH,
  DEFAULT_DRAWER_WALL,
  DEFAULT_MIN_WALL,
} from "./conventions"
import {
  BASEPLATE_OUTER_RADIUS,
  HEIGHT_UNIT,
  LIP_NOMINAL_HEIGHT,
  PITCH,
} from "./spec"

export type DrawerFloor = "grid" | "flat"

export const DRAWER_FLOORS: readonly DrawerFloor[] = ["grid", "flat"]

export interface DrawersParams {
  /** Whole cells per drawer. */
  cellsX: number
  cellsY: number
  columns: number
  /** Bottom to top: per row, the tallest bin it takes in height units, lip included. */
  rows: number[]
  floor: DrawerFloor
  /** mm; the drawer floor too. */
  drawerWall: number
  /** mm, total per axis in XY and above the bins. */
  binClearance: number
  /** mm; walls, shelves and column partitions. */
  chestWall: number
  /** mm per side. */
  chestClearance: number
  /** mm; 0 = full shelves. */
  railWidth: number
  /** mm; 0 = automatic. */
  handleWidth: number
  /** mm the pull stands out of the front. */
  handleDepth: number
  stop: boolean
  /** mm, leg of the 45° wedge. */
  stopHeight: number
  /** Fraction of the drawer's depth it opens to with the stop. */
  maxOpen: number
}

// Ours (no reference has a stop): a 1.5 wedge catches firmly and is lifted over by hand; 75 % keeps a quarter supported.
export const DEFAULT_STOP_HEIGHT = 1.5
export const DEFAULT_MAX_OPEN = 0.75

export const DEFAULT_DRAWERS: DrawersParams = {
  // 3 rows of 3 u fit the 260 mm bed lying down.
  cellsX: 4,
  cellsY: 3,
  columns: 1,
  rows: [3, 3, 3],
  floor: "grid",
  drawerWall: DEFAULT_DRAWER_WALL,
  binClearance: DEFAULT_DRAWER_BIN_CLEARANCE,
  chestWall: DEFAULT_CHEST_WALL,
  chestClearance: DEFAULT_CHEST_CLEARANCE,
  railWidth: DEFAULT_CHEST_RAIL_WIDTH,
  handleWidth: 0,
  handleDepth: DEFAULT_DRAWER_HANDLE_DEPTH,
  stop: true,
  stopHeight: DEFAULT_STOP_HEIGHT,
  maxOpen: DEFAULT_MAX_OPEN,
}

/** mm below the drawer top: a top flush with the rim leaves needle triangles in the union. */
export const PULL_DROP = 0.5
/** mm along Y; ours. */
export const STOP_WEDGE_LENGTH = 4
/** mm of solid drawer corner behind the chamfer; ours. */
export const STOP_MIN_SHOULDER = 1
/** Ours: an automatic pull is half the front, at most a hand's four fingers. */
export const AUTO_HANDLE_MAX = 80
export const MAX_COLUMNS = 4
export const MAX_ROWS = 8
const MAX_CLEARANCE = 2
const STOP_RANGE = [0.6, 3] as const
const OPEN_RANGE = [0.5, 0.9] as const
const HANDLE_DEPTH_RANGE = [4, 30] as const
/** Ours: the rail carries at least this much of the drawer's flat bottom. */
const RAIL_MIN_SUPPORT = 1

export type DrawersBuild = DrawersParams & BedArea

export function withDrawersBedArea(
  p: DrawersParams,
  bedArea: BedArea = DEFAULT_BED_AREA
): DrawersBuild {
  return { ...p, bedWidth: bedArea.bedWidth, bedDepth: bedArea.bedDepth }
}

export interface DrawersPlan {
  /** Drawer inside, XY. */
  innerW: number
  innerD: number
  /** Drawer outside, XY (pull excluded). */
  outerW: number
  outerD: number
  /** The baseplate's outer radius (spec) plus the wall, so inside the receiver frame meets the wall without a sliver. */
  outerRadius: number
  /** Bin foot bottom above the drawer floor top. */
  seat: number
  /** Top of the receiver frame (grid) or of the floor (flat), from the drawer bottom. */
  floorTop: number
  /** Drawer height per row. */
  heights: number[]
  bayW: number
  bayD: number
  bayH: number[]
  chestW: number
  chestD: number
  chestH: number
  /** Bay centres in X, per column. */
  colX: number[]
  /** Bay floors, per row. */
  rowZ: number[]
  /** Chest front plane. */
  front: number
  handleW: number
  /** From the drawer top to the pull's lowest point (45° underside). */
  handleH: number
  /** From the drawer front to the end of the stop chamfer. */
  shoulder: number
  /** How far the drawer slides out (to the stop, or 60 % without it). */
  travel: number
}

const cellSize = (cells: number) => PITCH * cells

const plans = new WeakMap<DrawersParams, DrawersPlan>()

/** Needs the basic checks to pass (finite values, whole cells, at least one row). */
export function drawersPlan(p: DrawersParams): DrawersPlan {
  const hit = plans.get(p)
  if (hit) return hit
  const dw = p.drawerWall
  const cw = p.chestWall
  const cc = p.chestClearance
  const innerW = cellSize(p.cellsX) + p.binClearance
  const innerD = cellSize(p.cellsY) + p.binClearance
  const outerW = innerW + 2 * dw
  const outerD = innerD + 2 * dw
  const grid = p.floor === "grid"
  const seat = grid
    ? seatedFootZOnBaseplate(
        { profileStart: DEFAULT_BASEPLATE_PROFILE_START },
        { cellsX: p.cellsX, cellsY: p.cellsY }
      )
    : 0
  const floorTop =
    dw + (grid ? DEFAULT_BASEPLATE_PROFILE_START + BASEPLATE_PROFILE_HEIGHT : 0)
  const heights = p.rows.map(
    (u) => dw + seat + HEIGHT_UNIT * u + LIP_NOMINAL_HEIGHT + p.binClearance
  )
  const bayW = outerW + 2 * cc
  const bayD = outerD + cc
  const bayH = heights.map((h) => h + 2 * cc + (p.stop ? p.stopHeight : 0))
  const chestW = p.columns * bayW + (p.columns + 1) * cw
  const chestD = bayD + cw
  const chestH = bayH.reduce((a, b) => a + b, 0) + (p.rows.length + 1) * cw
  const colX = Array.from(
    { length: p.columns },
    (_, c) => -chestW / 2 + cw + bayW / 2 + c * (bayW + cw)
  )
  const rowZ: number[] = []
  let z = cw
  for (const h of bayH) {
    rowZ.push(z)
    z += h + cw
  }
  const handleW =
    p.handleWidth > 0 ? p.handleWidth : Math.min(AUTO_HANDLE_MAX, outerW / 2)
  const travel = p.stop ? p.maxOpen * outerD : 0.6 * outerD
  const plan: DrawersPlan = {
    innerW,
    innerD,
    outerW,
    outerD,
    outerRadius: BASEPLATE_OUTER_RADIUS + dw,
    seat,
    floorTop,
    heights,
    bayW,
    bayD,
    bayH,
    chestW,
    chestD,
    chestH,
    colX,
    rowZ,
    front: -chestD / 2,
    handleW,
    handleH: PULL_DROP + p.handleDepth + dw,
    shoulder: p.maxOpen * outerD + STOP_WEDGE_LENGTH,
    travel,
  }
  plans.set(p, plan)
  return plan
}

export type DrawersField = keyof DrawersParams | "bedWidth" | "bedDepth"
export type DrawersCheck = Check<DrawersField>

const fmt = (v: number) => formatMm(v)
const finite = (...vs: number[]) =>
  vs.every((v) => typeof v === "number" && Number.isFinite(v))
const whole = (v: number) => Number.isInteger(v) && v >= 1

/** The smallest drawer counts: the pull and the stop must fit every row. */
export function drawersChecks(p: DrawersBuild): DrawersCheck[] {
  const out: DrawersCheck[] = []
  if (!whole(p.cellsX) || !whole(p.cellsY))
    out.push(
      check(
        "cells",
        ["cellsX", "cellsY"],
        message("gridfinity.rules.drawers.cells")
      )
    )
  if (!(
    Number.isInteger(p.columns) &&
    p.columns >= 1 &&
    p.columns <= MAX_COLUMNS
  ))
    out.push(
      check(
        "columns",
        ["columns"],
        message("gridfinity.rules.drawers.columns", { max: String(MAX_COLUMNS) })
      )
    )
  if (!(
    Array.isArray(p.rows) &&
    p.rows.length >= 1 &&
    p.rows.length <= MAX_ROWS &&
    p.rows.every((u) => finite(u) && u >= 1)
  )) {
    out.push(
      check(
        "rows",
        ["rows"],
        message("gridfinity.rules.drawers.rows", { max: String(MAX_ROWS) })
      )
    )
  }
  if (!DRAWER_FLOORS.includes(p.floor))
    out.push(check("floor", ["floor"], message("gridfinity.rules.drawers.floor")))
  const numbers = [
    p.drawerWall,
    p.chestWall,
    p.binClearance,
    p.chestClearance,
    p.railWidth,
    p.handleWidth,
    p.handleDepth,
    p.stopHeight,
    p.maxOpen,
  ]
  if (!finite(...numbers))
    out.push(
      check(
        "value",
        [
          "drawerWall",
          "chestWall",
          "binClearance",
          "chestClearance",
          "railWidth",
          "handleWidth",
          "handleDepth",
          "stopHeight",
          "maxOpen",
        ],
        message("gridfinity.rules.drawers.value")
      )
    )
  if (out.length) return out

  if (
    p.drawerWall < DEFAULT_MIN_WALL - 1e-9 ||
    p.chestWall < DEFAULT_MIN_WALL - 1e-9
  ) {
    out.push(
      check(
        "walls",
        ["drawerWall", "chestWall"],
        message("gridfinity.rules.drawers.walls", { min: fmt(DEFAULT_MIN_WALL) })
      )
    )
  }
  const inRange = (v: number, lo: number, hi: number) =>
    v >= lo - 1e-9 && v <= hi + 1e-9
  if (
    !inRange(p.binClearance, 0, MAX_CLEARANCE) ||
    !inRange(p.chestClearance, 0, MAX_CLEARANCE)
  ) {
    out.push(
      check(
        "clearance",
        ["binClearance", "chestClearance"],
        message("gridfinity.rules.drawers.clearance", { max: fmt(MAX_CLEARANCE) })
      )
    )
  }
  if (
    p.stop &&
    (!inRange(p.stopHeight, ...STOP_RANGE) ||
      !inRange(p.maxOpen, ...OPEN_RANGE))
  ) {
    out.push(
      check(
        "stopRange",
        ["stopHeight", "maxOpen"],
        message("gridfinity.rules.drawers.stopRange", { stopMin: formatNumber(STOP_RANGE[0]), stopMax: fmt(STOP_RANGE[1]), openMin: formatNumber(OPEN_RANGE[0] * 100), openMax: formatNumber(OPEN_RANGE[1] * 100) })
      )
    )
  }
  if (!inRange(p.handleDepth, ...HANDLE_DEPTH_RANGE))
    out.push(
      check(
        "handleDepth",
        ["handleDepth"],
        message("gridfinity.rules.drawers.handleDepth", { min: formatNumber(HANDLE_DEPTH_RANGE[0]), max: fmt(HANDLE_DEPTH_RANGE[1]) })
      )
    )
  if (p.handleWidth < 0)
    out.push(
      check(
        "handleWidth",
        ["handleWidth"],
        message("gridfinity.rules.drawers.handleWidthNegative")
      )
    )
  if (p.railWidth < 0)
    out.push(
      check(
        "rail",
        ["railWidth"],
        message("gridfinity.rules.drawers.railNegative")
      )
    )
  if (out.length) return out

  const plan = drawersPlan(p)
  if (p.railWidth > 0) {
    // The drawer's flat bottom starts past the side clearance and the stop chamfer; the slot needs width and depth.
    const min =
      p.chestClearance + (p.stop ? stopChamfer(p) : 0) + RAIL_MIN_SUPPORT
    const max = Math.min(plan.bayW / 2, plan.bayD) - RAIL_MIN_SUPPORT
    if (p.railWidth < min - 1e-9 || p.railWidth > max + 1e-9) {
      out.push(
        check(
          "rail",
          ["railWidth"],
          message("gridfinity.rules.drawers.railRange", { rail: fmt(p.railWidth), min: formatNumber(Math.ceil(min * 10) / 10), max: fmt(Math.floor(max * 10) / 10) })
        )
      )
    }
  }
  if (p.stop) {
    // Distance from the chamfer to the inner corner of wall and floor.
    const left = (2 * p.drawerWall - stopChamfer(p)) / Math.SQRT2
    if (left < DEFAULT_MIN_WALL - 1e-9) {
      const max =
        2 * p.drawerWall - 2 * p.chestClearance - DEFAULT_MIN_WALL * Math.SQRT2
      out.push(
        check(
          "stopCorner",
          ["stopHeight", "drawerWall"],
          message("gridfinity.rules.drawers.stopCorner", { stop: fmt(p.stopHeight), max: fmt(Math.max(0, Math.floor(max * 100) / 100)) })
        )
      )
    }
    // The shoulder must sit on the straight side: in the rounded rear corner the side recedes from the wedge.
    const last = plan.outerD - plan.outerRadius - STOP_MIN_SHOULDER
    if (plan.shoulder > last + 1e-9) {
      const max = (last - STOP_WEDGE_LENGTH) / plan.outerD
      out.push(
        check(
          "stopShoulder",
          ["maxOpen", "cellsY"],
          message("gridfinity.rules.drawers.stopShoulder", { depth: fmt(plan.outerD), open: formatNumber(p.maxOpen * 100), max: formatNumber(Math.floor(max * 100)) })
        )
      )
    }
  }
  const straight = plan.outerW - 2 * plan.outerRadius
  if (plan.handleW > straight + 1e-9) {
    out.push(
      check(
        "handleWidth",
        ["handleWidth"],
        message("gridfinity.rules.drawers.handleWidth", { width: fmt(plan.handleW), max: fmt(straight) })
      )
    )
  }
  const low = Math.min(...plan.heights)
  if (plan.handleH > low + 1e-9) {
    const u = p.rows[plan.heights.indexOf(low)]
    out.push(
      check(
        "handleHeight",
        ["handleDepth", "rows"],
        message("gridfinity.rules.drawers.handleHeight", { height: fmt(plan.handleH), units: formatNumber(u), drawer: fmt(low) })
      )
    )
  }
  return out
}

export const drawersErrors = (p: DrawersBuild): Message[] =>
  messagesOf(drawersChecks(p))

/** Geometric checks pass: the plan, summaries and footprints can be computed. */
export const drawersPlannable = (p: DrawersParams): boolean =>
  drawersChecks({ ...p, bedWidth: 0, bedDepth: 0 }).length === 0

export function drawerCount(
  p: Pick<DrawersParams, "columns" | "rows">
): number {
  return p.columns * p.rows.length
}

export interface DrawersPiece {
  key: string
  name: string
  solid: Manifold
  role: "body" | "drawer"
  /** Print orientation. */
  transform?: Affine
  /** Preview offset from the source mesh when reusing a sameAs copy. */
  offset?: [number, number, number]
  explode?: [number, number, number]
  /** Index of the earlier piece whose mesh this copy reuses. */
  sameAs?: number
}

/** Preview-only cache of one reference drawer Manifold, warped across heights without re-cutting receivers. */
export interface DrawersRefCache {
  key?: string
  refH?: number
  solid?: Manifold
}

export function disposeDrawersRefCache(cache: DrawersRefCache): void {
  cache.solid?.delete()
  cache.solid = undefined
  cache.key = undefined
  cache.refH = undefined
}

function drawerRefKey(p: DrawersParams, res: Resolution): string {
  return JSON.stringify([
    p.cellsX,
    p.cellsY,
    p.floor,
    p.drawerWall,
    p.binClearance,
    p.chestClearance,
    p.handleWidth,
    p.handleDepth,
    p.stop,
    p.stop ? p.stopHeight : 0,
    p.stop ? p.maxOpen : 0,
    res.arcStepDeg,
    res.minSegment ?? 0,
  ])
}

const unitLabel = (u: number) => `${formatNumber(u)} u`

/** Front towards −Y; previews place every drawer closed in its bay. */
export function buildDrawersParts(
  wasm: ManifoldToplevel,
  p: DrawersBuild,
  res: Resolution,
  preview: boolean,
  cache?: DrawersRefCache
): DrawersPiece[] {
  const errors = drawersErrors(p)
  if (errors.length) throw new PartValidationError(errors)
  const plan = drawersPlan(p)
  return scoped((s) => {
    const distinct = [...new Set(p.rows)]
    const templates = buildDrawerTemplates(
      wasm,
      s,
      p,
      distinct,
      res,
      preview ? cache : undefined
    )
    const pieces: DrawersPiece[] = []
    try {
      pieces.push({
        key: "chest",
        name: "móvel",
        solid: buildChest(wasm, p),
        role: "body",
        transform: layOnBack(plan),
      })
      const first = new Map<
        number,
        { index: number; at: [number, number, number] }
      >()
      for (let r = 0; r < p.rows.length; r++) {
        for (let c = 0; c < p.columns; c++) {
          const u = p.rows[r]
          const at: [number, number, number] = [
            plan.colX[c],
            plan.front + plan.outerD / 2,
            plan.rowZ[r],
          ]
          const name = `gaveta ${unitLabel(u)} (col ${c + 1}, lin ${r + 1})`
          const key = `drawer:${c + 1}-${r + 1}`
          const t = templates.get(u)!
          const origin = first.get(u)
          if (origin === undefined) first.set(u, { index: pieces.length, at })
          if (preview) {
            const offset: [number, number, number] | undefined =
              origin !== undefined
                ? [
                    at[0] - origin.at[0],
                    at[1] - origin.at[1],
                    at[2] - origin.at[2],
                  ]
                : undefined
            pieces.push({
              key,
              name,
              solid: t.translate(at),
              role: "drawer",
              transform: translation([-at[0], -at[1], -at[2]]),
              explode: [0, -plan.travel, 0],
              ...(origin !== undefined ? { sameAs: origin.index, offset } : {}),
            })
            continue
          }
          pieces.push({
            key,
            name,
            solid: t.translate([0, 0, 0]),
            role: "drawer",
            ...(origin !== undefined ? { sameAs: origin.index } : {}),
          })
        }
      }
      return pieces
    } catch (e) {
      for (const piece of pieces) piece.solid.delete()
      throw e
    }
  })
}

/** Back on the bed, front opening up. */
function layOnBack(plan: DrawersPlan): Affine {
  // (x, y, z) → (x, z, −y), then the back face to z = 0.
  return [1, 0, 0, 0, 0, -1, 0, 1, 0, 0, 0, plan.chestD / 2]
}

function polygon(wasm: ManifoldToplevel, s: Scope, pts: Vec2[]): CrossSection {
  let area = 0
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i]
    const [x1, y1] = pts[(i + 1) % pts.length]
    area += x0 * y1 - x1 * y0
  }
  return s.own(new wasm.CrossSection([area > 0 ? pts : [...pts].reverse()]))
}

/** A profile drawn in (x, z), extruded along Y over [y0, y1]. */
function prismXZ(
  wasm: ManifoldToplevel,
  s: Scope,
  pts: Vec2[],
  y0: number,
  y1: number
): Manifold {
  const m = s.own(polygon(wasm, s, pts).extrude(y1 - y0))
  // (u, v, w) → (u, −w, v)
  return s.own(s.own(m.rotate([90, 0, 0])).translate([0, y1, 0]))
}

/** A profile drawn in (y, z), extruded along X, centred. */
function prismYZ(
  wasm: ManifoldToplevel,
  s: Scope,
  pts: Vec2[],
  width: number
): Manifold {
  const m = s.own(polygon(wasm, s, pts).extrude(width))
  // (u, v, w) → (w, u, v)
  return s.own(s.own(m.rotate([90, 0, 90])).translate([-width / 2, 0, 0]))
}

/** Leg of the drawer's stop chamfer: the wedge reaches `stopHeight` past the side clearance, plus the same clearance. */
const stopChamfer = (p: DrawersParams) => p.stopHeight + 2 * p.chestClearance

function stopChamfers(
  wasm: ManifoldToplevel,
  s: Scope,
  p: DrawersParams,
  plan: DrawersPlan
): Manifold[] {
  if (!p.stop) return []
  const c = stopChamfer(p)
  const x = plan.outerW / 2
  const yf = -plan.outerD / 2
  const right = prismXZ(
    wasm,
    s,
    [
      [x - c - 1, -1],
      [x + 1, -1],
      [x + 1, c + 1],
    ],
    yf - 1,
    yf + plan.shoulder
  )
  return [right, s.own(right.mirror([1, 0, 0]))]
}

/** Composes all receiver cutters in one Manifold without volume overlap (adjacent cells meet only at a top knife-edge). */
function composedReceivers(
  wasm: ManifoldToplevel,
  s: Scope,
  p: DrawersParams,
  res: Resolution
): Manifold {
  const cell = s.own(
    loftSections(
      wasm,
      receiverSections(DEFAULT_BASEPLATE_PROFILE_START, p.drawerWall),
      res
    )
  )
  const copies: Manifold[] = []
  for (let ix = 0; ix < p.cellsX; ix++) {
    for (let iy = 0; iy < p.cellsY; iy++) {
      copies.push(
        s.own(
          cell.translate([
            (ix - (p.cellsX - 1) / 2) * PITCH,
            (iy - (p.cellsY - 1) / 2) * PITCH,
            0,
          ])
        )
      )
    }
  }
  return copies.length === 1 ? copies[0] : s.own(wasm.Manifold.compose(copies))
}

/** Below the floor top every drawer is the same: the receivers and the stop chamfers. The caller owns it. */
export function buildDrawerFloor(
  wasm: ManifoldToplevel,
  p: DrawersParams,
  res: Resolution
): Manifold {
  const { Manifold } = wasm
  const plan = drawersPlan(p)
  return scoped((s) => {
    let block = s.own(
      roundedPrism(
        wasm,
        plan.outerW,
        plan.outerD,
        plan.outerRadius,
        0,
        plan.floorTop,
        res
      )
    )
    const cutters = stopChamfers(wasm, s, p, plan)
    if (cutters.length)
      block = s.own(block.subtract(s.own(Manifold.union(cutters))))
    if (p.floor === "grid")
      block = s.own(block.subtract(composedReceivers(wasm, s, p, res)))
    return s.keep(block)
  })
}

/**
 * Builds every distinct drawer height: one boolean cuts all receivers into the shortest stretchable height, and
 * taller heights shift every vertex above the floor and stop chamfers via warpBatch.
 */
function buildDrawerTemplates(
  wasm: ManifoldToplevel,
  s: Scope,
  p: DrawersParams,
  distinctU: readonly number[],
  res: Resolution,
  cache?: DrawersRefCache
): Map<number, Manifold> {
  const { Manifold } = wasm
  const plan = drawersPlan(p)
  const dw = p.drawerWall
  let cachedReceivers: Manifold | null | undefined
  const getReceivers = () => {
    if (cachedReceivers === undefined) {
      cachedReceivers =
        p.floor === "grid" ? composedReceivers(wasm, s, p, res) : null
    }
    return cachedReceivers
  }

  // Returns a caller-owned Manifold so it can either be stored in `cache` or owned by `s`.
  const buildOne = (h: number): Manifold =>
    scoped((bs) => {
      const outer = bs.own(
        roundedPrism(wasm, plan.outerW, plan.outerD, plan.outerRadius, 0, h, res)
      )
      const yf = -plan.outerD / 2
      // Reaches half into the front wall so the union never shares a face with it.
      const e = dw / 2
      const top = h - PULL_DROP
      const pull = prismYZ(
        wasm,
        bs,
        [
          [yf + e, top],
          [yf - p.handleDepth, top],
          [yf - p.handleDepth, top - dw],
          [yf + e, top - dw - p.handleDepth - e],
        ],
        plan.handleW
      )
      const cavity = bs.own(
        roundedPrism(
          wasm,
          plan.innerW,
          plan.innerD,
          BASEPLATE_OUTER_RADIUS,
          plan.floorTop,
          h + 1,
          res
        )
      )
      const chamfers = stopChamfers(wasm, bs, p, plan)
      const blank = bs.own(
        bs
          .own(outer.add(pull))
          .subtract(bs.own(Manifold.union([cavity, ...chamfers])))
      )
      const receivers = getReceivers()
      return receivers ? blank.subtract(receivers) : bs.keep(blank)
    })

  // Above zFixedMax the drawer is a pure vertical extrusion up to the pull's underside.
  const zFixedMax = Math.max(plan.floorTop, p.stop ? stopChamfer(p) : 0)
  const pullBottomOf = (h: number) =>
    h - PULL_DROP - dw - p.handleDepth - dw / 2
  const stretchable = distinctU.filter(
    (u) => pullBottomOf(plan.heights[p.rows.indexOf(u)]) > zFixedMax + 0.05
  )
  const zCut = zFixedMax + 0.01

  let refSolid: Manifold | null = null
  let refH = 0
  let refOwnedByCache = false

  if (stretchable.length) {
    const key = cache ? drawerRefKey(p, res) : undefined
    if (
      cache &&
      cache.key === key &&
      cache.solid &&
      cache.refH !== undefined &&
      pullBottomOf(cache.refH) > zFixedMax + 0.05
    ) {
      refSolid = cache.solid
      refH = cache.refH
      refOwnedByCache = true
    } else {
      const refU = Math.min(...stretchable)
      refH = plan.heights[p.rows.indexOf(refU)]
      const built = buildOne(refH)
      if (cache) {
        // Materialize the lazy boolean once so subsequent height edits warp directly.
        built.status()
        disposeDrawersRefCache(cache)
        cache.key = key
        cache.refH = refH
        cache.solid = built
        refSolid = built
        refOwnedByCache = true
      } else {
        refSolid = s.own(built)
      }
    }
  } else if (cache) {
    disposeDrawersRefCache(cache)
  }

  const out = new Map<number, Manifold>()
  for (const u of distinctU) {
    const h = plan.heights[p.rows.indexOf(u)]
    if (refSolid && Math.abs(h - refH) < 1e-9) {
      out.set(
        u,
        refOwnedByCache ? s.own(refSolid.translate([0, 0, 0])) : refSolid
      )
    } else if (refSolid && pullBottomOf(h) > zFixedMax + 0.05) {
      const dz = h - refH
      out.set(
        u,
        s.own(
          refSolid.warpBatch((verts) => {
            for (let i = 2; i < verts.length; i += 3)
              if (verts[i] > zCut) verts[i] += dz
          })
        )
      )
    } else {
      out.set(u, s.own(buildOne(h)))
    }
  }
  return out
}

/** Front towards −Y. The wall ring starts halfway down the floor so the union shares no horizontal face. The caller owns it. */
export function buildDrawer(
  wasm: ManifoldToplevel,
  p: DrawersParams,
  u: number,
  res: Resolution,
  floor?: Manifold
): Manifold {
  if (!floor) {
    return scoped((s) => s.keep(buildDrawerTemplates(wasm, s, p, [u], res).get(u)!))
  }
  const { Manifold } = wasm
  const plan = drawersPlan(p)
  const h = plan.heights[p.rows.indexOf(u)]
  const dw = p.drawerWall
  return scoped((s) => {
    const z0 = plan.floorTop / 2
    const shell = s.own(
      roundedPrism(wasm, plan.outerW, plan.outerD, plan.outerRadius, z0, h, res)
    )
    const yf = -plan.outerD / 2
    // Reaches half into the front wall so the union never shares a face with it.
    const e = dw / 2
    const top = h - PULL_DROP
    const pull = prismYZ(
      wasm,
      s,
      [
        [yf + e, top],
        [yf - p.handleDepth, top],
        [yf - p.handleDepth, top - dw],
        [yf + e, top - dw - p.handleDepth - e],
      ],
      plan.handleW
    )
    const cavity = s.own(
      roundedPrism(
        wasm,
        plan.innerW,
        plan.innerD,
        BASEPLATE_OUTER_RADIUS,
        z0 - 1,
        h + 1,
        res
      )
    )
    const ring = s.own(
      s
        .own(Manifold.union([shell, pull]))
        .subtract(
          s.own(Manifold.union([cavity, ...stopChamfers(wasm, s, p, plan)]))
        )
    )
    return s.keep(s.own(Manifold.union([floor, ring])))
  })
}

/** Front towards −Y, as assembled. The caller owns it. */
export function buildChest(wasm: ManifoldToplevel, p: DrawersParams): Manifold {
  const { Manifold } = wasm
  const plan = drawersPlan(p)
  const { bayW, bayD, front } = plan
  const cw = p.chestWall
  return scoped((s) => {
    const box = s.own(
      s
        .own(Manifold.cube([plan.chestW, plan.chestD, plan.chestH], true))
        .translate([0, 0, plan.chestH / 2])
    )
    const bays = new Map<number, Manifold>()
    const cutters: Manifold[] = []
    for (let r = 0; r < p.rows.length; r++) {
      const hb = plan.bayH[r]
      let bay = bays.get(hb)
      if (!bay) {
        // 1 mm out of the front so the opening never shares the front plane.
        bay = s.own(
          s
            .own(Manifold.cube([bayW, bayD + 1, hb]))
            .translate([-bayW / 2, front - 1, 0])
        )
        bays.set(hb, bay)
      }
      for (const x of plan.colX)
        cutters.push(s.own(bay.translate([x, 0, plan.rowZ[r]])))
    }
    if (p.railWidth > 0) {
      const w = bayW - 2 * p.railWidth
      const depth = bayD - p.railWidth + 1
      // Each shelf's middle, from the bay below to the bay above (overlapping both by 0.5).
      for (let r = 1; r < p.rows.length; r++) {
        const z0 = plan.rowZ[r] - cw - 0.5
        const slot = s.own(
          s
            .own(Manifold.cube([w, depth, cw + 1]))
            .translate([-w / 2, front - 1, z0])
        )
        for (const x of plan.colX)
          cutters.push(s.own(slot.translate([x, 0, 0])))
      }
    }
    let cut = s.own(Manifold.union(cutters))
    if (p.stop) {
      // Legs stopHeight + clearance, so the drawer's side meets stopHeight of it; the catch face is bevelled 45° in
      // plan so the chest, printed on its back, makes it a 45° overhang.
      const a = p.stopHeight + p.chestClearance
      const xr = bayW / 2
      const section: [number, number][] = [
        [xr - a - 1, -1],
        [xr + 1, -1],
        [xr + 1, a + 1],
      ]
      const rear = (x: number) =>
        front + STOP_WEDGE_LENGTH + (x - (xr - p.chestClearance))
      const wedge = s.own(
        Manifold.hull([
          ...section.map(([x, z]): [number, number, number] => [
            x,
            front - 2,
            z,
          ]),
          ...section.map(([x, z]): [number, number, number] => [x, rear(x), z]),
        ])
      )
      const pair = s.own(
        Manifold.union([wedge, s.own(wedge.mirror([1, 0, 0]))])
      )
      const kept: Manifold[] = []
      for (let r = 0; r < p.rows.length; r++)
        for (const x of plan.colX)
          kept.push(s.own(pair.translate([x, 0, plan.rowZ[r]])))
      cut = s.own(cut.subtract(s.own(Manifold.union(kept))))
    }
    return s.keep(s.own(box.subtract(cut)))
  })
}

export interface DrawersSummary {
  chest: { w: number; d: number; h: number }
  drawer: { w: number; d: number }
  drawers: number
  objects: number
}

export function drawersSummary(p: DrawersParams): DrawersSummary {
  const plan = drawersPlan(p)
  const n = drawerCount(p)
  return {
    chest: { w: plan.chestW, d: plan.chestD, h: plan.chestH },
    drawer: { w: plan.outerW, d: plan.outerD + p.handleDepth },
    drawers: n,
    objects: n + 1,
  }
}
