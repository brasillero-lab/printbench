import type { SimplePolygon, Vec2 } from "manifold-3d"

type Face = [number, number, number]

const cross = (o: Vec2, a: Vec2, b: Vec2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
const dot = (o: Vec2, a: Vec2, b: Vec2) => (a[0] - o[0]) * (b[0] - o[0]) + (a[1] - o[1]) * (b[1] - o[1])

/** mm². Triangles below this are too thin to tell which way they turn. */
const SLIVER = 1e-9

/**
 * The same region with its triangles as compact as the outline allows. Long triangles along one side of a band lie flat
 * at that side's height, and the raised surface would show them as grooves. Compact ones cross from side to side.
 */
export function acrossBand(points: readonly Vec2[], triangles: readonly (readonly number[])[]): Face[] {
  const corners = Int32Array.from(triangles.flat())
  const n = points.length
  // Side k of face f goes from corner 3f + k to the next one. Each side knows its twin in the face next door.
  const twin = new Int32Array(corners.length).fill(-1)
  const next = (e: number) => (e % 3 === 2 ? e - 2 : e + 1)
  const open = new Map<number, number>()
  corners.forEach((a, e) => {
    const b = corners[next(e)]
    const other = open.get(b * n + a)
    if (other === undefined) open.set(a * n + b, e)
    else [twin[e], twin[other]] = [other, e]
  })
  const join = (e: number, o: number) => {
    twin[e] = o
    if (o >= 0) twin[o] = e
  }
  const queue = Array.from(corners.keys()).filter((e) => twin[e] > e)
  // Each swap brings the triangulation closer to the most compact one. The cap only guards against rounding.
  for (let swaps = 0; queue.length && swaps < 50 * n; ) {
    const e = queue.pop()!
    const o = twin[e]
    if (o < 0) continue
    const [e1, o1] = [next(e), next(o)]
    const [e2, o2] = [next(e1), next(o1)]
    const [a, b, c, d] = [corners[e], corners[e1], corners[e2], corners[o2]]
    const [pa, pb, pc, pd] = [points[a], points[b], points[c], points[d]]
    // The corners that face the edge add up to more than half a turn.
    if (cross(pc, pa, pb) * dot(pd, pa, pb) + cross(pd, pb, pa) * dot(pc, pa, pb) >= -SLIVER) continue
    // The other diagonal has to stay inside.
    if (cross(pd, pb, pc) <= SLIVER || cross(pc, pa, pd) <= SLIVER) continue
    // The faces a-b-c and b-a-d become d-b-c and c-a-d.
    const [bc, ca, ad, db] = [twin[e1], twin[e2], twin[o1], twin[o2]]
    corners[e] = d
    corners[o] = c
    corners[o1] = a
    corners[o2] = d
    corners[e1] = b
    corners[e2] = c
    join(e, db)
    join(e1, bc)
    join(e2, o2)
    join(o, ca)
    join(o1, ad)
    swaps++
    queue.push(e, e1, o, o1)
  }
  return Array.from({ length: corners.length / 3 }, (_, f): Face => [corners[3 * f], corners[3 * f + 1], corners[3 * f + 2]])
}

/**
 * Cuts the edges between two faces where `middle` returns a new point, among those that `may` need one. There are
 * `count` points before the cuts.
 */
export function splitEdges(faces: readonly Face[], may: (a: number, b: number) => boolean, middle: (a: number, b: number) => number | undefined, count: number): Face[] {
  const cuts = new Map<number, number>()
  const seen = new Set<number>()
  const key = (a: number, b: number) => Math.min(a, b) * count + Math.max(a, b)
  const visit = (a: number, b: number) => {
    if (!may(a, b)) return
    const k = key(a, b)
    if (!seen.has(k)) seen.add(k)
    else {
      // The second time around, the edge has a face on each side.
      const m = middle(a, b)
      if (m !== undefined) cuts.set(k, m)
    }
  }
  for (const [a, b, c] of faces) {
    visit(a, b)
    visit(b, c)
    visit(c, a)
  }
  if (!cuts.size) return [...faces]
  return faces.flatMap((face): Face[] => {
    const cut = [cuts.get(key(face[0], face[1])), cuts.get(key(face[1], face[2])), cuts.get(key(face[2], face[0]))]
    const n = cut.filter((m) => m !== undefined).length
    if (!n) return [face]
    if (n === 3) return [[face[0], cut[0]!, cut[2]!], [face[1], cut[1]!, cut[0]!], [face[2], cut[2]!, cut[1]!], [cut[0]!, cut[1]!, cut[2]!]]
    // Turned so that the first edge is cut, and the last one is not.
    const turn = [0, 1, 2].find((i) => cut[i] !== undefined && cut[(i + 2) % 3] === undefined)!
    const [a, b, c] = [0, 1, 2].map((i) => face[(turn + i) % 3])
    const [m, k] = [cut[turn]!, cut[(turn + 1) % 3]]
    return k === undefined ? [[a, m, c], [m, b, c]] : [[a, m, c], [m, k, c], [m, b, k]]
  })
}

/** Measures mm from a point to the nearest side of the loops, `limit` at most. */
export function distanceTo(loops: readonly SimplePolygon[]): (p: Vec2, limit: number) => number {
  const sides = new Float64Array(5 * loops.reduce((n, loop) => n + loop.length, 0))
  let k = 0
  for (const loop of loops)
    for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
      const dx = loop[i][0] - loop[j][0]
      const dy = loop[i][1] - loop[j][1]
      sides.set([loop[j][0], loop[j][1], dx, dy, 1 / (dx * dx + dy * dy || 1)], k)
      k += 5
    }
  return ([x, y], limit) => {
    let best = limit * limit
    for (let i = 0; i < sides.length; i += 5) {
      const px = x - sides[i]
      const py = y - sides[i + 1]
      const dx = sides[i + 2]
      const dy = sides[i + 3]
      const t = Math.min(1, Math.max(0, (px * dx + py * dy) * sides[i + 4]))
      const ex = px - t * dx
      const ey = py - t * dy
      const d = ex * ex + ey * ey
      if (d < best) best = d
    }
    return Math.sqrt(best)
  }
}
