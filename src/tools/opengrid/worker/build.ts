import { zipSync } from "fflate"
import type { Manifold, ManifoldToplevel } from "manifold-3d"

import type { EncodedFile, ExportProgress } from "@/shared/export"
import { sourceText } from "@/shared/errors"
import { exportMesh } from "@/shared/geometry/mesh"
import { message } from "@/shared/message"
import { scoped } from "@/shared/geometry/scope"
import type { Affine, MeshData } from "@/shared/geometry/stl"
import { toThreeMf, type NamedMesh } from "@/shared/geometry/threemf"
import { packSingleSheet } from "@/shared/grid/pack"
import { loadFont } from "@/shared/text/fonts"
import { buildBoard, buildRegion } from "../core/board"
import { LAYOUT_GAP, partFilename, partLayout, partTitle, splitBedLayout, splitPrintItems, variantLabel, type Layout, type Piece } from "../core/layout"
import { activeCellBounds, activeCenterOffset, occupiedMask } from "../core/mask"
import { kitItemsOf, OPENGRID_TOOL_NAME, type BoardParams, type OpenGridPart } from "../core/params"
import { buildPeg, pegExtent } from "../core/peg"
import type { Quality } from "../core/quality"
import { buildSnapForPrint, SNAP_LABEL_FONT } from "../core/snap"
import { deduplicateSubBoards, hasBoardCuts, planBoardSplit, type BoardSplitResult } from "../core/split"
import { blockingIssues, checkBedFit, validatePart } from "../core/validation"
import { WorkerFailure } from "./failure"
import type { ExportTarget, PreviewJob, WorkerRequest } from "./protocol"

const MIME_3MF = "model/3mf"
const MIME_ZIP = "application/zip"

function partNeedsFont(part: OpenGridPart): boolean {
  return (part.kind === "kit" && kitItemsOf(part).snaps) || (part.kind === "snap" && !!part.label)
}

export function needsFont(req: WorkerRequest): boolean {
  switch (req.type) {
    case "warm":
    case "preview":
    case "subBoard":
      return false
    case "piece":
      return partLayout(req.target).pieces[req.piece]?.kind === "snap" && partNeedsFont(req.target)
    case "export":
      return partNeedsFont(req.target.part)
  }
}

export function loadLabelFont(): Promise<unknown> {
  return loadFont(SNAP_LABEL_FONT)
}

export interface BuiltMesh {
  mesh: MeshData
  triangles: number
  warning?: string
}

/** Laid flat for printing: footprint centred on the origin, bottom on z = 0. */
export function buildPiece(wasm: ManifoldToplevel, piece: Piece, quality: Quality): Manifold {
  switch (piece.kind) {
    case "board": {
      const b = piece.board
      if (!b.offCells?.length) return buildBoard(wasm, b, quality)
      const bounds = activeCellBounds(occupiedMask(b.columns, b.rows, b.offCells), b.columns, b.rows)
      if (!bounds) return buildBoard(wasm, b, quality)
      const [cx, cy] = activeCenterOffset(bounds, b.columns, b.rows)
      if (cx === 0 && cy === 0) return buildBoard(wasm, b, quality)
      return scoped((s) => s.own(buildBoard(wasm, b, quality)).translate([-cx, -cy, 0]))
    }
    case "snap":
      return buildSnapForPrint(wasm, piece.snap, quality)
    case "peg": {
      const [u0, u1] = pegExtent(piece.offset).u
      return scoped((s) => s.own(buildPeg(wasm, piece.offset, quality)).translate([0, -(u0 + u1) / 2, 0]))
    }
  }
}

/** Strict certification (no `finMax`); previews skip the triangle–triangle test. Frees `solid`. */
function certified(wasm: ManifoldToplevel, solid: Manifold, quality: Quality): BuiltMesh {
  try {
    const { mesh, warning } = exportMesh(solid, wasm, "operations", quality === "export")
    return { mesh, triangles: mesh.indices.length / 3, ...(warning ? { warning: sourceText(warning) } : {}) }
  } finally {
    solid.delete()
  }
}

export function buildPieceMesh(wasm: ManifoldToplevel, piece: Piece, quality: Quality): BuiltMesh {
  return certified(wasm, buildPiece(wasm, piece, quality), quality)
}

/** One preview job's mesh, at the preview resolution. */
export function buildJobMesh(wasm: ManifoldToplevel, job: PreviewJob): BuiltMesh {
  if (job.type === "preview") return certified(wasm, buildRegion(wasm, job.target, job.region, "preview"), "preview")
  if (job.type === "subBoard") return certified(wasm, buildBoard(wasm, job.board, "preview", job.chamfers), "preview")
  return buildPieceMesh(wasm, partLayout(job.target).pieces[job.piece], "preview")
}

export interface BuiltLayout {
  layout: Layout
  meshes: BuiltMesh[]
  /** Every placed item's triangles. */
  triangles: number
  warning?: string
}

/** Each distinct piece is built once, whatever the number of copies. */
export function buildLayout(wasm: ManifoldToplevel, part: OpenGridPart, quality: Quality, onPiece?: (done: number, total: number) => void): BuiltLayout {
  const layout = partLayout(part)
  const meshes = layout.pieces.map((piece, i) => {
    onPiece?.(i, layout.pieces.length)
    return buildPieceMesh(wasm, piece, quality)
  })
  const triangles = layout.items.reduce((n, item) => n + meshes[item.piece].triangles, 0)
  const warning = meshes.find((m) => m.warning)?.warning
  return { layout, meshes, triangles, ...(warning ? { warning } : {}) }
}

/** 3MF row-vector affine: a quarter turn (x, y) → (−y, x) when `turned`, then the move to `at`. */
function placement(at: readonly [number, number], turned: boolean): Affine | undefined {
  if (!turned) return at[0] === 0 && at[1] === 0 ? undefined : [1, 0, 0, 0, 1, 0, 0, 0, 1, at[0], at[1], 0]
  return [0, 1, 0, -1, 0, 0, 0, 0, 1, -at[1], at[0], 0]
}

/** 3MF row-vector affine: rotates the local mesh 90° when `rotated`, then places its centre at bed-space `at`. */
function bedPlacement(at: readonly [number, number], rotated: boolean): Affine | undefined {
  if (!rotated) return at[0] === 0 && at[1] === 0 ? undefined : [1, 0, 0, 0, 1, 0, 0, 0, 1, at[0], at[1], 0]
  return [0, 1, 0, -1, 0, 0, 0, 0, 1, at[0], at[1], 0]
}

function buildSplitBoardExport(
  wasm: ManifoldToplevel,
  part: BoardParams,
  split: BoardSplitResult,
  bed: [number, number],
  format: "3mf" | "beds",
  onProgress?: (p: ExportProgress) => void
): { file: EncodedFile; triangles: number; warning?: string } {
  const bedArea = { bedWidth: bed[0], bedDepth: bed[1] }
  const items = splitPrintItems(part, split)
  const pegCount = items.length - split.subBoards.length
  const pegOffset = part.pegOffset ?? 0
  const { unique, map } = deduplicateSubBoards(split.subBoards)
  const totalJobs = unique.length + (pegCount > 0 ? 1 : 0)

  const uniqueMeshes = unique.map((sub, i) => {
    onProgress?.({ phase: "build", done: i, total: totalJobs })
    return certified(wasm, buildBoard(wasm, sub.board, "export", sub.chamfers), "export")
  })
  let pegMesh: BuiltMesh | null = null
  if (pegCount > 0) {
    onProgress?.({ phase: "build", done: unique.length, total: totalJobs })
    pegMesh = buildPieceMesh(wasm, { kind: "peg", offset: pegOffset }, "export")
  }
  const warning = [...uniqueMeshes, ...(pegMesh ? [pegMesh] : [])].find((m) => m.warning)?.warning

  const vLabel = variantLabel(part.variant)
  type ExportEntry = { name: string; mesh: MeshData; triangles: number }
  const entries: ExportEntry[] = [
    ...split.subBoards.map((sub, i) => ({
      name: `Placa openGrid ${vLabel} ${i + 1}/${split.subBoards.length} (${sub.cols}×${sub.rows})`,
      mesh: uniqueMeshes[map[i]].mesh,
      triangles: uniqueMeshes[map[i]].triangles,
    })),
    ...Array.from({ length: pegCount }, (_, i) => ({
      name: `Pino de borda openGrid ${i + 1}`,
      mesh: pegMesh!.mesh,
      triangles: pegMesh!.triangles,
    })),
  ]
  const triangles = entries.reduce((sum, e) => sum + e.triangles, 0)
  const title = `${OPENGRID_TOOL_NAME} — ${partTitle(part)}`
  const baseName = `opengrid-${part.variant}-${part.columns}x${part.rows}`

  onProgress?.({ phase: "encode" })
  if (format === "beds") {
    const { placements: packed, count: totalBeds } = splitBedLayout(items, bedArea)
    if (totalBeds === null) {
      throw new WorkerFailure([message("opengrid.errors.bedsOverflow")])
    }
    const groups = new Map<number, NamedMesh[]>()
    entries.forEach((entry, idx) => {
      const p = packed[idx]
      const { width, depth } = items[idx]
      const pw = p.rotated ? depth : width
      const pd = p.rotated ? width : depth
      const at: [number, number] = [p.x + pw / 2 - bed[0] / 2, p.y + pd / 2 - bed[1] / 2]
      const transform = bedPlacement(at, p.rotated)
      const named: NamedMesh = { name: entry.name, mesh: entry.mesh, ...(transform ? { transform } : {}) }
      const list = groups.get(p.bed)
      if (list) list.push(named)
      else groups.set(p.bed, [named])
    })
    const files: Record<string, Uint8Array> = {}
    for (const [bedIndex, parts] of [...groups.entries()].sort((a, b) => a[0] - b[0])) {
      files[`mesa-${bedIndex + 1}-de-${totalBeds}.3mf`] = toThreeMf(parts, { title: `${title} (mesa ${bedIndex + 1}/${totalBeds})` })
    }
    return {
      file: { data: zipSync(files, { level: 0 }), filename: `${baseName}-por-mesa.zip`, mime: MIME_ZIP },
      triangles,
      ...(warning ? { warning } : {}),
    }
  }

  const sheet = packSingleSheet(items, LAYOUT_GAP)
  const parts: NamedMesh[] = entries.map((entry, idx) => {
    const at = sheet.placements[idx]
    const transform = placement([at.x, at.y], false)
    return { name: entry.name, mesh: entry.mesh, ...(transform ? { transform } : {}) }
  })
  return {
    file: { data: toThreeMf(parts, { title }), filename: `${baseName}.3mf`, mime: MIME_3MF },
    triangles,
    ...(warning ? { warning } : {}),
  }
}

export function buildAndEncodeExport(
  wasm: ManifoldToplevel,
  target: ExportTarget,
  onProgress?: (p: ExportProgress) => void
): { file: EncodedFile; triangles: number; warning?: string } {
  const bedArea = { bedWidth: target.bed[0], bedDepth: target.bed[1] }
  const errors = blockingIssues(validatePart(target.part, bedArea))
  if (errors.length) throw new WorkerFailure(errors.map((i) => i.message))
  if (target.part.kind === "board" && hasBoardCuts(target.part)) {
    const split = planBoardSplit(target.part, bedArea)
    if (split.isSplit && split.subBoards.length > 0) {
      return buildSplitBoardExport(wasm, target.part, split, target.bed, target.format ?? "3mf", onProgress)
    }
  }
  const fit = checkBedFit(target.part, bedArea)
  const turned = fit.fits && fit.rotated
  const built = buildLayout(wasm, target.part, "export", (done, total) => onProgress?.({ phase: "build", done, total }))
  onProgress?.({ phase: "encode" })
  const parts: NamedMesh[] = built.layout.items.map(({ piece, name, at }) => {
    const transform = placement(at, turned)
    return { name, mesh: built.meshes[piece].mesh, ...(transform ? { transform } : {}) }
  })
  return {
    file: {
      data: toThreeMf(parts, { title: `${OPENGRID_TOOL_NAME} — ${partTitle(target.part)}` }),
      filename: partFilename(target.part),
      mime: MIME_3MF,
    },
    triangles: built.triangles,
    ...(built.warning ? { warning: built.warning } : {}),
  }
}
