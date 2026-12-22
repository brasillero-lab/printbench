import type { ManifoldToplevel } from "manifold-3d"

import type { EncodedFile, ExportProgress } from "@/shared/export"
import { sourceText } from "@/shared/errors"
import { exportMesh, signedVolume } from "@/shared/geometry/mesh"
import { toBinaryStl, type MeshData } from "@/shared/geometry/stl"
import { toThreeMf } from "@/shared/geometry/threemf"
import { buildChain } from "../core/chain"
import { buildChainPieces, buildChainTemplatePieces, chainPieceFrame, chainPiecesKey, chainPlacements, type ChainPieces } from "../core/chainPieces"
import { assemble } from "../core/pieces"
import type { PieceMeshes, PiecesJob } from "../core/previewPieces"
import { buildTrayPieces, trayPieceFrame, trayPiecesKey, trayPlacements, type TrayPieces } from "../core/trayPieces"
import type { Quality } from "../core/conventions"
import { planSetLayout } from "../core/layout"
import { MessageError } from "../core/messageError"
import { SOFA_TOOL_NAME, type ChainParams, type TrayParams } from "../core/params"
import { buildTray } from "../core/tray"
import { validateChain, validateTray, validateTrayChainFit } from "../core/validation"
import type { BuildStats, ExportTarget, PreviewTarget } from "./protocol"

const MIME_3MF = "model/3mf"
const MIME_STL = "model/stl"

export interface BuiltMesh {
  mesh: MeshData
  stats: BuildStats
  warning?: string
}

/** One preview worker, so edits of the same shape reuse them; null when they could not be cut. */
let chainCache: { key: string; pieces: ChainPieces | null } | null = null
let trayCache: { key: string; pieces: TrayPieces | null } | null = null

export function clearPreviewPieces(): void {
  chainCache = null
  trayCache = null
}

/** Null when cutting fails: the preview then builds the part (and certifies it). */
function attempt<T>(cut: () => T): T | null {
  try {
    return cut()
  } catch {
    return null
  }
}

/** Null when the pieces can't make this part (the caller builds it). */
function previewFromPieces(wasm: ManifoldToplevel, target: PreviewTarget): MeshData | null {
  // Only the frame first: a part the pieces can't make is built directly without cutting any.
  if (target.kind === "tray") {
    const placements = trayPlacements(trayPieceFrame(target.params), target.params)
    if (!placements) return null
    const key = trayPiecesKey(target.params)
    if (trayCache?.key !== key) trayCache = { key, pieces: attempt(() => buildTrayPieces(wasm, target.params)) }
    return trayCache.pieces && assemble(trayCache.pieces.meshes, placements)
  }
  const placements = chainPlacements(chainPieceFrame(target.params), target.params)
  if (!placements) return null
  const key = chainPiecesKey(target.params)
  if (chainCache?.key !== key) chainCache = { key, pieces: attempt(() => buildChainPieces(wasm, target.params)) }
  return chainCache.pieces && assemble(chainCache.pieces.meshes, placements)
}

export function buildPiecesJob(wasm: ManifoldToplevel, job: PiecesJob): PieceMeshes {
  return job.kind === "tray" ? buildTrayPieces(wasm, job.params).meshes : buildChainTemplatePieces(wasm, job.params, job.template)
}

/** Strict: no `finMax` allowance. */
export function buildPartMesh(
  wasm: ManifoldToplevel,
  target: PreviewTarget,
  quality: Quality
): BuiltMesh {
  const started = performance.now()
  if (quality === "preview") {
    const mesh = previewFromPieces(wasm, target)
    if (mesh) {
      return { mesh, stats: { triangles: mesh.indices.length / 3, volume: signedVolume(mesh), ms: performance.now() - started } }
    }
  }
  const solid =
    target.kind === "tray" ? buildTray(wasm, target.params, quality) : buildChain(wasm, target.params, quality)
  try {
    const volume = solid.volume()
    // Previews skip the expensive tri-tri check.
    const { mesh, warning } = exportMesh(solid, wasm, "operations", quality === "export")
    return {
      mesh,
      stats: {
        triangles: mesh.indices.length / 3,
        volume,
        ms: performance.now() - started,
      },
      ...(warning ? { warning: sourceText(warning) } : {}),
    }
  } finally {
    solid.delete()
  }
}

/** e.g. 120x200 */
function numSlug(v: number): string {
  return String(+v.toFixed(1)).replace(".", "_")
}

function trayFilename(p: TrayParams, ext: "3mf" | "stl"): string {
  return `bandeja-sofa-${numSlug(p.width)}x${numSlug(p.length)}-${p.cupCount}copos.${ext}`
}

function chainFilename(p: ChainParams, ext: "3mf" | "stl"): string {
  return `aba-sofa-${p.linkCount}ripas-${numSlug(p.length)}mm.${ext}`
}

function setFilename(tray: TrayParams, chain: ChainParams): string {
  return `conjunto-sofa-${numSlug(tray.width)}x${numSlug(tray.length)}-${chain.linkCount}ripas.3mf`
}

export function buildAndEncodeExport(
  wasm: ManifoldToplevel,
  target: ExportTarget,
  onProgress?: (p: ExportProgress) => void
): { file: EncodedFile; triangles: number; warning?: string } {
  if (target.kind === "tray") {
    onProgress?.({ phase: "build", done: 0, total: 1 })
    const built = buildPartMesh(wasm, { kind: "tray", params: target.params }, "export")
    onProgress?.({ phase: "encode" })
    const file: EncodedFile =
      target.format === "3mf"
        ? {
            data: toThreeMf([{ name: "Bandeja", mesh: built.mesh }], {
              title: `${SOFA_TOOL_NAME} — Bandeja`,
            }),
            filename: trayFilename(target.params, "3mf"),
            mime: MIME_3MF,
          }
        : {
            data: new Uint8Array(toBinaryStl(built.mesh, `${SOFA_TOOL_NAME} - Bandeja`)),
            filename: trayFilename(target.params, "stl"),
            mime: MIME_STL,
          }
    return { file, triangles: built.stats.triangles, ...(built.warning ? { warning: built.warning } : {}) }
  }

  if (target.kind === "chain") {
    onProgress?.({ phase: "build", done: 0, total: 1 })
    const built = buildPartMesh(wasm, { kind: "chain", params: target.params }, "export")
    onProgress?.({ phase: "encode" })
    const file: EncodedFile =
      target.format === "3mf"
        ? {
            data: toThreeMf([{ name: "Aba articulada", mesh: built.mesh }], {
              title: `${SOFA_TOOL_NAME} — Aba articulada`,
            }),
            filename: chainFilename(target.params, "3mf"),
            mime: MIME_3MF,
          }
        : {
            data: new Uint8Array(toBinaryStl(built.mesh, `${SOFA_TOOL_NAME} - Aba articulada`)),
            filename: chainFilename(target.params, "stl"),
            mime: MIME_STL,
          }
    return { file, triangles: built.stats.triangles, ...(built.warning ? { warning: built.warning } : {}) }
  }

  // 1 Bandeja + 2 Abas articuladas in one 3MF.
  const trayIssues = validateTray(target.tray)
  if (trayIssues.length > 0) throw new MessageError(trayIssues[0].message)
  const chainIssues = validateChain(target.chain)
  if (chainIssues.length > 0) throw new MessageError(chainIssues[0].message)
  const cross = validateTrayChainFit(target.tray, target.chain)
  if (cross) throw new MessageError(cross)

  const layout = planSetLayout(target.tray, target.chain, {
    bedWidth: target.bed[0],
    bedDepth: target.bed[1],
  })
  if (!layout.ok) throw new MessageError(layout.message)

  onProgress?.({ phase: "build", done: 0, total: 2 })
  const trayBuilt = buildPartMesh(wasm, { kind: "tray", params: target.tray }, "export")
  onProgress?.({ phase: "build", done: 1, total: 2 })
  const chainBuilt = buildPartMesh(wasm, { kind: "chain", params: target.chain }, "export")
  onProgress?.({ phase: "encode" })

  const bytes = toThreeMf(
    layout.items.map((item) => ({
      name: item.name,
      mesh: item.kind === "tray" ? trayBuilt.mesh : chainBuilt.mesh,
      transform: item.transform,
    })),
    { title: `${SOFA_TOOL_NAME} — Conjunto` }
  )
  const warning = [trayBuilt.warning, chainBuilt.warning].filter(Boolean).join(" ") || undefined
  return {
    file: { data: bytes, filename: setFilename(target.tray, target.chain), mime: MIME_3MF },
    triangles: trayBuilt.stats.triangles + 2 * chainBuilt.stats.triangles,
    ...(warning ? { warning } : {}),
  }
}
