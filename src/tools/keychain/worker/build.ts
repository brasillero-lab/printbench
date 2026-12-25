import { zipSync } from "fflate"
import type { ManifoldToplevel } from "manifold-3d"

import type { BedArea } from "@/shared/bed/bedArea"
import type { EncodedFile, ExportProgress } from "@/shared/export"
import { exportMesh, toMeshData } from "@/shared/geometry/mesh"
import { scoped, type Scope } from "@/shared/geometry/scope"
import { toBinaryStl, type MeshData } from "@/shared/geometry/stl"
import { toThreeMf } from "@/shared/geometry/threemf"
import { textLines } from "@/shared/lettering/layout"
import { buildParts, type Quality } from "../core/build"
import { layout, type Keychain } from "../core/params"

/** `colors`: a ZIP with one STL per colour, aligned to load together. */
export type Format = "3mf" | "stl" | "colors"

export interface KeychainPreview {
  letters: MeshData
  plate: MeshData
  links: number
  thin: boolean
  chamfer?: number
}

function ownParts(wasm: ManifoldToplevel, p: Keychain, quality: Quality, s: Scope, sink?: number) {
  const parts = buildParts(wasm, p, quality, sink)
  s.own(parts.letters)
  s.own(parts.plate)
  return parts
}

/** The letters stay apart from the plate so each keeps its colour. */
export function preview(wasm: ManifoldToplevel, p: Keychain): KeychainPreview {
  return scoped((s) => {
    const { letters, plate, ...info } = ownParts(wasm, p, "preview", s)
    return { letters: toMeshData(letters), plate: toMeshData(plate), ...info }
  })
}

const slug = (text: string) =>
  textLines(text)
    .join(" ")
    .normalize("NFD")
    .replace(/\p{Mark}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 32)

const TYPES = {
  "3mf": { suffix: ".3mf", mime: "model/3mf" },
  stl: { suffix: ".stl", mime: "model/stl" },
  colors: { suffix: "-cores.zip", mime: "application/zip" },
} as const

export function buildExport(
  wasm: ManifoldToplevel,
  p: Keychain,
  bed: BedArea,
  format: Format,
  progress?: (p: ExportProgress) => void
) {
  progress?.({ phase: "build", done: 0, total: 1 })
  // A shaped edge is assembled outside the kernel's operations, so it goes through full certification.
  const provenance = p.edge === "straight" && !p.bevel ? "operations" : "mesh"
  const meshes = scoped((s) => {
    const { letters, plate } = ownParts(wasm, p, "export", s, format === "colors" ? 0 : undefined)
    const solids = format === "colors" ? [plate, letters] : [s.own(plate.add(letters))]
    const { turned } = layout(p, bed)
    return solids.map((m) => exportMesh(turned ? s.own(m.rotate([0, 0, 90])) : m, wasm, provenance).mesh)
  })
  progress?.({ phase: "encode" })
  const name = "Chaveiro"
  const base = ["chaveiro", slug(p.text), p.font, `${p.size}mm`].filter(Boolean).join("-")
  const stl = (mesh: MeshData) => new Uint8Array(toBinaryStl(mesh))
  const { suffix, mime } = TYPES[format]
  const file: EncodedFile = {
    filename: base + suffix,
    mime,
    data:
      format === "3mf"
        ? toThreeMf([{ name, mesh: meshes[0] }], { title: name })
        : format === "stl"
          ? stl(meshes[0])
          : zipSync({ [`${base}-fundo.stl`]: stl(meshes[0]), [`${base}-letras.stl`]: stl(meshes[1]) }, { level: 1 }),
  }
  return { file, triangles: meshes.reduce((n, mesh) => n + mesh.indices.length / 3, 0) }
}
