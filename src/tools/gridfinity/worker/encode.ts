import { zipSync } from "fflate"

import type { EncodedFile } from "@/shared/export"
import { IntegrityError, checkMeshBuffers, checkWatertight, isClosedManifold, signedVolume } from "@/shared/geometry/mesh"
import { mergeMeshes, toBinaryStl, transformMesh, type Affine, type MeshData } from "@/shared/geometry/stl"
import { num, toThreeMf } from "@/shared/geometry/threemf"
import { FIN_MAX } from "@/tools/gridfinity/core/meshPolicy"
import { misfitText } from "@/tools/gridfinity/core/project/baseMessages"
import { fileBase, partName } from "@/tools/gridfinity/core/project/naming"
import { BuildError, objectMessage } from "./failure"
import { checkObjects } from "./jobs"
import type { ExportNaming, NamedMeshData, PartSpec } from "./protocol"

export type ExportFormat = "3mf" | "beds" | "stl"

export const EXPORT_MIME: Record<ExportFormat, string> = { "3mf": "model/3mf", beds: "application/zip", stl: "model/stl" }

export type { EncodedFile }

export interface WrittenObject {
  key?: string
  name: string
  mesh: MeshData
  transform?: Affine
}

function encodeFailure(e: unknown, name?: string): BuildError {
  if (e instanceof BuildError) return e
  const cause = (e as Error).message
  return new BuildError({
    operation: 0,
    stage: "encode",
    rule: e instanceof IntegrityError ? e.rule : "worker.encode.input",
    ...(name ? { object: name } : {}),
    message: name ? objectMessage({ role: "body", name }, cause) : cause,
    retryable: false,
  })
}

/** Rigid, as serialized: RᵀR = I and det +1 within RIGID (9 written digits). diag(2, 0.5, 1) has det 1 too, so the determinant alone is not enough. */
function checkPlacement(t: Affine | undefined): void {
  if (!t) return
  if (!(t.length === 12 && t.every(Number.isFinite))) throw new IntegrityError("worker.encode.placement", "a posição no arquivo não é finita")
  const w = t.map((x) => Number(num(x)))
  // Columns of R (applyAffine: x' = x·c0 + y·c1 + z·c2 + t).
  const c = [w.slice(0, 3), w.slice(3, 6), w.slice(6, 9)]
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  for (let i = 0; i < 3; i++) {
    for (let k = 0; k < 3; k++) {
      if (!(Math.abs(dot(c[i], c[k]) - (i === k ? 1 : 0)) <= RIGID)) throw new IntegrityError("worker.encode.placement", "a posição no arquivo deforma o objeto")
    }
  }
  const det = w[0] * (w[4] * w[8] - w[5] * w[7]) - w[3] * (w[1] * w[8] - w[2] * w[7]) + w[6] * (w[1] * w[5] - w[2] * w[4])
  if (!(Math.abs(det - 1) <= RIGID)) throw new IntegrityError("worker.encode.placement", "a posição no arquivo espelha o objeto")
}

const RIGID = 1e-6

/** On the objects exactly as written. Without `expectedKeys`, no identity twice: copies share meshes, never keys. `meshes` false: already certified (a set's sources). */
export function certifyThreeMf(objects: readonly WrittenObject[], expectedKeys?: readonly string[], ordered = true, meshes = true): void {
  if (!objects.length) throw encodeFailure(new Error("Não há objetos para gravar no arquivo."))
  if (expectedKeys) {
    // Bed batches regroup the objects: identities are compared as a set.
    const byKey = (a: { key?: string }, b: { key?: string }) => ((a.key ?? "") < (b.key ?? "") ? -1 : (a.key ?? "") > (b.key ?? "") ? 1 : 0)
    if (ordered) checkObjects(objects, expectedKeys, "O arquivo")
    else checkObjects([...objects].sort(byKey), [...expectedKeys].sort(), "O arquivo")
  }
  else {
    const keys = objects.flatMap((o) => (o.key === undefined ? [] : [o.key]))
    if (new Set(keys).size !== keys.length) checkObjects(objects, [...new Set(keys)], "O arquivo")
  }
  const seen = new Set<MeshData>()
  for (const o of objects) {
    try {
      if (meshes && !seen.has(o.mesh)) {
        seen.add(o.mesh)
        checkMeshBuffers(o.mesh)
        if (!isClosedManifold(o.mesh)) throw new IntegrityError("worker.encode.closed", "a malha gravada não é fechada")
        if (!(signedVolume(o.mesh) > 0)) throw new IntegrityError("worker.encode.orientation", "a malha gravada está sem volume ou do avesso")
      }
      checkPlacement(o.transform)
    } catch (e) {
      throw encodeFailure(e, o.name)
    }
  }
}

/** As a slicer welds it: watertight by position, a pinched edge where the surface touches itself allowed. */
export function certifyStl(written: MeshData): void {
  try {
    checkMeshBuffers(written)
    checkWatertight(written, { finMax: FIN_MAX })
    if (!(signedVolume(written) > 0)) throw new IntegrityError("worker.encode.orientation", "a malha gravada está sem volume ou do avesso")
  } catch (e) {
    throw encodeFailure(e)
  }
}

/** mm: Float32 vertices, not a printing tolerance. */
const BED_SLACK = 1e-3

export function placedExtent(mesh: MeshData, t?: Affine): { x0: number; x1: number; y0: number; y1: number } {
  let x0 = Infinity
  let x1 = -Infinity
  let y0 = Infinity
  let y1 = -Infinity
  const v = mesh.positions
  for (let i = 0; i < v.length; i += 3) {
    const x = t ? v[i] * t[0] + v[i + 1] * t[3] + v[i + 2] * t[6] + t[9] : v[i]
    const y = t ? v[i] * t[1] + v[i + 1] * t[4] + v[i + 2] * t[7] + t[10] : v[i + 1]
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (y < y0) y0 = y
    if (y > y1) y1 = y
  }
  return { x0, x1, y0, y1 }
}

/** The editor warns earlier (bedFit.ts); this is the check on the final list, connectors included. */
export function checkBeds(objects: readonly { name: string; mesh: MeshData; transform?: Affine }[], bed: readonly [number, number]): void {
  const [W, D] = bed
  if (!(W > 0 && D > 0 && W < 1e6 && D < 1e6)) return
  const out = objects.flatMap((o) => {
    const e = placedExtent(o.mesh, o.transform)
    return e.x0 < -BED_SLACK || e.y0 < -BED_SLACK || e.x1 > W + BED_SLACK || e.y1 > D + BED_SLACK ? [{ o, w: e.x1 - e.x0, d: e.y1 - e.y0 }] : []
  })
  if (!out.length) return
  const [first] = out
  throw new BuildError({
    operation: 0,
    stage: "encode",
    rule: "project.bed",
    object: first.o.name,
    message: `${misfitText(`a peça “${first.o.name}”`, +first.w.toFixed(2), +first.d.toFixed(2), W, D, out.length - 1)} Exporte sem separar por mesa (3MF único).`,
    retryable: false,
  })
}

export function encodeExport(
  target: PartSpec,
  parts: readonly NamedMeshData[],
  format: ExportFormat,
  naming?: ExportNaming,
  expectedKeys?: readonly string[],
  bed?: readonly [number, number]
): EncodedFile {
  const base = naming?.base ?? fileBase(target)
  const title = naming?.title ?? partName(target)
  if (format === "beds") {
    const beds = new Map<number, NamedMeshData[]>()
    for (const p of parts) {
      const b = p.bed ?? { bed: 0, transform: p.transform! }
      beds.set(b.bed, [...(beds.get(b.bed) ?? []), { ...p, transform: b.transform }])
    }
    // The whole list at once: identities across the beds.
    certifyThreeMf([...beds.values()].flat(), expectedKeys, false)
    if (bed) checkBeds([...beds.values()].flat(), bed)
    const total = beds.size
    const files: Record<string, Uint8Array> = {}
    for (const [i, list] of [...beds.entries()].sort((a, b) => a[0] - b[0])) {
      files[`${base}-mesa-${i + 1}-de-${total}.3mf`] = toThreeMf(list, { title: `${title} — mesa ${i + 1}/${total}` })
    }
    return { data: zipSync(files, { level: 0 }), filename: `${base}-por-mesa.zip`, mime: EXPORT_MIME.beds }
  }
  let data: Uint8Array
  if (format === "3mf") {
    certifyThreeMf(parts, expectedKeys)
    data = toThreeMf(parts, { title })
  } else {
    // Objects first, so a failure names the object; then the merged triangles.
    certifyThreeMf(parts, expectedKeys)
    const merged = mergeMeshes(parts.map((p) => transformMesh(p.mesh, p.transform)))
    certifyStl(merged)
    data = new Uint8Array(toBinaryStl(merged))
  }
  return { data, filename: `${base}.${format}`, mime: EXPORT_MIME[format] }
}
