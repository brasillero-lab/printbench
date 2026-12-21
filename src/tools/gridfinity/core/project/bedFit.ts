// A part fits as it is or turned 90° (packBeds' two orientations); the encoder re-checks the final list, connectors included.
import { baseplateSplit, plateGridChecks, type BaseplateBuild } from "@/tools/gridfinity/core/baseplate"
import { binEnvelope } from "@/tools/gridfinity/core/bin"
import { couponCrop, couponPlate } from "@/tools/gridfinity/core/clipCoupon"
import { lidEnvelope } from "@/tools/gridfinity/core/lid"
import { drawersPlan, drawersPlannable } from "@/tools/gridfinity/core/drawers"
import type { BedArea } from "@/shared/bed/bedArea"
import { fitsBed, pieceLabel } from "@/tools/gridfinity/core/split"
import type { Message } from "./diagnostics"
import { buildSpec, type PartSpec, type StoredPart } from "./part"
import { preflight } from "./preflight"
import type { PartSet } from "./set"
import { snapshotSpec } from "./snapshot"

export interface Footprint {
  /** pt-BR, with its article: "a caixa". */
  name: string
  w: number
  d: number
  piece?: number
  hint?: string
}

const usable = (p: BedArea) => Number.isFinite(p.bedWidth) && p.bedWidth > 0 && Number.isFinite(p.bedDepth) && p.bedDepth > 0

/** A bin counts its body only: its plates, feet and screws are smaller. */
export function partFootprints(part: PartSpec): Footprint[] {
  if (part.kind === "bin") {
    const e = binEnvelope(part.params)
    return [{ name: "a caixa", w: e.x, d: e.y }]
  }
  if (part.kind === "lid") {
    const e = lidEnvelope(part.params)
    return [{ name: "a tampa", w: e.x, d: e.y }]
  }
  if (part.kind === "drawers") {
    if (!drawersPlannable(part.params)) return []
    const plan = drawersPlan(part.params)
    const hint = "Use menos gavetas, menos colunas ou gavetas menores."
    return [
      { name: "o gaveteiro deitado", w: plan.chestW, d: plan.chestH, hint },
      { name: "a gaveta", w: plan.outerW, d: plan.outerD + part.params.handleDepth, hint },
    ]
  }
  return plateFootprints(part.params)
}

function plateFootprints(p: BaseplateBuild): Footprint[] {
  if (plateGridChecks(p).length) return []
  const plan = baseplateSplit(p)
  const n = plan.pieces.length
  return plan.pieces.map((piece) => ({ name: n > 1 ? `a ${pieceLabel(piece, n)}` : "a base", w: piece.x1 - piece.x0, d: piece.y1 - piece.y0, piece: piece.number }))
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
      return { name: `a metade ${piece.number} do kit`, w, d }
    }),
    { bedWidth: plate.bedWidth, bedDepth: plate.bedDepth }
  )
}

export function misfitMessage(f: Footprint, bedArea: BedArea, others = 0): Message {
  return {
    key: "project.bed",
    values: { name: f.name, w: f.w, d: f.d, bedW: bedArea.bedWidth, bedD: bedArea.bedDepth, others, ...(f.hint ? { hint: f.hint } : {}) },
  }
}

export function setMisfits(set: PartSet, bedArea: BedArea): Footprint[] {
  return set.entries.flatMap((e) =>
    partMisfits(snapshotSpec(e.part), bedArea).map((f) => ({ ...f, name: f.piece !== undefined && f.name !== "a base" ? `${f.name} de “${e.part.name}”` : `a peça “${e.part.name}”` }))
  )
}
