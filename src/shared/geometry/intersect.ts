// Used on meshes without the kernel's guarantee. Pairs are classified exactly on the written Float32
// coordinates, so the verdict depends neither on rounding nor on triangle or corner order. Not detected: a
// shell wholly inside another, and overlaps whose surfaces only touch without crossing.
import { orient2d, orient3d } from "robust-predicates"

import { message } from "@/shared/message"
import { IntegrityError } from "./mesh"
import type { MeshData } from "./stl"

type V = readonly [number, number, number]

// Positive on the side (b − a) × (c − a) points to; robust-predicates returns the opposite sign.
export const side = (a: V, b: V, c: V, d: V): number => -orient3d(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], d[0], d[1], d[2])

export function ccw2(axis: 0 | 1 | 2, a: V, b: V, c: V): number {
  const [i, j] = axis === 0 ? [1, 2] : axis === 1 ? [2, 0] : [0, 1]
  return -orient2d(a[i], a[j], b[i], b[j], c[i], c[j])
}

// Chosen by exact orientation, so it never depends on a rounded cross product or corner order. -1 when collinear.
export function projectionAxis(a: V, b: V, c: V): 0 | 1 | 2 | -1 {
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
  const w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
  const n = [Math.abs(u[1] * w[2] - u[2] * w[1]), Math.abs(u[2] * w[0] - u[0] * w[2]), Math.abs(u[0] * w[1] - u[1] * w[0])]
  const axes = ([0, 1, 2] as const).slice().sort((x, y) => n[y] - n[x])
  for (const axis of axes) if (ccw2(axis, a, b, c) !== 0) return axis
  return -1
}

export function collinear(a: V, b: V, c: V): boolean {
  return projectionAxis(a, b, c) === -1
}

function interiorsOverlap(axis: 0 | 1 | 2, A: readonly V[], B: readonly V[]): boolean {
  for (const [T, O] of [
    [A, B],
    [B, A],
  ] as const) {
    const o = ccw2(axis, T[0], T[1], T[2])
    for (let k = 0; k < 3; k++) {
      const p = T[k]
      const q = T[(k + 1) % 3]
      // This edge separates them if every vertex of the other is on or outside it.
      if (O.every((x) => ccw2(axis, p, q, x) * o <= 0)) return false
    }
  }
  return true
}

// Scale Float32 values by 2^149 to convert them to integers exactly.
const f32 = new Float32Array(1)
const u32 = new Uint32Array(f32.buffer)
function exact(x: number): bigint {
  f32[0] = x
  const bits = u32[0]
  const e = (bits >>> 23) & 0xff
  const m = bits & 0x7fffff
  const mag = e === 0 ? BigInt(m) : BigInt(m | 0x800000) << BigInt(e - 1)
  return bits >>> 31 ? -mag : mag
}
type X = readonly [bigint, bigint, bigint]
const xsub = (a: X, b: X): X => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const xdot = (a: X, b: X) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const xcross = (a: X, b: X): X => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
type Q = { num: bigint; den: bigint }
const less = (a: Q, b: Q) => a.num * b.den < b.num * a.den

// Exact positions along `d` on the line of the two planes. T must lie strictly on both sides.
function interval(T: readonly X[], n: X, o: X, d: X): [Q, Q] {
  const s = T.map((p) => xdot(n, xsub(p, o)))
  const ends: Q[] = []
  for (let k = 0; k < 3; k++) {
    if (s[k] === 0n) ends.push({ num: xdot(T[k], d), den: 1n })
    const j = (k + 1) % 3
    if ((s[k] > 0n && s[j] < 0n) || (s[k] < 0n && s[j] > 0n)) {
      // p + t (q − p) with t = s_p / (s_p − s_q): along d, (d·p (s_p − s_q) + s_p d·(q − p)) / (s_p − s_q).
      let num = xdot(d, T[k]) * (s[k] - s[j]) + s[k] * xdot(d, xsub(T[j], T[k]))
      let den = s[k] - s[j]
      if (den < 0n) {
        num = -num
        den = -den
      }
      ends.push({ num, den })
    }
  }
  const [a, b] = ends
  return less(a, b) ? [a, b] : [b, a]
}

function properCrossing(A: readonly V[], B: readonly V[]): boolean {
  // Each must lie strictly on both sides of the other's plane, or it meets that plane only on its boundary.
  const sa = A.map((p) => Math.sign(side(B[0], B[1], B[2], p)))
  const sb = B.map((p) => Math.sign(side(A[0], A[1], A[2], p)))
  if (!(sa.includes(1) && sa.includes(-1) && sb.includes(1) && sb.includes(-1))) return false
  // Their open intervals on the line of the two planes overlap over a positive length.
  const XA = A.map((p) => p.map(exact) as unknown as X)
  const XB = B.map((p) => p.map(exact) as unknown as X)
  const na = xcross(xsub(XA[1], XA[0]), xsub(XA[2], XA[0]))
  const nb = xcross(xsub(XB[1], XB[0]), xsub(XB[2], XB[0]))
  const d = xcross(na, nb)
  const [a0, a1] = interval(XA, nb, XB[0], d)
  const [b0, b1] = interval(XB, na, XA[0], d)
  return less(less(a0, b0) ? b0 : a0, less(a1, b1) ? a1 : b1)
}

export type PairKind = "ok" | "crossing" | "double" | "coincident"

// "double": coplanar and facing the same way, one surface laid twice.
export function classifyPair(A: readonly V[], ia: readonly number[], B: readonly V[], ib: readonly number[]): PairKind {
  // Opposite pairs are cancelled before this runs.
  if (new Set(ia.filter((x) => ib.includes(x))).size === 3) return "coincident"
  if (B.every((p) => side(A[0], A[1], A[2], p) === 0)) {
    const axis = projectionAxis(A[0], A[1], A[2])
    if (axis === -1 || !interiorsOverlap(axis, A, B)) return "ok"
    // Opposite winding means two pieces touch face to face.
    return ccw2(axis, A[0], A[1], A[2]) * ccw2(axis, B[0], B[1], B[2]) > 0 ? "double" : "ok"
  }
  return properCrossing(A, B) ? "crossing" : "ok"
}

export function checkNoSelfIntersection(mesh: MeshData, ids: Uint32Array): number {
  const { hits, tested } = findSelfIntersections(mesh, ids, 1)
  if (hits.length) throw new IntegrityError("worker.mesh.self-intersection", message("shared.integrity.selfIntersection"))
  return tested
}

export function findSelfIntersections(mesh: MeshData, ids: Uint32Array, max = Infinity): { hits: [number, number, PairKind][]; tested: number } {
  const p = mesh.positions
  const idx = mesh.indices
  const T = idx.length / 3
  const hits: [number, number, PairKind][] = []
  if (!T) return { hits, tested: 0 }
  const vert = (v: number): V => [p[3 * v], p[3 * v + 1], p[3 * v + 2]]
  // Touching boxes count.
  const box = new Float64Array(6 * T)
  const cen = new Float64Array(3 * T)
  for (let t = 0; t < T; t++) {
    for (let k = 0; k < 3; k++) {
      let lo = Infinity
      let hi = -Infinity
      for (let c = 0; c < 3; c++) {
        const x = p[3 * idx[3 * t + c] + k]
        if (x < lo) lo = x
        if (x > hi) hi = x
      }
      box[6 * t + k] = lo
      box[6 * t + 3 + k] = hi
      cen[3 * t + k] = (lo + hi) / 2
    }
  }
  const order = Uint32Array.from({ length: T }, (_, i) => i)
  const nb: number[] = []
  const left: number[] = []
  const right: number[] = []
  const first: number[] = []
  const count: number[] = []
  const LEAF = 4
  const build = (lo: number, hi: number): number => {
    const node = left.length
    left.push(-1)
    right.push(-1)
    first.push(lo)
    count.push(hi - lo)
    const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]
    for (let i = lo; i < hi; i++) {
      const t = order[i]
      for (let k = 0; k < 3; k++) {
        b[k] = Math.min(b[k], box[6 * t + k])
        b[3 + k] = Math.max(b[3 + k], box[6 * t + 3 + k])
      }
    }
    nb.push(...b)
    if (hi - lo > LEAF) {
      const axis = [0, 1, 2].reduce((m, k) => (b[3 + k] - b[k] > b[3 + m] - b[m] ? k : m), 0)
      const slice = Array.from(order.subarray(lo, hi)).sort((x, y) => cen[3 * x + axis] - cen[3 * y + axis] || x - y)
      order.set(slice, lo)
      const mid = (lo + hi) >> 1
      left[node] = build(lo, mid)
      right[node] = build(mid, hi)
    }
    return node
  }
  build(0, T)
  const overlaps = (t: number, node: number) => {
    for (let k = 0; k < 3; k++) if (box[6 * t + k] > nb[6 * node + 3 + k] || box[6 * t + 3 + k] < nb[6 * node + k]) return false
    return true
  }
  const pairOverlap = (a: number, b: number) => {
    for (let k = 0; k < 3; k++) if (box[6 * a + k] > box[6 * b + 3 + k] || box[6 * a + 3 + k] < box[6 * b + k]) return false
    return true
  }
  // Repeated or collinear vertices enclose no interior for the crossing test.
  const skip = Uint8Array.from({ length: T }, (_, t) => {
    const [u, v, w] = [ids[idx[3 * t]], ids[idx[3 * t + 1]], ids[idx[3 * t + 2]]]
    return u === v || v === w || w === u || collinear(vert(idx[3 * t]), vert(idx[3 * t + 1]), vert(idx[3 * t + 2])) ? 1 : 0
  })
  let tested = 0
  const stack: number[] = []
  for (let a = 0; a < T; a++) {
    if (skip[a]) continue
    const ia = [ids[idx[3 * a]], ids[idx[3 * a + 1]], ids[idx[3 * a + 2]]]
    const A = [vert(idx[3 * a]), vert(idx[3 * a + 1]), vert(idx[3 * a + 2])]
    stack.push(0)
    while (stack.length) {
      const node = stack.pop()!
      if (!overlaps(a, node)) continue
      if (left[node] >= 0) {
        stack.push(left[node], right[node])
        continue
      }
      for (let i = first[node]; i < first[node] + count[node]; i++) {
        const b = order[i]
        if (b <= a || skip[b] || !pairOverlap(a, b)) continue
        tested++
        const ib = [ids[idx[3 * b]], ids[idx[3 * b + 1]], ids[idx[3 * b + 2]]]
        const B = [vert(idx[3 * b]), vert(idx[3 * b + 1]), vert(idx[3 * b + 2])]
        const kind = classifyPair(A, ia, B, ib)
        if (kind !== "ok") {
          hits.push([a, b, kind])
          if (hits.length >= max) return { hits, tested }
        }
      }
    }
  }
  return { hits, tested }
}
