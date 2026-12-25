import type { Manifold, ManifoldToplevel, Vec2, Vec3 } from "manifold-3d"

import { rawManifold } from "./raw"

/** Degrees between consecutive arc points. */
export interface Resolution {
  arcStepDeg: number
  /** mm, like OpenSCAD's $fs; segments may come out a little shorter after rounding to whole steps. */
  minSegment?: number
  /** mm that a straight piece may stand off the curve. Text reads it, because a long gentle curve turns too little for the angle. Simplifying the outline later adds its own tolerance. */
  chord?: number
}

export function arcSteps(deg: number, r: number, res: Resolution): number {
  const floor = res.minSegment ? (res.minSegment / r) * (180 / Math.PI) : 0
  return Math.max(1, Math.ceil(deg / Math.max(res.arcStepDeg, floor) - 1e-9))
}

// Counter-clockwise; a radius of 0 gives a sharp rectangle.
export function roundedRectPoints(
  width: number,
  depth: number,
  radius: number,
  res: Resolution
): Vec2[] {
  const hx = width / 2
  const hy = depth / 2
  if (radius <= 0) {
    return [
      [hx, -hy],
      [hx, hy],
      [-hx, hy],
      [-hx, -hy],
    ]
  }
  const steps = Math.max(1, Math.ceil(90 / res.arcStepDeg))
  const corners: [number, number, number][] = [
    [hx - radius, -hy + radius, -90],
    [hx - radius, hy - radius, 0],
    [-hx + radius, hy - radius, 90],
    [-hx + radius, -hy + radius, 180],
  ]
  const points: Vec2[] = []
  for (const [cx, cy, start] of corners) {
    for (let i = 0; i <= steps; i++) {
      const a = ((start + (90 * i) / steps) * Math.PI) / 180
      points.push([cx + radius * Math.cos(a), cy + radius * Math.sin(a)])
    }
  }
  return points
}

export interface Section {
  z: number
  width: number
  depth: number
  radius: number
}

// The hull of each consecutive pair is exact for straight or 45° walls whose corner radius grows with the offset.
export function loftSections(
  wasm: ManifoldToplevel,
  sections: readonly Section[],
  res: Resolution
): Manifold {
  return loftOutlines(wasm, sections.map((s) =>
    roundedRectPoints(s.width, s.depth, s.radius, res).map(([x, y]): Vec3 => [x, y, s.z])
  ))
}

export function loftOutlines(wasm: ManifoldToplevel, outlines: readonly Vec3[][]): Manifold {
  const { Manifold } = wasm
  const pieces: Manifold[] = []
  for (let i = 0; i < outlines.length - 1; i++) {
    pieces.push(Manifold.hull([...outlines[i], ...outlines[i + 1]]))
  }
  const result = Manifold.union(pieces)
  for (const p of pieces) p.delete()
  return result
}

export function roundedPrism(
  wasm: ManifoldToplevel,
  width: number,
  depth: number,
  radius: number,
  z0: number,
  z1: number,
  res: Resolution
): Manifold {
  const { CrossSection } = wasm
  const section = new CrossSection([roundedRectPoints(width, depth, radius, res)])
  const prism = section.extrude(z1 - z0)
  const placed = prism.translate([0, 0, z0])
  section.delete()
  prism.delete()
  return placed
}

// Needs positive corner radii and strictly increasing z. The kernel checks manifoldness, not embedding, so
// provenLoft proves it on the Float32 vertices handed over, falling back to loftSections when it does not.
export function loftRings(
  wasm: ManifoldToplevel,
  sections: readonly Section[],
  res: Resolution
): Manifold {
  if (sections.length < 2 || sections.some((s) => !(s.radius > 0))) return loftSections(wasm, sections, res)
  for (let i = 1; i < sections.length; i++) {
    if (!(sections[i].z > sections[i - 1].z)) throw new Error("loftRings: z must strictly increase.")
  }
  const rings = sections.map((s) => roundedRectPoints(s.width, s.depth, s.radius, res))
  const n = rings[0].length
  const m = sections.length
  const verts = new Float32Array(3 * (n * m + 2))
  rings.forEach((ring, j) => {
    ring.forEach(([x, y], i) => verts.set([x, y, sections[j].z], 3 * (j * n + i)))
  })
  const bottom = n * m
  const top = bottom + 1
  verts.set([0, 0, sections[0].z], 3 * bottom)
  verts.set([0, 0, sections[m - 1].z], 3 * top)
  const tris: number[] = []
  for (let j = 0; j < m - 1; j++) {
    for (let i = 0; i < n; i++) {
      const a = j * n + i
      const b = j * n + ((i + 1) % n)
      const c = a + n
      const d = b + n
      tris.push(a, b, d, a, d, c)
    }
  }
  for (let i = 0; i < n; i++) {
    const i1 = (i + 1) % n
    tris.push(bottom, i1, i)
    tris.push(top, (m - 1) * n + i, (m - 1) * n + i1)
  }
  if (!provenLoft(verts, n, m)) return loftSections(wasm, sections, res)
  return rawManifold(wasm, { positions: verts, indices: new Uint32Array(tris) }, "embedded")
}

// Each band lies in its own z slab, so it is embedded when every horizontal section is star-shaped about the
// axis: the step orientations are linear in t, so checking both ring ends suffices.
export function provenLoft(verts: Float32Array, n: number, m: number): boolean {
  const x = (j: number, i: number) => verts[3 * (j * n + (i % n))]
  const y = (j: number, i: number) => verts[3 * (j * n + (i % n)) + 1]
  const z = (j: number, i: number) => verts[3 * (j * n + (i % n)) + 2]
  const cr = (ax: number, ay: number, bx: number, by: number) => ax * by - ay * bx
  // Heights as written in Float32 (1 and 1 + 1e-8 are one value).
  for (let j = 0; j < m; j++) {
    for (let i = 1; i < n; i++) if (z(j, i) !== z(j, 0)) return false
    if (j > 0 && !(z(j, 0) > z(j - 1, 0))) return false
  }
  for (let j = 0; j < m; j++) {
    // Exactly one revolution: a pentagram's steps all turn counter-clockwise too, but go round twice.
    let crossings = 0
    for (let i = 0; i < n; i++) {
      if (!(cr(x(j, i), y(j, i), x(j, i + 1), y(j, i + 1)) > PROOF_MARGIN)) return false
      if (y(j, i) < 0 && y(j, i + 1) >= 0) crossings++
    }
    if (crossings !== 1) return false
  }
  for (let j = 0; j + 1 < m; j++) {
    for (let i = 0; i < n; i++) {
      const k = cr(x(j, i), y(j, i), x(j + 1, i + 1) - x(j + 1, i), y(j + 1, i + 1) - y(j + 1, i))
      const l = cr(x(j + 1, i + 1), y(j + 1, i + 1), x(j, i + 1) - x(j, i), y(j, i + 1) - y(j, i))
      if (!(k > PROOF_MARGIN && l > PROOF_MARGIN)) return false
    }
  }
  return true
}

/** mm²: above Float32 cross-product rounding at a few hundred mm, below any real term. */
const PROOF_MARGIN = 1e-9

/**
 * Proves on the Float32 vertices that a stack of equal-length rings forms an embedded closed surface:
 * strictly monotonic parallel planes along one coordinate axis, simple star-shaped CCW cross-sections
 * throughout every band (t ∈ (0, 1)), and non-folded end caps.
 */
export function provenConvexStack(
  verts: Float32Array,
  ids: readonly (readonly number[])[],
  n: number
): boolean {
  const m = ids.length
  if (m < 2 || n < 3) return false

  // Find a coordinate axis where each ring is planar in Float32 and strictly increasing.
  let axis: 0 | 1 | 2 | -1 = -1
  for (const cand of [2, 1, 0] as const) {
    let ok = true
    let prev = -Infinity
    for (let r = 0; r < m && ok; r++) {
      const h = verts[3 * ids[r][0] + cand]
      if (!Number.isFinite(h) || (r > 0 && !(h > prev))) {
        ok = false
        break
      }
      for (let j = 1; j < n; j++) {
        if (verts[3 * ids[r][j] + cand] !== h) {
          ok = false
          break
        }
      }
      prev = h
    }
    if (ok) {
      axis = cand
      break
    }
  }
  if (axis < 0) return false

  const u = (axis + 1) % 3
  const v = (axis + 2) % 3
  const px = (id: number) => verts[3 * id + u]
  const py = (id: number) => verts[3 * id + v]
  const cr = (ax: number, ay: number, bx: number, by: number) => ax * by - ay * bx

  type RingKind = "full" | "point" | "segment"
  const kinds: RingKind[] = new Array(m)
  const cu = new Float64Array(m)
  const cv = new Float64Array(m)

  for (let r = 0; r < m; r++) {
    const ring = ids[r]
    const uniq: number[] = []
    for (let j = 0; j < n; j++) {
      const id = ring[j]
      if (uniq.length === 0 || uniq[uniq.length - 1] !== id) uniq.push(id)
    }
    if (uniq.length > 1 && uniq[uniq.length - 1] === uniq[0]) uniq.pop()

    if (uniq.length === 1) {
      if (r !== 0 && r !== m - 1) return false
      kinds[r] = "point"
      cu[r] = px(uniq[0])
      cv[r] = py(uniq[0])
      continue
    }
    if (uniq.length === 2) {
      if (r !== 0 && r !== m - 1) return false
      const [a, b] = uniq
      if (px(a) === px(b) && py(a) === py(b)) return false
      kinds[r] = "segment"
      cu[r] = (px(a) + px(b)) / 2
      cv[r] = (py(a) + py(b)) / 2
      continue
    }
    kinds[r] = "full"
    let su = 0
    let sv = 0
    for (const id of uniq) {
      su += px(id)
      sv += py(id)
    }
    const cx = su / uniq.length
    const cy = sv / uniq.length
    cu[r] = cx
    cv[r] = cy

    // Simple CCW star-shaped polygon about its centroid (winding = 1).
    let crossings = 0
    for (let i = 0; i < uniq.length; i++) {
      const a = uniq[i]
      const b = uniq[(i + 1) % uniq.length]
      const ax = px(a) - cx
      const ay = py(a) - cy
      const bx = px(b) - cx
      const by = py(b) - cy
      if (!(cr(ax, ay, bx, by) > PROOF_MARGIN)) return false
      if (ay < 0 && by >= 0) crossings++
    }
    if (crossings !== 1) return false

    // End caps use a fan from ring[0]; every emitted cap triangle must have positive 2D area.
    if (r === 0 || r === m - 1) {
      const p0x = px(ring[0])
      const p0y = py(ring[0])
      for (let j = 1; j + 1 < n; j++) {
        const a = ring[0]
        const b = ring[j]
        const c = ring[j + 1]
        if (a === b || b === c || c === a) continue
        if (!(cr(px(b) - p0x, py(b) - p0y, px(c) - p0x, py(c) - p0y) > PROOF_MARGIN)) return false
      }
    }
  }

  for (let r = 0; r + 1 < m; r++) {
    const lo = ids[r]
    const hi = ids[r + 1]
    const loFull = kinds[r] === "full"
    const hiFull = kinds[r + 1] === "full"
    if (!loFull && !hiFull) return false

    let midCrossings = 0
    for (let j = 0; j < n; j++) {
      const k = (j + 1) % n
      const lj = lo[j]
      const lk = lo[k]
      const hj = hi[j]
      const hk = hi[k]
      const ajx = px(lj) - cu[r]
      const ajy = py(lj) - cv[r]
      const akx = px(lk) - cu[r]
      const aky = py(lk) - cv[r]
      const bjx = px(hj) - cu[r + 1]
      const bjy = py(hj) - cv[r + 1]
      const bkx = px(hk) - cu[r + 1]
      const bky = py(hk) - cv[r + 1]

      // Triangle 1: (lo[j], lo[k], hi[k]) — slice area = (1-t)² c0 + t(1-t) c1.
      if (lj !== lk && lk !== hk && hk !== lj) {
        const c0 = cr(ajx, ajy, akx, aky)
        const c1 = cr(bkx, bky, akx - ajx, aky - ajy)
        if (hiFull) {
          if (!(c0 > PROOF_MARGIN && c1 > PROOF_MARGIN)) return false
        } else {
          if (!(c0 > PROOF_MARGIN && c1 >= 0)) return false
        }
      }
      // Triangle 2: (lo[j], hi[k], hi[j]) — slice area = t(1-t) d1 + t² d2.
      if (lj !== hk && hk !== hj && hj !== lj) {
        const d1 = cr(ajx, ajy, bkx - bjx, bky - bjy)
        const d2 = cr(bjx, bjy, bkx, bky)
        if (loFull && hiFull) {
          if (!(d1 > PROOF_MARGIN && d2 > PROOF_MARGIN)) return false
        } else if (hiFull) {
          if (!(d1 >= 0 && d2 > PROOF_MARGIN)) return false
        } else {
          if (!(d1 > PROOF_MARGIN && d2 >= 0)) return false
        }
      }

      const mjy = (ajy + bjy) / 2
      const mky = (aky + bky) / 2
      if (mjy < 0 && mky >= 0) midCrossings++
    }
    if (midCrossings !== 1) return false
  }
  return true
}

/**
 * Closed solid through a stack of equal-length convex rings wound counter-clockwise in parallel planes.
 * Coincident points within a ring share one vertex, so a ring may close to a segment or point.
 * Proves embedding on the Float32 vertices before taking the direct mesh path, falling back to kernel hulls otherwise.
 */
export function loftConvex(
  wasm: ManifoldToplevel,
  rings: readonly (readonly Vec3[])[]
): Manifold {
  if (rings.length < 2) return loftOutlines(wasm, rings.map((r) => [...r]))
  const n = rings[0].length
  if (n < 3 || rings.some((r) => r.length !== n)) {
    return loftOutlines(wasm, rings.map((r) => [...r]))
  }
  const coords: number[] = []
  const ids = rings.map((ring) => {
    const local: number[] = []
    ring.forEach((p, j) => {
      const fx = Math.fround(p[0])
      const fy = Math.fround(p[1])
      const fz = Math.fround(p[2])
      const same = ring.findIndex(
        (q) => Math.fround(q[0]) === fx && Math.fround(q[1]) === fy && Math.fround(q[2]) === fz
      )
      if (same < j) {
        local.push(local[same])
        return
      }
      local.push(coords.length / 3)
      coords.push(fx, fy, fz)
    })
    return local
  })
  const positions = new Float32Array(coords)
  if (!provenConvexStack(positions, ids, n)) {
    return loftOutlines(wasm, rings.map((r) => [...r]))
  }
  const tris: number[] = []
  const tri = (a: number, b: number, c: number) => {
    if (a !== b && b !== c && c !== a) tris.push(a, b, c)
  }
  for (let r = 0; r + 1 < ids.length; r++) {
    const lo = ids[r]
    const hi = ids[r + 1]
    for (let j = 0; j < n; j++) {
      const k = (j + 1) % n
      tri(lo[j], lo[k], hi[k])
      tri(lo[j], hi[k], hi[j])
    }
  }
  const first = ids[0]
  const last = ids[ids.length - 1]
  for (let j = 1; j + 1 < n; j++) {
    tri(first[0], first[j + 1], first[j])
    tri(last[0], last[j], last[j + 1])
  }
  return rawManifold(
    wasm,
    { positions, indices: new Uint32Array(tris) },
    "embedded"
  )
}
