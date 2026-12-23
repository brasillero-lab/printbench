import { check, messagesOf, type Check } from "./checks"
import { PartValidationError } from "./errors"
import { message, type Message } from "@/shared/message"
import type { Manifold, ManifoldToplevel } from "manifold-3d"

import { formatMm } from "@/shared/format"
import { scoped } from "@/shared/geometry/scope"
import { roundedPrism, loftSections, type Resolution, type Section } from "@/shared/geometry/shapes"
import { BASEPLATE_PROFILE_HEIGHT, receiverSections } from "./baseplate"
import { FOOT_DIVISIONS, FOOT_STYLES, foot, footCentres, footRecess, footSections, recessDepth, recessSpan, type FootStyle } from "./bin"
import {
  DEFAULT_BASEPLATE_PROFILE_START,
  DEFAULT_LID_FLOOR,
  DEFAULT_LIP_TIP_TRUNCATION,
  DEFAULT_MAGNET_HOLE_DEPTH,
  DEFAULT_MIN_WALL,
  RECESS_RIM,
} from "./conventions"
import { footProfile, interpolate, sectionsProfile, seatHeight } from "./seating"
import {
  BASEPLATE_PROFILE,
  BIN_GAP,
  BIN_OUTER_RADIUS,
  FOOT_HEIGHT,
  HOLE_OFFSET,
  MAGNET_HOLE_DIAMETER,
  PITCH,
  binOuterSize,
} from "./spec"

/**
 * The spec has no lid: every dimension is a convention. Spec feet underneath so it seats like a stacked foot;
 * the receiver meets the envelope 4.4 above its start in a knife edge, so the top is cut `topTruncation` lower.
 */
export type LidTop = "receiver" | "flat"

export const LID_TOPS: readonly LidTop[] = ["receiver", "flat"]

export interface LidParams {
  cellsX: number
  cellsY: number
  footDivision: number
  footStyle: FootStyle
  top: LidTop
  floorTop: number
  profileStart: number
  topTruncation: number
  magnets: boolean
  magnetDepth: number
}

export const DEFAULT_LID: LidParams = {
  cellsX: 2,
  cellsY: 1,
  footDivision: 1,
  footStyle: "solid",
  top: "receiver",
  floorTop: DEFAULT_LID_FLOOR,
  profileStart: DEFAULT_BASEPLATE_PROFILE_START,
  topTruncation: DEFAULT_LIP_TIP_TRUNCATION,
  magnets: true,
  magnetDepth: DEFAULT_MAGNET_HOLE_DEPTH,
}

/** The 4.65 profile less the 0.25 the envelope sits inside the 42 cell (spec): 4.4. */
export const RECEIVER_ENVELOPE_HEIGHT = BASEPLATE_PROFILE_HEIGHT - BIN_GAP / 2

/** Keeps the receiver's vertical: 2.15 − 0.25 = 1.9. */
export const MAX_LID_TRUNCATION = BASEPLATE_PROFILE.upperChamfer - BIN_GAP / 2

export function lidTopZ(p: LidParams): number {
  return p.top === "flat" ? p.floorTop : p.floorTop + p.profileStart + RECEIVER_ENVELOPE_HEIGHT - p.topTruncation
}

export function lidEnvelope(p: LidParams): { x: number; y: number; z: number } {
  return { x: binOuterSize(p.cellsX), y: binOuterSize(p.cellsY), z: lidTopZ(p) }
}

function axisCells(cells: number): number[] {
  const whole = Math.floor(cells + 1e-9)
  const rest = cells - whole
  return [...Array<number>(whole).fill(1), ...(rest > 1e-9 ? [rest] : [])]
}

export interface LidCell {
  x: number
  y: number
  sx: number
  sy: number
}

/** The remainder is a multiple of 42/k, so it lines up with the sub-grid feet. */
export function lidCells(p: Pick<LidParams, "cellsX" | "cellsY">): LidCell[] {
  const along = (cells: number) => {
    let at = (-PITCH * cells) / 2
    return axisCells(cells).map((size) => {
      const centre = at + (PITCH * size) / 2
      at += PITCH * size
      return { centre, size }
    })
  }
  const out: LidCell[] = []
  for (const cx of along(p.cellsX)) for (const cy of along(p.cellsY)) out.push({ x: cx.centre, y: cy.centre, sx: cx.size, sy: cy.size })
  return out
}

export function lidPocketSections(p: LidParams, sx = 1, sy = 1): Section[] {
  return receiverSections(p.profileStart, p.floorTop, [PITCH * sx, PITCH * sy])
}

export function lidMagnetCentres(p: LidParams): [number, number][] {
  if (p.top !== "receiver" || !p.magnets) return []
  const out: [number, number][] = []
  for (const c of lidCells(p)) {
    if (c.sx < 1 - 1e-9 || c.sy < 1 - 1e-9) continue
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) out.push([c.x + sx * HOLE_OFFSET, c.y + sy * HOLE_OFFSET])
  }
  return out
}

/**
 * Computed from the profiles, as on a baseplate. The truncated top keeps the ridges below a multi-cell bin's flat
 * underside. Flat top: nothing locates the bin.
 */
export function seatedFootZOnLid(p: LidParams, bin: { cellsX: number; cellsY: number } = { cellsX: 1, cellsY: 1 }): number {
  if (p.top === "flat") return p.floorTop
  const sections = lidPocketSections(p)
  const top = lidTopZ(p)
  const onChamfers = seatHeight(footProfile(), sectionsProfile([sections]), sections.map((s) => s.z), p.floorTop, top)
  if (bin.cellsX <= 1 && bin.cellsY <= 1) return onChamfers
  return Math.max(onChamfers, top - FOOT_HEIGHT)
}

/** Both profiles are piecewise linear, so the minimum is at a breakpoint. Infinity when the floor is above the feet. */
export function lidFootWall(p: LidParams): number {
  if (p.floorTop >= FOOT_HEIGHT) return Infinity
  const footHalf = footProfile()
  const pocket = lidPocketSections(p).map((s) => ({ z: s.z, half: s.width / 2 }))
  const zs = [...footHalf.map((q) => q.z), ...pocket.map((q) => q.z)].filter((z) => z >= p.floorTop - 1e-12 && z <= FOOT_HEIGHT + 1e-12)
  zs.push(p.floorTop, FOOT_HEIGHT)
  let min = Infinity
  for (const z of zs) {
    const f = interpolate(footHalf, z)
    const r = interpolate(pocket, z)
    if (f !== undefined && r !== undefined) min = Math.min(min, f - r)
  }
  return min
}

const fmt = (v: number) => formatMm(v)

const isWhole = (cells: number) => Math.abs(cells - Math.round(cells)) < 1e-9

export const hasWholeCell = (p: Pick<LidParams, "cellsX" | "cellsY">) => Math.floor(p.cellsX + 1e-9) >= 1 && Math.floor(p.cellsY + 1e-9) >= 1


export type LidCheck = Check<keyof LidParams & string>

export const lidMagnetsActive = (p: Pick<LidParams, "top" | "magnets" | "cellsX" | "cellsY">) => p.top === "receiver" && p.magnets === true && hasWholeCell(p)

export function lidDimensionChecks(p: LidParams): LidCheck[] {
  const out: LidCheck[] = []
  const k = p.footDivision
  if (!FOOT_DIVISIONS.includes(k)) return [check("footDivision", ["footDivision"], message("gridfinity.rules.lid.footDivision"))]
  const onGrid = (v: number) => Number.isFinite(v) && v * k >= 1 - 1e-9 && Math.abs(v * k - Math.round(v * k)) < 1e-9
  if (!onGrid(p.cellsX) || !onGrid(p.cellsY)) {
    return [
      check(
        "cells",
        ["cellsX", "cellsY"],
        k === 1 ? message("gridfinity.rules.lid.cells.whole") : message("gridfinity.rules.lid.cells.fraction", { k: String(k) })
      ),
    ]
  }
  if (!FOOT_STYLES.includes(p.footStyle)) return [check("footStyle", ["footStyle"], message("gridfinity.rules.lid.footStyle"))]
  if (!LID_TOPS.includes(p.top)) return [check("top", ["top"], message("gridfinity.rules.lid.top"))]
  const used: ("floorTop" | "profileStart" | "topTruncation" | "magnetDepth")[] = p.top === "flat" ? ["floorTop"] : ["floorTop", "profileStart", "topTruncation", ...(lidMagnetsActive(p) ? (["magnetDepth"] as const) : [])]
  for (const key of used) {
    if (!Number.isFinite(p[key])) out.push(check(`value.${key}`, [key], message(`gridfinity.rules.lid.value.${key}`)))
  }
  if (out.length) return out

  if (p.top === "flat") {
    // The block above the feet ties them together.
    if (p.floorTop - FOOT_HEIGHT < DEFAULT_MIN_WALL - 1e-9) {
      out.push(
        check(
          "flatTop",
          ["floorTop"],
          message("gridfinity.rules.lid.flatTop", { wall: fmt(DEFAULT_MIN_WALL), z: fmt(FOOT_HEIGHT + DEFAULT_MIN_WALL) })
        )
      )
    }
    return out
  }

  if (!(p.profileStart >= 0)) out.push(check("profileStart", ["profileStart"], message("gridfinity.rules.lid.profileStart")))
  if (!(p.topTruncation > 0 && p.topTruncation <= MAX_LID_TRUNCATION + 1e-9)) {
    out.push(check("topTruncation", ["topTruncation"], message("gridfinity.rules.lid.topTruncation", { max: fmt(MAX_LID_TRUNCATION) })))
  }
  if (!(p.floorTop > 0)) out.push(check("floor", ["floorTop"], message("gridfinity.rules.lid.floor")))
  if (out.length) return out

  if (k > 1) {
    // A whole-cell pocket spans the gaps between sub-grid feet: it needs the block above them as its floor.
    if (p.floorTop - FOOT_HEIGHT < DEFAULT_MIN_WALL - 1e-9) {
      out.push(
        check(
          "subFloor",
          ["floorTop", "footDivision"],
          message("gridfinity.rules.lid.subFloor", { wall: fmt(DEFAULT_MIN_WALL), z: fmt(FOOT_HEIGHT + DEFAULT_MIN_WALL) })
        )
      )
    }
  } else {
    const wall = lidFootWall(p)
    if (wall < DEFAULT_MIN_WALL - 1e-9) {
      out.push(
        check(
          "footWall",
          ["floorTop"],
          message("gridfinity.rules.lid.footWall", { floor: fmt(p.floorTop), wall: fmt(Math.max(0, wall)), min: fmt(DEFAULT_MIN_WALL) })
        )
      )
    }
  }
  return out
}

/** Independent of the other checks, so a repair for one never uncovers another. */
export function lidRecessChecks(p: LidParams): LidCheck[] {
  if (p.footStyle !== "recessed" || !FOOT_DIVISIONS.includes(p.footDivision)) return []
  if (recessSpan(p) <= 1e-9) {
    return [check("foot", ["footStyle", "footDivision"], message("gridfinity.rules.lid.recess.foot", { rim: fmt(RECESS_RIM) }))]
  }
  const roof = recessDepth(p) + DEFAULT_MIN_WALL
  // A flat top and subdivided feet already need a higher floor.
  if (p.top === "flat" || p.footDivision > 1 || !(p.floorTop > 0) || p.floorTop >= roof - 1e-9) return []
  return [
    check(
      "roof",
      ["floorTop", "footStyle"],
      message("gridfinity.rules.lid.recess.roof", { z: fmt(roof), wall: fmt(DEFAULT_MIN_WALL) })
    ),
  ]
}

/** Constant time: no cell layout. */
export function lidMagnetChecks(p: LidParams): LidCheck[] {
  if (!lidMagnetsActive(p)) return []
  if (!(p.magnetDepth > 0)) return [check("depth", ["magnetDepth"], message("gridfinity.rules.lid.magnet.depth"))]
  const bottom = p.floorTop - p.magnetDepth
  const min = lidMagnetMinBottom(p)
  if (bottom >= min - 1e-9) return []
  if (p.footStyle === "recessed" && lidMagnetMinBottom({ ...p, footStyle: "solid" }) < min - 1e-9) {
    return [
      check(
        "recess",
        ["magnetDepth", "floorTop", "footStyle"],
        message("gridfinity.rules.lid.magnet.recess", { bottom: fmt(bottom), min: fmt(Math.ceil(min * 100 - 1e-6) / 100) })
      ),
    ]
  }
  return [
    check(
      "floor",
      ["magnetDepth", "floorTop"],
      min > FOOT_HEIGHT
        ? message("gridfinity.rules.lid.magnet.gap", { bottom: fmt(bottom), wall: fmt(DEFAULT_MIN_WALL), min: fmt(min) })
        : message("gridfinity.rules.lid.magnet.floor", { bottom: fmt(Math.max(0, bottom)), min: fmt(DEFAULT_MIN_WALL) })
    ),
  ]
}

export const lidDimensionErrors = (p: LidParams): Message[] => messagesOf(lidDimensionChecks(p))
export const lidMagnetErrors = (p: LidParams): Message[] => messagesOf(lidMagnetChecks(p))

export function lidErrors(p: LidParams): Message[] {
  const dims = lidDimensionErrors(p)
  return [...dims, ...messagesOf(lidRecessChecks(p)), ...(dims.length ? [] : lidMagnetErrors(p))]
}

/**
 * 0.9 of skin under it: the foot's bottom when the hole fits in one foot with 0.9 around it, else the block above the
 * sub-grid feet (4.75 + 0.9). Holes are symmetric at (±13, ±13), so one check covers them all.
 */
export function lidMagnetMinBottom(p: LidParams): number {
  const solid = solidMagnetMinBottom(p)
  return p.footStyle === "recessed" ? Math.max(solid, recessMagnetMinBottom(p)) : solid
}

/** Keeps 0.9 between the hole and the nearest foot's recess, at the hole's point closest to that foot's centre. */
function recessMagnetMinBottom(p: LidParams): number {
  const corner = Math.abs(HOLE_OFFSET - nearestFoot(p.footDivision)) - MAGNET_HOLE_DIAMETER / 2 / Math.SQRT2
  const slope = recessSpan(p, 0) / 2 - corner
  // Two 45° faces meet under that point: a vertical gap g leaves g·√(2/3) to their edge.
  return Math.min(recessDepth(p) + DEFAULT_MIN_WALL, slope + DEFAULT_MIN_WALL * Math.sqrt(1.5))
}

function nearestFoot(k: number): number {
  const pitch = PITCH / k
  const centres = Array.from({ length: k }, (_, i) => -PITCH / 2 + (i + 0.5) * pitch)
  return centres.reduce((a, b) => (Math.abs(b - HOLE_OFFSET) < Math.abs(a - HOLE_OFFSET) ? b : a))
}

function solidMagnetMinBottom(p: LidParams): number {
  const k = p.footDivision
  const o = Math.abs(HOLE_OFFSET - nearestFoot(k))
  const r = MAGNET_HOLE_DIAMETER / 2
  const fits = (z: number) => {
    const half = interpolate(footSections(k).map((sec) => ({ z: sec.z, half: sec.width / 2 })), z)!
    const rc = interpolate(footSections(k).map((sec) => ({ z: sec.z, half: sec.radius })), z)!
    const q = o - (half - rc)
    const sdf = q > 0 ? Math.SQRT2 * q - rc : q - rc
    return sdf <= -(r + DEFAULT_MIN_WALL) + 1e-9
  }
  // Feet widen upwards; none below the foot top means over the gap.
  if (fits(DEFAULT_MIN_WALL)) return DEFAULT_MIN_WALL
  if (!fits(FOOT_HEIGHT)) return FOOT_HEIGHT + DEFAULT_MIN_WALL
  let lo = DEFAULT_MIN_WALL
  let hi = FOOT_HEIGHT
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2
    if (fits(mid)) hi = mid
    else lo = mid
  }
  return Math.round(hi * 1e9) / 1e9
}

export function lidSummary(p: LidParams): Message[] {
  const out = [message("gridfinity.rules.lid.summary.feet")]
  const top = lidTopZ(p)
  const above = top - 0.35
  if (p.top === "flat") {
    out.push(message("gridfinity.rules.lid.summary.flat", { top: fmt(top), above: fmt(above) }))
    return out
  }
  out.push(
    message("gridfinity.rules.lid.summary.receiver", { seat: fmt(seatedFootZOnLid(p)), above: fmt(seatedFootZOnLid(p) - 0.35), top: fmt(top) })
  )
  if (!isWhole(p.cellsX) || !isWhole(p.cellsY)) {
    out.push(message(p.magnets ? "gridfinity.rules.lid.summary.fractionNoMagnets" : "gridfinity.rules.lid.summary.fraction"))
  }
  return out
}

const circleSegments = (res: Resolution) => 4 * Math.ceil(360 / res.arcStepDeg / 4)

/** Numeric overlap through the top face, short of the full cell so neighbouring pockets stay apart and their union is cheap. */
const POCKET_OVERSHOOT = 0.5

function capSections(sections: readonly Section[], zCap: number): Section[] {
  const k = sections.findIndex((s) => s.z >= zCap)
  if (k <= 0) return [...sections]
  const a = sections[k - 1]
  const b = sections[k]
  const f = (zCap - a.z) / (b.z - a.z)
  const lerp = (u: number, v: number) => u + f * (v - u)
  return [...sections.slice(0, k), { z: zCap, width: lerp(a.width, b.width), depth: lerp(a.depth, b.depth), radius: lerp(a.radius, b.radius) }]
}

/** Centred on the origin. The caller owns it. */
function cellCutter(wasm: ManifoldToplevel, p: LidParams, sx: number, sy: number, res: Resolution): Manifold {
  const { Manifold } = wasm
  return scoped((s) => {
    const pocket = s.own(loftSections(wasm, capSections(lidPocketSections(p, sx, sy), lidTopZ(p) + POCKET_OVERSHOOT), res))
    const whole = sx > 1 - 1e-9 && sy > 1 - 1e-9
    if (!p.magnets || !whole) return s.keep(pocket)
    const r = MAGNET_HOLE_DIAMETER / 2
    const hole = s.own(s.own(Manifold.cylinder(p.magnetDepth + 1, r, r, circleSegments(res))).translate([0, 0, p.floorTop - p.magnetDepth]))
    const holes = [-1, 1].flatMap((ix) => [-1, 1].map((iy) => s.own(hole.translate([ix * HOLE_OFFSET, iy * HOLE_OFFSET, 0]))))
    return s.keep(s.own(Manifold.union([pocket, ...holes])))
  })
}

/** Feet at z = 0, centred in XY. Throws on invalid parameters. The caller owns the result. */
export function buildLid(wasm: ManifoldToplevel, p: LidParams, res: Resolution): Manifold {
  const errors = lidErrors(p)
  if (errors.length) throw new PartValidationError(errors)
  const { Manifold } = wasm
  return scoped((s) => {
    const plainFoot = s.own(foot(wasm, res, p.footDivision))
    const oneFoot = p.footStyle === "recessed" ? s.own(plainFoot.subtract(s.own(footRecess(wasm, res, p.footDivision)))) : plainFoot
    const feet = footCentres(p).map(([x, y]) => s.own(oneFoot.translate([x, y, 0])))
    const env = lidEnvelope(p)
    const body = s.own(roundedPrism(wasm, env.x, env.y, BIN_OUTER_RADIUS, FOOT_HEIGHT, env.z, res))
    const outer = s.own(Manifold.union([...feet, body]))
    if (p.top === "flat") return s.keep(outer)

    const templates = new Map<string, Manifold>()
    const cutters = lidCells(p).map((c) => {
      const key = `${c.sx}/${c.sy}`
      let t = templates.get(key)
      if (!t) {
        t = s.own(cellCutter(wasm, p, c.sx, c.sy, res))
        templates.set(key, t)
      }
      return s.own(t.translate([c.x, c.y, 0]))
    })
    const cut = s.own(Manifold.union(cutters))
    return s.keep(s.own(outer.subtract(cut)))
  })
}
