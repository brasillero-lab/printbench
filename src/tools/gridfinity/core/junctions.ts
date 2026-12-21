import type { Manifold, ManifoldToplevel } from "manifold-3d"

import type { Scope } from "@/shared/geometry/scope"
import type { Resolution } from "@/shared/geometry/shapes"
import { compartments, walls, type Layout, type LayoutContext, type Rect, type Wall } from "./layout"
import { FACET_OVERSHOOT, MIN_FILLET_RADIUS, ccw, filletSegments, overshootClear, quarterProfile } from "./removable"

/**
 * Not in the spec. Every compartment corner is a 90° inside corner and gets a vertical concave quarter circle, never
 * along the floor. The cavity's own corners keep the bin's radius; corners beside a removable plate get none (its rails
 * carry their own). With `clamp` each is built at the largest radius that fits; otherwise validation refuses it.
 */
export interface JunctionFillet {
  compartment: number
  x: number
  y: number
  sx: 1 | -1
  sy: 1 | -1
  radius: number
  /** ≤ the asked one; validation refuses when less than `radius` */
  fit: number
  behind: number
  /** [wall whose face is at x, wall whose face is at y]; null: the outer wall */
  walls: [string | null, string | null]
  overshoot?: boolean
}

export interface JunctionOptions {
  radius: number
  clamp?: boolean
  cavityRadius: number
  wallThickness: number
  removable: ReadonlySet<string>
  obstacles: readonly Rect[]
  /** The same checks then pass at the radius chosen. */
  clear?: (f: JunctionFillet) => boolean
  wallCuts?: readonly Rect[]
}

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6
const overlaps = (a: Rect, b: Rect) => a.x0 < b.x1 - 1e-9 && b.x0 < a.x1 - 1e-9 && a.y0 < b.y1 - 1e-9 && b.y0 < a.y1 - 1e-9

export function junctionFootprint(f: JunctionFillet, r = f.radius): Rect {
  const [x0, x1] = f.sx > 0 ? [f.x, f.x + r] : [f.x - r, f.x]
  const [y0, y1] = f.sy > 0 ? [f.y, f.y + r] : [f.y - r, f.y]
  return { x0, x1, y0, y1 }
}

export function junctionFillets(layout: Layout, ctx: LayoutContext, o: JunctionOptions): JunctionFillet[] {
  const R = o.radius
  if (!(R > 0) || !Number.isFinite(R)) return []
  const d = ctx.thickness
  const ws = walls(layout, ctx)
  const cav = ctx.rect
  const rc = Math.max(0, o.cavityRadius)
  const behind = Math.min(d, o.wallThickness) / 4
  const sideAt = (axis: "x" | "y", at: number, dir: 1 | -1, along: number): Wall | "outer" | null => {
    const [lo, hi] = axis === "x" ? [cav.x0, cav.x1] : [cav.y0, cav.y1]
    if (near(at, dir > 0 ? lo : hi)) return "outer"
    return ws.find((w) => w.axis === axis && near(w.pos, at - dir * (d / 2)) && w.from <= along + 1e-6 && w.to >= along - 1e-6) ?? null
  }
  const out: JunctionFillet[] = []
  compartments(layout, ctx).forEach((comp, i) => {
    const r = comp.rect
    type Corner = { x: number; y: number; sx: 1 | -1; sy: 1 | -1; kind: "fillet" | "cavity" | "none"; walls: [string | null, string | null] }
    const corners: Corner[] = []
    for (const [x, sx] of [[r.x0, 1], [r.x1, -1]] as const) {
      for (const [y, sy] of [[r.y0, 1], [r.y1, -1]] as const) {
        const a = sideAt("x", x, sx, y)
        const b = sideAt("y", y, sy, x)
        const kind =
          a === "outer" && b === "outer" ? "cavity" : !a || !b || (a !== "outer" && o.removable.has(a.id)) || (b !== "outer" && o.removable.has(b.id)) ? "none" : "fillet"
        corners.push({ x, y, sx, sy, kind, walls: [a && a !== "outer" ? a.id : null, b && b !== "outer" ? b.id : null] })
      }
    }
    const sideFit = (c: Corner) => {
      let fit = Infinity
      for (const other of corners) {
        if (other === c) continue
        const sameRow = near(other.y, c.y)
        const sameCol = near(other.x, c.x)
        if (!sameRow && !sameCol) continue
        const len = sameRow ? r.x1 - r.x0 : r.y1 - r.y0
        fit = Math.min(fit, other.kind === "fillet" ? len / 2 : other.kind === "cavity" ? len - rc : len)
      }
      return fit
    }
    for (const c of corners) {
      if (c.kind !== "fillet") continue
      const base: JunctionFillet = { compartment: i + 1, x: c.x, y: c.y, sx: c.sx, sy: c.sy, behind, radius: R, fit: 0, walls: c.walls }
      const clear = (q: number) => !o.obstacles.some((x) => overlaps(junctionFootprint(base, q), x)) && (!o.clear || o.clear({ ...base, radius: q }))
      const most = Math.min(R, sideFit(c))
      let fit = most
      if (!clear(most)) {
        let lo = 0
        let hi = most
        for (let k = 0; k < 40; k++) {
          const mid = (lo + hi) / 2
          if (clear(mid)) lo = mid
          else hi = mid
        }
        fit = lo
      }
      const room = fit < MIN_FILLET_RADIUS ? 0 : fit
      const radius = o.clamp ? room : R
      const past = radius + FACET_OVERSHOOT
      // Room past R: the same fit at R + FACET_OVERSHOOT, and no wall cutter behind either face.
      const slivers = [
        { x0: Math.min(c.x + c.sx * radius, c.x + c.sx * past), x1: Math.max(c.x + c.sx * radius, c.x + c.sx * past), y0: Math.min(c.y, c.y - c.sy * base.behind), y1: Math.max(c.y, c.y - c.sy * base.behind) },
        { x0: Math.min(c.x, c.x - c.sx * base.behind), x1: Math.max(c.x, c.x - c.sx * base.behind), y0: Math.min(c.y + c.sy * radius, c.y + c.sy * past), y1: Math.max(c.y + c.sy * radius, c.y + c.sy * past) },
      ]
      const overshoot = radius > 0 && past <= sideFit(c) + 1e-9 && clear(past) && slivers.every((r) => overshootClear(r, o.wallCuts))
      out.push({ ...base, radius, fit: room, overshoot })
    }
  })
  return out
}

/** `n` even; end facets through the nominal tangent points, their vertices 0.1 µm behind the faces. */
export function junctionPolygon(f: JunctionFillet, n: number, r = f.radius): [number, number][] {
  return ccw(quarterProfile(r, n, f.behind, f.behind, Infinity, f.overshoot ?? true).map(([a, b]) => [f.x + f.sx * a, f.y + f.sy * b] as [number, number]))
}

/** A 4-segment arc's chords lie inside the circle, so the pieces cover the built profile. */
export function junctionPieces(f: JunctionFillet): [number, number][][] {
  const n = 4
  const cx = f.x + f.sx * f.radius
  const cy = f.y + f.sy * f.radius
  const arc = Array.from({ length: n + 1 }, (_, k) => {
    const t = (k / n) * (Math.PI / 2)
    return [cx - f.sx * f.radius * Math.sin(t), cy - f.sy * f.radius * Math.cos(t)] as [number, number]
  })
  return arc.slice(1).map((p, k) => [[f.x, f.y], arc[k], p])
}

/** One solid, one operand; null when none. Caller's scope owns it. */
export function junctionSolid(wasm: ManifoldToplevel, fillets: readonly JunctionFillet[], z0: number, z1: number, res: Resolution | undefined, s: Scope): Manifold | null {
  const built = fillets.filter((f) => f.radius > 0)
  if (!built.length) return null
  const section = s.own(new wasm.CrossSection(built.map((f) => junctionPolygon(f, filletSegments(f.radius, res))), "Positive"))
  return s.own(s.own(section.extrude(z1 - z0)).translate([0, 0, z0]))
}
