import type { ManifoldToplevel } from "manifold-3d"

import { scoped } from "@/shared/geometry/scope"
import { buildChainTemplate, chainLayoutX, type ChainTemplateKind } from "./chain"
import { GROOVE_END_LAND } from "./conventions"
import { stationPositionsY } from "./hinge"
import { chainDims, type ChainParams } from "./params"
import { centred, CUT_MARGIN, endCap, layAlongY, meshPieces, startCap, turnedZ, unit, type Piece, type PieceCut, type Placement } from "./pieces"

/** Cut from a reference flap with the same cross-sections and two stations; length, bar count and hinges per bar only re-place them. */

export const BAR_PIECES = ["capStart", "capEnd", "station0", "station1", "plain"] as const
export type BarPiece = (typeof BAR_PIECES)[number]
/** `"<template>:<piece>"` */
export type ChainPieceKey = `${0 | 1 | 2}:${BarPiece}`

export interface ChainPieceFrame {
  refLength: number
  /** Fits the closed groove land and the rail's end (2 + rail clearance). */
  cap: number
  /** Half-length along Y of everything a station adds or cuts. */
  reach: number
}

export interface ChainPieces extends ChainPieceFrame {
  meshes: Partial<Record<ChainPieceKey, Piece>>
}

export function chainPieceFrame(p: ChainParams): ChainPieceFrame {
  const cap = GROOVE_END_LAND + p.railClearance + CUT_MARGIN
  // The Original pocket ends at reliefOuterY: cut past it, in the plain profile.
  const reach = chainDims(p).reliefOuterY + CUT_MARGIN
  // cap, plain, station, plain, station, plain, cap.
  return { refLength: 3 * (2 * reach + 2 * cap + 4), cap, reach }
}

export function chainReferenceParams(p: ChainParams, f: ChainPieceFrame): ChainParams {
  return { ...p, length: f.refLength, hingesPerLink: 2, linkCount: 3 }
}

export function barCuts(f: ChainPieceFrame): Record<BarPiece, PieceCut> {
  const [y0, y1] = stationPositionsY(f.refLength, 2)
  return {
    capStart: startCap(f.refLength, f.cap),
    capEnd: endCap(f.refLength, f.cap),
    station0: centred(y0, f.reach),
    station1: centred(y1, f.reach),
    plain: unit(y0 + f.reach, y1 - f.reach),
  }
}

/** One station: the bar is symmetric under a half turn about Z, so its odd station is the even one turned, halving the slowest job. */
export function interiorReferenceLength(f: ChainPieceFrame): number {
  return 2 * (f.cap + 4 + f.reach)
}

export function interiorCuts(f: ChainPieceFrame): Record<Exclude<BarPiece, "station1">, PieceCut> {
  const refLength = interiorReferenceLength(f)
  return {
    capStart: startCap(refLength, f.cap),
    capEnd: endCap(refLength, f.cap),
    station0: centred(0, f.reach),
    plain: unit(f.reach, refLength / 2 - f.cap),
  }
}

/** One worker's job. */
export function buildChainTemplatePieces(wasm: ManifoldToplevel, p: ChainParams, kind: ChainTemplateKind): Partial<Record<ChainPieceKey, Piece>> {
  const f = chainPieceFrame(p)
  return scoped((s) => {
    const meshes: Partial<Record<ChainPieceKey, Piece>> = {}
    if (kind === 2) {
      const reference = { ...p, length: interiorReferenceLength(f), hingesPerLink: 1, linkCount: 3 }
      const template = s.own(buildChainTemplate(wasm, reference, 2, "preview", false))
      const bar = meshPieces(wasm, template, interiorCuts(f), { symmetricX: true })
      for (const k of ["capStart", "capEnd", "station0", "plain"] as const) meshes[`2:${k}`] = bar[k]
      meshes["2:station1"] = turnedZ(bar.station0!)
      return meshes
    }
    const template = s.own(buildChainTemplate(wasm, chainReferenceParams(p, f), kind, "preview"))
    const bar = meshPieces(wasm, template, barCuts(f))
    for (const k of BAR_PIECES) meshes[`${kind}:${k}`] = bar[k]
    return meshes
  })
}

/** On one thread: tests and benchmarks. */
export function buildChainPieces(wasm: ManifoldToplevel, p: ChainParams): ChainPieces {
  const meshes = Object.assign({}, ...CHAIN_TEMPLATES.map((k) => buildChainTemplatePieces(wasm, p, k))) as Partial<
    Record<ChainPieceKey, Piece>
  >
  return { ...chainPieceFrame(p), meshes }
}

/** The interior one too: the cache serves every bar count. */
export const CHAIN_TEMPLATES: readonly ChainTemplateKind[] = [0, 1, 2]

/** Everything but length, bar count and hinges per bar. */
export function chainPiecesKey(p: ChainParams): string {
  const { length: _length, linkCount: _count, hingesPerLink: _hinges, ...shape } = p
  void _length
  void _count
  void _hinges
  return JSON.stringify(shape)
}

/** Null when a station would reach into an end cap (build it directly). */
export function chainPlacements(f: ChainPieceFrame, p: ChainParams): Placement<ChainPieceKey>[] | null {
  const n = p.linkCount
  const stations = stationPositionsY(p.length, p.hingesPerLink)
  const out: Placement<ChainPieceKey>[] = []
  for (const [i, x] of chainLayoutX(p).linkCentresX.entries()) {
    const t = i === 0 ? 0 : i === n - 1 ? 1 : 2
    const bar = layAlongY<ChainPieceKey>(
      p.length,
      f.cap,
      f.reach,
      stations,
      {
        capStart: `${t}:capStart`,
        capEnd: `${t}:capEnd`,
        plain: `${t}:plain`,
        section: (k) => (k % 2 === 0 ? `${t}:station0` : `${t}:station1`),
      },
      x
    )
    if (!bar) return null
    out.push(...bar)
  }
  return out
}
