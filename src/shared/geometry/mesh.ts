import type { Manifold, ManifoldToplevel } from "manifold-3d"

import { MessageError } from "@/shared/errors"
import { message, type Message } from "@/shared/message"
import { ccw2, checkNoSelfIntersection, collinear, projectionAxis, side } from "./intersect"
import { rawManifold } from "./raw"
import type { MeshData } from "./stl"

// xyz only: manifold may carry extra vertex properties.
export function toMeshData(m: Manifold): MeshData {
  const mesh = m.getMesh()
  const stride = mesh.numProp
  const vertCount = mesh.vertProperties.length / stride
  const positions = new Float32Array(vertCount * 3)
  for (let v = 0; v < vertCount; v++) {
    positions[3 * v] = mesh.vertProperties[stride * v]
    positions[3 * v + 1] = mesh.vertProperties[stride * v + 1]
    positions[3 * v + 2] = mesh.vertProperties[stride * v + 2]
  }
  return { positions, indices: new Uint32Array(mesh.triVerts) }
}

function doubleArea(p: Float32Array, a: number, b: number, c: number): number {
  const ux = p[3 * b] - p[3 * a]
  const uy = p[3 * b + 1] - p[3 * a + 1]
  const uz = p[3 * b + 2] - p[3 * a + 2]
  const vx = p[3 * c] - p[3 * a]
  const vy = p[3 * c + 1] - p[3 * a + 1]
  const vz = p[3 * c + 2] - p[3 * a + 2]
  return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx)
}

// Exact Float32 equality: the precision we export at, not a geometric tolerance.
export function weld(mesh: MeshData): MeshData {
  const p = mesh.positions
  const n = p.length / 3
  // Each vertex's first copy, so the welded order is first occurrence.
  const first = positionIds(p)
  const remap = new Uint32Array(n)
  let kept = 0
  for (let v = 0; v < n; v++) remap[v] = first[v] === v ? kept++ : remap[first[v]]
  const out = new Float32Array(3 * kept)
  for (let v = 0; v < n; v++) {
    if (first[v] !== v) continue
    const k = 3 * remap[v]
    out[k] = p[3 * v]
    out[k + 1] = p[3 * v + 1]
    out[k + 2] = p[3 * v + 2]
  }
  return { positions: out, indices: mesh.indices.map((i) => remap[i]) }
}

export interface MeshDefects {
  zeroArea: number
  badEdges: number
}

export function meshDefects(mesh: MeshData): MeshDefects {
  const m = weld(mesh)
  const p = m.positions
  const idx = m.indices
  let zeroArea = 0
  const edges = new Map<string, number>()
  for (let t = 0; t < idx.length / 3; t++) {
    const [a, b, c] = [idx[3 * t], idx[3 * t + 1], idx[3 * t + 2]]
    if (doubleArea(p, a, b, c) === 0) zeroArea++
    for (const [u, v] of [
      [a, b],
      [b, c],
      [c, a],
    ]) {
      // +1 for u→v and −1 for v→u under one key: a closed, consistently oriented edge has one of each.
      const key = u < v ? `${u},${v}` : `${v},${u}`
      const e = edges.get(key) ?? 0
      edges.set(key, e + (u < v ? 1 : 1000))
    }
  }
  let badEdges = 0
  for (const e of edges.values()) if (e !== 1001) badEdges++
  return { zeroArea, badEdges }
}

// Dropping a collapsed triangle keeps the mesh closed: its two remaining edges are each other's twin.
export function cleanMesh(mesh: MeshData): MeshData {
  return cleanMeshSplits(mesh).mesh
}

// A split mesh is our triangulation, not the kernel's, so finalize certifies it as untrusted.
export function cleanMeshSplits(mesh: MeshData): { mesh: MeshData; splits: number } {
  const m = weld(mesh)
  const p = m.positions
  const kept: number[] = []
  let needles = 0
  for (let t = 0; t < m.indices.length / 3; t++) {
    const [a, b, c] = [m.indices[3 * t], m.indices[3 * t + 1], m.indices[3 * t + 2]]
    if (a === b || b === c || c === a) continue
    if (doubleArea(p, a, b, c) === 0) needles++
    kept.push(a, b, c)
  }
  if (!needles) return { mesh: { positions: p, indices: new Uint32Array(kept) }, splits: 0 }
  const { indices, splits } = splitNeedles(p, kept)
  return { mesh: { positions: p, indices }, splits }
}

// Dropping a needle opens a T-junction, so the neighbour across its long edge is split at the middle vertex
// (same plane, same area) and the needle goes. A needle beside another waits for it.
function splitNeedles(p: Float32Array, flat: readonly number[]): { indices: Uint32Array; splits: number } {
  const n = p.length / 3
  const tris: ([number, number, number] | null)[] = []
  for (let i = 0; i < flat.length; i += 3) tris.push([flat[i], flat[i + 1], flat[i + 2]])
  const edges = new Map<number, number>()
  const key = (u: number, v: number) => u * n + v
  const index = (t: number) => {
    const [a, b, c] = tris[t]!
    edges.set(key(a, b), t)
    edges.set(key(b, c), t)
    edges.set(key(c, a), t)
  }
  const unindex = (t: number) => {
    const [a, b, c] = tris[t]!
    for (const [u, v] of [
      [a, b],
      [b, c],
      [c, a],
    ]) {
      if (edges.get(key(u, v)) === t) edges.delete(key(u, v))
    }
  }
  tris.forEach((_, t) => index(t))
  const at = (i: number): [number, number, number] => [p[3 * i], p[3 * i + 1], p[3 * i + 2]]
  // Split only exactly collinear needles (orient2d); a rounded zero area is not enough.
  const flatArea = (t: number) => {
    const [a, b, c] = tris[t]!
    return doubleArea(p, a, b, c) === 0
  }
  const needle = (t: number) => {
    const [a, b, c] = tris[t]!
    return collinear(at(a), at(b), at(c))
  }
  const rotateMiddle = ([a, b, c]: [number, number, number]): [number, number, number] | null => {
    // On collinear points, order along any axis where they differ is the order along the line.
    const k = [0, 1, 2].find((i) => p[3 * a + i] !== p[3 * b + i] || p[3 * b + i] !== p[3 * c + i])
    if (k === undefined) return null
    const between = (x: number, y: number, z: number) => (p[3 * x + k] < p[3 * z + k] && p[3 * z + k] < p[3 * y + k]) || (p[3 * y + k] < p[3 * z + k] && p[3 * z + k] < p[3 * x + k])
    if (between(a, b, c)) return [a, b, c]
    if (between(b, c, a)) return [b, c, a]
    if (between(c, a, b)) return [c, a, b]
    return null
  }
  let splits = 0
  const queue = tris.map((_, t) => t).filter(needle)
  for (let guard = 0; queue.length && guard < 4 * flat.length; guard++) {
    const t = queue.shift()!
    if (!tris[t] || !needle(t)) continue
    const turned = rotateMiddle(tris[t]!)
    if (!turned) continue
    const [u, v, m] = turned
    const o = edges.get(key(v, u))
    if (o === undefined || o === t || !tris[o]) continue
    const [x, y, z] = tris[o]!
    const d = x === v && y === u ? z : y === v && z === u ? x : y
    // m already joined to d: the split would double that edge.
    if (d === m || edges.has(key(m, d)) || edges.has(key(d, m))) continue
    if (flatArea(o)) {
      // A needle beside another: split that one first.
      queue.push(t)
      continue
    }
    unindex(t)
    unindex(o)
    tris[t] = null
    tris[o] = [v, m, d]
    tris.push([m, u, d])
    index(o)
    index(tris.length - 1)
    splits++
    for (const s of [o, tris.length - 1]) if (needle(s)) queue.push(s)
  }
  const out: number[] = []
  for (const t of tris) if (t && doubleArea(p, t[0], t[1], t[2]) !== 0) out.push(...t)
  return { indices: new Uint32Array(out), splits }
}

// Open addressing on typed arrays, no Map or string keys: this runs on every displayed and written mesh.
export function isClosedManifold(mesh: MeshData): boolean {
  const n = mesh.positions.length / 3
  const idx = mesh.indices
  const m = idx.length
  const start = new Uint32Array(n + 1)
  for (let t = 0; t < m; t += 3) {
    for (let k = 0; k < 3; k++) {
      const u = idx[t + k]
      const v = idx[t + ((k + 1) % 3)]
      if (u === v || u >= n || v >= n) return false
      start[u + 1]++
    }
  }
  for (let v = 0; v < n; v++) start[v + 1] += start[v]
  const fill = start.slice(0, n)
  const out = new Uint32Array(m)
  for (let t = 0; t < m; t += 3) for (let k = 0; k < 3; k++) out[fill[idx[t + k]]++] = idx[t + ((k + 1) % 3)]
  for (let u = 0; u < n; u++) {
    const a = start[u]
    const b = start[u + 1]
    for (let i = a; i < b; i++) {
      const v = out[i]
      for (let j = i + 1; j < b; j++) if (out[j] === v) return false
      // Directed edges are unique, so finding v → u is enough.
      let back = false
      for (let j = start[v]; j < start[v + 1]; j++) {
        if (out[j] === u) {
          back = true
          break
        }
      }
      if (!back) return false
    }
  }
  return true
}

/**
 * Proves that kept triangles touching welded seam vertices close every internal seam 1-for-1:
 * each directed seam edge u→v is unique (no non-manifold overlap) and paired with v→u (no open seam).
 */
export function verifySeamPairing(indices: Uint32Array, isSeamVert: Uint8Array): boolean {
  let edgeCount = 0
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t]
    const b = indices[t + 1]
    const c = indices[t + 2]
    const sa = isSeamVert[a]
    const sb = isSeamVert[b]
    const sc = isSeamVert[c]
    if (sa && sb) edgeCount++
    if (sb && sc) edgeCount++
    if (sc && sa) edgeCount++
  }
  if (edgeCount === 0) return true
  if (edgeCount & 1) return false

  let cap = 64
  while (cap < edgeCount * 2) cap <<= 1
  const mask = cap - 1
  const kLo = new Int32Array(cap).fill(-1)
  const kHi = new Int32Array(cap)
  // Bit 0 = lo→hi, Bit 1 = hi→lo; every active edge must end at 3.
  const flags = new Uint8Array(cap)

  const add = (u: number, v: number): boolean => {
    if (u === v) return false
    const lo = u < v ? u : v
    const hi = u < v ? v : u
    const bit = u < v ? 1 : 2
    let h = (Math.imul(lo, 0x9e3779b1) ^ Math.imul(hi, 0x85ebca77)) & mask
    for (;;) {
      const cur = kLo[h]
      if (cur < 0) {
        kLo[h] = lo
        kHi[h] = hi
        flags[h] = bit
        return true
      }
      if (cur === lo && kHi[h] === hi) {
        if (flags[h] & bit) return false
        flags[h] |= bit
        return true
      }
      h = (h + 1) & mask
    }
  }

  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t]
    const b = indices[t + 1]
    const c = indices[t + 2]
    const sa = isSeamVert[a]
    const sb = isSeamVert[b]
    const sc = isSeamVert[c]
    if (sa && sb && !add(a, b)) return false
    if (sb && sc && !add(b, c)) return false
    if (sc && sa && !add(c, a)) return false
  }
  for (let i = 0; i < cap; i++) {
    if (kLo[i] >= 0 && flags[i] !== 3) return false
  }
  return true
}

export function zeroAreaCount(mesh: MeshData): number {
  const p = mesh.positions
  const idx = mesh.indices
  let n = 0
  for (let t = 0; t < idx.length; t += 3) if (doubleArea(p, idx[t], idx[t + 1], idx[t + 2]) === 0) n++
  return n
}

export interface ExportResult {
  mesh: MeshData
  warning?: Message
}

export const DEGENERATE_WARNING: Message = message("shared.integrity.degenerate")

/** `detail` as a string: a tool's own check whose copy has no catalog key, shown as written. */
export class IntegrityError extends MessageError {
  readonly rule: string
  readonly instance?: string
  constructor(rule: string, detail: Message | string, instance?: string) {
    super(typeof detail === "string" ? message("shared.text", { text: detail }) : detail)
    this.name = "IntegrityError"
    this.rule = rule
    if (instance !== undefined) this.instance = instance
  }
}

// status() forces the lazy booleans; an invalid construction gives an empty solid with a non-NoError status.
export function checkSolid(m: Manifold): number {
  const status = m.status()
  if (status !== "NoError") throw new IntegrityError("worker.solid.status", message("shared.integrity.solidStatus", { status }))
  if (m.isEmpty() || m.numTri() === 0) throw new IntegrityError("worker.solid.empty", message("shared.integrity.solidEmpty"))
  const v = m.volume()
  if (!Number.isFinite(v) || !(v > 0)) throw new IntegrityError("worker.solid.volume", message("shared.integrity.solidVolume"))
  return v
}

export function signedVolume({ positions: p, indices: idx }: MeshData): number {
  let v = 0
  for (let t = 0; t < idx.length; t += 3) {
    const a = 3 * idx[t]
    const b = 3 * idx[t + 1]
    const c = 3 * idx[t + 2]
    v +=
      p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) -
      p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) +
      p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])
  }
  return v / 6
}

// Cheap (one pass per buffer), so the encoder repeats it on what it receives.
export function checkMeshBuffers(mesh: MeshData): void {
  const p = mesh.positions
  const idx: ArrayLike<number> = mesh.indices
  if (!p || !idx || !p.length || !idx.length) throw new IntegrityError("worker.mesh.empty", message("shared.integrity.meshEmpty"))
  if (p.length % 3 || idx.length % 3) throw new IntegrityError("worker.mesh.buffers", message("shared.integrity.meshBuffers"))
  for (let i = 0; i < p.length; i++) if (!Number.isFinite(p[i])) throw new IntegrityError("worker.mesh.finite", message("shared.integrity.meshFinite"))
  const n = p.length / 3
  if (idx instanceof Uint32Array) {
    for (let i = 0; i < idx.length; i++) if (idx[i] >= n) throw new IntegrityError("worker.mesh.index", message("shared.integrity.meshIndex"))
    return
  }
  for (let i = 0; i < idx.length; i++) {
    const k = idx[i]
    if (!(k >= 0 && k < n && k === Math.floor(k))) throw new IntegrityError("worker.mesh.index", message("shared.integrity.meshIndex"))
  }
}

// With `solid`, the enclosed volume must match it: leftover degenerates or a rebuild lost no material.
export function checkFinalMesh(mesh: MeshData, solid?: number): void {
  checkMeshBuffers(mesh)
  if (!isClosedManifold(mesh)) throw new IntegrityError("worker.mesh.closed", message("shared.integrity.meshClosed"))
  checkVolume(mesh, solid)
}

// Float32 rounding and kernel repair of degenerates move it far less; not a printing tolerance.
export const VOLUME_MATCH = 1e-3

function checkClosedFinal(mesh: MeshData, solid?: number): void {
  if (!mesh.indices.length) throw new IntegrityError("worker.mesh.empty", message("shared.integrity.meshEmpty"))
  checkVolume(mesh, solid)
}

function checkVolume(mesh: MeshData, solid?: number): void {
  const v = signedVolume(mesh)
  if (!Number.isFinite(v) || !(v > 0)) throw new IntegrityError("worker.mesh.orientation", message("shared.integrity.meshOrientation"))
  if (solid !== undefined && !(Math.abs(v - solid) <= VOLUME_MATCH * solid)) {
    throw new IntegrityError("worker.mesh.volume", message("shared.integrity.meshVolume"))
  }
}

// "operations": kernel operations only (or a producer that proves its mesh embedded), so the kernel's output
// contract holds and the fast path trusts it. "mesh": built from triangles; the constructor checks
// manifoldness, not embedding, so it is always certified.
export type Provenance = "operations" | "mesh"

export interface MeshPolicy {
  /** mm; absent or <= 0 accepts no zero-thickness fin. */
  finMax?: number
}

export function cleanPath(
  raw: MeshData,
  volume?: number,
  reclose?: (mesh: MeshData) => MeshData | null,
  policy?: MeshPolicy
): "fast" | "split" | "rebuild" {
  const { mesh, splits } = cleanMeshSplits(raw)
  if (!mesh.indices.length || !isClosedManifold(mesh)) return "rebuild"
  if (!splits) return "fast"
  try {
    certifySurface(mesh, volume, reclose, true, policy)
    return "split"
  } catch (e) {
    if (e instanceof IntegrityError) return "rebuild"
    throw e
  }
}

// Fast path, then rebuild, then the raw mesh: the first candidate that passes the final contract wins. The fast
// path is trusted only inside exportMesh for provenance "operations"; every other mesh is certified.
export function finalizeMesh(
  raw: MeshData,
  rebuild?: (mesh: MeshData) => MeshData | null,
  volume?: number,
  /** The triangle–triangle test; previews skip it. */
  intersections = true,
  policy?: MeshPolicy
): ExportResult {
  return finalize(raw, rebuild, volume, intersections, false, policy)
}

function finalize(
  raw: MeshData,
  rebuild: ((mesh: MeshData) => MeshData | null) | undefined,
  volume: number | undefined,
  intersections: boolean,
  trusted: boolean,
  policy?: MeshPolicy
): ExportResult {
  let strict = intersections
  let failure: unknown = null
  const certify = (mesh: MeshData) => certifySurface(mesh, volume, rebuild, strict, policy)
  // Certified with the triangle–triangle test at both qualities: two overlapping coplanar faces close their edges
  // like one face does. Null lets the next path run with the intersection check still on.
  const certifySplit = (mesh: MeshData): MeshData | null => {
    try {
      return certifySurface(mesh, volume, rebuild, true, policy)
    } catch (e) {
      if (e instanceof IntegrityError) {
        strict = true
        failure ??= e
        return null
      }
      throw e
    }
  }
  // Check before welding: welding would remap a bad index silently.
  checkMeshBuffers(raw)
  const { mesh: clean, splits } = cleanMeshSplits(raw)
  if (clean.indices.length && isClosedManifold(clean)) {
    if (!splits) {
      if (trusted) {
        checkClosedFinal(clean, volume)
        return { mesh: clean }
      }
      return { mesh: certify(clean) }
    }
    const certified = certifySplit(clean)
    if (certified) return { mesh: certified }
  }
  // One candidate failing certification does not end the export while a later one passes.
  const attempt = (make: () => MeshData | null): MeshData | null => {
    try {
      return make()
    } catch (e) {
      if (!(e instanceof IntegrityError)) throw e
      failure ??= e
      return null
    }
  }
  const rebuilt = raw.indices.length ? rebuild?.(raw) : null
  if (rebuilt) {
    checkMeshBuffers(rebuilt)
    const rc = cleanMeshSplits(rebuilt)
    if (rc.mesh.indices.length && isClosedManifold(rc.mesh)) {
      const mesh = rc.splits ? certifySplit(rc.mesh) : attempt(() => certify(rc.mesh))
      if (mesh) return { mesh }
    }
    if (isClosedManifold(rebuilt) && zeroAreaCount(rebuilt) === 0) {
      const mesh = attempt(() => certify(rebuilt))
      if (mesh) return { mesh }
    }
  }
  const mesh = attempt(() => certify(raw))
  if (!mesh) throw failure
  return zeroAreaCount(mesh) === 0 ? { mesh } : { mesh, warning: DEGENERATE_WARNING }
}

export function certifySurface(
  mesh: MeshData,
  volume?: number,
  reclose?: (mesh: MeshData) => MeshData | null,
  intersections = true,
  policy?: MeshPolicy
): MeshData {
  // Re-closing can leave new pairs where fins were stacked: repeat (bounded).
  let out: MeshData | null = mesh
  for (let round = 0; round < CANCEL_ROUNDS && out; round++) {
    const next: MeshData | null = cancelCoincidentPairs(out, reclose)
    if (next === out) break
    out = next
  }
  if (!out) throw new IntegrityError("worker.mesh.closed", message("shared.integrity.meshClosed"))
  out = dropFlatComponents(out)
  checkMeshBuffers(out)
  checkFinalMesh(out, volume)
  const ids = positionIds(out.positions)
  checkWatertight(out, { ids, finMax: policy?.finMax })
  if (intersections) checkNoSelfIntersection(out, ids)
  return out
}

// A closed zero-thickness sheet (all vertices in one plane) holds no material, so dropping it keeps the volume.
export function dropFlatComponents(mesh: MeshData): MeshData {
  const ids = positionIds(mesh.positions)
  const idx = mesh.indices
  const T = idx.length / 3
  const n = mesh.positions.length / 3
  const parent = Uint32Array.from({ length: T }, (_, i) => i)
  const find = (t: number): number => {
    while (parent[t] !== t) t = parent[t] = parent[parent[t]]
    return t
  }
  const firstOnEdge = new Map<number, number>()
  for (let t = 0; t < T; t++) {
    for (let k = 0; k < 3; k++) {
      const u = ids[idx[3 * t + k]]
      const v = ids[idx[3 * t + ((k + 1) % 3)]]
      const key = u < v ? u * n + v : v * n + u
      const o = firstOnEdge.get(key)
      if (o === undefined) firstOnEdge.set(key, t)
      else parent[find(t)] = find(o)
    }
  }
  const P = (v: number): V3 => [mesh.positions[3 * v], mesh.positions[3 * v + 1], mesh.positions[3 * v + 2]]
  const plane = new Map<number, [V3, V3, V3]>()
  for (let t = 0; t < T; t++) {
    const r = find(t)
    if (plane.has(r)) continue
    const tri: [V3, V3, V3] = [P(idx[3 * t]), P(idx[3 * t + 1]), P(idx[3 * t + 2])]
    if (!collinear(...tri)) plane.set(r, tri)
  }
  const flat = new Map<number, boolean>()
  for (let t = 0; t < T; t++) {
    const r = find(t)
    if (flat.get(r) === false) continue
    const pl = plane.get(r)
    let on = !!pl
    for (let k = 0; k < 3 && on; k++) on = side(pl![0], pl![1], pl![2], P(idx[3 * t + k])) === 0
    flat.set(r, on)
  }
  if (![...flat.values()].some(Boolean)) return mesh
  const kept: number[] = []
  for (let t = 0; t < T; t++) if (!flat.get(find(t))) kept.push(idx[3 * t], idx[3 * t + 1], idx[3 * t + 2])
  return { positions: mesh.positions, indices: new Uint32Array(kept) }
}


// The KNOWN_REBUILDS need at most 2.
const CANCEL_ROUNDS = 4

// Zero-thickness fins: the pair's volumes cancel; reclose merges the open edges where they hung.
export function cancelCoincidentPairs(mesh: MeshData, reclose?: (mesh: MeshData) => MeshData | null): MeshData | null {
  const ids = positionIds(mesh.positions)
  const idx = mesh.indices
  const T = idx.length / 3
  const groups = new Map<string, number[]>()
  for (let t = 0; t < T; t++) {
    const key = [ids[idx[3 * t]], ids[idx[3 * t + 1]], ids[idx[3 * t + 2]]].sort((a, b) => a - b).join(",")
    const g = groups.get(key)
    if (g) g.push(t)
    else groups.set(key, [t])
  }
  const cyc = (t: number) => [ids[idx[3 * t]], ids[idx[3 * t + 1]], ids[idx[3 * t + 2]]]
  const opposite = (a: number, b: number) => {
    const x = cyc(a)
    const y = cyc(b).reverse()
    return [0, 1, 2].some((r) => x.every((v, i) => v === y[(i + r) % 3]))
  }
  const drop = new Uint8Array(T)
  let dropped = 0
  for (const g of groups.values()) {
    const open = [...g]
    while (open.length >= 2) {
      const a = open.shift()!
      const j = open.findIndex((b) => opposite(a, b))
      if (j < 0) continue
      drop[a] = drop[open.splice(j, 1)[0]] = 1
      dropped += 2
    }
  }
  if (!dropped) return mesh
  const kept: number[] = []
  for (let t = 0; t < T; t++) if (!drop[t]) kept.push(idx[3 * t], idx[3 * t + 1], idx[3 * t + 2])
  return reclose?.({ positions: mesh.positions, indices: new Uint32Array(kept) }) ?? null
}

// −0 and 0 alike; hashing the bit patterns keeps it linear, as a slicer welds an STL.
export function positionIds(positions: Float32Array): Uint32Array {
  const n = positions.length / 3
  const canon = new Float32Array(positions.length)
  for (let i = 0; i < canon.length; i++) canon[i] = positions[i] === 0 ? 0 : positions[i]
  const bits = new Uint32Array(canon.buffer)
  let size = 1
  while (size < 2 * n) size <<= 1
  const table = new Int32Array(size).fill(-1)
  const ids = new Uint32Array(n)
  for (let v = 0; v < n; v++) {
    const a = bits[3 * v]
    const b = bits[3 * v + 1]
    const c = bits[3 * v + 2]
    let h = (Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca77) ^ Math.imul(c, 0xc2b2ae3d)) & (size - 1)
    for (;;) {
      const w = table[h]
      if (w < 0) {
        table[h] = v
        ids[v] = v
        break
      }
      if (bits[3 * w] === a && bits[3 * w + 1] === b && bits[3 * w + 2] === c) {
        ids[v] = ids[w]
        break
      }
      h = (h + 1) & (size - 1)
    }
  }
  return ids
}

// PrusaSlicer and OrcaSlicer pair each half-edge of a pinch with the first opposite one they find; with
// alternating wedges either pairing closes both sheets, so only those pinches are accepted.
export interface WatertightOptions extends MeshPolicy {
  ids?: Uint32Array
}

export function checkWatertight(mesh: MeshData, options: WatertightOptions = {}): { pinched: number; fins: number } {
  const ids = options.ids ?? positionIds(mesh.positions)
  const finMax = options.finMax ?? 0
  const idx = mesh.indices
  const p = mesh.positions
  const n = p.length / 3
  const m = idx.length
  const fail = (): never => {
    throw new IntegrityError("worker.mesh.watertight", message("shared.integrity.meshWatertight"))
  }
  const start = new Uint32Array(n + 1)
  for (let t = 0; t < m; t += 3) {
    for (let k = 0; k < 3; k++) {
      const u = ids[idx[t + k]]
      if (u !== ids[idx[t + ((k + 1) % 3)]]) start[u + 1]++
    }
  }
  for (let v = 0; v < n; v++) start[v + 1] += start[v]
  const fill = start.slice(0, n)
  const out = new Uint32Array(start[n])
  const third = new Uint32Array(start[n])
  for (let t = 0; t < m; t += 3) {
    for (let k = 0; k < 3; k++) {
      const u = ids[idx[t + k]]
      const v = ids[idx[t + ((k + 1) % 3)]]
      if (u === v) continue
      third[fill[u]] = idx[t + ((k + 2) % 3)]
      out[fill[u]++] = v
    }
  }
  const uses = (u: number, v: number) => {
    const r: number[] = []
    for (let j = start[u]; j < start[u + 1]; j++) if (out[j] === v) r.push(third[j])
    return r
  }
  let pinched = 0
  let fins = 0
  for (let u = 0; u < n; u++) {
    for (let i = start[u]; i < start[u + 1]; i++) {
      const v = out[i]
      const forward = uses(u, v)
      const back = uses(v, u)
      if (forward.length !== back.length) fail()
      if (forward.length === 1 || v < u) continue
      // Each pinch once (from its lower end, first occurrence in the row).
      let first = true
      for (let j = start[u]; j < i; j++) if (out[j] === v) first = false
      if (!first) continue
      if (forward.length !== 2) fail()
      const kind = alternates(p, u, v, forward, back, finMax)
      if (kind === "bad") fail()
      if (kind === "fin") fins++
      else pinched++
    }
  }
  return { pinched, fins }
}

function alternates(p: Float32Array, u: number, v: number, forward: readonly number[], back: readonly number[], finMax = 0): "pinch" | "fin" | "bad" {
  // Position ids are the first vertex index with that position (positionIds), so they index `p` directly.
  const P = (k: number): [number, number, number] => [p[3 * k], p[3 * k + 1], p[3 * k + 2]]
  const U = P(u)
  const V = P(v)
  const W0 = P(forward[0])
  if (collinear(U, V, W0)) return "bad"
  // Exact angular order about U → V from the half-plane of W0; a tie means both faces in one half-plane.
  const axis = projectionAxis(U, V, W0) as 0 | 1 | 2
  const half = (W: readonly number[]) => {
    const s = side(U, V, W0, W as V3)
    if (s !== 0) return s > 0 ? 0 : 1
    return ccw2(axis, U, V, W0) * ccw2(axis, U, V, W as V3) > 0 ? 0 : 1
  }
  const faces = [...forward.map((k) => ({ W: P(k), f: true, k })), ...back.map((k) => ({ W: P(k), f: false, k }))].map((x) => ({ ...x, h: half(x.W) }))
  if (faces.some((x) => collinear(U, V, x.W))) return "bad"
  const tie = (a: (typeof faces)[number], b: (typeof faces)[number]) => a.h === b.h && side(U, V, a.W, b.W) === 0
  const order = (a: (typeof faces)[number], b: (typeof faces)[number]) => (a.h !== b.h ? a.h - b.h : -side(U, V, a.W, b.W))
  // Material runs from a back face to the next forward face; at a tie the forward face goes first (zero-width void).
  const alternating = (backFirst: boolean) => {
    const sorted = [...faces].sort((a, b) => (tie(a, b) ? (a.f === b.f ? 0 : a.f !== backFirst ? -1 : 1) : order(a, b)))
    for (let i = 0; i < sorted.length; i++) if (sorted[i].f === sorted[(i + 1) % sorted.length].f) return false
    return true
  }
  if (alternating(false)) return "pinch"
  if (!(finMax > 0) || !alternating(true)) return "bad"
  const pairs = faces.filter((x) => faces.some((y) => y !== x && y.f !== x.f && tie(x, y)))
  if (pairs.length !== 2) return "bad"
  const extent = (W: readonly number[]) =>
    Math.max(Math.hypot(V[0] - U[0], V[1] - U[1], V[2] - U[2]), Math.hypot(W[0] - U[0], W[1] - U[1], W[2] - U[2]), Math.hypot(W[0] - V[0], W[1] - V[1], W[2] - V[2]))
  return pairs.every((x) => extent(x.W) <= finMax) ? "fin" : "bad"
}

type V3 = readonly [number, number, number]

export function manifoldRebuilder(wasm: ManifoldToplevel): (mesh: MeshData) => MeshData | null {
  return (mesh) => {
    let m: Manifold | undefined
    try {
      // Merging open-edge vertices closes what cancelled pairs left; the output is never trusted.
      m = rawManifold(wasm, mesh, "untrusted", true)
      return m.status() === "NoError" && !m.isEmpty() ? toMeshData(m) : null
    } catch {
      return null
    } finally {
      m?.delete()
    }
  }
}

export function exportMesh(
  m: Manifold,
  wasm: ManifoldToplevel | undefined,
  provenance: Provenance,
  intersections = true,
  policy?: MeshPolicy
): ExportResult {
  const volume = checkSolid(m)
  // Extracted and finalized here, in one call: the trusted array never reaches a caller before it is certified.
  return finalize(toMeshData(m), wasm ? manifoldRebuilder(wasm) : undefined, volume, intersections, provenance === "operations", policy)
}
