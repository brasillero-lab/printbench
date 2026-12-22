import type { Message } from "@/shared/message"
import { PartValidationError } from "./errors"
import type { Manifold, ManifoldToplevel } from "manifold-3d"

import { Scope } from "@/shared/geometry/scope"
import type { Resolution } from "@/shared/geometry/shapes"
import type { Affine } from "@/shared/geometry/stl"
import {
  baseplateMountHoles,
  baseplateParamErrors,
  baseplateSplit,
  beginPlateBuild,
  buildPlateSolid,
  endPlateBuild,
  lightSaving,
  occupiedMask,
  type BaseplateBuild,
  type PlateValidation,
  type BaseplateParams,
  type PlateRegion,
  type PlateSolidCache,
} from "./baseplate"
import { jointCutBox, jointCutters, jointHardware, jointInserts, planJoints, PRINTED, seamCutters, type Joint, type JointPlan } from "./joints"
import { grow } from "./obstacles"
import { weightedSeatErrors } from "./weightedChecks"
import { pieceLabel, type Piece, type SplitPlan } from "./split"

export interface BedPlacement {
  bed: number
  transform: Affine
}

export interface BaseplatePart {
  /** "piece:<i>", "band:<from>-<to>", "connector:<k>" or "clip:<tag>"; the worker's manifest checks it apart from mesh identity. */
  key: string
  name: string
  solid: Manifold
  transform?: Affine
  bed?: BedPlacement
  role: "piece" | "connector" | "hardware"
  /** Checkerboard, so seams show in the preview. */
  tone?: number
  /** mm³ */
  saved?: number
  cells?: readonly number[]
}

/** Layout only, not a dimension. */
export const PACK_GAP = 5
const BED_GAP = 20

export function baseplateErrors(p: BaseplateBuild, opts: PlateValidation = {}): Message[] {
  const base = baseplateParamErrors(p, opts)
  if (base.length) return base
  const seats = weightedSeatErrors(p)
  if (seats.length) return seats
  return planJoints(p).errors
}

export interface BaseplateSummary {
  plan: SplitPlan
  joints: JointPlan
  tooBig: string[]
  printed: number
  hardware: Message | null
}

export function baseplateSummary(p: BaseplateBuild): BaseplateSummary {
  const plan = baseplateSplit(p)
  const joints = planJoints(p, plan)
  const n = plan.pieces.length
  const printed = PRINTED[joints.ctx.method]
  return {
    plan,
    joints,
    tooBig: plan.pieces.filter((x) => !x.fits).map((x) => pieceLabel(x, n)),
    printed: printed ? joints.joints.length : 0,
    hardware: printed ? null : jointHardware(p, joints.joints.length),
  }
}

const CONNECTOR_NAMES: Record<Joint["method"], string> = {
  butterfly: "Borboleta",
  clip: "Clipe",
  pins: "Pino de filamento",
  screws: "Parafuso M3",
}

export interface PackItem {
  /** mm */
  w: number
  d: number
}

export interface Packed {
  bed: number
  x: number
  y: number
  rotated: boolean
  fits: boolean
}

/** Shelf packing; callers pass items largest first. No gap to the bed edges. */
export function packBeds(items: readonly PackItem[], bedW: number, bedD: number, gap: number): Packed[] {
  const EPS = 1e-6
  interface Shelf {
    y: number
    h: number
    x: number
  }
  const beds: { shelves: Shelf[]; top: number }[] = []
  const out: Packed[] = []
  const tryBed = (bed: { shelves: Shelf[]; top: number }, w: number, d: number): { x: number; y: number } | null => {
    for (const s of bed.shelves) {
      if (d <= s.h + EPS && s.x + (s.x > 0 ? gap : 0) + w <= bedW + EPS) {
        const x = s.x + (s.x > 0 ? gap : 0)
        s.x = x + w
        return { x, y: s.y }
      }
    }
    const y = bed.top + (bed.shelves.length ? gap : 0)
    if (w <= bedW + EPS && y + d <= bedD + EPS) {
      bed.shelves.push({ y, h: d, x: w })
      bed.top = y + d
      return { x: 0, y }
    }
    return null
  }
  for (const it of items) {
    const orients: [number, number, boolean][] = [
      [it.w, it.d, false],
      [it.d, it.w, true],
    ]
    const fitting = orients.filter(([w, d]) => w <= bedW + EPS && d <= bedD + EPS)
    if (!fitting.length) {
      beds.push({ shelves: [], top: bedD })
      out.push({ bed: beds.length - 1, x: 0, y: 0, rotated: false, fits: false })
      continue
    }
    let done = false
    for (let b = 0; b < beds.length && !done; b++) {
      for (const [w, d, rotated] of fitting) {
        const at = tryBed(beds[b], w, d)
        if (at) {
          out.push({ bed: b, ...at, rotated, fits: true })
          done = true
          break
        }
      }
    }
    if (!done) {
      beds.push({ shelves: [], top: 0 })
      const [w, d, rotated] = fitting[0]
      const at = tryBed(beds[beds.length - 1], w, d)!
      out.push({ bed: beds.length - 1, ...at, rotated, fits: true })
    }
  }
  return out
}

export function batchOffsets(packed: readonly Packed[], sizes: readonly PackItem[], bedW: number): number[] {
  const width: number[] = []
  packed.forEach((pk, k) => {
    const w = pk.rotated ? sizes[k].d : sizes[k].w
    width[pk.bed] = Math.max(width[pk.bed] ?? bedW, pk.x + w)
  })
  const offsets: number[] = []
  let x = 0
  for (let b = 0; b < width.length; b++) {
    offsets[b] = x
    x += (width[b] ?? bedW) + BED_GAP
  }
  return offsets
}

export function placement(bb: Box3, x: number, y: number, rotated: boolean): Affine {
  if (!rotated) return [1, 0, 0, 0, 1, 0, 0, 0, 1, x - bb.min[0], y - bb.min[1], -bb.min[2]]
  // Rows map x → y and y → −x (3MF row vectors, determinant +1).
  return [0, 1, 0, -1, 0, 0, 0, 0, 1, x + bb.max[1], y - bb.min[0], -bb.min[2]]
}

export function layoutForBeds(parts: BaseplatePart[], bedW: number, bedD: number): void {
  layoutBoxesForBeds(parts.map((p) => ({ part: p, box: p.solid.boundingBox() })), bedW, bedD)
}

export interface Box3 {
  min: ArrayLike<number>
  max: ArrayLike<number>
}

export function layoutBoxesForBeds(
  items: readonly { part: { role?: string; transform?: Affine; bed?: BedPlacement }; box: Box3 }[],
  bedW: number,
  bedD: number
): void {
  const kept = items.filter((x) => x.part.role !== "hardware")
  const exported = kept.map((x) => x.part)
  const boxes = kept.map((x) => x.box)
  const sizes = boxes.map((bb) => ({ w: bb.max[0] - bb.min[0], d: bb.max[1] - bb.min[1] }))
  const order = sizes
    .map((_, i) => i)
    .sort((a, b) => Number(exported[a].role !== "piece") - Number(exported[b].role !== "piece") || sizes[b].w * sizes[b].d - sizes[a].w * sizes[a].d)
  const packed = packBeds(order.map((i) => sizes[i]), bedW, bedD, PACK_GAP)
  const offsets = batchOffsets(packed, order.map((i) => sizes[i]), bedW)
  order.forEach((i, k) => {
    const pk = packed[k]
    const t = placement(boxes[i], pk.x, pk.y, pk.rotated)
    exported[i].bed = { bed: pk.bed, transform: t }
    const shifted = [...t] as Affine
    shifted[9] += offsets[pk.bed]
    exported[i].transform = shifted
  })
}

/** Indices in plan / joint order; all when absent. */
export interface PlateSelection {
  pieces?: readonly number[]
  connectors?: readonly number[]
  /** Cells [from, to) along `axis`: a parallel worker's tile of an unsplit plate's preview. */
  band?: { axis: "x" | "y"; from: number; to: number }
}

export function pieceRegion(piece: Piece): PlateRegion {
  return { cells: piece.cells }
}

/** The caller owns every returned solid. A partial build leaves export placements to layoutForBeds after gathering. */
export function buildBaseplateParts(
  wasm: ManifoldToplevel,
  p: BaseplateBuild,
  res: Resolution,
  options: { preview?: boolean; cache?: PlateSolidCache; select?: PlateSelection } = {}
): BaseplatePart[] {
  const errors = baseplateErrors(p, { allowIslands: options.preview })
  if (errors.length) throw new PartValidationError(errors)
  const plan = baseplateSplit(p)
  const jp = planJoints(p, plan)
  const { ctx } = jp
  const holes = baseplateMountHoles(p, plan)
  const n = plan.pieces.length
  const pieceIds = options.select?.pieces ?? plan.pieces.map((_, i) => i)
  const printed = PRINTED[ctx.method]
  const withConnectors = !!(printed || options.preview)
  const connectorIds = withConnectors ? (options.select?.connectors ?? jp.joints.map((_, k) => k)) : []
  const parts: BaseplatePart[] = []
  const s = new Scope()
  if (options.cache) beginPlateBuild(options.cache)
  try {
    const building = new Set(pieceIds.map((i) => plan.pieces[i].number))
    const cutters = jointCutters(
      wasm,
      ctx,
      jp.joints.filter((j) => building.has(ctx.seams[j.seam].a.number) || building.has(ctx.seams[j.seam].b.number)),
      res
    ).map((m) => s.own(m))
    // Clips: first-layer chamfers on the lower seam edges.
    for (const [k, m] of seamCutters(wasm, ctx).entries()) {
      const seam = ctx.seams[k]
      if (building.has(seam.a.number) || building.has(seam.b.number)) cutters.push(s.own(m))
      else m.delete()
    }
    const band = options.select?.band
    // Lightweight padding stays solid around every connector.
    const keep = p.lightweight ? jp.joints.map((j) => grow(jointCutBox(ctx, j), p.minWall)) : []
    for (const i of pieceIds) {
      const piece = plan.pieces[i]
      const region = n > 1 ? pieceRegion(piece) : band ? bandRegion(p, band) : undefined
      const solid = buildPlateSolid(wasm, p, res, holes, cutters, options.cache, region, keep)
      parts.push({
        key: band ? `band:${band.from}-${band.to}` : `piece:${i}`,
        name: n > 1 ? pieceLabel(piece, n) : "",
        solid,
        role: "piece",
        tone: (piece.col + piece.row) % 2,
        cells: region ? region.cells : piece.cells,
        ...(p.lightweight ? { saved: lightSaving(wasm, p, res, holes, region, keep) } : {}),
      })
    }

    // Parts own each connector as soon as it is built.
    const total = jp.joints.length
    const joints = connectorIds.map((k) => jp.joints[k])
    const first = parts.length
    // Exports get clips turned to print on end (their spring profile on the bed); previews show everything in place.
    for (const solid of jointInserts(wasm, ctx, joints, res, { orient: options.preview ? "place" : "print", cache: options.cache })) parts.push({ key: "", name: "", solid, role: "connector" })
    joints.forEach((j, idx) => {
      const k = connectorIds[idx]
      const part = parts[first + idx]
      part.key = `connector:${k}`
      part.name = `${CONNECTOR_NAMES[j.method]} ${k + 1}/${total}`
      part.role = printed ? "connector" : "hardware"
    })
    if (!options.preview && !options.select) layoutForBeds(parts, ...bedSize(p))
    return parts
  } catch (e) {
    for (const part of parts) part.solid.delete()
    throw e
  } finally {
    if (options.cache) endPlateBuild(options.cache)
    s.dispose()
  }
}

function bandRegion(p: BaseplateParams, band: NonNullable<PlateSelection["band"]>): PlateRegion {
  const on = occupiedMask(p)
  const cells: number[] = []
  for (let iy = 0; iy < p.cellsY; iy++) {
    for (let ix = 0; ix < p.cellsX; ix++) {
      const k = band.axis === "x" ? ix : iy
      const i = iy * p.cellsX + ix
      if (k >= band.from && k < band.to && on[i]) cells.push(i)
    }
  }
  return { cells }
}

/** Without a bed (split off, size not given), one unbounded bed. */
export function bedSize(p: BaseplateBuild): [number, number] {
  return p.bedWidth > 0 && p.bedDepth > 0 ? [p.bedWidth, p.bedDepth] : [1e6, 1e6]
}
