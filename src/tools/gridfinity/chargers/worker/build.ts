import type { ManifoldToplevel } from "manifold-3d"
import type { BedArea } from "@/shared/bed/bedArea"
import type { EncodedFile, ExportProgress } from "@/shared/export"
import { sourceText } from "@/shared/errors"
import { exportMesh, toMeshData } from "@/shared/geometry/mesh"
import { scoped } from "@/shared/geometry/scope"
import { loftRings, roundedPrism } from "@/shared/geometry/shapes"
import { toBinaryStl, type MeshData } from "@/shared/geometry/stl"
import { toThreeMf } from "@/shared/geometry/threemf"
import { EXPORT_RESOLUTION, PREVIEW_RESOLUTION } from "../../core/resolution"
import { samplePlug, CHARGER_HEIGHT } from "../core/plugs"
import { layout, maskError, type Grid, type PlugType } from "../core/grid"
import {
  buildHolder,
  buildHolderRegion,
  type HolderCellCache,
  type HolderRegion,
} from "../core/holder"

export type Format = "3mf" | "stl"
export interface Examples {
  body: MeshData
  port: MeshData
  plugs: Partial<Record<PlugType, { metal: MeshData; collar?: MeshData }>>
}
export interface ExampleDelta {
  body?: MeshData
  port?: MeshData
  plugs: Partial<Record<PlugType, { metal: MeshData; collar?: MeshData }>>
}

export function buildExampleDelta(
  wasm: ManifoldToplevel,
  types: Iterable<PlugType>,
  includeBody: boolean
): ExampleDelta {
  return scoped((s) => {
    const height = CHARGER_HEIGHT,
      res = PREVIEW_RESOLUTION
    let bodyMesh: MeshData | undefined
    let portMesh: MeshData | undefined
    if (includeBody) {
      const rings = [false, true].flatMap((top) =>
        Array.from({ length: 5 }, (_, j) => {
          const angle = ((top ? j : 4 - j) * Math.PI) / 8
          const inset = 1.8 * (1 - Math.cos(angle)),
            z = 1.8 * (1 - Math.sin(angle))
          return {
            width: 36 - 2 * inset,
            depth: 29 - 2 * inset,
            radius: 6 - inset,
            z: top ? height - z : z,
          }
        })
      )
      const body = s.own(loftRings(wasm, rings, res))
      const slot = s.own(
        roundedPrism(wasm, 9.6, 3.65, 1.8, height - 4, height + 1, res)
      )
      const port = s.own(
        roundedPrism(wasm, 9.6, 3.65, 1.8, height - 4, height - 0.45, res)
      )
      bodyMesh = toMeshData(s.own(body.subtract(slot)))
      portMesh = toMeshData(port)
    }
    const plugs: Examples["plugs"] = {}
    for (const type of types) {
      const { metal, collar } = samplePlug(wasm, type, res)
      s.own(metal)
      if (collar) s.own(collar)
      plugs[type] = {
        metal: toMeshData(metal),
        collar: collar ? toMeshData(collar) : undefined,
      }
    }
    return {
      ...(bodyMesh ? { body: bodyMesh } : {}),
      ...(portMesh ? { port: portMesh } : {}),
      plugs,
    }
  })
}

export function buildExamples(
  wasm: ManifoldToplevel,
  types: Set<PlugType>
): Examples {
  const delta = buildExampleDelta(wasm, types, true)
  return {
    body: delta.body!,
    port: delta.port!,
    plugs: delta.plugs,
  }
}

export function preview(
  wasm: ManifoldToplevel,
  grid: Grid,
  region?: HolderRegion,
  cache?: HolderCellCache
) {
  return scoped((s) =>
    toMeshData(
      s.own(buildHolderRegion(wasm, grid, PREVIEW_RESOLUTION, region, cache))
    )
  )
}

export function encode(
  wasm: ManifoldToplevel,
  grid: Grid,
  bed: BedArea,
  format: Format,
  progress?: (p: ExportProgress) => void
) {
  const error = maskError(grid)
  if (error) throw new Error(error)
  progress?.({ phase: "build", done: 0, total: 1 })
  const { mesh, warning } = scoped((s) => {
    const { at, turn } = layout(grid, bed)
    const holder = s.own(buildHolder(wasm, grid, EXPORT_RESOLUTION))
    const centred =
      at[0] || at[1] ? s.own(holder.translate([-at[0], -at[1], 0])) : holder
    const placed = turn ? s.own(centred.rotate([0, 0, 90])) : centred
    return exportMesh(placed, wasm, "operations")
  })
  progress?.({ phase: "encode" })
  const name = "Porta-carregadores"
  const file: EncodedFile = {
    data:
      format === "3mf"
        ? toThreeMf([{ name, mesh }], { title: name })
        : new Uint8Array(toBinaryStl(mesh, name)),
    filename: `porta-carregadores-${grid.columns}x${grid.rows}.${format}`,
    mime: format === "3mf" ? "model/3mf" : "model/stl",
  }
  return { file, warning: warning && sourceText(warning), triangles: mesh.indices.length / 3 }
}
