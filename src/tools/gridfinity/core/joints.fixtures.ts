import type { CrossSection, Manifold, ManifoldToplevel, Vec3 } from "manifold-3d"
import { afterEach, beforeAll, expect } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { type Resolution } from "@/shared/geometry/shapes"
import { EXPORT_RESOLUTION, PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"

import { baseplateErrors, buildBaseplateParts, type BaseplatePart } from "./assembly"
import {
  DEFAULT_BASEPLATE_BUILD,
  buildBaseplate,
  type BaseplateBuild,
} from "./baseplate"
import {
  jointContext,
  jointCutter,
  jointInsert,
  planJoints,
  seamCutters,
  type Joint,
} from "./joints"

export let wasm: ManifoldToplevel

export function setupJointTests(): void {
  beforeAll(async () => {
    wasm = await loadKernel()
  })
  afterEach(() => {
    for (const m of owned.splice(0)) m.delete()
  })
}

// Conventions written out so a wrong constant fails: butterfly tolerance 0.1 → 0.05 per side + 0.1 above;
// clip clearance 0.05 per flank, Aperto 0.04 per leg; pin holes Ø2 for Ø1.75 filament; screw-together
// Ø3.35 for M3; minimum wall 0.9 = two 0.45 perimeters; countersink Ø3 + 2·2.5 at 45°, counterbore
// Ø5.5 × 3. The epsilons are numeric, not printing tolerances.
export const VOL_EPS = 1e-4
export const HIT = 1e-3

export const owned: { delete(): void }[] = []
export const own = <T extends Manifold | CrossSection>(m: T): T => {
  owned.push(m)
  return m
}

export const plate = (patch: Partial<BaseplateBuild>): BaseplateBuild => ({ ...DEFAULT_BASEPLATE_BUILD, splitMode: "auto", ...patch })

export function parts(p: BaseplateBuild, res: Resolution = PREVIEW_RESOLUTION, preview = false): BaseplatePart[] {
  const out = buildBaseplateParts(wasm, p, res, { preview })
  for (const part of out) own(part.solid)
  return out
}

export const vol = (m: Manifold) => m.volume()
export const interVol = (a: Manifold, b: Manifold) => vol(own(a.intersect(b)))

export function cutterUnion(p: BaseplateBuild, res: Resolution): Manifold | null {
  const jp = planJoints(p)
  if (!jp.joints.length) return null
  const cutters = [...jp.joints.map((j) => own(jointCutter(wasm, jp.ctx, j, res))), ...seamCutters(wasm, jp.ctx).map(own)]
  return own(wasm.Manifold.union(cutters))
}

export const FRAME_7x3 = { cellsX: 7, cellsY: 3 }
export const WEIGHTED_7x3 = { cellsX: 7, cellsY: 3, style: "weighted" as const, magnetHoles: true }
export const TALL = { profileStart: 7.1 } // 6.75 + 0.35

export function loops(cs: CrossSection) {
  const out = cs.toPolygons().map((poly) => {
    let area = 0
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity]
    poly.forEach(([x, y], i) => {
      const [nx, ny] = poly[(i + 1) % poly.length]
      area += (x * ny - nx * y) / 2
      x0 = Math.min(x0, x)
      y0 = Math.min(y0, y)
      x1 = Math.max(x1, x)
      y1 = Math.max(y1, y)
    })
    return { area, x0, x1, y0, y1 }
  })
  cs.delete()
  return out
}

export const SMALL = { cellsX: 2, cellsY: 2, splitMode: "manual" as const, cutsX: [1], cutsY: [] }
export const SMALL_WEIGHTED = { ...SMALL, style: "weighted" as const, magnetHoles: true }

export interface Seated {
  p: BaseplateBuild
  pieces: Manifold[]
  joints: Joint[]
  inserts: Manifold[]
  whole: Manifold
}

export function seated(patch: Partial<BaseplateBuild>): Seated {
  const p = plate({ ...SMALL, ...patch })
  expect(baseplateErrors(p)).toEqual([])
  const ps = parts(p, EXPORT_RESOLUTION)
  const jp = planJoints(p)
  const ctx = jointContext(p)
  return {
    p,
    pieces: ps.filter((x) => x.role === "piece").map((x) => x.solid),
    joints: jp.joints,
    inserts: jp.joints.map((j) => own(jointInsert(wasm, ctx, j, EXPORT_RESOLUTION))),
    whole: own(buildBaseplate(wasm, p, EXPORT_RESOLUTION)),
  }
}

export function overlap(s: Seated, i: number, d: Vec3): number {
  const moved = own(s.inserts[i].translate(d))
  return s.pieces.reduce((sum, piece) => sum + interVol(moved, piece), 0)
}

export const dirs = (j: Joint): { u: Vec3; v: Vec3 } =>
  j.axis === "x" ? { u: [1, 0, 0], v: [0, 1, 0] } : { u: [0, 1, 0], v: [-1, 0, 0] }
export const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k]

