import type { Manifold, ManifoldToplevel } from "manifold-3d"
import { afterEach, beforeAll, describe, expect, it } from "vitest"

import { cleanPath, exportMesh, isClosedManifold, manifoldRebuilder, toMeshData, zeroAreaCount } from "@/shared/geometry/mesh"
import { loadKernel } from "@/shared/geometry/kernel"
import { type Resolution } from "@/shared/geometry/shapes"
import { EXPORT_RESOLUTION, PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { DEFAULT_BIN, binJunctions, binParamErrors, binRemovable, buildBin, cavityContext, dividerTop, enabledCutouts, plateTop, withWallMode, type BinParams, type FilletMode } from "./bin"
import { DEFAULT_WALL_CUTOUT } from "./cutouts"
import { walls, withIds, type Layout } from "./layout"
import { buildBinParts } from "./vase"
import type { Message } from "@/shared/message"

// Every part exports at export resolution and must weld into a closed manifold on the fast path (no rebuild through
// manifold) with no degenerate-triangle warning. The full matrix is tagged deep; the gate keeps the repros and one of each kind.
let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})
const owned: { delete(): void }[] = []
afterEach(() => {
  for (const m of owned.splice(0)) m.delete()
})
const split = (axis: "x" | "y", weights: number[], children?: Layout[]): Layout => ({
  kind: "split",
  axis,
  weights,
  children: children ?? weights.map(() => ({ kind: "leaf" as const })),
})
const leaf: Layout = { kind: "leaf" }
function make(layout: Layout, only: number[] | "all", patch: Partial<BinParams> = {}): BinParams {
  let p: BinParams = { ...DEFAULT_BIN, cellsX: 2, cellsY: 2, ...patch, layout: withIds(layout) }
  walls(p.layout, cavityContext(p)).forEach((w, i) => {
    if (only === "all" || only.includes(i)) p = withWallMode(p, w.id, true)
  })
  return p
}

function weld(p: BinParams, res: Resolution = EXPORT_RESOLUTION): { part: string; fast: boolean; closed: boolean; degenerate: number; warning?: Message }[] {
  return buildBinParts(wasm, p, res).map((part) => {
    owned.push(part.solid)
    const fast = cleanPath(toMeshData(part.solid), part.solid.volume(), manifoldRebuilder(wasm)) !== "rebuild"
    const { mesh, warning } = exportMesh(part.solid, wasm, "operations")
    return { part: part.name || "corpo", fast, closed: isClosedManifold(mesh), degenerate: zeroAreaCount(mesh), warning }
  })
}
const expectClean = (label: string, p: BinParams, known: (part: string) => boolean = () => false) => {
  expect(binParamErrors(p), label).toEqual([])
  for (const r of weld(p)) {
    expect({ case: label, part: r.part, closed: r.closed, degenerate: r.degenerate, warning: r.warning }).toEqual({ case: label, part: r.part, closed: true, degenerate: 0, warning: undefined })
    if (!known(r.part)) expect({ case: label, part: r.part, fast: r.fast }).toEqual({ case: label, part: r.part, fast: true })
  }
}

const NEAR = split("x", [5, 5, 69.2]) // 5 off the left wall (cavity corner limits the fillets), 5 apart
const TEE2 = split("x", [40.2, 40.2], [leaf, split("y", [31.5, 48.9])]) // T rails 2.5 long: 1× clamps to exactly that
const SLIDE = split("x", [1, 30])
const CROSS = split("x", [1, 1], [split("y", [1, 1]), split("y", [1, 1])])
const LID_LAYOUT = split("x", [29.124, 51.276], [leaf, split("y", [31.5, 48.9])])
const NARROW = split("x", [37.1, 5, 37.1]) // 1× corner fillets meet at its middle (2.5 + 2.5)
const front = (offset: number, width = 12) => ({ ...DEFAULT_WALL_CUTOUT, enabled: true, width, widthUnit: "mm" as const, depth: 8, depthUnit: "mm" as const, radius: 1, offset })

const REPROS: [string, BinParams][] = [
  // 273 zero-area triangles: pads and nub rails
  ["lite + nubs, fillets off (#1)", make(NEAR, "all", { floorStyle: "lite", plateNubs: true, railFilletMode: "off", dividerFilletMode: "off" })],
  ["lite + nubs, ½ (#1)", make(NEAR, "all", { floorStyle: "lite", plateNubs: true })],
  ["T, 1× rails clamped to the rail length (#3)", make(TEE2, "all", { heightUnits: 4, railFilletMode: "full", dividerFilletMode: "off" })],
  // A groove at the divider top meets the 1× corner fillets' end-facet overshoot.
  ["sliding lid, 1× corners, all fixed (4390417 #1)", make(LID_LAYOUT, [], { heightUnits: 4, slidingLid: true, dividerFilletMode: "full" })],
  ["sliding lid, 1× corners, y wall removable (4390417 #1)", make(LID_LAYOUT, [1], { heightUnits: 4, slidingLid: true, dividerFilletMode: "full" })],
  // A full tab 11 deep beside a 1× corner fillet's overshoot (the tab's face lies on the wall).
  ["full tabs 11 deep, 1× corners (4dab076 #1)", make(LID_LAYOUT, [], { heightUnits: 4, tabStyle: "full", tabDepth: 11, dividerFilletMode: "full" })],
  ["full tabs 11 deep, 1× T rails", make(TEE2, "all", { heightUnits: 4, tabStyle: "full", tabDepth: 11, railFilletMode: "full", dividerFilletMode: "full" })],
  // Nub rails placed by their far corner put the channel face an ulp off the slot's.
  ["T, nubs, full tabs, fillets off", make(TEE2, "all", { heightUnits: 4, plateNubs: true, tabStyle: "full", tabDepth: 11, railFilletMode: "off", dividerFilletMode: "off" })],
]

describe("exports weld on the fast path, no degenerate triangles", () => {
  it.each(REPROS)("%s", (label, p) => expectClean(label, p))

  it("one of each: fixed T and crossing at 1×, a narrow compartment where 1× fillets meet, cutouts, scoops and tabs, slide", () => {
    expectClean("cross 1×, scoops, tabs", make(CROSS, [], { dividerFilletMode: "full", scoopStyle: "rounded", tabStyle: "full" }))
    expectClean("narrow 5, 1× (2.5 + 2.5)", make(NARROW, [], { cellsY: 1, dividerFilletMode: "full" }))
    expectClean("slide, ½ + front cutout", make(SLIDE, "all", { cellsY: 1, wallCutouts: { ...DEFAULT_BIN.wallCutouts, front: front(20) } }))
  })

  it.each([["preview", PREVIEW_RESOLUTION], ["export", EXPORT_RESOLUTION]] as const)("narrow rounded floor with adjacent tabs and one removable divider (%s)", (_, res) => {
    for (const tabStyle of ["full", "left"] as const) {
      for (const railFilletMode of ["full", "off"] as const) {
        const p = make(NARROW, [0], { cellsY: 1, floorFillet: 2, tabStyle, tabDepth: tabStyle === "full" ? 11 : DEFAULT_BIN.tabDepth, dividerFilletMode: "full", railFilletMode })
        expect(binParamErrors(p)).toEqual([])
        for (const r of weld(p, res)) {
          expect(r, `${tabStyle}, ${railFilletMode}, ${r.part}`).toMatchObject({ fast: true, closed: true, degenerate: 0 })
          expect(r.warning).toBeUndefined()
        }
      }
    }
  })

  it("the full matrix", { tags: ["deep"], timeout: 1_200_000 }, () => {
    const modes: [FilletMode, FilletMode][] = [
      ["off", "off"],
      ["quarter", "quarter"],
      ["half", "quarter"],
      ["half", "half"],
      ["full", "full"],
      ["full", "off"],
      ["off", "full"],
    ]
    const layouts: [string, Layout, number[] | "all", Partial<BinParams>][] = [
      ["near", NEAR, "all", {}],
      ["near + nubs", NEAR, "all", { plateNubs: true }],
      ["T2", TEE2, "all", { heightUnits: 4 }],
      ["T2 + nubs", TEE2, "all", { heightUnits: 4, plateNubs: true }],
      ["slide", SLIDE, "all", { cellsY: 1 }],
      ["cross fixed", CROSS, [], {}],
      ["cross, root removable", CROSS, [0], {}],
      ["narrow fixed", NARROW, [], { cellsY: 1 }],
      ["narrow, first removable", NARROW, [0], { cellsY: 1 }],
    ]
    const extras: [string, Partial<BinParams>][] = [
      ["bare", {}],
      ["scoops + tabs", { scoopStyle: "rounded", tabStyle: "full" }],
      ["lip reduced + notches", { lipStyle: "reduced", lipNotches: true }],
      ["lip minimum", { lipStyle: "minimum" }],
      ["front cutout", { wallCutouts: { ...DEFAULT_BIN.wallCutouts, front: front(-20) } }],
      ["sliding lid", { slidingLid: true }],
      ["full tabs", { tabStyle: "full", tabDepth: 11 }],
      ["left tabs", { tabStyle: "left" }],
    ]
    let built = 0
    const unknownRebuilds: string[] = []
    const seenRebuilds = new Set<string>()
    let trays = 0
    for (const [name, layout, only, patch] of layouts) {
      for (const [extra, more] of extras) {
        for (const floorStyle of ["solid", "lite"] as const) {
          for (const floorFillet of [0, 2]) {
            for (const [railFilletMode, dividerFilletMode] of modes) {
              const p = make(layout, only, { ...patch, ...more, floorStyle, floorFillet, railFilletMode, dividerFilletMode })
              if (binParamErrors(p).length) continue
              built++
              if (floorFillet) trays++
              for (const r of weld(p)) {
                const label = `${name} / ${extra} / ${floorStyle}${floorFillet ? " / R2" : ""} (${railFilletMode}, ${dividerFilletMode})`
                expect({ case: label, part: r.part, closed: r.closed, degenerate: r.degenerate, warning: r.warning }).toEqual({ case: label, part: r.part, closed: true, degenerate: 0, warning: undefined })
                const known = `${name} / ${extra} / ${floorStyle}${floorFillet ? " / R2" : ""} :: ${r.part}`
                if (!r.fast) seenRebuilds.add(known)
                if (!r.fast && !KNOWN_REBUILDS.has(known)) unknownRebuilds.push(`${label} :: ${r.part}`)
              }
              for (const m of owned.splice(0)) m.delete()
            }
          }
        }
      }
    }
    expect(built).toBeGreaterThan(600)
    expect(trays).toBeGreaterThan(200)
    expect(unknownRebuilds).toEqual([])
    expect([...KNOWN_REBUILDS].filter((k) => !seenRebuilds.has(k))).toEqual([])
  })
})

/** Rebuild with fillets off too; their real export (the rebuild) is clean, only the fast path is excused. */
const KNOWN_REBUILDS = new Set([
  "T2 + nubs / lip minimum / lite :: divisória 1",
  "T2 + nubs / lip minimum / solid :: divisória 1",
  "narrow, first removable / full tabs / lite :: corpo",
  "narrow, first removable / full tabs / solid :: corpo",
  "narrow, first removable / left tabs / lite :: corpo",
  "narrow, first removable / left tabs / solid :: corpo",
  "narrow, first removable / scoops + tabs / lite :: corpo",
  "narrow, first removable / scoops + tabs / solid :: corpo",
  "T2 + nubs / lip minimum / solid / R2 :: divisória 1",
])

describe("an outer cut reaching a corner fillet below the divider top blocks its overshoot (4dab076 nit)", () => {
  it("a front cut from z 26.95 (above the plate top 26.25, below the divider top 27.65)", () => {
    const cut = { ...DEFAULT_WALL_CUTOUT, enabled: true, width: 4, widthUnit: "mm" as const, depth: 1.05, depthUnit: "mm" as const, radius: 1, offset: 3 }
    const p = make(split("x", [1, 1]), [], { heightUnits: 4, dividerFilletMode: "quarter", wallCutoutAngle: 90, wallCutouts: { ...DEFAULT_BIN.wallCutouts, front: cut } })
    expect(binParamErrors(p)).toEqual([])
    const [{ shape }] = enabledCutouts(p)
    expect(shape.zBottom).toBeGreaterThan(plateTop(p))
    expect(shape.zBottom).toBeLessThan(dividerTop(p))
    const f = binJunctions(p).find((x) => Math.abs(x.x - 0.6) < 1e-9 && x.sy === 1)!
    // overshoot 0.6 + 0.7 … + 0.004 along the front wall
    expect(shape.u0).toBeLessThan(0.6 + 0.7)
    expect(f.overshoot).toBe(false)
    expectClean("front cut below the divider top", p)
  })
})

describe("the lite pads join the rails without changing their exposed edges (4390417 #2)", () => {
  it("just outside a pad's face, past its rail's tip, in a hollow foot: no material; just inside: the pad", () => {
    // Growing the whole pad by 1e-4 put material 1e-4 outside it.
    const p = make(NEAR, "all", { cellsY: 1, floorStyle: "lite", plateNubs: true })
    expect(binParamErrors(p)).toEqual([])
    const ch = binRemovable(p).channels.find((c) => c.owner === null)!
    const face = ch.pos + (1.2 / 2 + 0.15)
    const m = buildBin(wasm, p, EXPORT_RESOLUTION)
    owned.push(m)
    const slice = m.slice(p.floorTop - 0.3)
    const at = (x: number, y: number) => {
      const sq = wasm.CrossSection.square([2e-6, 2e-6], true)
      const t = sq.translate([x, y])
      const hit = slice.intersect(t)
      const a = hit.area()
      for (const k of [sq, t, hit]) k.delete()
      return a > 1e-16
    }
    expect(at(face - 5e-5, 0)).toBe(true)
    expect(at(face + 5e-5, 0)).toBe(false)
    slice.delete()
  })
})

describe("an outer wall cutout trims only the fillets on that wall (#2)", () => {
  it("an interior T's corner fillets keep their material; the ones on the front wall follow the cutout", () => {
    // 2 × 3 × 5, 0.3 walls, a 5.01 front compartment (T junction 5.61 off the front wall's inside), 1× corner fillets,
    // a 24 wide front cutout: the deep cutter reached the interior T.
    const a = 5.01
    const q = make(split("y", [a, 123.7 - a], [leaf, split("x", [1, 1])]), [], { cellsY: 3, heightUnits: 5, wallThickness: 0.3, wallCutoutAngle: 90, dividerFilletMode: "full" })
    const cut = { ...DEFAULT_WALL_CUTOUT, enabled: true, width: 24, widthUnit: "mm" as const, depth: 11, depthUnit: "mm" as const, radius: 1 }
    const p = { ...q, wallCutouts: { ...q.wallCutouts, front: cut } }
    expect(binParamErrors(q)).toEqual([])
    expect(binParamErrors(p)).toEqual([])
    const t = binJunctions(p).find((f) => Math.abs(f.x - 0.6) < 1e-3 && f.sx === 1 && f.sy === 1)!
    expect(t).toBeDefined()
    const probe = (m: Manifold, z: number) => {
      const slice = m.slice(z)
      const sq = wasm.CrossSection.square([0.01, 0.01], true)
      const at = sq.translate([t.x + 0.15, t.y + 0.15])
      const hit = slice.intersect(at)
      const area = hit.area()
      for (const k of [slice, sq, at, hit]) k.delete()
      return area
    }
    const mq = buildBin(wasm, q, EXPORT_RESOLUTION)
    const mp = buildBin(wasm, p, EXPORT_RESOLUTION)
    owned.push(mq, mp)
    for (const z of [dividerTop(p) - 0.3, 23]) expect(probe(mp, z)).toBeCloseTo(probe(mq, z), 9)
    expect(probe(mp, dividerTop(p) - 0.3)).toBeGreaterThan(5e-5)
  })
})
