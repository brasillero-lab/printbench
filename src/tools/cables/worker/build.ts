import type { ManifoldToplevel } from "manifold-3d"
import type { BedArea } from "@/shared/bed/bedArea"
import type { EncodedFile, ExportProgress } from "@/shared/export"
import { exportMesh } from "@/shared/geometry/mesh"
import { scoped } from "@/shared/geometry/scope"
import { toBinaryStl } from "@/shared/geometry/stl"
import { toThreeMf } from "@/shared/geometry/threemf"
import { buildHolder } from "../core/build"
import { layout, type Holder } from "../core/params"

export type Format = "3mf" | "stl"

export function preview(wasm: ManifoldToplevel, p: Holder) {
  return scoped(
    (s) =>
      exportMesh(
        s.own(buildHolder(wasm, p, "preview")),
        wasm,
        "operations",
        false
      ).mesh
  )
}

function filename(p: Holder, format: Format) {
  const profile = p.profile === "round" ? "redondo" : "chanfrado"
  const parts = [
    "porta-cabos",
    `${p.count}x${p.diameter}mm`,
    p.profile === "open" ? "u" : `entrada${p.opening}-${profile}`,
    p.fill === "solid" ? "macico" : `parede${p.wall}`,
    `vao${p.web}`,
    `alt${p.height}`,
    `ext${p.extension}`,
    p.mount === "screws" ? `parafusos${p.bore}` : "fita",
  ]
  return `${parts.join("-")}.${format}`
}

export function buildExport(
  wasm: ManifoldToplevel,
  p: Holder,
  bed: BedArea,
  format: Format,
  progress?: (p: ExportProgress) => void
) {
  progress?.({ phase: "build", done: 0, total: 1 })
  const { mesh } = scoped((s) => {
    const solid = s.own(buildHolder(wasm, p, "export"))
    const placed = layout(p, bed).turned
      ? s.own(solid.rotate([0, 0, 90]))
      : solid
    return exportMesh(placed, wasm, "operations")
  })
  progress?.({ phase: "encode" })
  const name = "Porta-cabos"
  const file: EncodedFile = {
    filename: filename(p, format),
    mime: format === "3mf" ? "model/3mf" : "model/stl",
    data:
      format === "3mf"
        ? toThreeMf([{ name, mesh }], { title: name })
        : new Uint8Array(toBinaryStl(mesh)),
  }
  return { file, triangles: mesh.indices.length / 3 }
}
