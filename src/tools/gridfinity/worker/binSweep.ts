/** Invalid values near their limits are included. The bottom text stays off: its font is a resource the worker loads. */
import type { ManifoldToplevel } from "manifold-3d"

import { DEFAULT_BIN, binScoops, cavityContext, withDividerCutout, withWallMode, type BinParams } from "@/tools/gridfinity/core/bin"
import { DEFAULT_WALL_CUTOUT, WALL_SIDES } from "@/tools/gridfinity/core/cutouts"
import { compartments, splitLeaf, walls, withIds, type Layout } from "@/tools/gridfinity/core/layout"
import { DEFAULT_POCKET_ITEM, DEFAULT_POCKET_SHAPE, type PocketFill } from "@/tools/gridfinity/core/pockets"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { applyPatch } from "@/tools/gridfinity/core/project/diagnostics"
import { analyze } from "@/tools/gridfinity/core/project/rules"
import { buildPart } from "./build"
import { BuildError } from "./failure"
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

/** A regular bin, possibly invalid. */
export function binSweepCase(seed: number, i: number): BinParams {
  const r = rng(seed * 7_919 + i * 104_729 + 11)
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]
  const maybe = (p: number) => r() < p
  const k = pick([1, 1, 1, 1, 2, 3])
  const cells = (max: number) => Math.max(1, Math.ceil(r() * max * k)) / k
  let p: BinParams = {
    ...DEFAULT_BIN,
    footDivision: k,
    cellsX: cells(3),
    cellsY: cells(2),
    heightUnits: pick([2, 3, 4, 6]),
    solid: maybe(0.1),
    wallThickness: pick([0.6, 0.95, 0.95, 1.2, 2.6]),
    floorTop: pick([5, 6, 7, 7, 9, 12]),
    lip: maybe(0.85),
    lipStyle: pick(["normal", "normal", "reduced", "minimum"] as const),
    lipTop: pick(["flat", "flat", "rounded"] as const),
    lipNotches: maybe(0.1),
    holes: pick(["none", "none", "magnet", "screw", "magnet+screw"] as const),
    holeLayout: pick(["all", "corners"] as const),
    magnetDepth: pick([2.4, 2.4, 4, 7]),
    screwDepth: pick([6, 6, 8, 12]),
    magnetRelease: pick(["off", "off", "off", "inner", "outer"] as const),
    magnetStyle: pick(["round", "round", "round", "ribs", "refined", "captive"] as const),
    supportlessHoles: maybe(0.2),
    thumbscrew: maybe(0.12),
    thumbscrewDepth: pick([4.75, 4.75, 6, 3]),
    floorStyle: maybe(0.2) ? "lite" : "solid",
    liteWall: pick([0.6, 0.95, 0.95, 1.5]),
    slidingLid: maybe(0.15),
    slidingLidHeadroom: pick([0.3, 0.35, 0.35, 1]),
    tabStyle: pick(["none", "none", "full", "left", "center"] as const),
    tabWidth: pick([12, 42, 84]),
    scoopStyle: pick(["none", "none", "rounded", "chamfered"] as const),
    scoopRadius: pick([0, 0, 5, 30]),
    dividerThickness: pick([0.6, 1.2, 1.2, 2]),
    dividerFilletMode: pick(["off", "full", "half", "custom"] as const),
    dividerFilletRadius: pick([0.5, 2, 6]),
    railFilletMode: pick(["off", "full", "quarter", "custom"] as const),
    railFilletRadius: pick([0.5, 3]),
    railDepth: pick([1, 2, 2, 4]),
    plateNubs: maybe(0.15),
    floorFillet: maybe(0.1) ? pick([2, 5, 30]) : 0,
  }
  const ctx = cavityContext(p)
  const span = (a: number, b: number) => a + (0.15 + 0.7 * r()) * (b - a)
  let layout: Layout = p.layout
  if (maybe(0.55)) {
    const axis = pick(["x", "y"] as const)
    try {
      layout = splitLeaf(layout, [], axis, axis === "x" ? span(ctx.rect.x0, ctx.rect.x1) : span(ctx.rect.y0, ctx.rect.y1), ctx)
      if (maybe(0.4) && layout.kind === "split") {
        const other = axis === "x" ? "y" : "x"
        layout = splitLeaf(layout, [pick([0, 1])], other, other === "x" ? span(ctx.rect.x0, ctx.rect.x1) : span(ctx.rect.y0, ctx.rect.y1), ctx)
      }
    } catch {
      // A position the editor would not take: keep what was split.
    }
  }
  p = { ...p, layout: withIds(layout) }
  for (const w of walls(p.layout, cavityContext(p))) {
    if (maybe(0.35)) p = withWallMode(p, w.id, true)
    if (maybe(0.12)) p = withDividerCutout(p, w.id, { enabled: true, width: pick([0.3, 0.5]) })
  }
  if (maybe(0.2)) {
    const cutouts = { ...p.wallCutouts }
    for (const side of maybe(0.8) ? [pick(WALL_SIDES)] : WALL_SIDES.slice(0, 2)) cutouts[side] = { ...DEFAULT_WALL_CUTOUT, enabled: true, width: pick([0.3, 0.5, 0.8]) }
    p = { ...p, wallCutouts: cutouts }
  }
  if (maybe(0.2)) {
    const depth = pick([2, 3, 6])
    if (maybe(0.5)) {
      p = { ...p, pocketItems: [{ ...DEFAULT_POCKET_ITEM, id: "p1", depth, x: pick([0, 8, -13]), y: pick([0, 13]) }] }
    } else {
      const fill: PocketFill = { ...DEFAULT_POCKET_SHAPE, depth, countX: pick([0, 0, 2, 9]), countY: pick([0, 1]), spacing: 2, alignX: "center", alignY: "center", rotation: 0 }
      const first = withIds(p.layout)
      const id = first.kind === "leaf" ? first.id : first.children[0].kind === "leaf" ? first.children[0].id : undefined
      if (id) p = { ...p, pocketFills: { [id]: fill } }
    }
  }
  return p
}

/** An independent generator aimed at the tray (`floorFillet`) under scoops, its radius often within a Float32 step to 0.1 mm of a scoop's. */
export function trayScoopSweepCase(seed: number, i: number): BinParams {
  const r = rng(seed * 15_485_863 + i * 32_452_843 + 7)
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]
  const maybe = (p: number) => r() < p
  const round = (x: number, step: number) => Math.round(x / step) * step
  const k = pick([1, 1, 2, 2, 4])
  const cells = (max: number) => Math.max(1, Math.ceil(r() * max * k)) / k
  const f32 = (x: number, dir: 1 | -1) => {
    const a = new Float32Array([x])
    new Int32Array(a.buffer)[0] += dir
    return a[0]
  }
  const near = (x: number): number => {
    const d = pick([0, 0, 1e-6, -1e-6, 1e-4, -1e-4, 1.01e-4, 2e-4, -2e-4, 3.31e-4, 1e-3, -1e-3, 0.01, -0.01, 0.09, -0.09])
    return maybe(0.12) ? f32(x, pick([1, -1] as const)) : x + d
  }
  let p: BinParams = {
    ...DEFAULT_BIN,
    footDivision: k,
    cellsX: cells(2),
    cellsY: cells(2),
    heightUnits: pick([3, 3, 4, 6]),
    wallThickness: pick([0.95, 0.95, 1.2, 2]),
    floorTop: maybe(0.4) ? DEFAULT_BIN.floorTop : round(5 + 4 * r(), 0.01),
    lipStyle: pick(["normal", "normal", "reduced", "minimum"] as const),
    lipTop: pick(["flat", "flat", "rounded"] as const),
    holes: pick(["none", "none", "none", "magnet", "magnet+screw"] as const),
    tabStyle: pick(["none", "none", "none", "full", "left"] as const),
    scoopStyle: pick(["rounded", "rounded", "chamfered"] as const),
    scoopSide: pick(WALL_SIDES),
    scoopRadius: maybe(0.4) ? 0 : round(1 + 9 * r(), 0.01),
    dividerThickness: pick([0.6, 1.2, 1.2, 2]),
    dividerFilletMode: pick(["off", "full", "half", "quarter", "custom"] as const),
    dividerFilletRadius: pick([0.5, 1.2, 2, 2.47, 4]),
    floorFillet: round(1 + 6 * r(), 0.01),
  }
  const ctx = cavityContext(p)
  const span = (a: number, b: number) => a + (0.2 + 0.6 * r()) * (b - a)
  const at = (axis: "x" | "y") => (axis === "x" ? span(ctx.rect.x0, ctx.rect.x1) : span(ctx.rect.y0, ctx.rect.y1))
  let layout: Layout = p.layout
  const wallCount = pick([0, 1, 2, 2, 3])
  try {
    if (wallCount > 0) {
      const axis = pick(["x", "y"] as const)
      const other = axis === "x" ? "y" : "x"
      layout = splitLeaf(layout, [], axis, at(axis), ctx)
      if (wallCount >= 2 && layout.kind === "split") layout = splitLeaf(layout, [wallCount === 3 ? 0 : pick([0, 1])], other, at(other), ctx)
      if (wallCount === 3 && layout.kind === "split") layout = splitLeaf(layout, [1], other, maybe(0.5) ? at(other) : undefined, ctx)
    }
  } catch {
    // A position the editor would not take: keep what was split.
  }
  p = { ...p, layout: withIds(layout) }
  for (const w of walls(p.layout, cavityContext(p))) if (maybe(0.25)) p = withWallMode(p, w.id, true)
  if (maybe(0.25)) p = { ...p, dividerLowered: true, dividerHeight: pick([2, 4, 6, 9, 12]) }
  const ids = compartments(p.layout, cavityContext(p)).map((c) => c.id)
  for (const id of ids) {
    if (maybe(0.2)) p = { ...p, scoopOverrides: { ...p.scoopOverrides, [id]: pick(["none", "rounded", "chamfered"] as const) } }
    if (maybe(0.2)) p = { ...p, scoopSideOverrides: { ...p.scoopSideOverrides, [id]: pick(WALL_SIDES) } }
  }
  if (maybe(0.12)) {
    const depth = pick([1, 2, 3])
    if (maybe(0.5)) p = { ...p, pocketItems: [{ ...DEFAULT_POCKET_ITEM, id: "p1", depth, x: pick([0, 6]), y: pick([0, 6]) }] }
    else p = { ...p, pocketFills: { [pick(ids)]: { ...DEFAULT_POCKET_SHAPE, depth, countX: pick([0, 2]), countY: pick([0, 1]), spacing: 2, alignX: "center", alignY: "center", rotation: 0 } } }
  }
  if (maybe(0.5)) {
    const placed = binScoops(p).scoops
    if (placed.length) p = { ...p, floorFillet: near(pick(placed).radius) }
  } else if (p.scoopRadius > 0 && maybe(0.3)) p = { ...p, scoopRadius: near(p.floorFillet) }
  return p
}

/** An independent generator aimed at removable plates over a rounded floor. */
export function removableSweepCase(seed: number, i: number): BinParams {
  const r = rng(seed * 49_979_687 + i * 86_028_121 + 3)
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]
  const maybe = (p: number) => r() < p
  const round = (x: number, step: number) => Math.round(x / step) * step
  const k = pick([1, 1, 2])
  const cells = (max: number) => Math.max(1, Math.ceil(r() * max * k)) / k
  const fillet = maybe(0.1) ? 0 : pick([0.5, 0.8, 1, 2, 2, 3, 4, 6, round(0.5 + 5 * r(), 0.01)])
  let p: BinParams = {
    ...DEFAULT_BIN,
    footDivision: k,
    cellsX: Math.max(1, cells(3)),
    cellsY: Math.max(1, cells(2)),
    heightUnits: pick([3, 4, 4, 6]),
    wallThickness: pick([0.95, 0.95, 1.2, 2]),
    floorTop: maybe(0.5) ? DEFAULT_BIN.floorTop : round(5 + 4 * r(), 0.01),
    lipStyle: pick(["normal", "normal", "reduced", "minimum"] as const),
    lipTop: pick(["flat", "flat", "rounded"] as const),
    tabStyle: pick(["none", "none", "none", "full", "left"] as const),
    scoopStyle: pick(["none", "none", "none", "rounded", "chamfered"] as const),
    dividerThickness: pick([0.6, 1.2, 1.2, 2]),
    dividerFilletMode: pick(["off", "full", "half", "quarter", "custom"] as const),
    dividerFilletRadius: pick([0.5, 1.2, 2]),
    plateWidthClearance: pick([0, 0, 0.1, 0.3, 0.3, 0.5]),
    plateLengthClearance: pick([0, 0, 0.2, 0.2, 0.4]),
    railDepth: pick([1, 2, 2, 3]),
    railFilletMode: pick(["off", "full", "half", "half", "quarter", "custom"] as const),
    railFilletRadius: pick([0.5, 1.4, 3]),
    plateNubs: maybe(0.15),
    floorFillet: fillet,
  }
  const ctx = cavityContext(p)
  const at = (axis: "x" | "y", lo = 0.2, hi = 0.8) => {
    const [a, b] = axis === "x" ? [ctx.rect.x0, ctx.rect.x1] : [ctx.rect.y0, ctx.rect.y1]
    return a + (lo + (hi - lo) * r()) * (b - a)
  }
  const shape = pick(["one", "one", "tee", "staggered", "staggered", "cross"] as const)
  const axis = pick(["x", "y"] as const)
  const other = axis === "x" ? "y" : "x"
  let layout: Layout = p.layout
  try {
    layout = splitLeaf(layout, [], axis, shape === "one" && maybe(0.4) ? 0 : at(axis, 0.3, 0.7), ctx)
    if (shape === "tee") layout = splitLeaf(layout, [pick([0, 1])], other, at(other), ctx)
    if (shape === "staggered") {
      const u = at(other, 0.2, 0.45)
      const v = at(other, 0.55, 0.8)
      const [first, second] = maybe(0.5) ? [u, v] : [v, u]
      layout = splitLeaf(layout, [0], other, first, ctx)
      layout = splitLeaf(layout, [1], other, second, ctx)
    }
    if (shape === "cross") {
      const u = at(other, 0.3, 0.7)
      layout = splitLeaf(layout, [0], other, u, ctx)
      layout = splitLeaf(layout, [1], other, u, ctx)
    }
  } catch {
    // A position the editor would not take: keep what was split.
  }
  p = { ...p, layout: withIds(layout) }
  const ws = walls(p.layout, cavityContext(p))
  let removable = 0
  for (const w of ws) {
    if (maybe(0.6)) {
      p = withWallMode(p, w.id, true)
      removable++
    }
  }
  if (!removable && ws.length) p = withWallMode(p, pick(ws).id, true)
  if (maybe(0.4)) {
    const h = fillet > 0 ? pick([fillet, fillet + 1e-6, fillet + 1e-3, fillet - 1e-3, fillet + 0.01, fillet + 1, 2 * fillet + 2]) : pick([2, 4, 9])
    p = { ...p, dividerLowered: true, dividerHeight: h > 0 ? h : 2 }
  }
  if (maybe(0.3) && ws.length) {
    p = withDividerCutout(p, pick(ws).id, { enabled: true, width: pick([4, 8, 10]), widthUnit: "mm", depth: pick([0.5, 1, 1]), depthUnit: "fraction", radius: pick([0.5, 2]), offset: 0 })
  }
  return p
}

export interface BinSweepResult {
  cases: number
  accepted: number
  repairsBuilt: number
  /** Analysis accepted, worker failed: must stay empty. */
  failures: { case: number; what: string; params: BinParams; failure: string; rule: string }[]
}

/** Cases [from, to): every accepted case and every verified repair must build at both qualities. */
export function runBinSweep(
  wasm: ManifoldToplevel,
  seed: number,
  from: number,
  to: number,
  qualities: readonly ("preview" | "export")[] = ["preview", "export"],
  caseOf: (seed: number, i: number) => BinParams = binSweepCase
): BinSweepResult {
  const out: BinSweepResult = { cases: 0, accepted: 0, repairsBuilt: 0, failures: [] }
  const builds = (p: BinParams): { failure: string; rule: string } | null => {
    for (const quality of qualities) {
      try {
        const { jobs } = planJobs({ kind: "bin", params: p }, quality, 1)
        for (const job of jobs) buildPart(wasm, job)
      } catch (e) {
        return { failure: `${quality}: ${(e as Error).message}`, rule: `${quality}:${e instanceof BuildError ? e.failure.rule : "unknown"}` }
      }
    }
    return null
  }
  for (let i = from; i < to; i++) {
    const p = caseOf(seed, i)
    out.cases++
    const a = analyze({ kind: "bin", params: p }, DEFAULT_BED_AREA)
    const errors = a.diagnostics.filter((d) => d.severity === "error")
    if (!errors.length) {
      out.accepted++
      const failure = builds(p)
      if (failure) out.failures.push({ case: i, what: "accepted", params: p, ...failure })
      continue
    }
    for (const r of a.repairs) {
      const q = applyPatch({ kind: "bin", params: p }, r.patch).params as BinParams
      if (analyze({ kind: "bin", params: q }, DEFAULT_BED_AREA).diagnostics.some((d) => d.severity === "error")) continue
      const failure = builds(q)
      out.repairsBuilt++
      if (failure) out.failures.push({ case: i, what: `repair ${r.id}`, params: q, ...failure })
    }
  }
  return out
}
