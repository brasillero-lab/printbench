import type { ManifoldToplevel } from "manifold-3d"

import { scoped } from "@/shared/geometry/scope"
import { trayGrooveLength } from "./connector"
import { TRAY_LIMITS } from "./conventions"
import { cupCentresY, type TrayParams } from "./params"
import { centred, CUT_MARGIN, endCap, layAlongY, meshPieces, startCap, unit, type Piece, type PieceCut, type Placement } from "./pieces"
import { buildTray } from "./tray"

/** Cut from a one-cup reference tray (cupless without cups); length and cup count only re-place them. */

export type TrayPiece = "capStart" | "capEnd" | "cup" | "plain"

export interface TrayPieceFrame {
  refLength: number
  /** Past it the profile along Y is constant (straight sides, open grooves). */
  cap: number
  /** The cup's radius at its rounded rim; 0 without cups. */
  reach: number
}

export interface TrayPieces extends TrayPieceFrame {
  meshes: Partial<Record<TrayPiece, Piece>>
}

/** mm, each side of the reference cup. */
const REF_PLAIN = 4

export function trayPieceFrame(t: TrayParams): TrayPieceFrame {
  // The rounded corner or the closed groove end.
  const grooveEnd = t.length / 2 - trayGrooveLength(t) / 2
  const cap = Math.max(t.cornerRadius, grooveEnd) + CUT_MARGIN
  const reach = t.cupCount > 0 ? t.cupDiameter / 2 + t.cupRimRadius + CUT_MARGIN : 0
  // A cupless reference could be shorter than validation accepts.
  return { refLength: Math.max(2 * (cap + REF_PLAIN + reach), TRAY_LIMITS.length[0]), cap, reach }
}

export function trayReferenceParams(t: TrayParams, f: TrayPieceFrame): TrayParams {
  return { ...t, length: f.refLength, cupCount: f.reach > 0 ? 1 : 0 }
}

export function trayCuts(f: TrayPieceFrame): Partial<Record<TrayPiece, PieceCut>> {
  const half = f.refLength / 2
  const ends = { capStart: startCap(f.refLength, f.cap), capEnd: endCap(f.refLength, f.cap) }
  if (f.reach === 0) return { ...ends, plain: unit(-half + f.cap, half - f.cap) }
  return { ...ends, cup: centred(0, f.reach), plain: unit(f.reach, half - f.cap) }
}

export function buildTrayPieces(wasm: ManifoldToplevel, t: TrayParams): TrayPieces {
  const f = trayPieceFrame(t)
  return scoped((s) => {
    const reference = s.own(buildTray(wasm, trayReferenceParams(t, f), "preview"))
    return { ...f, meshes: meshPieces(wasm, reference, trayCuts(f)) }
  })
}

/** Everything but length and cup count; without cups the (disabled) cup settings don't count either. */
export function trayPiecesKey(t: TrayParams): string {
  const { length: _length, cupCount, cupDiameter, cupDepth, cupRimRadius, ...shape } = t
  void _length
  return JSON.stringify(cupCount > 0 ? { ...shape, cupDiameter, cupDepth, cupRimRadius } : shape)
}

/** Null when a cup would reach into an end cap (build it directly). */
export function trayPlacements(f: TrayPieceFrame, t: TrayParams): Placement<TrayPiece>[] | null {
  return layAlongY<TrayPiece>(t.length, f.cap, f.reach, cupCentresY(t), {
    capStart: "capStart",
    capEnd: "capEnd",
    plain: "plain",
    section: () => "cup",
  })
}
