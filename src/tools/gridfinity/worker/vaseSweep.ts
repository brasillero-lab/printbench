/** Invalid values are included: what the analysis accepts, and every verified repair, must build at both qualities. */
import type { ManifoldToplevel } from "manifold-3d"

import { DEFAULT_BIN, cavityContext, type BinParams } from "@/tools/gridfinity/core/bin"
import { WALL_SIDES } from "@/tools/gridfinity/core/cutouts"
import { splitLeaf, type Layout } from "@/tools/gridfinity/core/layout"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { applyPatch } from "@/tools/gridfinity/core/project/diagnostics"
import { formatMessage } from "@/tools/gridfinity/core/project/messages"
import { analyze } from "@/tools/gridfinity/core/project/rules"
import { buildPart } from "./build"
import { planJobs } from "./jobs"

/** mulberry32 */
function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function sweepCase(seed: number, i: number): BinParams {
  const r = rng(seed * 100_003 + i)
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]
  const k = pick([1, 1, 1, 2, 4])
  const cells = (max: number) => Math.max(1, Math.ceil(r() * max * k)) / k
  let p: BinParams = {
    ...DEFAULT_BIN,
    vaseMode: true,
    footDivision: k,
    cellsX: cells(k === 4 ? 1 : 3),
    cellsY: cells(k === 4 ? 1 : 2),
    heightUnits: pick([2, 3, 4, 6]),
    lip: r() > 0.15,
    lipStyle: pick(["normal", "reduced", "minimum"] as const),
    lipTop: pick(["flat", "rounded"] as const),
    lipNotches: r() < 0.15,
    vaseExtrusionWidth: pick([0.3, 0.45, 0.6, 0.8, 1.2, 1.6, 2, 2.35]),
    vaseLayerHeight: pick([0.1, 0.2, 0.35]),
    vaseBottomLayers: pick([1, 3, 5]),
    vaseSlit: pick(["fine", "fine", "visible"] as const),
    vaseSliceWidth: pick([1e-10, 1e-6, 1e-4, 0.001, 0.001, 0.01]),
    vaseVisibleSlitWidth: pick([0.05, 0.1, 0.1, 0.5, 2, 30, 90]),
    vaseSlicerGapClosing: pick([0, 0.049, 0.2]),
    vaseDividerGap: pick([-1, 0, 1e-9, 0.001, 0.04, 0.1, 0.1, 0.5, 2, 10, 50]),
    vaseInserts: pick(["all", "corners"] as const),
  }
  const ctx = cavityContext(p)
  const span = (a: number, b: number) => a + (0.2 + 0.6 * r()) * (b - a)
  let layout: Layout = p.layout
  if (r() < 0.6) {
    const axis = pick(["x", "y"] as const)
    layout = splitLeaf(layout, [], axis, axis === "x" ? span(ctx.rect.x0, ctx.rect.x1) : span(ctx.rect.y0, ctx.rect.y1), ctx)
    if (r() < 0.4 && layout.kind === "split") {
      const other = axis === "x" ? "y" : "x"
      try {
        layout = splitLeaf(layout, [pick([0, 1])], other, other === "x" ? span(ctx.rect.x0, ctx.rect.x1) : span(ctx.rect.y0, ctx.rect.y1), ctx)
      } catch {
        // A position outside that half: keep one wall.
      }
    }
  }
  p = { ...p, layout }
  const notched = r() < 0.25 ? [pick(WALL_SIDES)] : r() < 0.05 ? [...WALL_SIDES].slice(0, 2) : []
  if (notched.length) {
    const cutouts = { ...p.wallCutouts }
    for (const side of notched) cutouts[side] = { ...cutouts[side], enabled: true, width: pick([0.3, 0.5, 0.8]) }
    p = { ...p, wallCutouts: cutouts }
  }
  // Drawn last so the earlier cases keep their values.
  p = { ...p, vasePinch: r() < 0.8 }
  if (r() < 0.3) p = { ...p, vaseInserts: pick(["edges", "auto"] as const) }
  return p
}

export interface SweepResult {
  cases: number
  accepted: number
  repairsBuilt: number
  /** Analysis accepted, worker failed: must stay empty. */
  failures: { case: number; what: string; params: BinParams; failure: string }[]
}

export function runVaseSweep(wasm: ManifoldToplevel, seed: number, from: number, to: number): SweepResult {
  const out: SweepResult = { cases: 0, accepted: 0, repairsBuilt: 0, failures: [] }
  const builds = (p: BinParams): string | null => {
    for (const quality of ["preview", "export"] as const) {
      try {
        const { jobs } = planJobs({ kind: "bin", params: p }, quality, 1)
        buildPart(wasm, jobs[0])
      } catch (e) {
        return `${quality}: ${(e as Error).message}`
      }
    }
    return null
  }
  for (let i = from; i < to; i++) {
    const p = sweepCase(seed, i)
    out.cases++
    const a = analyze({ kind: "bin", params: p }, DEFAULT_BED_AREA)
    const errors = a.diagnostics.filter((d) => d.severity === "error")
    if (!errors.length) {
      out.accepted++
      const failure = builds(p)
      if (failure) out.failures.push({ case: i, what: "accepted", params: p, failure })
      continue
    }
    for (const r of a.repairs) {
      const q = applyPatch({ kind: "bin", params: p }, r.patch).params as BinParams
      if (analyze({ kind: "bin", params: q }, DEFAULT_BED_AREA).diagnostics.some((d) => d.severity === "error")) continue
      const failure = builds(q)
      out.repairsBuilt++
      if (failure) out.failures.push({ case: i, what: `repair “${formatMessage(r.label)}”`, params: q, failure })
    }
  }
  return out
}
