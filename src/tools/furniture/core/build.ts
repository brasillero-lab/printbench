import type { Manifold, ManifoldToplevel } from "manifold-3d"
import { rawManifold } from "@/shared/geometry/raw"
import { scoped } from "@/shared/geometry/scope"
import { dimensions, edgeProfile, validate, type Pull } from "./params"
import { MessageError } from "@/shared/errors"

type Point = [number, number]
const quarter = Math.PI / 2

// Distance inward from either vertical face, and height above the bed.
function corner(p: Pull, steps: number): Point[] {
  const points: Point[] = [[p.chamfer, 0]]
  const { radius, centreZ } = edgeProfile(p)
  if (radius > 0) {
    const segments = Math.ceil(steps / 2)
    for (let i = 0; i <= segments; i++) {
      const a = (Math.PI / 4) * (1 - i / segments)
      points.push([radius * (1 - Math.cos(a)), centreZ - radius * Math.sin(a)])
    }
  } else if (p.chamfer > 0) points.push([0, p.chamfer])
  return points
}

function section(p: Pull, inset: number, edge: Point[]): Point[] {
  const inside = inset - p.thickness / 2
  const outside = p.thickness / 2
  const bottom = edge.map(([u, z]): Point => [inside + u, z]).reverse()
  for (const [u, z] of edge) bottom.push([outside - u, z])
  const top = bottom.map(([u, z]): Point => [u, p.height - z]).reverse()
  return [...bottom, ...top]
}

function body(wasm: ManifoldToplevel, p: Pull, steps: number): Manifold {
  const d = dimensions(p)
  const positions: number[] = []
  const indices: number[] = []
  const edge = corner(p, steps)
  const profile = section(p, 0, edge)
  const n = profile.length
  function ring(points: Point[], xy: (u: number) => Point) {
    const start = positions.length / 3
    for (const [u, z] of points) {
      const [x, depth] = xy(u)
      positions.push(x, p.depth / 2 - depth, z)
    }
    if (!start) return
    for (let i = 0; i < n; i++) {
      const a = start + i
      const b = start + ((i + 1) % n)
      indices.push(a - n, a, b, a - n, b, b - n)
    }
  }

  const foot = (side: number) =>
    ring(profile, (u) => [side * (p.spacing / 2 + u / d.cos), 0])
  const turns = steps * 3
  function bend(side: number) {
    for (let k = 0; k <= turns; k++) {
      const fraction = side < 0 ? k / turns : 1 - k / turns
      const a = d.angle + (quarter - d.angle) * fraction
      ring(profile, (u) => [
        side * (d.halfGrip + (d.bendRadius + u) * Math.cos(a)),
        d.bendDepth + (d.bendRadius + u) * Math.sin(a),
      ])
    }
  }
  foot(-1)
  bend(-1)
  // Zero slope at both tangencies and at the thinnest point. Only the inner face moves.
  if (p.taper) {
    const count = steps * 8
    for (let i = 1; i < count; i++) {
      const t = (2 * i) / count - 1
      const inset = (p.taper * (1 + Math.cos(Math.PI * t))) / 2
      ring(section(p, inset, edge), (u) => [
        t * d.halfGrip,
        p.depth - p.thickness / 2 + u,
      ])
    }
  }
  bend(1)
  foot(1)
  const end = positions.length / 3 - n
  for (let i = 1; i < n - 1; i++)
    indices.push(0, i, i + 1, end, end + i + 1, end + i)
  return rawManifold(
    wasm,
    {
      positions: new Float32Array(positions),
      indices: new Uint32Array(indices),
    },
    "untrusted"
  )
}

export function buildPull(
  wasm: ManifoldToplevel,
  p: Pull,
  quality: "preview" | "export"
): Manifold {
  const error = Object.values(validate(p))[0]
  if (error) throw new MessageError(error)
  const d = dimensions(p)
  const steps = quality === "preview" ? 3 : 8
  return scoped((s) => {
    const blank = s.own(body(wasm, p, steps))
    // A single cutter per foot keeps the blind end flat and the axis normal to the drawer.
    const cutter = s.own(
      wasm.Manifold.cylinder(
        d.boreDepth + 1,
        d.diameter / 2,
        d.diameter / 2,
        steps * 8
      )
    )
    const horizontal = s.own(cutter.rotate([90, 0, 0]))
    const holes = [-1, 1].map((side) =>
      s.own(
        horizontal.translate([
          (side * p.spacing) / 2,
          p.depth / 2 + 1,
          p.height / 2,
        ])
      )
    )
    return s.keep(s.own(wasm.Manifold.difference([blank, ...holes])))
  })
}
