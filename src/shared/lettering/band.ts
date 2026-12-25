import type { SimplePolygon, Vec2 } from "manifold-3d"

type Face = [number, number, number]

/** mm⁴. A swap test below this is rounding. */
const ROUNDING = 1e-9
/** mm. Lower triangles can turn over when a file rounds their corners. Up to 256 mm from the origin, a file rounds by 0.00001 mm. */
const LOWEST = 1e-4

/** mm from the longest side of a triangle to the corner across it, given two sides from one corner. Negative if it turns right. */
const altitude = (ux: number, uy: number, vx: number, vy: number) => {
  const wx = ux - vx
  const wy = uy - vy
  return (ux * vy - uy * vx) / Math.sqrt(Math.max(ux * ux + uy * uy, vx * vx + vy * vy, wx * wx + wy * wy))
}

/** Every part of the face still stands after a cut that leaves none smaller than 1/`parts` of its area. */
export const canCut = (points: readonly Vec2[], [a, b, c]: Face, parts: number): boolean => {
  const [[ax, ay], [bx, by], [cx, cy]] = [points[a], points[b], points[c]]
  return altitude(bx - ax, by - ay, cx - ax, cy - ay) > parts * LOWEST
}

/**
 * The same region with its triangles as compact as the outline allows. Long triangles along one side of a band lie flat
 * at that side's height, and the raised surface would show them as grooves. Compact ones cross from side to side.
 */
export function acrossBand(points: readonly Vec2[], triangles: readonly (readonly number[])[]): Face[] {
  // Flat arrays and plain loops: this runs on every band of every letter.
  const n = 3 * triangles.length
  const corners = new Int32Array(n)
  for (let f = 0; f < triangles.length; f++) for (let k = 0; k < 3; k++) corners[3 * f + k] = triangles[f][k]
  // Side e goes from corner e to the next one of its face. Each side knows its twin in the face next door.
  const next = (e: number) => (e % 3 === 2 ? e - 2 : e + 1)
  const twin = new Int32Array(n).fill(-1)
  /** The last side that starts at each point, and the one before it. */
  const last = new Int32Array(points.length).fill(-1)
  const before = new Int32Array(n)
  const queue: number[] = []
  for (let e = 0; e < n; e++) {
    const a = corners[e]
    const b = corners[next(e)]
    let o = last[b]
    while (o >= 0 && corners[next(o)] !== a) o = before[o]
    if (o >= 0) {
      twin[e] = o
      twin[o] = e
      queue.push(e)
    }
    before[e] = last[a]
    last[a] = e
  }
  const join = (e: number, o: number) => {
    twin[e] = o
    if (o >= 0) twin[o] = e
  }
  // Each swap brings the triangulation closer to the most compact one. The cap only guards against rounding.
  for (let swaps = 0; queue.length && swaps < 50 * points.length; ) {
    const e = queue.pop()!
    const o = twin[e]
    if (o < 0) continue
    const e1 = next(e)
    const e2 = next(e1)
    const o1 = next(o)
    const o2 = next(o1)
    const a = points[corners[e]]
    const b = points[corners[e1]]
    const c = points[corners[e2]]
    const d = points[corners[o2]]
    const cax = a[0] - c[0]
    const cay = a[1] - c[1]
    const cbx = b[0] - c[0]
    const cby = b[1] - c[1]
    const dax = a[0] - d[0]
    const day = a[1] - d[1]
    const dbx = b[0] - d[0]
    const dby = b[1] - d[1]
    // The corners that face the edge add up to more than half a turn.
    if ((cax * cby - cay * cbx) * (dax * dbx + day * dby) + (dbx * day - dby * dax) * (cax * cbx + cay * cby) >= -ROUNDING) continue
    // The other diagonal has to stay inside, and leave two sound triangles.
    const dcx = c[0] - d[0]
    const dcy = c[1] - d[1]
    if (altitude(dbx, dby, dcx, dcy) <= LOWEST || altitude(dcx, dcy, dax, day) <= LOWEST) continue
    // The faces a-b-c and b-a-d become d-b-c and c-a-d.
    const [bc, ca, ad, db] = [twin[e1], twin[e2], twin[o1], twin[o2]]
    corners[e] = corners[o2]
    corners[o] = corners[e2]
    join(e, db)
    join(e1, bc)
    join(e2, o2)
    join(o, ca)
    join(o1, ad)
    swaps++
    queue.push(e, e1, o, o1)
  }
  return triangles.map((_, f): Face => [corners[3 * f], corners[3 * f + 1], corners[3 * f + 2]])
}

/**
 * Cuts the edges between two faces where `middle` returns a new point, at a quarter, half or three quarters. Only the
 * edges that `may` need one and whose faces stand high enough are asked.
 */
export function splitEdges(points: readonly Vec2[], faces: readonly Face[], may: (a: number, b: number) => boolean, middle: (a: number, b: number) => number | undefined): Face[] {
  const count = points.length
  const cuts = new Map<number, number>()
  /** The face that each edge was first seen on. */
  const seen = new Map<number, Face>()
  const key = (a: number, b: number) => Math.min(a, b) * count + Math.max(a, b)
  // With its sides cut no closer than a quarter from a corner, the smallest part of a face is a sixteenth of it.
  const sound = (face: Face) => canCut(points, face, 16)
  const visit = (a: number, b: number, face: Face) => {
    if (!may(a, b)) return
    const k = key(a, b)
    const other = seen.get(k)
    if (!other) seen.set(k, face)
    else if (sound(face) && sound(other)) {
      const m = middle(a, b)
      if (m !== undefined) cuts.set(k, m)
    }
  }
  for (const face of faces) {
    visit(face[0], face[1], face)
    visit(face[1], face[2], face)
    visit(face[2], face[0], face)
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
  const sides = new Float64Array(9 * loops.reduce((n, loop) => n + loop.length, 0))
  let k = 0
  for (const loop of loops)
    for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
      const [ax, ay] = loop[j]
      const [bx, by] = loop[i]
      const dx = bx - ax
      const dy = by - ay
      sides.set([Math.min(ax, bx), Math.max(ax, bx), Math.min(ay, by), Math.max(ay, by), ax, ay, dx, dy, 1 / (dx * dx + dy * dy || 1)], k)
      k += 9
    }
  return ([x, y], limit) => {
    let reach = limit
    let best = limit * limit
    for (let i = 0; i < sides.length; i += 9) {
      // Most sides are too far away to be the nearest.
      if (sides[i] > x + reach || sides[i + 1] < x - reach || sides[i + 2] > y + reach || sides[i + 3] < y - reach) continue
      const px = x - sides[i + 4]
      const py = y - sides[i + 5]
      const dx = sides[i + 6]
      const dy = sides[i + 7]
      const t = Math.min(1, Math.max(0, (px * dx + py * dy) * sides[i + 8]))
      const ex = px - t * dx
      const ey = py - t * dy
      const d = ex * ex + ey * ey
      if (d < best) {
        best = d
        reach = Math.sqrt(d)
      }
    }
    return reach
  }
}
