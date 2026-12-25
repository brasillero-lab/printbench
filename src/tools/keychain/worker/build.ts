import type { ManifoldToplevel } from "manifold-3d"

import type { BedArea } from "@/shared/bed/bedArea"
import type { ExportProgress } from "@/shared/export"
import { exportMesh, toMeshData } from "@/shared/geometry/mesh"
import { scoped, type Scope } from "@/shared/geometry/scope"
import type { Quality } from "@/shared/lettering/build"
import { colorsFile, fileBase, inColors, stlFile, threeMfFile, type LetteringFormat } from "@/shared/lettering/files"
import type { LetteringPreview } from "@/shared/lettering/protocol"
import { buildParts } from "../core/build"
import { layout, type Keychain } from "../core/params"

export type KeychainPreview = LetteringPreview

function ownParts(wasm: ManifoldToplevel, p: Keychain, quality: Quality, s: Scope, apart?: boolean) {
  const parts = buildParts(wasm, p, quality, apart)
  s.own(parts.letters)
  s.own(parts.plate)
  return parts
}

export function preview(wasm: ManifoldToplevel, p: Keychain): KeychainPreview {
  return scoped((s) => {
    const { letters, plate, ...info } = ownParts(wasm, p, "preview", s)
    return { letters: toMeshData(letters), body: toMeshData(plate), ...info }
  })
}

export function buildExport(
  wasm: ManifoldToplevel,
  p: Keychain,
  bed: BedArea,
  format: LetteringFormat,
  progress?: (p: ExportProgress) => void
) {
  progress?.({ phase: "build", done: 0, total: 1 })
  // A shaped edge is assembled outside the kernel's operations, so it goes through full certification.
  const provenance = p.edge === "straight" && !p.bevel ? "operations" : "mesh"
  const meshes = scoped((s) => {
    const { letters, plate } = ownParts(wasm, p, "export", s, inColors(format))
    const solids = inColors(format) ? [plate, letters] : [s.own(plate.add(letters))]
    const { turned } = layout(p, bed)
    return solids.map((m) => exportMesh(turned ? s.own(m.rotate([0, 0, 90])) : m, wasm, provenance).mesh)
  })
  progress?.({ phase: "encode" })
  const base = fileBase("chaveiro", p.text, p.font, `${p.size}mm`)
  const file =
    format === "3mf"
      ? threeMfFile(base, "Chaveiro", [{ name: "Chaveiro", mesh: meshes[0] }])
      : format === "stl"
        ? stlFile(base, meshes[0])
        : colorsFile(format, base, "Chaveiro", "Fundo", meshes[0], meshes[1])
  return { file, triangles: meshes.reduce((n, mesh) => n + mesh.indices.length / 3, 0) }
}
