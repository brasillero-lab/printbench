import type { Manifold, ManifoldToplevel } from "manifold-3d"
import { beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { Scope, scoped } from "@/shared/geometry/scope"
import { loftRings, loftSections, roundedPrism, type Resolution } from "@/shared/geometry/shapes"
import { EXPORT_RESOLUTION, PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import {
  DEFAULT_BIN,
  binBody,
  binEnvelope,
  binHoleSites,
  buildAdditions,
  buildBin,
  cavityContext,
  cutoutInset,
  enabledCutouts,
  foot,
  footCentres,
  holeBosses,
  holeCutters,
  litePocketSections,
  lipCellStack,
  openSpaceSolids,
  openSpaceStacks,
  binRemovable,
  binParamErrors,
  dividerTop,
  singleCavity,
  withDividerCutout,
  vaseBodyParams,
  slidingLidPlanOf,
  slidingRails,
  withWallMode,
  type BinParams,
} from "./bin"
import { slidingLidDetents, slidingLidFrontCut, slidingLidGroove } from "./slidingLid"
import { cutoutCutter, DEFAULT_WALL_CUTOUT } from "./cutouts"
import { DEFAULT_POCKET_ITEM, floorFillets, trayCavity, type TrayCompartment } from "./pockets"
import { LEAF, splitEqual, splitLeaf, walls, withIds } from "./layout"
import { cleanPath, exportMesh, isClosedManifold, manifoldRebuilder, toMeshData, zeroAreaCount } from "@/shared/geometry/mesh"
import { rawManifold } from "@/shared/geometry/raw"
import { xorVolume } from "@/shared/test/geometry"
import { buildPart } from "@/tools/gridfinity/worker/build"
import { buildBaseplateParts } from "./assembly"
import { DEFAULT_BASEPLATE_BUILD, baseplateMountHoles, baseplateSplit, buildPlateSolid, type BaseplateBuild } from "./baseplate"
import { jointCutter, planJoints, seamCutters } from "./joints"
import type { SplitPlan } from "./split"
import { BIN_OUTER_RADIUS, FOOT_HEIGHT, PITCH, binOuterSize } from "./spec"
import { railSolids, rectBoxes } from "./removable"
import { buildBinParts, vaseDividerBars, vaseNotchCutter, vasePinchZone, vaseSlitCutter } from "./vase"
import { sweepCase } from "@/tools/gridfinity/worker/vaseSweep"
import { DEFAULT_LID, buildLid, lidCells, lidEnvelope, lidMagnetCentres, lidPocketSections, type LidParams } from "./lid"

// Symmetric difference ≈ 0 is the booleans' numeric noise, not a tolerance on the part.

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})

function referenceBin(params: BinParams, res: Resolution): Manifold {
  const { Manifold } = wasm
  const lite = params.floorStyle === "lite"
  return scoped((s) => {
    const oneFoot = s.own(foot(wasm, res, params.footDivision))
    const feet = footCentres(params).map(([x, y]) => s.own(oneFoot.translate([x, y, 0])))
    const body = s.own(binBody(wasm, params, res))
    const outer = s.own(Manifold.union([...feet, body]))
    const cutters = openSpaceSolids(wasm, params, res).map((m) => s.own(m))
    if (lite) {
      const pocket = s.own(loftSections(wasm, litePocketSections(params), res))
      for (const [x, y] of footCentres(params)) cutters.push(s.own(pocket.translate([x, y, 0])))
    }
    const sites = binHoleSites(params)
    const holesRaw = holeCutters(wasm, params, res, sites)
    const holes = holesRaw && s.own(holesRaw)
    if (holes && !lite) cutters.push(holes)
    let cut = cutters.length ? s.own(Manifold.union(cutters)) : null
    const bossesRaw = lite ? holeBosses(wasm, params, res, sites) : null
    if (cut && bossesRaw) cut = s.own(cut.subtract(s.own(bossesRaw)))
    let shell = cut ? s.own(outer.subtract(cut)) : outer
    const raw = buildAdditions(wasm, params, res)
    if (raw) {
      let additions = s.own(raw)
      if (lite) additions = s.own(additions.intersect(outer))
      if (holes && !lite) additions = s.own(additions.subtract(holes))
      shell = s.own(shell.add(additions))
    }
    if (holes && lite) shell = s.own(shell.subtract(holes))
    const notches = enabledCutouts(params).map(({ side, shape }) =>
      cutoutCutter(wasm, shape, side, { x: binOuterSize(params.cellsX), y: binOuterSize(params.cellsY) }, cutoutInset(params), binEnvelope(params).z, res, s)
    )
    if (notches.length) shell = s.own(shell.subtract(s.own(Manifold.union(notches))))
    const lid = slidingLidPlanOf(params)
    if (lid) {
      shell = s.own(shell.add(s.own(slidingRails(wasm, params, lid, res, s).intersect(outer))))
      shell = s.own(shell.subtract(s.own(s.own(slidingLidGroove(wasm, lid, res)).subtract(s.own(slidingLidDetents(wasm, lid, res))))))
      shell = s.own(shell.subtract(s.own(slidingLidFrontCut(wasm, lid))))
    }
    return s.keep(shell)
  })
}

/** Frees nothing it was given. */
export function compareSolids(a: Manifold, b: Manifold): { symdiff: number; genus: [number, number]; volume: number } {
  const ab = a.subtract(b)
  const ba = b.subtract(a)
  try {
    return { symdiff: ab.volume() + ba.volume(), genus: [a.genus(), b.genus()], volume: a.volume() }
  } finally {
    ab.delete()
    ba.delete()
  }
}

const grid = (p: BinParams, nx: number, ny: number): BinParams => {
  const ctx = cavityContext(p)
  let l = splitEqual(withIds(LEAF), [], "x", nx, ctx)
  if (ny > 1) for (let i = 0; i < nx; i++) l = splitEqual(l, [i], "y", ny, ctx)
  return { ...p, layout: l }
}
const notch = { ...DEFAULT_WALL_CUTOUT, enabled: true }

const heavy2x2 = grid({ ...DEFAULT_BIN, cellsX: 2, cellsY: 2, heightUnits: 6, holes: "magnet+screw", magnetRelease: "inner", supportlessHoles: true, tabStyle: "full", scoopStyle: "rounded" }, 2, 2)
const removable2x2 = (() => {
  let p = grid({ ...DEFAULT_BIN, cellsX: 2, cellsY: 2, heightUnits: 4, wallCutouts: { ...DEFAULT_BIN.wallCutouts, front: { ...notch, width: 6, widthUnit: "mm" as const, depth: 8, depthUnit: "mm" as const, radius: 2, offset: -21 } } }, 2, 2)
  for (const w of walls(p.layout, cavityContext(p))) p = withWallMode(p, w.id, true)
  return p
})()
// ¼ feet take no holes (their bottom face is 4.1 mm).
const quarter2x2 = grid({ ...DEFAULT_BIN, cellsX: 2, cellsY: 2, heightUnits: 4, footDivision: 4 }, 2, 2)
const quarter1x1 = grid({ ...DEFAULT_BIN, cellsX: 1, cellsY: 1, heightUnits: 3, footDivision: 4 }, 2, 1)
// The gate keeps one row per distinct branch; `deep` adds the same fixtures at the other resolution and a
// second lite floor.
const slidingLite = { ...heavy2x2, slidingLid: true, lipNotches: true, floorStyle: "lite", scoopStyle: "none" } satisfies BinParams
const BINS: [string, BinParams, Resolution, "deep"?][] = [
  ["holes, release, bridges, tabs, scoops, 4 compartments", heavy2x2, PREVIEW_RESOLUTION, "deep"],
  ["holes, release, bridges, tabs, scoops, export resolution", heavy2x2, EXPORT_RESOLUTION],
  ["the same with a lite floor (no scoops)", { ...heavy2x2, floorStyle: "lite", scoopStyle: "none" }, PREVIEW_RESOLUTION, "deep"],
  ["removable plates crossing, notch", removable2x2, PREVIEW_RESOLUTION],
  ["low floor, tabs, scoops", grid({ ...DEFAULT_BIN, cellsX: 3, cellsY: 2, heightUnits: 4, floorTop: 5, tabStyle: "left", scoopStyle: "chamfered", holes: "magnet" }, 3, 2), PREVIEW_RESOLUTION],
  ["no lip, screw holes, lowered walls", grid({ ...DEFAULT_BIN, cellsX: 2, cellsY: 2, lip: false, holes: "screw", dividerLowered: true, dividerHeight: 8 }, 2, 2), PREVIEW_RESOLUTION],
  ["lite, outer release, corners, notches", grid({ ...DEFAULT_BIN, cellsX: 3, cellsY: 2, heightUnits: 5, floorStyle: "lite", holes: "magnet+screw", magnetRelease: "outer", holeLayout: "corners", wallCutouts: { ...DEFAULT_BIN.wallCutouts, front: notch } }, 3, 1), PREVIEW_RESOLUTION],
  ["half feet, magnets, notch, tabs", grid({ ...DEFAULT_BIN, cellsX: 2.5, cellsY: 1.5, footDivision: 2, holes: "magnet", tabStyle: "full", wallCutouts: { ...DEFAULT_BIN.wallCutouts, front: notch } }, 2, 1), PREVIEW_RESOLUTION],
  ["solid with lip and holes", { ...DEFAULT_BIN, cellsX: 2, cellsY: 1, solid: true, holes: "magnet+screw", supportlessHoles: true }, PREVIEW_RESOLUTION],
  ["solid, no lip", { ...DEFAULT_BIN, cellsX: 1, cellsY: 1, solid: true, lip: false }, PREVIEW_RESOLUTION],
  ["quarter feet (64), 4 compartments", quarter2x2, PREVIEW_RESOLUTION],
  // A ¼-foot-only export defect (preview faceting of its open space at export) shows only here.
  ["quarter feet, export resolution", quarter1x1, EXPORT_RESOLUTION],
  ["removable plates crossing, notch, export resolution", removable2x2, EXPORT_RESOLUTION, "deep"],
  ["reduced lip, rounded top, lip notches, holes, tabs", { ...heavy2x2, lipStyle: "reduced", lipTop: "rounded", lipNotches: true }, PREVIEW_RESOLUTION],
  ["reduced lip, rounded top, lip notches, export resolution", { ...heavy2x2, lipStyle: "reduced", lipTop: "rounded", lipNotches: true }, EXPORT_RESOLUTION, "deep"],
  ["minimum lip, rounded top, removable plates, notch", { ...removable2x2, lipStyle: "minimum", lipTop: "rounded", wallThickness: 1.2 }, PREVIEW_RESOLUTION],
  ["sliding lid, holes, tabs, scoops, 4 compartments", { ...heavy2x2, slidingLid: true }, PREVIEW_RESOLUTION, "deep"],
  ["sliding lid, lip notches, lite floor, export resolution (2 × 1)", grid({ ...slidingLite, cellsY: 1 }, 2, 2), EXPORT_RESOLUTION],
  ["sliding lid, lip notches, lite floor, export resolution (2 × 2)", slidingLite, EXPORT_RESOLUTION, "deep"],
  ["tabs left, scoops right, 4 compartments", { ...heavy2x2, tabSide: "left", scoopSide: "right" }, PREVIEW_RESOLUTION],
  ["tabs front, scoops back, 4 compartments", { ...heavy2x2, tabSide: "front", scoopSide: "back" }, PREVIEW_RESOLUTION],
]

function sameParts(p: BinParams, quality: "preview" | "export") {
  const res = quality === "preview" ? PREVIEW_RESOLUTION : EXPORT_RESOLUTION
  const direct = buildBinParts(wasm, p, res)
  try {
    const viaWorker = buildPart(wasm, { part: { kind: "bin", params: p }, quality }).parts
    expect(viaWorker).toHaveLength(direct.length)
    const byKey = new Map(viaWorker.map((part) => [part.key, part]))
    expect(byKey.size).toBe(direct.length)
    for (const piece of direct) {
      const part = byKey.get(piece.key)
      expect(part, piece.key).toBeDefined()
      expect(part!.role ?? "body").toBe(piece.role ?? "body")
      expect(part!.transform).toEqual(piece.transform)
      expect(isClosedManifold(part!.mesh), piece.key).toBe(true)

      // Both meshes are Float32: compare their enclosed solids independently of triangulation.
      scoped((s) => {
        const reference = exportMesh(piece.solid, wasm, "operations").mesh
        const a = s.own(rawManifold(wasm, part!.mesh, "untrusted"))
        const b = s.own(rawManifold(wasm, reference, "untrusted"))
        expect(a.status(), piece.key).toBe("NoError")
        expect(a.volume(), piece.key).toBeGreaterThan(0)
        expect(a.genus(), piece.key).toBe(b.genus())
        expect(xorVolume(a, b), piece.key).toBeLessThan(1e-6)
      })
    }
    return direct.length
  } finally {
    for (const x of direct) x.solid.delete()
  }
}

describe("bin: single-cutter construction equals the step-by-step one", () => {
  it("the removable fixture really has crossing plates", () => {
    const plates = binRemovable(removable2x2).plates
    expect(plates).toHaveLength(2)
    expect(plates.some((pl) => pl.lowNotches.length + pl.highNotches.length > 0)).toBe(true)
  })

  const sameBin = (p: BinParams, res: Resolution) => {
    const fast = buildBin(wasm, p, res)
    const ref = referenceBin(p, res)
    try {
      expect(fast.status()).toBe("NoError")
      const c = compareSolids(fast, ref)
      expect(c.volume).toBeGreaterThan(1000)
      expect(c.symdiff).toBeLessThan(1e-6)
      expect(c.genus[0]).toBe(c.genus[1])
    } finally {
      fast.delete()
      ref.delete()
    }
  }
  it.each(BINS.filter((b) => !b[3]))("%s", (_, p, res) => sameBin(p, res))
  it.each(BINS.filter((b) => b[3]))("deep: %s", { tags: ["deep"] }, (_, p, res) => sameBin(p, res))

  it("the comparison can fail: a missing wall shows up", () => {
    const p = BINS[0][1]
    const fast = buildBin(wasm, { ...p, layout: LEAF }, PREVIEW_RESOLUTION)
    const ref = referenceBin(p, PREVIEW_RESOLUTION)
    try {
      expect(compareSolids(fast, ref).symdiff).toBeGreaterThan(100)
    } finally {
      fast.delete()
      ref.delete()
    }
  })
})

function expectFastExport(m: Manifold, label: string) {
  expect(m.status(), label).toBe("NoError")
  const fast = cleanPath(toMeshData(m), m.volume(), manifoldRebuilder(wasm))
  const { mesh, warning } = exportMesh(m, wasm, "operations")
  expect({ label, fast, closed: isClosedManifold(mesh), zero: zeroAreaCount(mesh), warning }).toEqual({ label, fast: "fast", closed: true, zero: 0, warning: undefined })
}

/**
 * Literals measured before the single cavity cutter: a reference built from this code's own trayCavity and
 * buildAdditions could not catch a regression in them.
 */
const MAIN_E6AA09D: Record<string, Record<"preview" | "export", { vol: number; areas: number[] }>> = {
  apart: { preview: { vol: 89758.0726, areas: [3720.7026, 2462.6902, 2022.574, 1986.3304, 504.0289] }, export: { vol: 89578.1363, areas: [3614.7409, 2458.8783, 2003.3743, 1973.2304, 504.0204] } },
  joined: { preview: { vol: 82242.458, areas: [3030.4188, 923.4471, 506.8038, 504.0289, 504.0289] }, export: { vol: 82189.9875, areas: [2968.7603, 923.5849, 504.8515, 504.0204, 504.0204] } },
  lowered: { preview: { vol: 66800.0222, areas: [2453.8266, 1909.0429, 1780.0607, 308.2495, 308.2495] }, export: { vol: 66791.4753, areas: [2444.0183, 1909.1287, 1778.5779, 308.3396, 308.3396] } },
  roundedLip: { preview: { vol: 89680.9432, areas: [3720.7026, 2462.6902, 2022.574, 1986.3305, 504.0292] }, export: { vol: 89503.818, areas: [3614.7409, 2458.8784, 2003.3743, 1973.2306, 504.0206] } },
  uNotch: { preview: { vol: 29834.0165, areas: [1267.4443, 439.5192, 274.5795, 260.8916, 253.6631] }, export: { vol: 29822.9308, areas: [1252.199, 439.6469, 273.6777, 260.9488, 253.7203] } },
  outerCut: { preview: { vol: 29270.4822, areas: [988.0834, 389.3629, 269.2274, 267.8355, 261.6275] }, export: { vol: 29264.5933, areas: [987.5896, 389.441, 268.3475, 267.874, 261.6727] } },
  pocket: { preview: { vol: 77478.8523, areas: [2492.0805, 840.4473, 506.8038, 504.0291, 504.0291] }, export: { vol: 77453.4065, areas: [2461.6532, 840.5714, 504.8515, 504.0205, 504.0205] } },
}
/** Each end gap adds 0.1 mm of travel over 1.25 mm of the first two slices: the slot clears 0.25 mm² more there. */
const MAIN_REMOVABLE_TEE = {
  plain: {
    preview: { vol: 54993.12238065, areas: [1254.07640399, 559.08386638, 427.58504643, 425.34631371, 425.34631374], removed: 0.475695, nearTop: 0.193024, path: "fast" },
    export: { vol: 54988.86027839, areas: [1242.93951523, 559.16110184, 426.1727214, 425.36928145, 425.36928146], removed: 0.473966, nearTop: 0.190913, path: "fast" },
  },
  chamfer: {
    preview: { vol: 55027.95339112, areas: [1295.8893734, 641.25090823, 431.72864299, 425.34654994, 425.34654211], removed: 0.486413, nearTop: 0.203906, path: "split" },
    export: { vol: 55028.14374703, areas: [1287.17753256, 641.35757022, 430.55754583, 425.36952195, 425.36951705], removed: 0.48552, nearTop: 0.202574, path: "split" },
  },
  outerCut: {
    preview: { vol: 55003.76114444, areas: [1690.40410059, 616.21372111, 416.08526096, 413.82978475, 407.76149097], removed: 0.721309, nearTop: 0.193024, path: "fast" },
    export: { vol: 54993.52265418, areas: [1689.37996902, 616.31130737, 414.73085849, 413.87405482, 407.80576107], removed: 0.718123, nearTop: 0.190913, path: "fast" },
  },
  pocket: {
    preview: { vol: 75749.5686008, areas: [2165.86110916, 702.38026324, 427.58504642, 425.34631372, 425.34631373], removed: 0.967979, nearTop: 0.193024, path: "fast" },
    export: { vol: 75728.9339002, areas: [2138.39568201, 702.49361293, 426.1727214, 425.36928145, 425.36928145], removed: 0.963253, nearTop: 0.190913, path: "fast" },
  },
}
/** The joined scoops' hand-over band (the fillet's top is 12): slice areas at 11.9, 11.95 and 11.99. */
const MAIN_HANDOVER: Record<"preview" | "export", number[]> = { preview: [509.5781, 506.8038, 504.5841], export: [505.6825, 504.8515, 504.1867] }

describe("rounded floor: one cavity cutter against main (e6aa09d) as literals", () => {
  const ctxOf = (p: BinParams) => cavityContext(p)
  const fixedX = (p: BinParams): BinParams => ({ ...p, layout: withIds(splitLeaf(LEAF, [], "x", 0, ctxOf(p))) })
  const tee = (p: BinParams): BinParams => {
    const ctx = ctxOf(p)
    const first = splitLeaf(LEAF, [], "x", 0, ctx)
    return { ...p, layout: withIds(splitLeaf(first, [1], "y", 0, ctx)) }
  }
  const removableTee = (() => {
    const p = tee({ ...DEFAULT_BIN, cellsX: 2, cellsY: 2, heightUnits: 4, floorFillet: 2, railFilletMode: "half" })
    return withWallMode(p, walls(p.layout, ctxOf(p))[1].id, true)
  })()
  const uNotch = (() => {
    const p = fixedX({ ...DEFAULT_BIN, cellsX: 2, cellsY: 1, heightUnits: 4, floorFillet: 4 })
    return withDividerCutout(p, walls(p.layout, ctxOf(p))[0].id, { enabled: true, width: 10, widthUnit: "mm", depth: 1, depthUnit: "fraction", radius: 2, offset: 0 })
  })()
  const outerCut = { ...fixedX({ ...DEFAULT_BIN, cellsX: 2, cellsY: 1, heightUnits: 4, floorFillet: 3, dividerFilletMode: "full" }), wallCutouts: { ...DEFAULT_BIN.wallCutouts, front: { ...notch, width: 8, widthUnit: "mm" as const, depth: 21, depthUnit: "mm" as const, radius: 1, offset: 3 } } }
  const pocket = grid({ ...DEFAULT_BIN, cellsX: 2, cellsY: 2, heightUnits: 4, floorTop: 10, floorFillet: 4, pocketItems: [{ ...DEFAULT_POCKET_ITEM, id: "p1", shape: "rect" as const, width: 8, length: 8, clearance: 0, chamfer: 0.5, depth: 3, x: -35.2, y: -20 }] }, 2, 2)
  const CASES: [string, string, BinParams][] = [
    ["2 × 2, holes, tabs, scoops apart, R2", "apart", { ...heavy2x2, floorFillet: 2 }],
    ["2 × 2, scoops joined (R5 over R5)", "joined", { ...heavy2x2, floorFillet: 5, scoopRadius: 5 }],
    ["2 × 2, R2, dividers lowered to the fillet's top (9)", "lowered", { ...heavy2x2, floorFillet: 2, scoopStyle: "none", dividerLowered: true, dividerHeight: 2 }],
    ["2 × 2, rounded lip with notches, R2", "roundedLip", { ...heavy2x2, floorFillet: 2, lipTop: "rounded", lipNotches: true }],
    ["full-depth divider cutout, R4", "uNotch", uNotch],
    ["outer cutout over a corner fillet, R3", "outerCut", outerCut],
    ["a pocket under the fillet, R4", "pocket", pocket],
  ]
  const heights = (p: BinParams) => {
    const f = p.floorTop
    const r = p.floorFillet
    return [f + 0.05, f + r / 2, f + r - 0.05, f + r + 0.05, (f + r + dividerTop(p)) / 2].map((z) => +z.toFixed(4))
  }
  const areaAt = (m: Manifold, z: number) => {
    const sl = m.slice(z)
    try {
      return sl.area()
    } finally {
      sl.delete()
    }
  }
  const airOnCentre = (m: Manifold, z: number) => {
    const sl = m.slice(z)
    const line = wasm.CrossSection.square([0.02, 40], true)
    const solid = line.intersect(sl)
    try {
      return (0.02 * 40 - solid.area()) / 0.02
    } finally {
      for (const x of [sl, line, solid]) x.delete()
    }
  }
  /** Allowed drift: corner fillet end facets (≤ 3.2e-3 mm³) and the rounded lip lofted in Float64 (≤ 5.2e-3 mm³). */
  const VOL = 0.01
  const AREA = 1e-3
  it.each(CASES.flatMap(([n, key, p]) => (["preview", "export"] as const).map((q) => [`${n}, ${q}`, key, p, q] as const)))("%s", { timeout: 120_000 }, (label, key, p, q) => {
    expect(binParamErrors(p), label).toEqual([])
    expect(singleCavity(p), label).toBe(true)
    const m = buildBin(wasm, p, q === "preview" ? PREVIEW_RESOLUTION : EXPORT_RESOLUTION)
    try {
      expectFastExport(m, label)
      expect(m.genus()).toBe(0)
      const ref = MAIN_E6AA09D[key][q]
      const zs = heights(p)
      const areas = zs.map((z) => areaAt(m, z))
      if (key === "uNotch") {
        // Under the fillet's top the cutout goes through the divider's whole thickness (1.2); the reference
        // kept a crevice 0.25 wide there, so 0.95 more air on the divider's centre plane.
        for (const k of [0, 1, 2]) {
          const length = airOnCentre(m, zs[k])
          expect(length).toBeGreaterThan(7.5)
          expect(Math.abs(ref.areas[k] - areas[k] - 0.95 * length)).toBeLessThan(0.05)
        }
        for (const k of [3, 4]) expect(Math.abs(areas[k] - ref.areas[k])).toBeLessThan(AREA)
      } else {
        expect(Math.abs(m.volume() - ref.vol)).toBeLessThan(VOL)
        areas.forEach((a, k) => expect(Math.abs(a - ref.areas[k]), `${label} z = ${zs[k]}`).toBeLessThan(AREA))
        if (key === "pocket") {
          // Reference pocket: an 8 × 8 square centred at (−35.2, −20); a window within the floor fails a translated pocket.
          scoped((s) => {
            const prism = (size: [number, number, number], at: [number, number, number]) =>
              s.own(s.own(wasm.Manifold.cube(size)).translate(at))
            const window = prism([11, 12, 2], [-40.5, -26, 7.25])
            const pocketAir = prism([8, 8, 2], [-39.2, -24, 7.25])
            const expected = s.own(window.subtract(pocketAir))
            const actual = s.own(window.intersect(m))
            expect(compareSolids(actual, expected).symdiff).toBeLessThan(1e-6)
          })
        }
        // The band where the air's cut hands over to the scoop's prism, just under the fillet's top.
        if (key === "joined") [11.9, 11.95, 11.99].forEach((z, k) => expect(Math.abs(areaAt(m, z) - MAIN_HANDOVER[q][k]), `${label} z = ${z}`).toBeLessThan(AREA))
      }
    } finally {
      m.delete()
    }
  })

  const removableCases = [
    ["removable T, rail fillets, R2", "plain", removableTee],
    ["the same with chamfered scoops 2.01 and the rounded lip top", "chamfer", { ...removableTee, scoopStyle: "chamfered", scoopRadius: 2.01, lipTop: "rounded" }],
    [
      "the same, R3, corner fillets 1.2, an outer cutout over the stem's corner",
      "outerCut",
      { ...removableTee, floorFillet: 3, dividerFilletMode: "custom", dividerFilletRadius: 1.2, wallCutouts: { ...DEFAULT_BIN.wallCutouts, front: { ...notch, width: 8, widthUnit: "mm", depth: 21, depthUnit: "mm", radius: 1, offset: 3 } } },
    ],
    ["the same, floor 10, R4, a pocket under the fillet", "pocket", { ...removableTee, floorTop: 10, floorFillet: 4, pocketItems: pocket.pocketItems }],
  ] as const
  it.each(removableCases.flatMap(([n, key, p]) => (["preview", "export"] as const).map((q) => [`${n}, ${q}`, key, p, q] as const)))("%s: the same floor and walls outside the plate's longer slot", { timeout: 120_000 }, (_, key, p, q) => {
    expect(binParamErrors(p)).toEqual([])
    expect(singleCavity(p)).toBe(false)
    expect(singleCavity({ ...p, wallModes: {} })).toBe(true)
    const m = buildBin(wasm, p, q === "preview" ? PREVIEW_RESOLUTION : EXPORT_RESOLUTION)
    try {
      const ref = MAIN_REMOVABLE_TEE[key][q]
      expect(m.status()).toBe("NoError")
      expect(m.genus()).toBe(0)
      expect(Math.abs(m.volume() - (ref.vol - ref.removed))).toBeLessThan(1e-5)
      const removedArea = [0.25, 0.25, ref.nearTop, 0, 0]
      heights(p).forEach((z, k) => expect(Math.abs(areaAt(m, z) - (ref.areas[k] - removedArea[k])), `z = ${z}`).toBeLessThan(1e-5))
      expect(cleanPath(toMeshData(m), m.volume(), manifoldRebuilder(wasm))).toBe(ref.path)
      const { mesh, warning } = exportMesh(m, wasm, "mesh")
      expect({ closed: isClosedManifold(mesh), zero: zeroAreaCount(mesh), warning }).toEqual({ closed: true, zero: 0, warning: undefined })
    } finally {
      m.delete()
    }
  })

  it.each(
    ([["preview", PREVIEW_RESOLUTION], ["export", EXPORT_RESOLUTION]] as const).flatMap(([quality, res]) =>
      [0, 0.2, 0.8].map((clearance) => [quality, clearance, res] as const)
    )
  )("the removable T's plate fits its full longitudinal clearance (%s, %s mm)", (_, clearance, res) => {
    const p = { ...removableTee, plateLengthClearance: clearance }
    expect(binParamErrors(p)).toEqual([])
    const ps = buildBinParts(wasm, p, res)
    try {
      const body = ps.find((x) => (x.role ?? "body") === "body")!.solid
      const plate = ps.find((x) => x.role === "plate")!.solid
      const pl = binRemovable(p).plates[0]
      const across: [number, number, number] = pl.axis === "x" ? [1, 0, 0] : [0, 1, 0]
      const along: [number, number, number] = pl.axis === "x" ? [0, 1, 0] : [1, 0, 0]
      const overlap = (dir: [number, number, number], k: number) => {
        const moved = plate.translate(dir.map((v) => v * k) as [number, number, number])
        const both = body.intersect(moved)
        const v = both.volume()
        moved.delete()
        both.delete()
        return v
      }
      expect(overlap(across, 0)).toBeLessThan(1e-6)
      // 0.15 per face (0.3 across), so 0.2 collides.
      for (const sgn of [-1, 1]) expect(overlap(across, sgn * 0.2)).toBeGreaterThan(0.01)
      const travel = clearance / 2
      for (const sgn of [-1, 1]) {
        for (const distance of [travel / 2, travel]) expect(overlap(along, sgn * distance)).toBeLessThan(1e-6)
        expect(overlap(along, sgn * (travel + 0.05))).toBeGreaterThan(0.01)
      }
    } finally {
      for (const x of ps) x.solid.delete()
    }
  })

  it.each([["preview", PREVIEW_RESOLUTION], ["export", EXPORT_RESOLUTION]] as const)(
    "the plate carrying the T rails travels 0.4 mm in either direction (%s)", (_, res) => scoped((s) => {
      const p = withWallMode({ ...removableTee, railFilletMode: "off", plateLengthClearance: 0.8 }, walls(removableTee.layout, ctxOf(removableTee))[0].id, true)
      expect(binParamErrors(p)).toEqual([])
      const parts = buildBinParts(wasm, p, res)
      for (const part of parts) s.own(part.solid)
      const carrying = binRemovable(p).plates.find((pl) => pl.railSide !== 0)!
      const body = parts.find((part) => (part.role ?? "body") === "body")!.solid
      const plate = parts.find((part) => part.key === `plate:${carrying.index}`)!.solid
      for (const direction of [-1, 1]) {
        const overlap = (travel: number) => {
          const offset: [number, number, number] = carrying.axis === "x" ? [0, travel * direction, 0] : [travel * direction, 0, 0]
          return s.own(body.intersect(s.own(plate.translate(offset)))).volume()
        }
        expect(overlap(0.4)).toBeLessThan(1e-6)
        expect(overlap(0.45)).toBeGreaterThan(0.01)
      }
    })
  )

  it.each(
    ([["preview", PREVIEW_RESOLUTION], ["export", EXPORT_RESOLUTION]] as const).flatMap(([quality, res]) =>
      [false, true].map((nubs) => [quality, nubs, res] as const)
    )
  )(
    "the carried rail fillet clears the fixed guide throughout its play (%s, nubs %s)", (_, plateNubs, res) => scoped((s) => {
      const options: BinParams = { ...DEFAULT_BIN, cellsX: 2, cellsY: 1, heightUnits: 4, floorFillet: 2, plateLengthClearance: 0.8, plateNubs }
      const ctx = cavityContext(options)
      const layout = withIds(splitLeaf(splitLeaf(LEAF, [], "x", 0, ctx), [1], "y", plateNubs ? -12.95 : -13, ctx))
      const p = walls(layout, ctx).reduce((params, wall) => withWallMode(params, wall.id, true), { ...options, layout })
      expect(binParamErrors(p)).toEqual([])
      const [body, carrier] = buildBinParts(wasm, p, res).map(({ solid }) => s.own(solid))
      // The 0.3 mm width clearance lets the carrier move 0.15 mm per side without the detents.
      for (const dx of plateNubs ? [0] : [0, -0.15, 0.15]) {
        for (const dy of [0, -0.4, 0.4]) {
          const moved = s.own(carrier.translate([dx, dy, 0]))
          expect(s.own(body.intersect(moved)).volume(), `travel (${dx}, ${dy}) mm`).toBeLessThan(1e-6)
        }
      }
    })
  )
})

describe("the rounded-floor mould preserves the lofted profile", () => {
  const corners = [
    { radius: 2.8, segments: 9 },
    { radius: 0, segments: 0 },
    { radius: 1.2, segments: 5 },
    { radius: 0, segments: 0 },
  ]
  it.each([["preview", PREVIEW_RESOLUTION], ["export", EXPORT_RESOLUTION]] as const)("one hull agrees with the lofted bands (%s)", (_, res) => scoped((s) => {
    const floor = 7
    const radius = 2
    const bottom = 6
    const overlap = 0.475
    const compartment: TrayCompartment = { rect: { x0: -12, x1: 12, y0: -10, y1: 10 }, corners }
    const mould = s.own(floorFillets(wasm, [compartment], floor, radius, bottom, overlap, res)!.fillets)
    const air = s.own(trayCavity(wasm, [compartment], floor, radius, floor + radius + 1, bottom, overlap, res)!.air)
    const blank = s.own(s.own(wasm.Manifold.cube([24 + 2 * overlap, 20 + 2 * overlap, floor + radius - bottom], true)).translate([0, 0, (floor + radius + bottom) / 2]))
    const loftedMould = s.own(blank.subtract(air))
    expect(mould.genus()).toBe(loftedMould.genus())
    // The lofted-band union leaves a numerical sliver of 5.51e-5 mm³ at export resolution.
    expect(Math.abs(xorVolume(mould, loftedMould))).toBeLessThan(6e-5)
    for (const z of [7.02, 7.52, 8.02, 8.52, 8.92]) {
      const difference = s.own(mould.slice(z)).area() - s.own(loftedMould.slice(z)).area()
      expect(Math.abs(difference), `z = ${z}`).toBeLessThan(1e-6)
    }
  }))
})

/** Consumes `whole`. Returns solids in plan.pieces order. */
function cutPieces(whole: Manifold, plan: SplitPlan, lineX: (k: number) => number, lineY: (k: number) => number): Manifold[] {
  const s = new Scope()
  try {
    // Fewer cuts first: the other axis's cuts then run on the smaller strips.
    const xFirst = plan.cutsX.length <= plan.cutsY.length
    const first = xFirst ? plan.cutsX : plan.cutsY
    const second = xFirst ? plan.cutsY : plan.cutsX
    const n1: [number, number, number] = xFirst ? [1, 0, 0] : [0, 1, 0]
    const n2: [number, number, number] = xFirst ? [0, 1, 0] : [1, 0, 0]
    const line1 = xFirst ? lineX : lineY
    const line2 = xFirst ? lineY : lineX
    let rest = s.own(whole)
    const strips: Manifold[] = []
    for (const k of first) {
      // First result is on the normal's side.
      const [hi, lo] = rest.splitByPlane(n1, line1(k))
      strips.push(s.own(lo))
      rest = s.own(hi)
    }
    strips.push(rest)
    const grid = strips.map((strip) => {
      const cells: Manifold[] = []
      let r = strip
      for (const k of second) {
        const [hi, lo] = r.splitByPlane(n2, line2(k))
        cells.push(s.own(lo))
        r = s.own(hi)
      }
      cells.push(r)
      return cells
    })
    return plan.pieces.map((piece) => s.keep(xFirst ? grid[piece.col][piece.row] : grid[piece.row][piece.col]))
  } finally {
    s.dispose()
  }
}

function referencePieces(p: BaseplateBuild, res: Resolution): Manifold[] {
  const plan = baseplateSplit(p)
  const jp = planJoints(p, plan)
  return scoped((s) => {
    const cutters = [...jp.joints.map((j) => s.own(jointCutter(wasm, jp.ctx, j, res))), ...seamCutters(wasm, jp.ctx).map((m) => s.own(m))]
    const whole = buildPlateSolid(wasm, p, res, baseplateMountHoles(p, plan), cutters)
    return cutPieces(whole, plan, (k) => jp.ctx.gridX0 + k * PITCH, (k) => jp.ctx.gridY0 + k * PITCH)
  })
}

const plate = (patch: Partial<BaseplateBuild>): BaseplateBuild => ({ ...DEFAULT_BASEPLATE_BUILD, ...patch })
const PLATES: [string, BaseplateBuild, Resolution][] = [
  ["Weighted, magnets, butterflies, 2 × 2", plate({ cellsX: 4, cellsY: 4, style: "weighted", magnetHoles: true, splitMode: "manual", cutsX: [2], cutsY: [2] }), PREVIEW_RESOLUTION],
  ["Weighted, magnets, butterflies, 2 × 1, export resolution", plate({ cellsX: 4, cellsY: 2, style: "weighted", magnetHoles: true, splitMode: "manual", cutsX: [2] }), EXPORT_RESOLUTION],
  ["Frame, clips, padded off-centre, 3 × 1", plate({ cellsX: 5, cellsY: 2, fitWidth: 230, fitDepth: 95, alignX: "start", alignY: "end", joinMethod: "clip", splitMode: "manual", cutsX: [2, 3] }), PREVIEW_RESOLUTION],
  ["Frame, pins", plate({ cellsX: 4, cellsY: 2, joinMethod: "pins", splitMode: "manual", cutsX: [2] }), PREVIEW_RESOLUTION],
  ["Weighted, screws across seams, countersunk mount holes in the padding", plate({ cellsX: 4, cellsY: 2, fitWidth: 190, style: "weighted", joinMethod: "screws", weightPocketDepth: 5.1, splitMode: "manual", cutsX: [2], mountStyle: "countersink", mountCells: "none", mountPadding: true }), PREVIEW_RESOLUTION],
  ["unsplit", plate({ cellsX: 3, cellsY: 2, style: "weighted", magnetHoles: true, splitMode: "off" }), PREVIEW_RESOLUTION],
]

describe("removable rails: one prism per rail equals the boxes of the plan", () => {
  it.each([
    ["crossings", grid({ ...DEFAULT_BIN, cellsX: 3, cellsY: 2 }, 3, 2)],
    ["lite, lowered", { ...grid({ ...DEFAULT_BIN, cellsX: 2, cellsY: 2 }, 2, 2), floorStyle: "lite" as const, dividerLowered: true, dividerHeight: 6 }],
  ])("%s", (_, base) => {
    let p: BinParams = base
    for (const w of walls(p.layout, cavityContext(p))) p = withWallMode(p, w.id, true)
    const plan = binRemovable(p)
    expect(plan.errors).toEqual([])
    const channels = plan.channels.filter((ch) => ch.owner === null)
    expect(channels.length * 2).toBe(plan.rails.length)
    const z0 = 3
    const z1 = 12
    scoped((s) => {
      const fast = s.own(wasm.Manifold.union(railSolids(wasm, channels, p.dividerThickness, p.plateWidthClearance, z0, z1, null, s)))
      const ref = s.own(wasm.Manifold.union(rectBoxes(wasm, plan.rails, z0, z1, s)))
      const c = compareSolids(fast, ref)
      expect(c.volume).toBeGreaterThan(10)
      expect(c.symdiff).toBeLessThan(1e-6)
      expect(c.genus[0]).toBe(c.genus[1])
    })
  })
})

describe("baseplate: pieces built per region equal the plate split with planes", () => {
  it.each(PLATES)("%s", (_, p, res) => {
    const s = new Scope()
    try {
      const fast = buildBaseplateParts(wasm, p, res).map((x) => s.own(x.solid))
      const ref = referencePieces(p, res).map((m) => s.own(m))
      const pieces = baseplateSplit(p).pieces.length
      expect(ref.length).toBe(pieces)
      for (let i = 0; i < pieces; i++) {
        expect(fast[i].status()).toBe("NoError")
        const c = compareSolids(fast[i], ref[i])
        expect(c.volume).toBeGreaterThan(1000)
        expect(c.symdiff).toBeLessThan(1e-6)
        expect(c.genus[0]).toBe(c.genus[1])
      }
    } finally {
      s.dispose()
    }
  })

  it("the comparison can fail: pieces in the wrong order differ", () => {
    const p = PLATES[0][1]
    const s = new Scope()
    try {
      const fast = buildBaseplateParts(wasm, p, PREVIEW_RESOLUTION).map((x) => s.own(x.solid))
      const ref = referencePieces(p, PREVIEW_RESOLUTION).map((m) => s.own(m))
      expect(compareSolids(fast[0], ref[1]).symdiff).toBeGreaterThan(1000)
    } finally {
      s.dispose()
    }
  })
})

describe("unsplit plate preview tiles", () => {
  it.each([
    ["Weighted with magnets, padded, mount holes", plate({ cellsX: 5, cellsY: 3, fitWidth: 230, style: "weighted", magnetHoles: true, splitMode: "off", mountStyle: "counterbore", mountCells: "corners" }), "x" as const],
    ["Frame along Y", plate({ cellsX: 2, cellsY: 5, splitMode: "off" }), "y" as const],
  ])("%s: the bands together are the plate", (_, p, axis) => {
    const s = new Scope()
    try {
      const whole = s.own(buildBaseplateParts(wasm, p, PREVIEW_RESOLUTION)[0].solid)
      const n = axis === "x" ? p.cellsX : p.cellsY
      const bands = [
        [0, 2],
        [2, n],
      ].map(([from, to]) => buildBaseplateParts(wasm, p, PREVIEW_RESOLUTION, { preview: true, select: { band: { axis, from, to } } }))
      expect(bands.map((b) => b.length)).toEqual([1, 1])
      const tiles = bands.map((b) => s.own(b[0].solid))
      expect(s.own(tiles[0].intersect(tiles[1])).volume()).toBeLessThan(1e-6)
      const c = compareSolids(s.own(wasm.Manifold.union(tiles)), whole)
      expect(c.symdiff).toBeLessThan(1e-6)
      expect(c.genus[0]).toBe(c.genus[1])
    } finally {
      s.dispose()
    }
  })
})

describe("vase parts through the worker path", () => {
  const vase = grid({ ...DEFAULT_BIN, cellsX: 2, cellsY: 2, heightUnits: 4, vaseMode: true }, 2, 1)
  it.each(["preview", "export"] as const)("%s: same body and feet meshes, same placements", (quality) => {
    expect(sameParts(vase, quality)).toBe(5)
  })
  it("removable plates (bin + plates) the same way", () => {
    expect(sameParts(removable2x2, "export")).toBe(3)
  })
})

/** Reference order: cut the open space and the hairline cut, add the divider bars to the finished shell, cut the notch. */
function referenceVaseBody(p: BinParams, res: Resolution): Manifold {
  return scoped((s) => {
    const outer = s.own(binBody(wasm, p, res))
    const cutters = openSpaceSolids(wasm, vaseBodyParams(p), res).map((m) => s.own(m))
    cutters.push(s.own(vaseSlitCutter(wasm, p)))
    let body = s.own(outer.subtract(s.own(wasm.Manifold.union(cutters))))
    const bars = vaseDividerBars(wasm, p, res)
    if (bars) body = s.own(body.add(s.own(bars)))
    const notch = vaseNotchCutter(wasm, p, res)
    if (notch) body = s.own(body.subtract(s.own(notch)))
    const zone = vasePinchZone(wasm, p, res)
    if (zone) body = s.own(body.intersect(s.own(zone)))
    // The builder's clean-up of the bars' step fans (≤ 1e-6 mm).
    if (bars) body = s.own(body.simplify(1e-6))
    return s.keep(body)
  })
}

/** Thickness as 2·volume / area (a sheet's thickness). Frees nothing it was given. */
function differencePieces(a: Manifold, b: Manifold): { symdiff: number; thickest: number } {
  return scoped((s) => {
    const pieces = [s.own(a.subtract(b)), s.own(b.subtract(a))].flatMap((m) => m.decompose().map((c) => s.own(c)))
    const symdiff = pieces.reduce((sum, c) => sum + Math.abs(c.volume()), 0)
    const thickest = Math.max(0, ...pieces.map((c) => (2 * Math.abs(c.volume())) / c.surfaceArea()))
    return { symdiff, thickest }
  })
}

describe("vase body: one cutter, the bars cut from the open space instead of added to the shell (73#248)", () => {
  const vaseBase: BinParams = { ...DEFAULT_BIN, cellsX: 2, cellsY: 2, heightUnits: 4, vaseMode: true }
  const ys = (p: BinParams, n: number): BinParams => ({ ...p, layout: splitEqual(withIds(LEAF), [], "y", n, cavityContext(p)) })
  const sideNotch = (side: "front" | "back" | "left" | "right") => ({ wallCutouts: { ...DEFAULT_BIN.wallCutouts, [side]: notch } })
  const LIPS: [string, Partial<BinParams>][] = [
    ["no lip", { lip: false }],
    ["normal flat", { lipStyle: "normal", lipTop: "flat" }],
    ["normal rounded", { lipStyle: "normal", lipTop: "rounded" }],
    ["reduced flat", { lipStyle: "reduced", lipTop: "flat" }],
    ["reduced rounded", { lipStyle: "reduced", lipTop: "rounded" }],
    ["minimum flat", { lipStyle: "minimum", lipTop: "flat" }],
    ["minimum rounded", { lipStyle: "minimum", lipTop: "rounded" }],
    ["lip notches", { lipNotches: true }],
  ]
  const LAYOUTS: [string, (p: BinParams) => BinParams][] = [
    ["wall across X", (p) => grid(p, 2, 1)],
    ["wall across Y", (p) => ys(p, 2)],
    ["walls crossing", (p) => grid(p, 2, 2)],
    ["3 lowered walls", (p) => grid({ ...p, dividerLowered: true, dividerHeight: 8 }, 3, 1)],
    ["lowered walls crossing", (p) => grid({ ...p, dividerLowered: true, dividerHeight: 10 }, 2, 2)],
  ]
  const NOTCHES: [string, Partial<BinParams>][] = [
    ["no notch", {}],
    ...(["front", "back", "left", "right"] as const).map((side): [string, Partial<BinParams>] => [`${side} notch`, sideNotch(side)]),
  ]
  const at = (lip: number, layout: number, n: number) => LAYOUTS[layout][1]({ ...vaseBase, ...LIPS[lip][1], ...NOTCHES[n][1] })
  const repro = grid({ ...vaseBase, cellsX: 1, heightUnits: 2, lip: false, vaseExtrusionWidth: 0.45, ...sideNotch("back") }, 2, 1)
  const GATE: [string, BinParams, Resolution][] = [
    ["1 × 2 repro, preview", repro, PREVIEW_RESOLUTION],
    ["1 × 2 repro, export", repro, EXPORT_RESOLUTION],
    ["sweep 73#248 itself, export", sweepCase(73, 248), EXPORT_RESOLUTION],
    ["normal flat lip, walls crossing, front notch", at(1, 2, 1), PREVIEW_RESOLUTION],
    ["reduced flat lip, 3 lowered walls, left notch", at(3, 3, 3), PREVIEW_RESOLUTION],
    ["minimum rounded lip, wall across Y, right notch, export", at(6, 1, 4), EXPORT_RESOLUTION],
    ["normal rounded lip, lowered walls crossing, back notch", at(2, 4, 2), PREVIEW_RESOLUTION],
    ["lip notches, wall across X, no notch", at(7, 0, 0), PREVIEW_RESOLUTION],
  ]
  const DEEP: [string, BinParams, Resolution][] = [PREVIEW_RESOLUTION, EXPORT_RESOLUTION].flatMap((res) =>
    LIPS.flatMap((lip, i) =>
      LAYOUTS.flatMap((layout, j) => NOTCHES.map((n, k): [string, BinParams, Resolution] => [`${lip[0]}, ${layout[0]}, ${n[0]}, ${res.arcStepDeg}°`, at(i, j, k), res]))
    )
  )

  /**
   * Same genus, and only sheets thinner than 1e-6 mm differ: the rounded top's pocket is Float32 (loftRings) while
   * the cut and bars are doubles, so the boolean order decides which side of those sub-ulp steps the kernel keeps.
   */
  function sameBody(p: BinParams, res: Resolution) {
    scoped((s) => {
      const parts = buildBinParts(wasm, p, res)
      for (const part of parts.slice(1)) part.solid.delete()
      const built = s.own(parts[0].solid)
      const reference = s.own(referenceVaseBody(p, res))
      expect(built.status()).toBe("NoError")
      expect(reference.status()).toBe("NoError")
      expect(built.genus()).toBe(reference.genus())
      const { symdiff, thickest } = differencePieces(built, reference)
      expect(thickest).toBeLessThan(1e-6)
      expect(symdiff).toBeLessThan(p.lip && p.lipTop === "rounded" ? 1e-3 : 1e-6)
    })
  }
  it.each(GATE)("%s", (_, p, res) => sameBody(p, res))
  it("every lip × layout × notch side, both resolutions", { tags: ["deep"] }, () => {
    for (const [name, p, res] of DEEP) {
      try {
        sameBody(p, res)
      } catch (e) {
        throw new Error(`${name}: ${(e as Error).message}`, { cause: e })
      }
    }
  })
})

describe("lip notches: pockets only for the cells on the outer walls", () => {
  it("3 × 3: the open space without the middle cell's pocket equals the one with all nine", () => {
    for (const lipTop of ["flat", "rounded"] as const) {
      const p: BinParams = { ...DEFAULT_BIN, cellsX: 3, cellsY: 3, lipNotches: true, lipTop }
      const res = PREVIEW_RESOLUTION
      scoped((s) => {
        const fast = openSpaceSolids(wasm, p, res).map((m) => s.own(m))
        expect(fast).toHaveLength(1 + 8)
        const loft = lipTop === "rounded" ? loftRings : loftSections
        const cell = s.own(loft(wasm, lipCellStack(p, res)!, res))
        const all = [
          ...openSpaceStacks(p, res).map((st) => s.own(loft(wasm, st, res))),
          ...[-42, 0, 42].flatMap((x) => [-42, 0, 42].map((y) => s.own(cell.translate([x, y, 0])))),
        ]
        const c = compareSolids(s.own(wasm.Manifold.union(fast)), s.own(wasm.Manifold.union(all)))
        expect(c.symdiff).toBeLessThan(1e-6)
        expect(c.genus[0]).toBe(c.genus[1])
      })
    }
  })
})

describe("loftRings: one mesh instead of a hull per section pair", () => {
  it("same solid as loftSections for the rounded lip pocket, the notch pocket and the body arc", () => {
    for (const res of [PREVIEW_RESOLUTION, EXPORT_RESOLUTION]) {
      const p: BinParams = { ...DEFAULT_BIN, cellsX: 2, cellsY: 1, lipTop: "rounded", lipNotches: false }
      const stacks = [
        ...openSpaceStacks(p, res),
        ...openSpaceStacks({ ...p, lipStyle: "minimum" }, res),
        lipCellStack({ ...p, lipNotches: true }, res)!,
      ]
      const body = binBody(wasm, p, res)
      const prism = roundedPrism(wasm, binOuterSize(2), binOuterSize(1), BIN_OUTER_RADIUS, FOOT_HEIGHT, binEnvelope(p).z, res)
      try {
        expect(body.volume()).toBeLessThan(prism.volume())
        expect(body.boundingBox().max[2]).toBeCloseTo(21 + 4.4 - 0.6 * Math.SQRT2, 6)
      } finally {
        body.delete()
        prism.delete()
      }
      for (const stack of stacks) {
        const a = loftRings(wasm, stack, res)
        const b = loftSections(wasm, stack, res)
        try {
          expect(a.status()).toBe("NoError")
          const c = compareSolids(a, b)
          // A Mesh stores Float32 positions (~2.4e-6 mm at 40 mm): ~0.003 mm³ over the ~250 × 5 mm side; hull keeps Float64.
          expect(c.symdiff).toBeLessThan(0.01)
          expect(c.symdiff / c.volume).toBeLessThan(1e-6)
          expect(c.genus).toEqual([0, 0])
        } finally {
          a.delete()
          b.delete()
        }
      }
    }
  })
})

describe("lid: per-cell cutter templates (pockets capped above the top, magnets folded in)", () => {
  function referenceLid(p: LidParams, res: Resolution): Manifold {
    return scoped((s) => {
      const { Manifold } = wasm
      const oneFoot = s.own(foot(wasm, res, p.footDivision))
      const feet = footCentres(p).map(([x, y]) => s.own(oneFoot.translate([x, y, 0])))
      const env = lidEnvelope(p)
      const outer = s.own(Manifold.union([...feet, s.own(roundedPrism(wasm, env.x, env.y, BIN_OUTER_RADIUS, FOOT_HEIGHT, env.z, res))]))
      const cutters = lidCells(p).map((c) => s.own(s.own(loftSections(wasm, lidPocketSections(p, c.sx, c.sy), res)).translate([c.x, c.y, 0])))
      const hole = s.own(s.own(Manifold.cylinder(p.magnetDepth + 1, 3.25, 3.25, 4 * Math.ceil(360 / res.arcStepDeg / 4))).translate([0, 0, p.floorTop - p.magnetDepth]))
      for (const [x, y] of lidMagnetCentres(p)) cutters.push(s.own(hole.translate([x, y, 0])))
      return s.keep(s.own(outer.subtract(s.own(Manifold.union(cutters)))))
    })
  }
  const cases: Partial<LidParams>[] = [
    {},
    { cellsX: 3, cellsY: 2, magnets: false },
    { cellsX: 1.5, cellsY: 2, footDivision: 2, floorTop: 7.2 },
    // 0.9 of skin under 2.4 magnets (3.3).
    { topTruncation: 0.1, floorTop: 3.3 },
  ]
  function sameLid(patch: Partial<LidParams>, res: Resolution) {
    const p = { ...DEFAULT_LID, ...patch }
    const a = buildLid(wasm, p, res)
    const b = referenceLid(p, res)
    try {
      const c = compareSolids(a, b)
      expect(c.symdiff).toBeLessThan(1e-6)
      expect(c.genus[0]).toBe(c.genus[1])
    } finally {
      a.delete()
      b.delete()
    }
  }
  for (const patch of cases) it(`${JSON.stringify(patch)} (preview)`, () => sameLid(patch, PREVIEW_RESOLUTION))
  it(`${JSON.stringify(cases[0])} (export)`, () => sameLid(cases[0], EXPORT_RESOLUTION))
  for (const patch of cases.slice(1)) it(`deep: ${JSON.stringify(patch)} (export)`, { tags: ["deep"] }, () => sameLid(patch, EXPORT_RESOLUTION))
})
