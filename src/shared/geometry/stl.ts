export interface MeshData {
  positions: Float32Array
  indices: Uint32Array
}

export function toBinaryStl(mesh: MeshData, header = "printbench"): ArrayBuffer {
  const triCount = mesh.indices.length / 3
  const buffer = new ArrayBuffer(84 + triCount * 50)
  const view = new DataView(buffer)
  const head = new TextEncoder().encode(header.slice(0, 80))
  new Uint8Array(buffer, 0, head.length).set(head)
  view.setUint32(80, triCount, true)
  const p = mesh.positions
  let o = 84
  for (let t = 0; t < triCount; t++) {
    const a = mesh.indices[3 * t] * 3
    const b = mesh.indices[3 * t + 1] * 3
    const c = mesh.indices[3 * t + 2] * 3
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2]
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2]
    let nx = uy * vz - uz * vy
    let ny = uz * vx - ux * vz
    let nz = ux * vy - uy * vx
    const len = Math.hypot(nx, ny, nz) || 1
    nx /= len
    ny /= len
    nz /= len
    view.setFloat32(o, nx, true)
    view.setFloat32(o + 4, ny, true)
    view.setFloat32(o + 8, nz, true)
    o += 12
    for (const v of [a, b, c]) {
      view.setFloat32(o, p[v], true)
      view.setFloat32(o + 4, p[v + 1], true)
      view.setFloat32(o + 8, p[v + 2], true)
      o += 12
    }
    view.setUint16(o, 0, true)
    o += 2
  }
  return buffer
}

/** STL has no notion of separate objects. */
export function mergeMeshes(meshes: readonly MeshData[]): MeshData {
  if (meshes.length === 1) return meshes[0]
  const vertCount = meshes.reduce((n, m) => n + m.positions.length, 0)
  const triCount = meshes.reduce((n, m) => n + m.indices.length, 0)
  const positions = new Float32Array(vertCount)
  const indices = new Uint32Array(triCount)
  let vo = 0
  let io = 0
  for (const m of meshes) {
    positions.set(m.positions, vo)
    for (let i = 0; i < m.indices.length; i++) indices[io + i] = m.indices[i] + vo / 3
    vo += m.positions.length
    io += m.indices.length
  }
  return { positions, indices }
}

// 3MF row-vector order: p' = p · M + t. Only proper rotations are used, so winding stays outward.
export type Affine = [number, number, number, number, number, number, number, number, number, number, number, number]

export const translation = (o: readonly [number, number, number]): Affine => [1, 0, 0, 0, 1, 0, 0, 0, 1, o[0], o[1], o[2]]

export function applyAffine(t: Affine, [x, y, z]: readonly [number, number, number]): [number, number, number] {
  return [x * t[0] + y * t[3] + z * t[6] + t[9], x * t[1] + y * t[4] + z * t[7] + t[10], x * t[2] + y * t[5] + z * t[8] + t[11]]
}

export function composeAffine(a: Affine, b: Affine): Affine {
  const out = new Array(12).fill(0) as Affine
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 3; c++) {
      // Row 3 is the translation (implicit 1).
      const ar = (k: number) => (r < 3 ? a[r * 3 + k] : a[9 + k])
      out[r * 3 + c] = ar(0) * b[c] + ar(1) * b[3 + c] + ar(2) * b[6 + c] + (r === 3 ? b[9 + c] : 0)
    }
  }
  return out
}

export function transformMesh(mesh: MeshData, transform?: Affine): MeshData {
  if (!transform) return mesh
  const positions = new Float32Array(mesh.positions.length)
  const p = mesh.positions
  for (let i = 0; i < p.length; i += 3) {
    const [x, y, z] = applyAffine(transform, [p[i], p[i + 1], p[i + 2]])
    positions[i] = x
    positions[i + 1] = y
    positions[i + 2] = z
  }
  return { positions, indices: mesh.indices }
}
