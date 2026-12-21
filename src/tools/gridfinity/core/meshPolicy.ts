import type { MeshPolicy } from "@/shared/geometry/mesh"

/** mm, every edge of both faces: the kernel leaves zero-volume fins up to 0.338 mm at lip notch corners; slicers ignore them. */
export const FIN_MAX = 0.35

export const GRIDFINITY_MESH_POLICY: MeshPolicy = { finMax: FIN_MAX }
