import type { Manifold, ManifoldToplevel, Vec2 } from "manifold-3d"

import { scoped } from "@/shared/geometry/scope"

/**
 * The kernel's solid behind one vertical face: every point whose distance along the plan direction `deg` (from +x,
 * counter-clockwise) is at most the face's, which runs through `profile` ([distance, z], z ascending). The half-plane
 * polygon in (distance, z) is extruded `reach` each way and mapped by one rotation, so no edge of it is ours.
 */
export function faceHalfSpace(wasm: ManifoldToplevel, profile: readonly Vec2[], deg: number, reach = 100): Manifold {
  const c = Math.cos((deg * Math.PI) / 180)
  const s = Math.sin((deg * Math.PI) / 180)
  const z0 = profile[0][1]
  const z1 = profile[profile.length - 1][1]
  return scoped((sc) => {
    const section = sc.own(wasm.CrossSection.ofPolygons([[[-reach, z0], ...profile.map(([d, z]): Vec2 => [d, z]), [-reach, z1]]]))
    const prism = sc.own(section.extrude(2 * reach))
    // Columns: section x → (c, s, 0), section y → z, extrusion → (s, −c, 0), centred on the extrusion.
    return prism.transform([c, s, 0, 0, 0, 0, 1, 0, s, -c, 0, 0, -reach * s, reach * c, 0, 1])
  })
}

/** Intersection of `faces` half-spaces, each given as [profile, direction in degrees]. */
export function faceIntersection(wasm: ManifoldToplevel, faces: readonly [readonly Vec2[], number][]): Manifold {
  return scoped((s) => wasm.Manifold.intersection(faces.map(([profile, deg]) => s.own(faceHalfSpace(wasm, profile, deg)))))
}
