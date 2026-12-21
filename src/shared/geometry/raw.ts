import type { Manifold, ManifoldToplevel } from "manifold-3d"

// The only place a Manifold is built from triangles (lint forbids `new Manifold(...)` elsewhere). The kernel
// checks manifoldness, not embedding, so "embedded" means the producer proved it on these very vertices; any
// "untrusted" output is certified as a mesh.
export function rawManifold(
  wasm: ManifoldToplevel,
  mesh: { positions: Float32Array; indices: Uint32Array },
  proof: "embedded" | "untrusted",
  merge = false
): Manifold {
  void proof
  const input = new wasm.Mesh({ numProp: 3, vertProperties: mesh.positions, triVerts: mesh.indices })
  if (merge) input.merge()
  return new wasm.Manifold(input)
}
