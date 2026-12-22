import type { ManifoldToplevel } from "manifold-3d"

import { PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { buildBaseplateParts } from "@/tools/gridfinity/core/assembly"
import { DEFAULT_BASEPLATE, type BaseplateParams } from "@/tools/gridfinity/core/baseplate"
import { DEFAULT_LID, type LidParams } from "@/tools/gridfinity/core/lid"
import type { BedArea } from "@/shared/bed/bedArea"
import { checkWeightedSeats } from "@/tools/gridfinity/core/weightedChecks"
import { applyPatch, certified } from "@/tools/gridfinity/core/project/diagnostics"
import { formatMessage } from "@/tools/gridfinity/core/project/messages"
import { buildSpec, type StoredPart } from "@/tools/gridfinity/core/project/part"
import { analyze } from "@/tools/gridfinity/core/project/rules"
import { buildPart } from "./build"
import { gatherParts, planJobs } from "./jobs"
import { encodePartExport } from "./sets"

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

export interface SweepCase {
  part: StoredPart
  bedArea: BedArea
}

export function baseSweepCase(seed: number, i: number): SweepCase {
  const r = rng(seed * 100_019 + i)
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]
  const bedArea: BedArea = pick([
    { bedWidth: 260, bedDepth: 260 },
    { bedWidth: 150, bedDepth: 150 },
    { bedWidth: 100, bedDepth: 180 },
    { bedWidth: 60, bedDepth: 60 },
  ])
  if (r() < 0.25) {
    const k = pick([1, 1, 2, 3, 4])
    const cells = () => Math.max(1, Math.ceil(r() * 3 * k)) / k
    const lid: LidParams = {
      ...DEFAULT_LID,
      footDivision: k,
      cellsX: r() < 0.1 ? 1.25 : cells(),
      cellsY: r() < 0.15 ? 0.5 : cells(),
      top: pick(["receiver", "receiver", "flat"] as const),
      floorTop: pick([0, 3, 4.5, 5.6, 5.65, 7, 10]),
      profileStart: pick([-1, 0, 0.35, 0.35, 1]),
      topTruncation: pick([0, 0.2, 0.6, 1.9, 3]),
      magnets: r() < 0.7,
      magnetDepth: pick([0, 1, 2.4, 4, 6.5]),
      footStyle: r() < 0.4 ? "recessed" : "solid",
    }
    return { part: { kind: "lid", params: lid }, bedArea }
  }
  const cellsX = 1 + Math.floor(r() * 3)
  const cellsY = 1 + Math.floor(r() * 3)
  const weighted = r() < 0.6
  const pad = () => pick([0, 0, 0, 0.5, 10, 25])
  const fitW = r() < 0.25 ? 42 * cellsX + pad() * (r() < 0.1 ? -2 : 1) : 0
  const fitD = r() < 0.25 ? 42 * cellsY + pad() : 0
  const offCells: [number, number][] = []
  if (cellsX * cellsY > 2 && r() < 0.2) {
    const n = 1 + Math.floor(r() * 2)
    for (let k = 0; k < n; k++) offCells.push([Math.floor(r() * cellsX), Math.floor(r() * cellsY)])
  }
  const splitMode = pick(["auto", "auto", "off", "manual"] as const)
  const p: BaseplateParams = {
    ...DEFAULT_BASEPLATE,
    cellsX: r() < 0.03 ? 2.5 : cellsX,
    cellsY,
    fitWidth: fitW,
    fitDepth: fitD,
    alignX: pick(["start", "center", "end"] as const),
    alignY: pick(["start", "center", "end"] as const),
    offCells: [...new Map(offCells.map((c) => [c.join(), c])).values()],
    profileStart: pick([-1, 0, 0.35, 0.35, 0.35, 1, 7.1]),
    style: weighted ? "weighted" : "frame",
    weightedFloor: pick([3, 5, 6.4, 6.4, 8]),
    magnetHoles: r() < 0.7,
    magnetDepth: pick([0, 1, 2.4, 2.4, 4, 5.5, 6.3, 7]),
    magnetStyle: pick(["round", "round", "ribs"] as const),
    magnetChamfer: pick([0, 0, 0.4, 0.8, 1.5, 1.85, 1.95, 3, 4.8, 6.2]),
    magnetRibCount: pick([2, 3, 4, 8, 8]),
    magnetRibDiameter: pick([5.6, 5.9, 5.9, 6.2]),
    thumbscrewHoles: r() < 0.15,
    thumbscrewClearance: pick([-0.1, 0, 0.1, 0.3]),
    screwHoles: r() < 0.3,
    weightPocketSize: pick([0, 15, 19.5, 21.4, 21.4, 21.6, 21.83, 25, 30, 34, 42]),
    weightPocketDepth: pick([0, 1, 2, 4, 4, 4.1, 4.5, 5, 5.5, 6.2, 6.4]),
    weightSlotWidth: pick([0, 4, 8.5, 8.5, 20]),
    weightSlotDepth: pick([1, 2, 2, 4.5, 7]),
    lightweight: r() < 0.25,
    lightWall: pick([0.5, 0.9, 2, 2, 3]),
    lightRadius: pick([0.5, 2, 2, 5]),
    lightMinFloor: pick([0, 1, 1, 2]),
    splitMode,
    splitPrefer: pick(["equal", "full"] as const),
    cutsX: splitMode === "manual" && cellsX > 1 ? [pick([0, 1, Math.max(1, cellsX - 1), 9])] : [],
    cutsY: splitMode === "manual" && cellsY > 1 && r() < 0.5 ? [1] : [],
    joinMethod: pick(["auto", "auto", "none", "butterfly", "clip", "pins", "screws"] as const),
    joinMax: pick([0, 0, 1, 2]),
    minWall: pick([0.45, 0.9, 0.9, 2]),
    clipClearance: pick([0.08, 0.1, 0.25]),
    mountStyle: pick(["none", "none", "countersink", "counterbore"] as const),
    mountCells: pick(["none", "corners", "all"] as const),
    mountPadding: r() < 0.6,
  }
  return { part: { kind: "baseplate", params: p }, bedArea }
}

export interface BaseSweepResult {
  cases: number
  accepted: number
  zips: number
  repairsBuilt: number
  failures: { case: number; what: string; part: StoredPart; failure: string }[]
}

function builds(wasm: ManifoldToplevel, stored: StoredPart, bedArea: BedArea, zip: boolean): string | null {
  const part = buildSpec(stored, bedArea)
  for (const quality of ["preview", "export"] as const) {
    try {
      const { jobs, slots } = planJobs(part, quality, 2)
      const results = jobs.map((j) => buildPart(wasm, j).parts)
      const parts = gatherParts(part, quality, slots, results, jobs)
      if (quality === "export" && zip) encodePartExport(part, parts, "beds", [bedArea.bedWidth, bedArea.bedDepth])
    } catch (e) {
      return `${quality}: ${(e as Error).message}`
    }
  }
  if (part.kind === "baseplate" && part.params.style === "weighted" && part.params.magnetHoles) {
    try {
      const pieces = buildBaseplateParts(wasm, part.params, PREVIEW_RESOLUTION, { preview: true })
      try {
        for (const piece of pieces) if (piece.cells) checkWeightedSeats(wasm, piece.solid, part.params, piece.cells)
      } finally {
        for (const piece of pieces) piece.solid.delete()
      }
    } catch (e) {
      return `preview oracle: ${(e as Error).message}`
    }
  }
  return null
}

export function runBaseSweep(wasm: ManifoldToplevel, seed: number, from: number, to: number): BaseSweepResult {
  const out: BaseSweepResult = { cases: 0, accepted: 0, zips: 0, repairsBuilt: 0, failures: [] }
  for (let i = from; i < to; i++) {
    const { part, bedArea } = baseSweepCase(seed, i)
    out.cases++
    const a = analyze(part, bedArea)
    if (!a.diagnostics.some((d) => d.severity === "error")) {
      out.accepted++
      const zip = part.kind === "baseplate" && part.params.splitMode !== "off" && certified(a, "beds")
      if (zip) out.zips++
      const failure = builds(wasm, part, bedArea, zip)
      if (failure) out.failures.push({ case: i, what: "accepted", part, failure })
      continue
    }
    for (const r of a.repairs) {
      const q = applyPatch(part, r.patch)
      if (analyze(q, bedArea).diagnostics.some((d) => d.severity === "error")) continue
      out.repairsBuilt++
      const failure = builds(wasm, q, bedArea, false)
      if (failure) out.failures.push({ case: i, what: `repair “${formatMessage(r.label)}”`, part: q, failure })
    }
  }
  return out
}
