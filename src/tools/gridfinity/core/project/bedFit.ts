// A part fits as it is or turned 90° (packBeds' two orientations); the encoder re-checks the final list, connectors included.
import { baseplateSplit, plateGridChecks, type BaseplateBuild } from "@/tools/gridfinity/core/baseplate"
import { binEnvelope } from "@/tools/gridfinity/core/bin"
import { couponCrop, couponPlate } from "@/tools/gridfinity/core/clipCoupon"
import { lidEnvelope } from "@/tools/gridfinity/core/lid"
import { drawersPlan, drawersPlannable } from "@/tools/gridfinity/core/drawers"
import type { BedArea } from "@/shared/bed/bedArea"
import { formatCount, formatNumber } from "@/shared/format"
import { message, type Message } from "@/shared/message"
import { fitsBed } from "@/tools/gridfinity/core/split"
import { buildSpec, type PartSpec, type StoredPart } from "./part"
import { preflight } from "./preflight"
import type { PartSet } from "./set"
import { snapshotSpec } from "./snapshot"

/** What a misfit message names: a part kind, a plate piece, a kit half, or a set entry by its saved name. */
export type MisfitSubject =
  | { kind: "bin" | "lid" | "chest" | "drawer" | "plate" }
  | { kind: "piece"; number: number; total: number; col: number; row: number }
  | { kind: "kitHalf"; number: number }
  | { kind: "part"; name: string }
  | { kind: "partPiece"; name: string; number: number; total: number; col: number; row: number }

export interface Footprint {
  subject: MisfitSubject
  w: number
  d: number
  piece?: number
  /** Drawers: suggest fewer or smaller drawers. */
  hint?: boolean
}

const usable = (p: BedArea) => Number.isFinite(p.bedWidth) && p.bedWidth > 0 && Number.isFinite(p.bedDepth) && p.bedDepth > 0

/** A bin counts its body only: its plates, feet and screws are smaller. */
export function partFootprints(part: PartSpec): Footprint[] {
  if (part.kind === "bin") {
    const e = binEnvelope(part.params)
    return [{ subject: { kind: "bin" }, w: e.x, d: e.y }]
  }
  if (part.kind === "lid") {
    const e = lidEnvelope(part.params)
    return [{ subject: { kind: "lid" }, w: e.x, d: e.y }]
  }
  if (part.kind === "drawers") {
    if (!drawersPlannable(part.params)) return []
    const plan = drawersPlan(part.params)
    return [
      { subject: { kind: "chest" }, w: plan.chestW, d: plan.chestH, hint: true },
      { subject: { kind: "drawer" }, w: plan.outerW, d: plan.outerD + part.params.handleDepth, hint: true },
    ]
  }
  return plateFootprints(part.params)
}

function plateFootprints(p: BaseplateBuild): Footprint[] {
  if (plateGridChecks(p).length) return []
  const plan = baseplateSplit(p)
  const n = plan.pieces.length
  return plan.pieces.map((piece) => ({
    subject: n > 1 ? { kind: "piece" as const, number: piece.number, total: n, col: piece.col + 1, row: piece.row + 1 } : { kind: "plate" as const },
    w: piece.x1 - piece.x0,
    d: piece.y1 - piece.y0,
    piece: piece.number,
  }))
}

export function misfits(footprints: readonly Footprint[], bedArea: BedArea): Footprint[] {
  if (!usable(bedArea)) return []
  return footprints.filter((f) => !fitsBed(f.w, f.d, bedArea.bedWidth, bedArea.bedDepth))
}

export function partMisfits(stored: StoredPart, bedArea: BedArea): Footprint[] {
  if (preflight(stored).length) return []
  return misfits(partFootprints(buildSpec(stored, bedArea)), bedArea)
}

/** Each half is its coupon piece cropped to the test pockets (as buildClipCoupon cuts it), not the whole 42 × 84 piece. */
export function kitMisfits(plate: BaseplateBuild): Footprint[] {
  const q = couponPlate(plate)
  const c = couponCrop(q)
  return misfits(
    baseplateSplit(q).pieces.map((piece) => {
      const w = Math.min(piece.x1, c.x1) - Math.max(piece.x0, c.x0)
      const d = Math.min(piece.y1, c.y1) - Math.max(piece.y0, c.y0)
      return { subject: { kind: "kitHalf" as const, number: piece.number }, w, d }
    }),
    { bedWidth: plate.bedWidth, bedDepth: plate.bedDepth }
  )
}

/** "<Subject> mede W × D mm e não cabe na mesa…", plus how many others don't fit and, for drawers, what to change. */
export function misfitMessage(f: Footprint, bedArea: BedArea, others = 0): Message {
  return misfitAt(f, bedArea.bedWidth, bedArea.bedDepth, others)
}

export function misfitAt(f: Pick<Footprint, "subject" | "w" | "d" | "hint">, bedW: number, bedD: number, others = 0): Message {
  const s = f.subject
  const more = others <= 0 ? "none" : others === 1 ? "one" : "many"
  const values: Record<string, string> = { w: formatNumber(f.w), d: formatNumber(f.d), bedW: formatNumber(bedW), bedD: formatNumber(bedD), others: formatCount(others) }
  if (s.kind === "piece" || s.kind === "partPiece") Object.assign(values, { number: String(s.number), total: String(s.total), col: String(s.col), row: String(s.row) })
  if (s.kind === "kitHalf") values.number = String(s.number)
  if (s.kind === "part" || s.kind === "partPiece") values.name = s.name
  if (f.hint && (s.kind === "chest" || s.kind === "drawer" || s.kind === "part")) return message(`gridfinity.project.bed.hint.${s.kind}.${more}`, values)
  return message(`gridfinity.project.bed.plain.${s.kind}.${more}`, values)
}

export function setMisfits(set: PartSet, bedArea: BedArea): Footprint[] {
  return set.entries.flatMap((e) =>
    partMisfits(snapshotSpec(e.part), bedArea).map((f): Footprint => ({ ...f, subject: f.subject.kind === "piece" ? { ...f.subject, kind: "partPiece", name: e.part.name } : { kind: "part", name: e.part.name } }))
  )
}
