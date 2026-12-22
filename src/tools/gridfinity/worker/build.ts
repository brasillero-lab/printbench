import type { ManifoldToplevel } from "manifold-3d"

import { message, type Message } from "@/shared/message"
import { PartValidationError, type MessageList } from "@/tools/gridfinity/core/errors"
import { checkSolid, exportMesh } from "@/shared/geometry/mesh"
import type { Affine } from "@/shared/geometry/stl"
import { GRIDFINITY_MESH_POLICY } from "@/tools/gridfinity/core/meshPolicy"
import { EXPORT_RESOLUTION, PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { buildBaseplateParts } from "@/tools/gridfinity/core/assembly"
import { buildClipCoupon, CLIP_COUPON_TITLE, COUPON_FONT } from "@/tools/gridfinity/core/clipCoupon"
import { disposePlateSolidCache, type PlateSolidCache } from "@/tools/gridfinity/core/baseplate"
import { binTextFonts } from "@/tools/gridfinity/core/bin"
import { buildLid } from "@/tools/gridfinity/core/lid"
import { buildDrawersParts, disposeDrawersRefCache, type DrawersRefCache } from "@/tools/gridfinity/core/drawers"
import { buildBinParts, checkVaseContour } from "@/tools/gridfinity/core/vase"
import { checkWeightedSeats } from "@/tools/gridfinity/core/weightedChecks"
import { loadFont } from "@/shared/text/fonts"
import { partName } from "@/tools/gridfinity/core/project/naming"
import { BuildError, causeError, toFailure, type ObjectRef } from "./failure"
import { checkJobStructure } from "./gate"
import { checkObjects, manifestWhere, objectManifest } from "./jobs"
import type { BuildJob, BuildSuccess, FailureStage, NamedMeshData, ObjectRole } from "./protocol"

/** Exports never reuse it: a fine mesh would stay in WASM memory, and one cold build costs the same. */
export interface BuildCaches {
  /** Before its connector cuts, at preview resolution. */
  plate: PlateSolidCache
  /** Reference drawer solid, warped across heights at preview resolution. */
  drawers: DrawersRefCache
}

export function createBuildCaches(): BuildCaches {
  return { plate: {}, drawers: {} }
}

export function disposeBuildCaches(c: BuildCaches): void {
  disposePlateSolidCache(c.plate)
  disposeDrawersRefCache(c.drawers)
}

/** Fonts of the bottom text and the label tabs; a no-op for parts without text. */
export async function prepareBuild(job: Pick<BuildJob, "part" | "variant">): Promise<void> {
  const fonts = job.variant === "clipCoupon" ? [COUPON_FONT] : job.part.kind === "bin" ? binTextFonts(job.part.params) : []
  for (const font of fonts) {
    try {
      await loadFont(font)
    } catch (e) {
      // A failed font load is evicted, so a retry requests the font again.
      throw new BuildError({
        operation: 0,
        stage: "resource",
        rule: "worker.font",
        instance: font,
        messages: [message("gridfinity.worker.font", { cause: e instanceof Error ? e.message : String(e) })],
        retryable: true,
      })
    }
  }
}

function step<T>(stage: FailureStage, object: ObjectRef | undefined, f: () => T): T {
  try {
    return f()
  } catch (e) {
    throw new BuildError(toFailure(e, { operation: 0, stage, object }))
  }
}

const finite = (t: Affine | undefined) => !t || (t.length === 12 && t.every(Number.isFinite))

/** The whole worker pipeline except messaging, so the Node benchmark measures exactly what the worker runs. */
export function buildPart(
  wasm: ManifoldToplevel,
  req: BuildJob,
  caches?: BuildCaches,
  /** Called before the first mesh too: booleans run lazily, at the first mesh. */
  onProgress?: (done: number, total: number) => void
): Omit<BuildSuccess, "id"> {
  const started = performance.now()
  // Before allocating geometry.
  step("input", undefined, () => checkJobStructure(req))
  const preview = req.quality === "preview"
  const res = preview ? PREVIEW_RESOLUTION : EXPORT_RESOLUTION
  const { part } = req
  const pieces = step("build", undefined, () =>
    req.variant === "clipCoupon"
      ? part.kind === "baseplate"
        ? buildClipCoupon(wasm, part.params, res)
        : (() => {
            throw new PartValidationError([message("gridfinity.worker.couponNeedsBaseplate")])
          })()
      : part.kind === "bin"
      ? buildBinParts(wasm, part.params, res)
      : part.kind === "lid"
        ? [{ key: "body", name: "", solid: buildLid(wasm, part.params, res) }]
        : part.kind === "drawers"
          ? buildDrawersParts(wasm, part.params, res, preview, preview ? caches?.drawers : undefined)
          : buildBaseplateParts(wasm, part.params, res, { preview, cache: preview ? caches?.plate : undefined, select: req.select })
  )
  const withBox = !preview && !!req.select
  let volume = 0
  let plate: { volume: number; saved: number } | undefined
  const warnings: Message[] = []
  const base = req.variant === "clipCoupon" ? CLIP_COUPON_TITLE : partName(part)
  let parts: NamedMeshData[]
  try {
    // This share proves its part of the manifest; gatherParts checks the whole.
    const expect = req.expect ?? step("manifest", undefined, () => objectManifest(req))
    const roles: ObjectRole[] = pieces.map((piece) => ("role" in piece && piece.role ? piece.role : "body"))
    checkObjects(
      pieces.map((piece, i) => ({ key: piece.key, role: roles[i], name: piece.name ? `${base} — ${piece.name}` : base })),
      expect,
      manifestWhere.build(base)
    )
    onProgress?.(0, pieces.length)
    parts = []
    const volumes: number[] = []
    pieces.forEach((piece, i) => {
      const name = piece.name ? `${base} — ${piece.name}` : base
      const object: ObjectRef = { role: roles[i], name }
      const transform = "transform" in piece ? piece.transform : undefined
      const bed = "bed" in piece ? piece.bed : undefined
      if (!finite(transform) || !finite(bed?.transform)) {
        throw new BuildError(toFailure(causeError("bedPlacement"), { operation: 0, stage: "solid", object }))
      }
      // Reuse the mesh of an identical earlier part, so the 3MF writes it once.
      const sameAs = "sameAs" in piece ? piece.sameAs : undefined
      let mesh, warning
      let v: number
      if (sameAs !== undefined) {
        const same = sameAs < i ? parts[sameAs] : undefined
        if (!same) throw new BuildError(toFailure(causeError("copySource"), { operation: 0, stage: "manifest", object }))
        mesh = same.mesh
        v = volumes[sameAs]
      } else {
        v = step("solid", object, () => checkSolid(piece.solid))
        if (part.kind === "bin" && part.params.vaseMode && roles[i] === "body" && req.variant === undefined) {
          step("oracle", object, () => checkVaseContour(piece.solid, part.params, "vaseIds" in piece ? piece.vaseIds : undefined))
        }
        // Exports only: the analysis refuses these before any preview, and the sections cost ~20 ms per piece of a 10 × 8 preview.
        if (!preview && part.kind === "baseplate" && req.variant === undefined && "cells" in piece && piece.cells) {
          const cells = piece.cells
          step("oracle", object, () => checkWeightedSeats(wasm, piece.solid, part.params, cells))
        }
        ;({ mesh, warning } = step("mesh", object, () => exportMesh(piece.solid, wasm, "operations", !preview, GRIDFINITY_MESH_POLICY)))
      }
      onProgress?.(i + 1, pieces.length)
      volumes.push(v)
      volume += v
      if ("role" in piece && piece.role === "piece") {
        plate ??= { volume: 0, saved: 0 }
        plate.volume += v
        plate.saved += piece.saved ?? 0
      }
      if (warning && !warnings.some((w) => w.key === warning.key)) warnings.push(warning)
      const box = withBox ? piece.solid.boundingBox() : undefined
      if (box && ![...box.min, ...box.max].every(Number.isFinite)) {
        throw new BuildError(toFailure(causeError("objectSize"), { operation: 0, stage: "solid", object }))
      }
      parts.push({
        key: piece.key,
        name,
        mesh,
        ...(transform ? { transform } : {}),
        ...("role" in piece && piece.role ? { role: piece.role } : {}),
        ...("tone" in piece && piece.tone !== undefined ? { tone: piece.tone } : {}),
        ...("offset" in piece && piece.offset ? { offset: piece.offset } : {}),
        ...("explode" in piece && piece.explode ? { explode: piece.explode } : {}),
        ...(bed ? { bed } : {}),
        ...(box ? { box } : {}),
      })
    })
  } finally {
    // Free every WASM solid even if a check throws.
    for (const piece of pieces) piece.solid.delete()
  }
  // The mesh cleanup's warnings, each once.
  const warning: MessageList = warnings
  return {
    ok: true,
    parts,
    ...(warning.length ? { warning } : {}),
    stats: {
      triangles: parts.reduce((n, p) => n + p.mesh.indices.length / 3, 0),
      volume,
      ms: performance.now() - started,
      ...(plate ? { plate } : {}),
    },
  }
}
