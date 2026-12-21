import type { ManifoldToplevel } from "manifold-3d"
import { beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { certifySurface, cleanMesh, cleanMeshSplits, cleanPath, exportMesh, isClosedManifold, manifoldRebuilder, toMeshData } from "@/shared/geometry/mesh"
import { GRIDFINITY_MESH_POLICY } from "@/tools/gridfinity/core/meshPolicy"
import { EXPORT_RESOLUTION, PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { DEFAULT_BIN, binScoops, cavityContext, withWallMode, type BinParams } from "@/tools/gridfinity/core/bin"
import { LEAF, splitLeaf, walls, withIds, type Layout } from "@/tools/gridfinity/core/layout"
import { buildBinParts } from "@/tools/gridfinity/core/vase"
import { DEFAULT_WALL_CUTOUT } from "@/tools/gridfinity/core/cutouts"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { applyPatch } from "@/tools/gridfinity/core/project/diagnostics"
import { analyze } from "@/tools/gridfinity/core/project/rules"
import { runBinSweep, trayScoopSweepCase } from "./binSweep"
import { buildPart } from "./build"
import { BuildError } from "./failure"
import { planJobs } from "./jobs"

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})

const failure = (p: BinParams, quality: "preview" | "export"): string | null => {
  try {
    buildPart(wasm, planJobs({ kind: "bin", params: p }, quality, 1).jobs[0])
    return null
  } catch (e) {
    if (e instanceof BuildError) return e.failure.rule ?? "unknown"
    throw e
  }
}
const both = (p: BinParams) => (["preview", "export"] as const).map((q) => failure(p, q))
const accepted = (p: BinParams) => !analyze({ kind: "bin", params: p }, DEFAULT_BED_AREA).diagnostics.some((d) => d.severity === "error")

describe("needles: a cutter face one Float32 step off a wall (P2 bin sweep, seed 1 cases 18 and 22)", () => {
  it("the scoop case builds at both qualities (it failed at cd9760f: worker.mesh.watertight); the cutout case is a fold, pinned", () => {
    // Two needles side by side at the scoop's top (z = 13.825).
    const scoop: BinParams = { ...DEFAULT_BIN, cellsY: 2, wallThickness: 0.6, lipTop: "rounded", scoopStyle: "chamfered" }
    expect(accepted(scoop)).toBe(true)
    expect(both(scoop)).toEqual([null, null])
    // The needle's middle vertex already joins the neighbour's far corner (a fold at z = 28), so no split; still refused.
    const cut: BinParams = { ...DEFAULT_BIN, cellsX: 1, cellsY: 2, heightUnits: 4, wallThickness: 1.2, floorTop: 6, lipTop: "rounded", wallCutouts: { ...DEFAULT_BIN.wallCutouts, left: { ...DEFAULT_WALL_CUTOUT, enabled: true, width: 0.3 } } }
    expect(accepted(cut)).toBe(true)
    expect(both(cut)).toEqual(["worker.mesh.watertight", "worker.mesh.watertight"])
  })

  it("cleanMesh splits the neighbour at the middle vertex: closed, the needle gone", () => {
    // Tetrahedron ABCD with the bottom split at M (middle of AB); the zero-area needle A-M-B joins it to the whole side ABD.
    const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0.5, 0, 0])
    const [A, B, C, D, M] = [0, 1, 2, 3, 4]
    const faces = [C, B, M, C, M, A, A, B, D, A, D, C, B, C, D]
    expect(isClosedManifold({ positions, indices: new Uint32Array(faces) })).toBe(false)
    const clean = cleanMesh({ positions, indices: new Uint32Array([...faces, A, M, B]) })
    expect(isClosedManifold(clean)).toBe(true)
    expect([...clean.indices]).toEqual([C, B, M, C, M, A, A, M, D, A, D, C, B, C, D, M, B, D])
  })
})

describe("a split mesh is our triangulation: certified as untrusted, rebuilt when it fails", () => {
  it("T2 plates with nubs under a minimum lip: the split overlaps itself, so the export rebuilds and writes no overlap", () => {
    const leaf: Layout = { kind: "leaf" }
    const split = (axis: "x" | "y", weights: number[], children?: Layout[]): Layout => ({ kind: "split", axis, weights, children: children ?? weights.map(() => leaf) })
    for (const floorStyle of ["solid", "lite"] as const) {
      let p: BinParams = { ...DEFAULT_BIN, heightUnits: 4, plateNubs: true, lipStyle: "minimum", floorStyle, layout: withIds(split("x", [40.2, 40.2], [leaf, split("y", [31.5, 48.9])])) }
      walls(p.layout, cavityContext(p)).forEach((w) => (p = withWallMode(p, w.id, true)))
      for (const res of [PREVIEW_RESOLUTION, EXPORT_RESOLUTION]) {
        const parts = buildBinParts(wasm, p, res)
        try {
          const plate = parts.find((x) => x.name === "divisória 1")!
          const raw = toMeshData(plate.solid)
          const { mesh, splits } = cleanMeshSplits(raw)
          // The split closes the edges as the overlapping faces do: only the triangle–triangle test refuses it.
          expect(splits).toBeGreaterThan(0)
          expect(isClosedManifold(mesh)).toBe(true)
          expect(() => certifySurface(mesh, plate.solid.volume(), undefined, true, GRIDFINITY_MESH_POLICY)).toThrow(expect.objectContaining({ rule: "worker.mesh.self-intersection" }))
          expect(cleanPath(raw, plate.solid.volume(), manifoldRebuilder(wasm), GRIDFINITY_MESH_POLICY)).toBe("rebuild")
          const out = exportMesh(plate.solid, wasm, "operations", res === EXPORT_RESOLUTION, GRIDFINITY_MESH_POLICY).mesh
          expect(() => certifySurface(out, plate.solid.volume(), undefined, true, GRIDFINITY_MESH_POLICY)).not.toThrow()
        } finally {
          for (const x of parts) x.solid.delete()
        }
      }
    }
  })

  it("seed 17 case 77, minimized (removable T plates, a left tab, a rounded scoop): the next certified candidate is written", () => {
    const layout = {
      kind: "split",
      id: "c2",
      axis: "y",
      weights: [39.987792118191706, 40.412207881808285],
      children: [{ kind: "leaf", id: "c1" }, { kind: "split", id: "c5", axis: "x", weights: [27.440979827418918, 52.95902017258106], children: [{ kind: "leaf", id: "c3" }, { kind: "leaf", id: "c6" }], wallIds: ["c7"] }],
      wallIds: ["c4"],
      nextId: 8,
    } as Layout
    const p: BinParams = { ...DEFAULT_BIN, layout, wallModes: { c4: "removable", c7: "removable" }, tabStyle: "left", scoopStyle: "rounded" }
    expect(accepted(p)).toBe(true)
    expect(both(p)).toEqual([null, null])
  })

  it("only exact needles are split: a triangle whose cross product rounds to zero is not (orient2d on the Float32 coordinates)", () => {
    // A one step off the line MB (1e-30 in x): (1 − ε)·2 − 1·(2 − ε) = −ε ≠ 0, yet the rounded cross product of M − A and B − A is 0.
    const faces = [2, 1, 4, 2, 4, 0, 0, 1, 3, 0, 3, 2, 1, 2, 3, 0, 4, 1]
    const exact = cleanMeshSplits({ positions: new Float32Array([0, 0, 0, 2, 2, 0, 0, 2, 0, 0, 0, 2, 1, 1, 0]), indices: new Uint32Array(faces) })
    expect(exact.splits).toBe(1)
    const rounded = cleanMeshSplits({ positions: new Float32Array([1e-30, 0, 0, 2, 2, 0, 0, 2, 0, 0, 0, 2, 1, 1, 0]), indices: new Uint32Array(faces) })
    expect(rounded.splits).toBe(0)
  })
})

/** Known construction defects found by the sweep; each is refused by the worker without a file. A fix or a new failure turns the test red. */
const PINNED = [
  "2#123 accepted preview:worker.mesh.self-intersection",
  "2#193 accepted preview:worker.mesh.volume",
  "3#159 repair bin.wallThickness=1.04 preview:worker.mesh.watertight",
  "3#194 repair bin.lipNotches.off preview:worker.mesh.watertight",
  "3#194 repair bin.lipStyle=reduced preview:worker.mesh.watertight",
]

describe("a scoop over the tray builds as one cavity profile (seed 42 case 112)", () => {
  // Pocket depth 1.35 mm and floor top 8.65 mm: a rounded scoop and the tray fillet were two ramps on the same quarter circle.
  it("both repairs build at both qualities", { timeout: 60_000 }, () => {
    const r = runBinSweep(wasm, 42, 112, 113)
    expect(r.accepted).toBe(0)
    expect(r.repairsBuilt).toBe(2)
    expect(r.failures.map((f) => `${f.what}: ${f.failure}`)).toEqual([])
  })

  // ½ × 1 × 3: the front scoop in the gate; the mirrored back scoop and a radius 1 µm over the tray's in deep.
  const mini: BinParams = { ...DEFAULT_BIN, cellsX: 0.5, footDivision: 2, scoopStyle: "rounded", scoopRadius: 5, floorFillet: 5 }
  it("R5 front scoop on an R5 tray", () => {
    expect(accepted(mini)).toBe(true)
    expect(both(mini)).toEqual([null, null])
  })
  it("the back scoop, and a scoop radius of 5.000001", { tags: ["deep"] }, () => {
    for (const p of [{ ...mini, scoopSide: "back" as const }, { ...mini, scoopRadius: 5.000001 }, { ...mini, scoopSide: "back" as const, scoopRadius: 5.000001 }]) {
      expect(accepted(p)).toBe(true)
      expect(both(p)).toEqual([null, null])
    }
  })

  // A scoop just over the merge (1e-4) above the tray's top met the tray's rings in a degenerate seam at z = 12.
  it("a scoop just over the tray's top builds: 5.0002 left over 5, a chamfer 1.01e-4 over 2.8, a micron over 5", () => {
    const ctx = cavityContext(mini)
    const split = withIds(splitLeaf(LEAF, [], "y", 0, ctx))
    const fixed: BinParams = { ...mini, layout: split }
    const removable = withWallMode(fixed, walls(split, ctx)[0].id, true)
    for (const p of [
      { ...mini, scoopSide: "left" as const, scoopRadius: 5.0002 },
      { ...fixed, scoopStyle: "chamfered" as const, scoopRadius: 2.8 + 1.01e-4, floorFillet: 2.8 },
      { ...removable, scoopSide: "back" as const, scoopRadius: 5 + 1e-6 },
    ]) {
      expect(accepted(p)).toBe(true)
      expect(both(p)).toEqual([null, null])
    }
  })

  // 1 × 1 × 3, half-pitch feet, a T of fixed dividers: (1) scoop 6.18 over tray 4.91 on an 8.29 floor; (2) R6.825 over a 6.825331 tray (thin uncut band); (3) right chamfer R2.47 over a 1.2 tray on a 5.81 floor.
  const tee = (patch: Partial<BinParams>, axis: "x" | "y", child: number, f1: number, f2: number): BinParams => {
    const base: BinParams = { ...DEFAULT_BIN, cellsX: 1, cellsY: 1, footDivision: 2, heightUnits: 3, ...patch }
    const ctx = cavityContext(base)
    const other = axis === "x" ? "y" : "x"
    const at = (a: "x" | "y", f: number) => (a === "x" ? ctx.rect.x0 + f * (ctx.rect.x1 - ctx.rect.x0) : ctx.rect.y0 + f * (ctx.rect.y1 - ctx.rect.y0))
    const first = splitLeaf(LEAF, [], axis, at(axis, f1), ctx)
    return { ...base, layout: withIds(splitLeaf(first, [child], other, at(other, f2), ctx)) }
  }
  it.each([
    ["an automatic scoop over a 4.91 tray (2aeeed9: preview watertight)", tee({ floorTop: 8.29, floorFillet: 4.91, scoopStyle: "rounded", scoopRadius: 0 }, "y", 1, 0.3, 0.45)],
    ["R6.825 over a 6.825331 tray (2aeeed9: export self-intersection)", tee({ floorFillet: 6.825331, scoopStyle: "rounded", scoopRadius: 6.825 }, "y", 0, 0.55, 0.45)],
    [
      "a right chamfer R2.47 over a 1.2 tray, full divider fillets (2aeeed9: self-intersection at both)",
      tee({ floorTop: 5.81, floorFillet: 1.2, scoopStyle: "chamfered", scoopSide: "right", scoopRadius: 2.47, dividerFilletMode: "full" }, "y", 0, 0.45, 0.55),
    ],
  ] as const)("review of 2aeeed9, a T of fixed dividers: %s builds at both qualities", { timeout: 60_000 }, (_, p) => {
    expect(accepted(p)).toBe(true)
    expect(both(p)).toEqual([null, null])
  })

  const sweepCase = (seed: number, i: number, repair?: string): BinParams => {
    const p = trayScoopSweepCase(seed, i)
    if (!repair) return p
    const r = analyze({ kind: "bin", params: p }, DEFAULT_BED_AREA).repairs.find((x) => x.id === repair)
    if (!r) throw new Error(`${seed}#${i}: no repair ${repair}`)
    return applyPatch({ kind: "bin", params: p }, r.patch).params as BinParams
  }
  // R2.340331 scoop over a 2.34 tray on a 6.6 floor: cut at the tray's top 2.9e-5 (under TRAY_SCOOP_RAMP), faces laid twice at z = 8.94 without the lamella.
  const c231 = sweepCase(73, 231, "bin.lipStyle=reduced")
  it.each(["preview", "export"] as const)("73#231 (lip reduced): R2.340331 over a 2.34 tray builds at %s", { timeout: 60_000 }, (q) => {
    expect([c231.scoopStyle, c231.scoopRadius, c231.floorFillet, c231.floorTop, c231.scoopOverrides.c3]).toEqual(["chamfered", 2.340331, 2.34, 6.6000000000000005, "rounded"])
    expect(accepted(c231)).toBe(true)
    expect(failure(c231, q)).toBeNull()
  })
  it.each([6e-4, 1e-3])("73#231's layout, the scoop %f over the tray: preview builds", { timeout: 60_000 }, (dr) => {
    const p = { ...c231, scoopRadius: 2.34 + dr }
    expect(accepted(p)).toBe(true)
    expect(failure(p, "preview")).toBeNull()
  })
  // Four R3 chamfers over a tray one Float32 step over 3 (3.000000238418579): a chamfer that close takes the tray's radius.
  const c187 = sweepCase(73, 187)
  it.each(["preview", "export"] as const)("73#187: R3 chamfers over a 3.000000238 tray build at %s", { timeout: 60_000 }, (q) => {
    expect([c187.scoopStyle, c187.scoopRadius, c187.floorFillet]).toEqual(["chamfered", 3, 3.000000238418579])
    expect(accepted(c187)).toBe(true)
    expect(failure(c187, q)).toBeNull()
  })
  it.each([1e-6, 1e-5])("73#187's layout, the tray %f over the chamfers: export builds", { timeout: 60_000 }, (dr) => {
    const p = { ...c187, floorFillet: 3 + dr }
    expect(accepted(p)).toBe(true)
    expect(failure(p, "export")).toBeNull()
  })
})

const TRAY_PINNED: Record<number, string[]> = {
  5: [],
  13: [],
  29: ["29#167 repair bin.floorFillet=0 preview:worker.mesh.volume"], // no tray at all: not the scoop's
  61: [],
  73: [
    "73#67 repair bin.pocket.depth:fill:c3=2.94 preview:worker.mesh.self-intersection",
    "73#67 repair bin.floorTop=8.65 export:worker.mesh.self-intersection",
  ],
}

describe("scoop over tray, the randomized sweep: only the pinned defects (deep)", () => {
  it.each([5, 13, 29, 61, 73])("seed %i, cases 0–299", { tags: ["deep"], timeout: 1_800_000 }, (seed) => {
    const r = runBinSweep(wasm, seed, 0, 300, ["preview", "export"], trayScoopSweepCase)
    expect(r.accepted + r.repairsBuilt).toBeGreaterThan(250)
    expect(r.failures.map((f) => `${seed}#${f.case} ${f.what} ${f.rule}`)).toEqual(TRAY_PINNED[seed])
  })
})

/** Scoop and tray radii equal, near-equal and one Float32 step apart, on every side and style, with no, fixed or removable divider. Tray radius 2.8 (the cavity corners') or 5. */
describe("scoop over tray, radii near-equal: the worker builds every accepted case (deep)", () => {
  const f32 = (x: number, dir: 1 | -1) => {
    const a = new Float32Array([x])
    new Int32Array(a.buffer)[0] += dir
    return a[0]
  }
  const deltas: [string, (x: number) => number][] = [
    ["equal", (x) => x],
    ["+1e-6", (x) => x + 1e-6],
    ["-1e-6", (x) => x - 1e-6],
    ["+2e-4", (x) => x + 2e-4],
    ["-2e-4", (x) => x - 2e-4],
    ["+1 Float32 step", (x) => f32(x, 1)],
    ["-1 Float32 step", (x) => f32(x, -1)],
    ["+1.01e-4", (x) => x + 1.01e-4],
  ]
  const mini: BinParams = { ...DEFAULT_BIN, cellsX: 0.5, footDivision: 2 }
  const ctx = cavityContext(mini)
  const split = withIds(splitLeaf(LEAF, [], "y", 0, ctx))
  const fixed: BinParams = { ...mini, layout: split }
  const bases: [string, BinParams][] = [
    ["no divider", mini],
    ["a fixed divider", fixed],
    ["a removable divider", withWallMode(fixed, walls(split, ctx)[0].id, true)],
  ]
  it.each(bases)("%s", { tags: ["deep"], timeout: 300_000 }, (_, base) => {
    let n = 0
    const failures: string[] = []
    for (const side of ["front", "back", "left", "right"] as const) {
      for (const style of ["rounded", "chamfered", "auto"] as const) {
        for (const tray of [2.8, 5]) {
          if (style === "auto" && tray !== 5) continue
          for (const [name, delta] of deltas) {
            let p: BinParams = { ...base, scoopStyle: style === "auto" ? "rounded" : style, scoopSide: side, scoopRadius: delta(tray), floorFillet: tray }
            if (style === "auto") {
              p = { ...p, scoopRadius: 0 }
              p = { ...p, floorFillet: delta(Math.min(...binScoops(p).scoops.map((s) => s.radius))) }
            }
            if (!accepted(p)) continue
            n++
            both(p).forEach((f, i) => f && failures.push(`${side} ${style} tray ${tray} ${name} ${i ? "export" : "preview"}: ${f}`))
          }
        }
      }
    }
    expect(n).toBeGreaterThan(150)
    expect(failures).toEqual([])
  })
})

describe("seeded bin sweep: analysis accepts ⇒ the worker builds", () => {
  // ~3 s alone, up to ~10 s under the full suite's load.
  it("gate sample (seed 1, cases 0–19), no exemption", { timeout: 60_000 }, () => {
    const r = runBinSweep(wasm, 1, 0, 20)
    expect(r.failures.map((f) => `#${f.case} ${f.what}: ${f.failure}`)).toEqual([])
    expect(r.accepted + r.repairsBuilt).toBeGreaterThan(12)
  })

  it("300 cases, seeds 1, 2, 3, 17, 42 and 101: only the pinned defects", { tags: ["deep"], timeout: 1_800_000 }, () => {
    const found: string[] = []
    for (const seed of [1, 2, 3, 17, 42, 101]) {
      const r = runBinSweep(wasm, seed, 0, 300)
      expect(r.accepted).toBeGreaterThan(80)
      found.push(...r.failures.map((f) => `${seed}#${f.case} ${f.what} ${f.rule}`))
    }
    expect(found).toEqual(PINNED)
  })
})
