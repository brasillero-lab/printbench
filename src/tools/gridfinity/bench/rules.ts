// Every revision is a fresh key (no memo hit), as an edit makes it. `plans` times the heavy plans apart, cold;
// `pass` is the analysis with those plans computed, and the budget applies to it.
import { DEFAULT_BASEPLATE, type BaseplateParams } from "@/tools/gridfinity/core/baseplate"
import { DEFAULT_BIN, cavityContext, type BinParams } from "@/tools/gridfinity/core/bin"
import { splitLeaf, withIds } from "@/tools/gridfinity/core/layout"
import { DEFAULT_POCKET_ITEM } from "@/tools/gridfinity/core/pockets"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { seatedFootZOnBin } from "@/tools/gridfinity/core/bin"
import { planJoints } from "@/tools/gridfinity/core/joints"
import { createTranslator } from "next-intl"
import type { MessageValues } from "@/shared/message"
import ptBR from "../../../../messages/pt-BR"
import { buildSpec, type PartSpec, type StoredPart } from "@/tools/gridfinity/core/project/part"
import { analyze } from "@/tools/gridfinity/core/project/rules"
import { BENCH_CASES } from "./cases"

/** ms, p95 per revision, reference host. */
export const RULE_BUDGET_MS = 2

export interface RuleTimes {
  plans: number
  pass: number
  revisions: number
}

const CENTRE = (() => {
  const one = { ...DEFAULT_BIN, cellsX: 1, cellsY: 1 }
  return withIds(splitLeaf(one.layout, [], "x", 0, cavityContext(one)))
})()
const heavy = BENCH_CASES.find((c) => c.id === "bin-heavy")!.part.params as BinParams
const pockets = BENCH_CASES.find((c) => c.id === "bin-pockets")!.part.params as BinParams
const removable = BENCH_CASES.find((c) => c.id === "bin-removable-extras")!.part.params as BinParams
const labels = BENCH_CASES.find((c) => c.id === "bin-heavy-tab-text")!.part.params as BinParams
const firstLabel = Object.keys(labels.tabTextOverrides)[0]
const lid: BinParams = { ...heavy, slidingLid: true, wallCutouts: { ...heavy.wallCutouts, front: { ...heavy.wallCutouts.front, enabled: true }, left: { ...heavy.wallCutouts.left, enabled: true } } }

export const RULE_CASES: { id: string; part: (i: number) => StoredPart }[] = [
  { id: "bin-default", part: (i) => ({ kind: "bin", params: { ...DEFAULT_BIN, wallThickness: 0.95 + i * 1e-4 } }) },
  { id: "bin-heavy", part: (i) => ({ kind: "bin", params: { ...heavy, wallThickness: 0.95 + i * 1e-4 } }) },
  { id: "bin-vase-divided", part: (i) => ({ kind: "bin", params: { ...DEFAULT_BIN, vaseMode: true, layout: CENTRE, tabStyle: "full", vaseLayerHeight: 0.2 + i * 1e-5 } }) },
  // An error with repairs: each revision verifies two candidates.
  { id: "bin-vase-gap-error", part: (i) => ({ kind: "bin", params: { ...DEFAULT_BIN, vaseMode: true, layout: CENTRE, vaseDividerGap: 50 + i * 1e-4 } }) },
  // The heaviest bins' structured checks, and an error with four candidate repairs.
  { id: "bin-pockets", part: (i) => ({ kind: "bin", params: { ...pockets, wallThickness: 0.95 + i * 1e-4 } }) },
  { id: "bin-removable-extras", part: (i) => ({ kind: "bin", params: { ...removable, wallThickness: 0.95 + i * 1e-4 } }) },
  // Too deep for the floor anywhere (no search), then shallow enough to fit (the bounded, rotated relocation search).
  { id: "bin-pocket-outside", part: (i) => ({ kind: "bin", params: { ...DEFAULT_BIN, cellsX: 4, cellsY: 3, pocketItems: [{ ...DEFAULT_POCKET_ITEM, id: "p1", x: 200, y: 0 }], wallThickness: 0.95 + i * 1e-4 } }) },
  {
    id: "bin-pocket-outside-fits",
    part: (i) => ({ kind: "bin", params: { ...DEFAULT_BIN, cellsX: 4, cellsY: 3, floorTop: 9, pocketItems: [{ ...DEFAULT_POCKET_ITEM, id: "p1", x: 200, y: 0, depth: 2, rotation: 30 }], wallThickness: 0.95 + i * 1e-4 } }),
  },
  // Typing a label must not re-plan the underside (bottom text included) for every tab.
  {
    id: "bin-label-typing-bottom-text",
    part: (i) => ({
      kind: "bin",
      params: { ...labels, textSizeLine: true, textFree: "Parafusos M", tabTextOverrides: { ...labels.tabTextOverrides, [firstLabel]: `Parafusos M${Math.round(i)}` } },
    }),
  },
  // Raised: the regions over the recess band are reused while typing.
  {
    id: "bin-label-typing-raised",
    part: (i) => ({
      kind: "bin",
      params: { ...labels, tabTextMode: "raised", textSizeLine: true, textFree: "Parafusos M", tabTextOverrides: { ...labels.tabTextOverrides, [firstLabel]: `Parafusos M${Math.round(i)}` } },
    }),
  },
  { id: "bin-lid-cutouts-error", part: (i) => ({ kind: "bin", params: { ...lid, wallThickness: 0.95 + i * 1e-4 } }) },
  {
    id: "plate-10x8-clips",
    part: (i) => ({ kind: "baseplate", params: { ...DEFAULT_BASEPLATE, cellsX: 10, cellsY: 8, style: "frame", splitMode: "auto", joinMethod: "clip", magnetDepth: 2.4 + i * 1e-5 } as BaseplateParams }),
  },
]

const p95 = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.max(0, Math.ceil(0.95 * xs.length) - 1)]

/** The generators memoize these, so computing them here warms what the analysis reads. */
function heavyPlans(spec: PartSpec): void {
  if (spec.kind === "bin") seatedFootZOnBin(spec.params)
  else if (spec.kind === "baseplate") planJoints(spec.params)
}

// Formatting the shown messages is part of the measured pass.
// Loosely typed: resolving the arguments over every key of the catalog takes the compiler minutes.
const t_ = createTranslator({ locale: "pt-BR", messages: ptBR }) as unknown as (key: string, values?: MessageValues) => string

export function measureRules(id: string, revisions = 60, salt = 0): RuleTimes {
  const c = RULE_CASES.find((x) => x.id === id)
  if (!c) throw new Error(`unknown rule case ${id}`)
  const plans: number[] = []
  const pass: number[] = []
  const base = 1000 * (salt + 1) + Math.random()
  for (let i = -5; i < revisions; i++) {
    const part = c.part(base + i)
    let t = performance.now()
    heavyPlans(buildSpec(part, DEFAULT_BED_AREA))
    const dp = performance.now() - t
    t = performance.now()
    const out = analyze(part, DEFAULT_BED_AREA, { revision: i })
    for (const d of out.diagnostics) t_(d.message.key, d.message.values)
    for (const r of out.repairs) t_(r.label.key, r.label.values)
    const dt = performance.now() - t
    if (i < 0) continue
    plans.push(dp)
    pass.push(dt)
  }
  return { plans: p95(plans), pass: p95(pass), revisions }
}
