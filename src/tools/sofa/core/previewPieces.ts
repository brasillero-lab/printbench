import type { MeshData } from "@/shared/geometry/stl"
import type { ChainTemplateKind } from "./chain"
import { CHAIN_TEMPLATES, chainPieceFrame, chainPiecesKey, chainPlacements } from "./chainPieces"
import type { ChainParams, TrayParams } from "./params"
import { assemble, type Piece, type Placement } from "./pieces"
import { trayPieceFrame, trayPiecesKey, trayPlacements } from "./trayPieces"

// The worker cuts the pieces (one job per bar template, in parallel); the editor keeps them per shape and lays every length or count edit out on its own thread, in the edit's render.

export type PiecePart = { kind: "tray"; params: TrayParams } | { kind: "chain"; params: ChainParams }

export type PiecesJob = { kind: "tray"; params: TrayParams } | { kind: "chain"; params: ChainParams; template: ChainTemplateKind }

/** `"capStart"`… for the tray, `"<template>:<piece>"` for the flap. */
export type PieceMeshes = Partial<Record<string, Piece>>

/** Everything but length and counts: an edit with the same key re-places them. */
export function piecesKey(part: PiecePart): string {
  return part.kind === "tray" ? `tray ${trayPiecesKey(part.params)}` : `chain ${chainPiecesKey(part.params)}`
}

export function piecesJobs(part: PiecePart): PiecesJob[] {
  return part.kind === "tray"
    ? [{ kind: "tray", params: part.params }]
    : CHAIN_TEMPLATES.map((template) => ({ kind: "chain", params: part.params, template }))
}

/** Null when the pieces can't make it (the kernel builds it whole). */
export function piecePlacements(part: PiecePart): Placement[] | null {
  return part.kind === "tray"
    ? trayPlacements(trayPieceFrame(part.params), part.params)
    : chainPlacements(chainPieceFrame(part.params), part.params)
}

/** `ms`: layout time; null when a piece it needs is missing. */
export function assemblePieces(placements: readonly Placement[], meshes: PieceMeshes): { mesh: MeshData; ms: number } | null {
  for (const p of placements) if (!meshes[p.piece]) return null
  const started = performance.now()
  const mesh = assemble(meshes, placements)
  return { mesh, ms: performance.now() - started }
}
