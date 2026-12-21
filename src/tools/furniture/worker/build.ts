import type { ManifoldToplevel } from "manifold-3d"
import type { BedArea } from "@/shared/bed/bedArea"
import type { EncodedFile, ExportProgress } from "@/shared/export"
import { exportMesh, toMeshData } from "@/shared/geometry/mesh"
import { scoped } from "@/shared/geometry/scope"
import type { MeshData } from "@/shared/geometry/stl"
import { toThreeMf } from "@/shared/geometry/threemf"
import { buildScrew, buildInsert, buildPanel } from "../core/assembly"
import { lengthKey, threadOf } from "../core/fasteners"
import { buildPull } from "../core/build"
import { layout, type Pull } from "../core/params"

export function preview(wasm: ManifoldToplevel, p: Pull) {
  return scoped(
    (s) =>
      exportMesh(s.own(buildPull(wasm, p, "preview")), wasm, "mesh", false).mesh
  )
}

export function createAssemblyPreview() {
  let last: { key: string; mesh: MeshData } | undefined
  return function previewAssembly(wasm: ManifoldToplevel, p: Pull) {
    return scoped((s) => {
      const key = threadOf(p) + ":" + p[lengthKey(p)]
      if (last?.key !== key)
        last = { key, mesh: toMeshData(s.own(buildScrew(wasm, p))) }
      const panel = buildPanel(wasm, p)
      const board = panel && toMeshData(s.own(panel))
      return {
        panel: board,
        screw: last.mesh,
        insert:
          p.mounting === "insert"
            ? toMeshData(s.own(buildInsert(wasm, p.insertThread)))
            : undefined,
      }
    })
  }
}

export type AssemblyMeshes = ReturnType<
  ReturnType<typeof createAssemblyPreview>
>

export function buildExport(
  wasm: ManifoldToplevel,
  p: Pull,
  bed: BedArea,
  progress?: (p: ExportProgress) => void
) {
  progress?.({ phase: "build", done: 0, total: 1 })
  const { mesh } = scoped((s) => {
    const solid = s.own(buildPull(wasm, p, "export"))
    const placed = layout(p, bed).turned
      ? s.own(solid.rotate([0, 0, 90]))
      : solid
    return exportMesh(placed, wasm, "mesh")
  })
  progress?.({ phase: "encode" })
  const name = "Puxador de alça"
  const mounting = p.mounting === "direct" ? "parafuso" : "inserto"
  const file: EncodedFile = {
    filename: `puxador-de-alca-${p.spacing}mm-${mounting}.3mf`,
    mime: "model/3mf",
    data: toThreeMf([{ name, mesh }], { title: name }),
  }
  return { file, triangles: mesh.indices.length / 3 }
}
