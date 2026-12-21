import type { Manifold, ManifoldToplevel } from "manifold-3d"

import { exportMesh } from "@/shared/geometry/mesh"
import { scoped } from "@/shared/geometry/scope"
import type { MeshData } from "@/shared/geometry/stl"

/** All cut outlines of one part are the same polygon (every cut lies in the constant profile), so pieces sealed against it close into one surface without cracks. */

/** Y range in the reference part, and the normalizing `y' = y·scale + shift`. */
export interface PieceCut {
  lo: number
  hi: number
  scale: number
  shift: number
}

/** Outer end moved to Y = 0: spans [0, cap]. */
export const startCap = (refLength: number, cap: number): PieceCut => ({ lo: -refLength / 2, hi: -refLength / 2 + cap, scale: 1, shift: refLength / 2 })
/** Outer end moved to Y = 0: spans [−cap, 0]. */
export const endCap = (refLength: number, cap: number): PieceCut => ({ lo: refLength / 2 - cap, hi: refLength / 2, scale: 1, shift: -refLength / 2 })
export const centred = (centre: number, reach: number): PieceCut => ({ lo: centre - reach, hi: centre + reach, scale: 1, shift: -centre })
export const unit = (lo: number, hi: number): PieceCut => ({ lo, hi, scale: 1 / (hi - lo), shift: -lo / (hi - lo) })

/** mm past a feature: a plane on a feature's end face would cut along that face. */
export const CUT_MARGIN = 0.05

export interface Piece {
  mesh: MeshData
  lo: Uint32Array
  hi: Uint32Array
}

export function cutPiece(solid: Manifold, c: PieceCut): Manifold {
  return scoped((s) => {
    const above = s.own(solid.trimByPlane([0, 1, 0], c.lo))
    const piece = s.own(above.trimByPlane([0, -1, 0], -c.hi))
    return s.keep(s.own(piece.transform([1, 0, 0, 0, 0, c.scale, 0, 0, 0, 0, 1, 0, 0, c.shift, 0, 1])))
  })
}

/** mm: far above Float32 noise, far below any feature. */
const SAME = 1e-4

class Outline {
  readonly xz: number[] = []

  id(x: number, z: number): number {
    for (let i = 0; i < this.xz.length; i += 2) {
      if (Math.abs(this.xz[i] - x) < SAME && Math.abs(this.xz[i + 1] - z) < SAME) return i / 2
    }
    this.xz.push(x, z)
    return this.xz.length / 2 - 1
  }

  between(ax: number, az: number, bx: number, bz: number, skip: readonly number[]): number[] {
    const dx = bx - ax
    const dz = bz - az
    const len2 = dx * dx + dz * dz
    const found: [number, number][] = []
    for (let i = 0; i < this.xz.length / 2; i++) {
      if (skip.includes(i)) continue
      const qx = this.xz[2 * i] - ax
      const qz = this.xz[2 * i + 1] - az
      const t = (qx * dx + qz * dz) / len2
      if (t <= 0 || t >= 1) continue
      if (Math.hypot(qx - t * dx, qz - t * dz) < SAME) found.push([t, i])
    }
    return found.sort((a, b) => a[0] - b[0]).map(([, i]) => i)
  }
}

interface RawPiece {
  mesh: MeshData
  cut: PieceCut
  /** Reference Y; a piece bound at the part's end has none there. */
  planes: number[]
}

/** Snap cut-plane vertices onto the outline, split cut edges at the outline points they pass, drop the cut faces. */
function seal(raw: RawPiece, outline: Outline): Piece {
  const src = raw.mesh.positions
  const n = src.length / 3
  const pos: number[] = Array.from(src)
  // Plain arrays: vertices added on cut edges are appended.
  const plane: number[] = new Array<number>(n).fill(-1)
  const point: number[] = new Array<number>(n).fill(-1)
  for (let v = 0; v < n; v++) {
    const j = raw.planes.findIndex((y) => Math.abs(src[3 * v + 1] - y) < SAME)
    if (j < 0) continue
    plane[v] = j
    point[v] = outline.id(src[3 * v], src[3 * v + 2])
    pos[3 * v] = outline.xz[2 * point[v]]
    pos[3 * v + 1] = raw.planes[j]
    pos[3 * v + 2] = outline.xz[2 * point[v] + 1]
  }
  const added = new Map<number, number>()
  const vertexAt = (j: number, id: number): number => {
    const key = id * 2 + j
    let v = added.get(key)
    if (v === undefined) {
      v = pos.length / 3
      pos.push(outline.xz[2 * id], raw.planes[j], outline.xz[2 * id + 1])
      plane[v] = j
      point[v] = id
      added.set(key, v)
    }
    return v
  }
  const idx = raw.mesh.indices
  const out: number[] = []
  for (let t = 0; t < idx.length; t += 3) {
    const tri = [idx[t], idx[t + 1], idx[t + 2]]
    const on = tri.map((v) => plane[v])
    if (on[0] >= 0 && on[0] === on[1] && on[1] === on[2]) continue
    const k = [0, 1, 2].find((i) => on[i] >= 0 && on[i] === on[(i + 1) % 3])
    if (k === undefined) {
      out.push(...tri)
      continue
    }
    const a = tri[k]
    const b = tri[(k + 1) % 3]
    const c = tri[(k + 2) % 3]
    // A cut edge whose ends are one outline point (a sliver) collapses: its other edges become twins.
    if (point[a] === point[b]) continue
    const inside = outline.between(pos[3 * a], pos[3 * a + 2], pos[3 * b], pos[3 * b + 2], [point[a], point[b]])
    const chain = [a, ...inside.map((id) => vertexAt(on[k], id)), b]
    for (let i = 0; i + 1 < chain.length; i++) out.push(chain[i], chain[i + 1], c)
  }
  const positions = new Float32Array(pos.length)
  const lo: number[] = []
  const hi: number[] = []
  for (let v = 0; v < pos.length / 3; v++) {
    positions[3 * v] = pos[3 * v]
    positions[3 * v + 1] = pos[3 * v + 1] * raw.cut.scale + raw.cut.shift
    positions[3 * v + 2] = pos[3 * v + 2]
    if (plane[v] >= 0) (raw.planes[plane[v]] === raw.cut.lo ? lo : hi).push(v)
  }
  return { mesh: { positions, indices: new Uint32Array(out) }, lo: new Uint32Array(lo), hi: new Uint32Array(hi) }
}

export function meshPieces<K extends string>(
  wasm: ManifoldToplevel,
  solid: Manifold,
  cuts: Partial<Record<K, PieceCut>>,
  options: { symmetricX?: boolean } = {}
): Partial<Record<K, Piece>> {
  const box = solid.boundingBox()
  const isCut = (y: number) => y > box.min[1] + SAME && y < box.max[1] - SAME
  const entries = (Object.entries(cuts) as [K, PieceCut | undefined][]).filter((e): e is [K, PieceCut] => e[1] !== undefined)
  // Split once per plane, bottom to top: each split cuts only what is left above (6 splits instead of 10 trims of a flap bar).
  const planes = [...new Set(entries.flatMap(([, c]) => [c.lo, c.hi]).filter(isCut))].sort((a, b) => a - b)
  const raws = scoped((s) => {
    const slabs: { lo: number; hi: number; solid: Manifold }[] = []
    let rest = solid
    let lo = -Infinity
    for (const y of planes) {
      const [above, below] = rest.splitByPlane([0, 1, 0], y)
      s.own(above)
      slabs.push({ lo, hi: y, solid: s.own(below) })
      rest = above
      lo = y
    }
    slabs.push({ lo, hi: Infinity, solid: rest })
    const slabOf = (c: PieceCut) => {
      const lo = isCut(c.lo) ? c.lo : -Infinity
      const hi = isCut(c.hi) ? c.hi : Infinity
      const slab = slabs.find((sl) => sl.lo === lo && sl.hi === hi)
      if (!slab) throw new Error("peça não coincide com uma fatia entre planos consecutivos")
      return slab.solid
    }
    const out = {} as Record<K, RawPiece>
    for (const [k, cut] of entries) {
      out[k] = { mesh: exportMesh(slabOf(cut), wasm, "operations", false).mesh, cut, planes: [cut.lo, cut.hi].filter(isCut) }
    }
    return out
  })
  // Every outline point first, so each piece's cut edges get the points of every other piece's outline.
  const outline = new Outline()
  for (const r of Object.values<RawPiece>(raws)) {
    const p = r.mesh.positions
    for (let v = 0; v < p.length; v += 3) {
      if (r.planes.some((y) => Math.abs(p[v + 1] - y) < SAME)) outline.id(p[v], p[v + 2])
    }
  }
  // Mirrored points too, so a piece turned about Z (`turnedZ`) keeps the same cut-edge vertices as its neighbours.
  if (options.symmetricX) {
    const xz = [...outline.xz]
    for (let i = 0; i < xz.length; i += 2) outline.id(-xz[i], xz[i + 1])
  }
  const sealed: Partial<Record<K, Piece>> = {}
  for (const k of Object.keys(raws) as K[]) sealed[k] = seal(raws[k], outline)
  return sealed
}

/** (x, y, z) → (−x, −y, z): a rotation, so faces keep facing out; its lower and upper cut planes swap. */
export function turnedZ(piece: Piece): Piece {
  const positions = Float32Array.from(piece.mesh.positions)
  for (let i = 0; i < positions.length; i += 3) {
    positions[i] = -positions[i]
    positions[i + 1] = -positions[i + 1]
  }
  // Its own buffers: a buffer listed twice in a transfer fails the message.
  return { mesh: { positions, indices: Uint32Array.from(piece.mesh.indices) }, lo: Uint32Array.from(piece.hi), hi: Uint32Array.from(piece.lo) }
}

/** Scale Y, then translate; its cut planes land exactly on `lo` and `hi`. */
export interface Placement<K extends string = string> {
  piece: K
  x: number
  y: number
  scaleY: number
  lo: number
  hi: number
}

/** Null when a section would reach into a cap. Neighbours share one computed Y at every seam. */
export function layAlongY<K extends string>(
  length: number,
  cap: number,
  reach: number,
  centres: readonly number[],
  pieces: { capStart: K; capEnd: K; plain: K; section: (i: number) => K },
  x = 0
): Placement<K>[] | null {
  const half = length / 2
  let y = -half + cap
  const out: Placement<K>[] = [{ piece: pieces.capStart, x, y: -half, scaleY: 1, lo: -half, hi: y }]
  const plain = (to: number) => {
    // Skip a gap whose seams are one Float32 value: the piece would be flat.
    if (to - y > 1e-6 && Math.fround(to) !== Math.fround(y)) out.push({ piece: pieces.plain, x, y, scaleY: to - y, lo: y, hi: to })
    return out[out.length - 1].hi
  }
  for (const [i, c] of centres.entries()) {
    if (c - reach < y - 1e-9) return null
    const lo = plain(c - reach)
    y = c + reach
    out.push({ piece: pieces.section(i), x, y: c, scaleY: 1, lo, hi: y })
  }
  if (half - cap < y - 1e-9) return null
  out.push({ piece: pieces.capEnd, x, y: half, scaleY: 1, lo: plain(half - cap), hi: half })
  return out
}

export function assemble<K extends string>(pieces: Partial<Record<K, Piece>>, placements: readonly Placement<K>[]): MeshData {
  const placed = placements.map((pl) => {
    const piece = pieces[pl.piece]
    if (!piece) throw new Error(`peça ${pl.piece} ausente`)
    return piece
  })
  let vertices = 0
  let corners = 0
  for (const { mesh } of placed) {
    vertices += mesh.positions.length
    corners += mesh.indices.length
  }
  const positions = new Float32Array(vertices)
  const indices = new Uint32Array(corners)
  let vo = 0
  let io = 0
  for (const [i, pl] of placements.entries()) {
    const { mesh, lo, hi } = placed[i]
    const p = mesh.positions
    for (let i = 0; i < p.length; i += 3) {
      positions[vo + i] = p[i] + pl.x
      positions[vo + i + 1] = p[i + 1] * pl.scaleY + pl.y
      positions[vo + i + 2] = p[i + 2]
    }
    for (const v of lo) positions[vo + 3 * v + 1] = pl.lo
    for (const v of hi) positions[vo + 3 * v + 1] = pl.hi
    const base = vo / 3
    for (let i = 0; i < mesh.indices.length; i++) indices[io + i] = mesh.indices[i] + base
    vo += p.length
    io += mesh.indices.length
  }
  return { positions, indices }
}
