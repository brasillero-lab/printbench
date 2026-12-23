import type { Manifold, ManifoldToplevel } from "manifold-3d"
import { afterEach, beforeAll, describe, expect, it } from "vitest"
import { messageText } from "@/i18n/testing"

import { loadKernel } from "@/shared/geometry/kernel"
import { exportMesh, isClosedManifold, zeroAreaCount } from "@/shared/geometry/mesh"
import { roundedPrism, type Resolution } from "@/shared/geometry/shapes"
import { EXPORT_RESOLUTION, PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { DEFAULT_BIN, binNotes, binParamErrors, binScoops, buildBin, cavityContext, pruneCompartmentOverrides, type BinParams } from "./bin"
import { DEFAULT_SCOOP_HEIGHT_FRACTION } from "./conventions"
import { LEAF, compartments, removeWall, splitLeaf, walls, withIds } from "./layout"
import { trayScoopNear, trayScoopRadius } from "./pockets"
import { scoopNotes, scoopPlacements, scoopSolids } from "./scoops"

// 2×1×3 bin (spec): cavity 81.6 × 39.6, front face y = −19.8, floor 7, wall-top cap 21 − 0.35 = 20.65 →
// compartment height 13.65. Automatic radius: half the height = 6.825.
const FRONT = -19.8
const FLOOR = 7
const R_AUTO = 13.65 / 2

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})
const owned: Manifold[] = []
afterEach(() => {
  for (const m of owned.splice(0)) m.delete()
})
const make = (patch: Partial<BinParams>) => {
  const m = buildBin(wasm, { ...DEFAULT_BIN, ...patch }, EXPORT_RESOLUTION)
  owned.push(m)
  return m
}

function backY(m: Manifold, z: number, x: number, lo: number, hi: number): number {
  const { CrossSection } = wasm
  const slice = m.slice(z)
  const square = CrossSection.square([1, hi - lo])
  const probe = square.translate([x - 0.5, lo])
  const both = slice.intersect(probe)
  const y = both.isEmpty() ? -Infinity : both.bounds().max[1]
  for (const c of [slice, square, probe, both]) c.delete()
  return y
}

const roundedV = (r: number, z: number) => r - Math.sqrt(Math.max(0, r * r - (z - FLOOR - r) ** 2))

describe("scoop conventions", () => {
  it("auto radius is half the compartment height; off by default", () => {
    expect(DEFAULT_SCOOP_HEIGHT_FRACTION).toBe(0.5)
    expect(DEFAULT_BIN.scoopStyle).toBe("none")
    expect(binScoops({ ...DEFAULT_BIN, scoopStyle: "rounded" }).scoops[0].radius).toBeCloseTo(R_AUTO, 6)
  })
})

describe("scoop geometry", () => {
  it("rounded: quarter-circle fillet of radius 6.825 against the front wall", () => {
    const m = make({ scoopStyle: "rounded" })
    expect(m.status()).toBe("NoError")
    expect(m.genus()).toBe(0)
    for (const f of [0.02, 0.2, 0.5, 0.8, 0.98]) {
      const z = FLOOR + f * R_AUTO
      expect(backY(m, z, 0, FRONT - 0.5, 0) - FRONT).toBeCloseTo(roundedV(R_AUTO, z), 1)
    }
    expect(backY(m, FLOOR + R_AUTO + 0.05, 0, FRONT + 0.01, 0)).toBe(-Infinity)
  })

  it("chamfered: 45° with legs equal to the radius; fixed radius in mm", () => {
    const m = make({ scoopStyle: "chamfered", scoopRadius: 5 })
    for (const dz of [0.5, 2, 4.5]) {
      expect(backY(m, FLOOR + dz, 0, FRONT - 0.5, 0) - FRONT).toBeCloseTo(5 - dz, 3)
    }
  })

  it("does not change the exterior", () => {
    const plain = make({})
    const scooped = make({ scoopStyle: "rounded" })
    const a = plain.boundingBox()
    const b = scooped.boundingBox()
    for (let i = 0; i < 3; i++) {
      expect(b.min[i]).toBeCloseTo(a.min[i], 9)
      expect(b.max[i]).toBeCloseTo(a.max[i], 9)
    }
    for (const z of [0.01, 3, 7.5, 12, 22]) {
      const s1 = plain.slice(z)
      const s2 = scooped.slice(z)
      const h1 = s1.hull()
      const h2 = s2.hull()
      expect(h2.area()).toBeCloseTo(h1.area(), 6)
      for (const c of [s1, s2, h1, h2]) c.delete()
    }
  })

  it("per compartment against its own front (−Y) boundary (outer wall or divider), with overrides", () => {
    const ctx = cavityContext(DEFAULT_BIN)
    let layout = withIds(splitLeaf(LEAF, [], "x", 0, ctx))
    layout = splitLeaf(layout, [1], "y", 0, ctx) // right column: front / back
    const [left, rightFront, rightBack] = compartments(layout, ctx)
    const params = { ...DEFAULT_BIN, layout, scoopOverrides: { [left.id]: "rounded" as const, [rightBack.id]: "chamfered" as const } }
    const placed = binScoops(params).scoops
    const leftScoop = placed.find((s) => s.compartmentId === left.id)
    const rightBackScoop = placed.find((s) => s.compartmentId === rightBack.id)
    expect(leftScoop?.style).toBe("rounded")
    expect(rightBackScoop?.style).toBe("chamfered")
    expect(placed.find((s) => s.compartmentId === rightFront.id)).toBeUndefined()

    const m = make(params)
    expect(m.status()).toBe("NoError")
    expect(backY(m, FLOOR + 1, -20, FRONT - 0.5, 0) - FRONT).toBeCloseTo(roundedV(R_AUTO, FLOOR + 1), 1)
    expect(backY(m, FLOOR + 1, 20, FRONT + 0.01, -1)).toBe(-Infinity)
    // Divider back face y = 0.6.
    const r = rightBackScoop!.radius
    expect(backY(m, FLOOR + 1, 20, 0.61, 19) - 0.6).toBeCloseTo(r - 1, 3)
  })

  it("stays short of the label tab and below the cap; notes the reduction", () => {
    const ctx = cavityContext(DEFAULT_BIN)
    // Back compartment 20 mm deep with a full tab (15.85): room 4.15 < 6.825.
    const layout = withIds(splitLeaf(LEAF, [], "y", 19.8 - 20 - 0.6, ctx))
    const [, backComp] = compartments(layout, ctx)
    const p = { ...DEFAULT_BIN, layout, tabStyle: "full" as const, scoopStyle: "rounded" as const }
    const back = binScoops(p).scoops.find((s) => s.compartmentId === backComp.id)!
    expect(back).toBeDefined()
    expect(back.radius).toBeCloseTo(20 - 15.85, 6)
    expect(back.reduced).toBe(true)
    expect(binNotes(p).map((m) => messageText(m)).join(" ")).toMatch(/reduzida/)
    const m = make(p)
    expect(m.status()).toBe("NoError")
    expect(m.genus()).toBe(0)
    expect(backY(m, FLOOR + 0.05, 0, back.wallPos + back.radius + 0.05, 19.8 - 15.85 - 0.05)).toBe(-Infinity)
    const singleId = compartments(withIds(LEAF), ctx)[0].id
    const tall = binScoops({ ...DEFAULT_BIN, layout: withIds(LEAF), scoopStyle: "chamfered", scoopRadius: 30 }).scoops.find(
      (s) => s.compartmentId === singleId
    )!
    expect(tall.radius).toBeCloseTo(13.65, 6)
  })

  it("omits a scoop with no room", () => {
    const ctx = cavityContext(DEFAULT_BIN)
    const placed = scoopPlacements(
      { style: "rounded", overrides: {}, side: "front", sideOverrides: {}, radius: 0, heightFraction: 0.5 },
      { layout: withIds(LEAF), ctx, wall: 0.95, floorTop: 7, zTopOuter: 20.65, zTopDivider: 20.65, tabDepth: () => 39.6 }
    )
    expect(placed.scoops).toEqual([])
    expect(placed.omitted).toEqual([1])
  })

  it("overrides are pruned with the layout", () => {
    const ctx = cavityContext(DEFAULT_BIN)
    const split = splitLeaf(LEAF, [], "x", 0, ctx)
    const right = compartments(split, ctx)[1].id
    const p = { ...DEFAULT_BIN, layout: split, scoopOverrides: { [right]: "rounded" as const } }
    expect(pruneCompartmentOverrides(p)).toBe(p)
    expect(pruneCompartmentOverrides({ ...p, layout: removeWall(split, [], 0, ctx) }).scoopOverrides).toEqual({})
  })

  it("validation and export topology", () => {
    expect(binParamErrors({ ...DEFAULT_BIN, scoopStyle: "curly" as never })).not.toHaveLength(0)
    expect(binParamErrors({ ...DEFAULT_BIN, scoopStyle: "rounded", scoopRadius: -1 })).not.toHaveLength(0)
    const ctx = cavityContext(DEFAULT_BIN)
    const layout = splitLeaf(splitLeaf(LEAF, [], "x", 0, ctx), [1], "y", 0, ctx)
    const m = make({ layout, scoopStyle: "rounded", tabStyle: "full", holes: "magnet" })
    const { mesh, warning } = exportMesh(m, wasm, "operations")
    expect(isClosedManifold(mesh)).toBe(true)
    expect(warning).toBeUndefined()
  })

  it("supports all 4 sides (front, back, left, right) on outer walls with valid closed manifold and ramp slices", () => {
    expect(DEFAULT_BIN.scoopSide).toBe("front")
    expect(DEFAULT_BIN.scoopSideOverrides).toEqual({})

    const probeX = (m: Manifold, z: number, y: number, xMin: number, xMax: number, wantMax: boolean) => {
      const slice = m.slice(z)
      const strip = wasm.CrossSection.square([xMax - xMin, 0.02]).translate([xMin, y - 0.01])
      const hit = slice.intersect(strip)
      const bb = hit.bounds()
      const val = hit.area() > 1e-9 ? (wantMax ? bb.max[0] : bb.min[0]) : wantMax ? -Infinity : Infinity
      for (const c of [slice, strip, hit]) c.delete()
      return val
    }
    const probeY = (m: Manifold, z: number, x: number, yMin: number, yMax: number, wantMax: boolean) => {
      const slice = m.slice(z)
      const strip = wasm.CrossSection.square([0.02, yMax - yMin]).translate([x - 0.01, yMin])
      const hit = slice.intersect(strip)
      const bb = hit.bounds()
      const val = hit.area() > 1e-9 ? (wantMax ? bb.max[1] : bb.min[1]) : wantMax ? -Infinity : Infinity
      for (const c of [slice, strip, hit]) c.delete()
      return val
    }

    const r = 6
    const BACK = 19.8
    const LEFT = -40.8
    const RIGHT = 40.8
    const plain = make({})
    const plainBox = plain.boundingBox()

    for (const side of ["front", "back", "left", "right"] as const) {
      for (const style of ["rounded", "chamfered"] as const) {
        const m = make({ scoopStyle: style, scoopSide: side, scoopRadius: r })
        expect(m.status()).toBe("NoError")
        expect(m.genus()).toBe(0)
        expect(m.volume()).toBeGreaterThan(plain.volume())
        const bb = m.boundingBox()
        for (let i = 0; i < 3; i++) {
          expect(bb.min[i]).toBeCloseTo(plainBox.min[i], 6)
          expect(bb.max[i]).toBeCloseTo(plainBox.max[i], 6)
        }
        const { mesh, warning } = exportMesh(m, wasm, "operations")
        expect(isClosedManifold(mesh)).toBe(true)
        expect(warning).toBeUndefined()

        const dz = 2
        const z = FLOOR + dz
        const expectedV = style === "chamfered" ? r - dz : roundedV(r, z)
        if (side === "front") {
          expect(probeY(m, z, 0, FRONT - 0.5, 0, true) - FRONT).toBeCloseTo(expectedV, 1)
          expect(probeY(m, z, 0, 0, BACK - 0.05, false)).toBe(Infinity)
        } else if (side === "back") {
          expect(BACK - probeY(m, z, 0, 0, BACK + 0.5, false)).toBeCloseTo(expectedV, 1)
          expect(probeY(m, z, 0, FRONT + 0.05, 0, true)).toBe(-Infinity)
        } else if (side === "left") {
          expect(probeX(m, z, 0, LEFT - 0.5, 0, true) - LEFT).toBeCloseTo(expectedV, 1)
          expect(probeX(m, z, 0, 0, RIGHT - 0.05, false)).toBe(Infinity)
        } else {
          expect(RIGHT - probeX(m, z, 0, 0, RIGHT + 0.5, false)).toBeCloseTo(expectedV, 1)
          expect(probeX(m, z, 0, LEFT + 0.05, 0, true)).toBe(-Infinity)
        }
      }
    }
  })

  it("supports per-compartment mixed sides, internal X/Y dividers with lowered height cap, pruning, and validation", () => {
    const ctx = cavityContext(DEFAULT_BIN)
    let layout = withIds(splitLeaf(LEAF, [], "x", 0, ctx))
    layout = splitLeaf(layout, [1], "y", 0, ctx)
    const [left, rightFront, rightBack] = compartments(layout, ctx)

    const p: BinParams = {
      ...DEFAULT_BIN,
      layout,
      dividerLowered: true,
      dividerHeight: 5,
      scoopStyle: "chamfered",
      scoopRadius: 8,
      scoopSide: "front",
      scoopSideOverrides: {
        [left.id]: "right", // internal X divider at x = -0.6 (capped by dividerHeight = 5)
        [rightFront.id]: "back", // internal Y divider at y = -0.6 (capped by dividerHeight = 5)
        [rightBack.id]: "right", // outer right wall at x = 40.8 (full zTopOuter)
      },
    }
    expect(binParamErrors(p)).toEqual([])
    const placed = binScoops(p).scoops
    const sLeft = placed.find((x) => x.compartmentId === left.id)!
    const sRF = placed.find((x) => x.compartmentId === rightFront.id)!
    const sRB = placed.find((x) => x.compartmentId === rightBack.id)!
    expect(sLeft.side).toBe("right")
    expect(sLeft.radius).toBeCloseTo(5, 6)
    expect(sLeft.reduced).toBe(true)
    expect(sRF.side).toBe("back")
    expect(sRF.radius).toBeCloseTo(5, 6)
    expect(sRB.side).toBe("right")
    expect(sRB.radius).toBeCloseTo(8, 6)
    expect(sRB.reduced).toBe(false)

    const m = make(p)
    expect(m.status()).toBe("NoError")
    expect(m.genus()).toBe(0)
    const { mesh, warning } = exportMesh(m, wasm, "operations")
    expect(isClosedManifold(mesh)).toBe(true)
    expect(warning).toBeUndefined()

    expect(pruneCompartmentOverrides(p)).toBe(p)
    const merged = pruneCompartmentOverrides({ ...p, layout: removeWall(layout, [1], 0, ctx) })
    expect(merged.scoopSideOverrides).toEqual({ [left.id]: "right", [rightFront.id]: "back" })

    expect(binParamErrors({ ...DEFAULT_BIN, scoopSide: "up" as never })).not.toHaveLength(0)
    expect(binParamErrors({ ...DEFAULT_BIN, scoopSideOverrides: { c1: "down" as never } })).not.toHaveLength(0)
  })
})

describe("a scoop over the tray: one cavity profile (bin sweep 42#112)", () => {
  // ½ × 1 × 3 on half-pitch feet: outer 20.5 × 41.5 (spec), walls 0.95, cavity 18.6 × 39.6 (front y = −19.8), inner
  // corners R2.8, floor 7. A front scoop R5 and a tray R5 are the same quarter circle; built apart and unioned they
  // leave a Float32 needle that opens the export.
  const mini: BinParams = { ...DEFAULT_BIN, cellsX: 0.5, footDivision: 2, scoopStyle: "rounded", scoopRadius: 5, floorFillet: 5 }
  const QUALITIES: [string, Resolution][] = [
    ["preview", PREVIEW_RESOLUTION],
    ["export", EXPORT_RESOLUTION],
  ]
  const build = (p: BinParams, res: Resolution) => {
    const m = buildBin(wasm, p, res)
    owned.push(m)
    return m
  }
  /** The largest piece: the square's corners poke out past the R3.75 outside. */
  function air(m: Manifold, z: number) {
    const { CrossSection } = wasm
    const slice = m.slice(z)
    const cavity = CrossSection.square([18.6, 39.6], true)
    const hole = cavity.subtract(slice)
    const pieces = hole.decompose()
    const main = pieces.reduce((a, b) => (b.area() > a.area() ? b : a))
    const { min, max } = main.bounds()
    const out = { area: main.area(), w: max[0] - min[0], y0: min[1], y1: max[1] }
    for (const c of [slice, cavity, hole, ...pieces]) c.delete()
    return out
  }
  /**
   * Air of the cavity inset t from all four walls, the R2.8 corners offset with it, as built: each corner arc an
   * inscribed polygon of `n` segments (square less polygon: c² (1 − n/2 · sin(90°/n)) per corner).
   */
  const intended = (t: number, n: number) => (18.6 - 2 * t) * (39.6 - 2 * t) - 4 * Math.max(0, 2.8 - t) ** 2 * (1 - (n / 2) * Math.sin(Math.PI / 2 / n))
  const expectClosedExport = (m: Manifold) => {
    expect(m.status()).toBe("NoError")
    expect(m.genus()).toBe(0)
    const { mesh, warning } = exportMesh(m, wasm, "operations")
    expect(warning).toBeUndefined()
    expect(isClosedManifold(mesh)).toBe(true)
    expect(zeroAreaCount(mesh)).toBe(0)
  }

  it.each(QUALITIES)("R5 scoop on an R5 tray: closed export at %s quality", (_, res) => {
    expect(binParamErrors(mini)).toEqual([])
    expectClosedExport(build(mini, res))
  })

  it.each(QUALITIES)("R5 scoop on an R5 tray at %s quality: the air at the floor, the 2.8 transition and the ramp top", (q, res) => {
    const m = build(mini, res)
    // The scoop's built front at h above the floor: its arc sampled every 10° (preview) or 3° (export), linear between.
    // The cavity's corner arcs use the same step.
    const steps = q === "preview" ? 9 : 30
    const scoopInset = (h: number) => {
      const k = Math.floor((Math.acos((5 - h) / 5) * 2 * steps) / Math.PI)
      const at = (j: number) => [5 - 5 * Math.sin((Math.PI / 2) * (j / steps)), 5 - 5 * Math.cos((Math.PI / 2) * (j / steps))]
      const [[v0, h0], [v1, h1]] = [at(k), at(k + 1)]
      return v0 + ((v1 - v0) * (h - h0)) / (h1 - h0)
    }
    // Just above the 7 mm floor (the floor face itself is the plane z = 7): inset 5 from every wall, 8.6 × 29.6.
    const floor = air(m, 7.0001)
    expect(Math.abs(floor.w - 8.6)).toBeLessThan(0.01)
    expect(Math.abs(floor.y1 - floor.y0 - 29.6)).toBeLessThan(0.01)
    // z = 12 − √(2.8 · 7.2) = 7.510: the tray's inset reaches the corner radius, sharp corners, 13.0 wide, back at
    // 19.8 − 2.8 = 17. The front is the scoop's chord there, further in than the arc's 2.8 (preview 2.843, export 2.803):
    // the scoop is the more inward profile, so it stands.
    const mid = air(m, 7.51)
    const front = scoopInset(0.51)
    expect(front).toBeGreaterThan(2.8)
    expect(Math.abs(mid.w - 13)).toBeLessThan(0.002)
    expect(Math.abs(mid.y1 - 17)).toBeLessThan(0.002)
    expect(Math.abs(mid.y0 - (-19.8 + front))).toBeLessThan(0.002)
    expect(Math.abs(mid.area - 13 * (36.8 - front))).toBeLessThan(0.03)
    // The ramp top, z = 12: the whole cavity, 18.6 × 39.6 less the four R2.8 corners (729.83 with true arcs).
    const top = air(m, 12)
    expect(top.w).toBeCloseTo(18.6, 4)
    expect(Math.abs(top.area - intended(0, steps))).toBeLessThan(0.01)
    expect(Math.abs(intended(0, 1e6) - 729.83)).toBeLessThan(0.01)
    // Along the ramp, clear of the transition band: the quarter circle on all four walls. At 5 mm the tray is sampled
    // at the scoop's angles (10° and 3° steps), so all four walls stand on the same chords.
    for (const h of [1, 2.5, 4]) expect(Math.abs(air(m, 7 + h).area - intended(scoopInset(h), steps))).toBeLessThan(0.02)
  })

  it("the scoop only adds: R5 on R5 adds the chord slivers, R3 inside the R5 tray adds nothing", () => {
    const tray = build({ ...mini, scoopStyle: "none" }, EXPORT_RESOLUTION)
    const same = build(mini, EXPORT_RESOLUTION)
    const inside = build({ ...mini, scoopRadius: 3 }, EXPORT_RESOLUTION)
    const volume = (a: Manifold, b: Manifold) => {
      const d = a.subtract(b)
      owned.push(d)
      return d.volume()
    }
    expect(volume(tray, same)).toBeLessThan(1e-6)
    expect(volume(same, tray)).toBeLessThan(0.01)
    expect(volume(tray, inside)).toBeLessThan(1e-6)
    expect(volume(inside, tray)).toBeLessThan(1e-6)
  })

  it("an R8 scoop over an R3 tray follows the scoop to its top, at 15", () => {
    const high: BinParams = { ...mini, scoopRadius: 8, floorFillet: 3 }
    expect(binParamErrors(high)).toEqual([])
    for (const [q, res] of QUALITIES) {
      const m = build(high, res)
      expectClosedExport(m)
      if (q !== "export") continue
      for (const z of [7.2, 8, 9.5, 11, 13, 14.8]) {
        expect(backY(m, z, 0, FRONT - 0.5, 0) - FRONT).toBeCloseTo(8 - Math.sqrt(64 - (7 + 8 - z) ** 2), 1)
      }
      // Above the R3 tray (top 10) the side walls are bare: the air is the cavity's full width.
      expect(air(m, 11).w).toBeCloseTo(18.6, 4)
      expect(backY(m, 15.05, 0, FRONT + 0.01, 0)).toBe(-Infinity)
    }
  })

  // Against the exact union (the tray bin unioned with the scoop prism), from the floor to 12 above it: z = 19, under the
  // lip's support chamfer at 21 − 1.65 = 19.35 (spec).
  function againstUnion(p: BinParams, res: Resolution) {
    const cav = cavityContext(p).rect
    const clip = roundedPrism(wasm, cav.x1 - cav.x0, cav.y1 - cav.y0, 2, p.floorTop, p.floorTop + 12, EXPORT_RESOLUTION)
    const inside = (m: Manifold | null) => {
      const out = m!.intersect(clip)
      owned.push(m!, out)
      return out
    }
    owned.push(clip)
    const built = inside(buildBin(wasm, p, res))
    const tray = inside(buildBin(wasm, { ...p, scoopStyle: "none" }, res))
    const union = tray.add(inside(scoopSolids(wasm, binScoops(p).scoops, p.floorTop, p.floorTop - 1, res)))
    owned.push(union)
    const volume = (a: Manifold, b: Manifold) => {
      const d = a.subtract(b)
      owned.push(d)
      return d.volume()
    }
    return { trayLost: volume(tray, built), lost: volume(union, built), extra: volume(built, union) }
  }

  // Measured bounds against the exact union: lost ≤ 6.1e-4 mm³ (chamfer 5.0008 over 5, export), extra ≤ 0.0171
  // (R5.0008 over R5, preview), the tray never smaller (≤ 5e-7, hull noise).
  it.each([
    ["a 2.800101 rounded scoop over a 2.8 tray, export", { ...DEFAULT_BIN, scoopStyle: "rounded", scoopRadius: 2.800101, floorFillet: 2.8 }, EXPORT_RESOLUTION],
    ["an R5 chamfer over an R5 tray, preview", { ...DEFAULT_BIN, scoopStyle: "chamfered", scoopRadius: 5, floorFillet: 5 }, PREVIEW_RESOLUTION],
    ["a 5.000097 chamfer over an R5 tray, export", { ...DEFAULT_BIN, scoopStyle: "chamfered", scoopRadius: 5.000097, floorFillet: 5 }, EXPORT_RESOLUTION],
    ["an R5.0008 scoop over an R5 tray, preview", { ...DEFAULT_BIN, scoopStyle: "rounded", scoopRadius: 5.0008, floorFillet: 5 }, PREVIEW_RESOLUTION],
    ["an R5.0008 scoop over an R5 tray, export", { ...DEFAULT_BIN, scoopStyle: "rounded", scoopRadius: 5.0008, floorFillet: 5 }, EXPORT_RESOLUTION],
    ["an R5.0006 scoop over an R5 tray (a lamella), preview", { ...DEFAULT_BIN, scoopStyle: "rounded", scoopRadius: 5.0006, floorFillet: 5 }, PREVIEW_RESOLUTION],
    ["an R5.0006 scoop over an R5 tray (a lamella), export", { ...DEFAULT_BIN, scoopStyle: "rounded", scoopRadius: 5.0006, floorFillet: 5 }, EXPORT_RESOLUTION],
  ] as const)("%s: the exact union of tray and scoop, within the measured bound", (_, p, res) => {
    expect(binParamErrors(p)).toEqual([])
    const { trayLost, lost, extra } = againstUnion(p, res)
    expect(trayLost).toBeLessThan(1e-6)
    expect(lost).toBeLessThan(1e-3)
    expect(extra).toBeLessThan(0.02)
  })

  // Built at the tray's radius: out by (5 − 4.99991)/√2 = 6.4e-5 at most over the front wall: 81.6 × 5 · 9e-5 = 0.0367 mm³.
  it("a 4.99991 chamfer over an R5 tray is the R5 chamfer, out by under 6.4e-5 mm", () => {
    const p: BinParams = { ...DEFAULT_BIN, scoopStyle: "chamfered", scoopRadius: 4.99991, floorFillet: 5 }
    expect(binParamErrors(p)).toEqual([])
    const at5 = buildBin(wasm, { ...p, scoopRadius: 5 }, EXPORT_RESOLUTION)
    const here = buildBin(wasm, p, EXPORT_RESOLUTION)
    const d1 = at5.subtract(here)
    const d2 = here.subtract(at5)
    owned.push(at5, here, d1, d2)
    expect(d1.volume() + d2.volume()).toBeLessThan(1e-9)
    const { trayLost, lost, extra } = againstUnion(p, EXPORT_RESOLUTION)
    expect(trayLost).toBeLessThan(1e-6)
    expect(lost).toBeLessThan(1e-6)
    expect(extra).toBeLessThan(81.6 * 5 * 9e-5)
  })

  // Apart from the tray (trayScoopNear false): the exact union, operation for operation.
  it.each([
    ["an R8 scoop over an R3 tray", { ...DEFAULT_BIN, scoopStyle: "rounded", scoopRadius: 8, floorFillet: 3 }],
    ["an R5 scoop over a 2.8 tray", { ...DEFAULT_BIN, scoopStyle: "rounded", scoopRadius: 5, floorFillet: 2.8 }],
    ["an R3 chamfer over an R5 tray", { ...DEFAULT_BIN, scoopStyle: "chamfered", scoopRadius: 3, floorFillet: 5 }],
  ] as const)("%s: main's union exactly", (_, p) => {
    for (const res of [PREVIEW_RESOLUTION, EXPORT_RESOLUTION]) {
      const { trayLost, lost, extra } = againstUnion(p, res)
      expect(trayLost).toBeLessThan(1e-9)
      expect(lost).toBeLessThan(1e-9)
      expect(extra).toBeLessThan(1e-9)
    }
  })

  it("a chamfer less than 1e-4 under the tray's radius is built at the tray's; nothing else changes radius", () => {
    // Seed 73 case 187: an R3 chamfer one Float32 step under a 3 tray.
    expect(trayScoopRadius("chamfered", 3, 3.000000238418579)).toBe(3.000000238418579)
    expect(trayScoopRadius("chamfered", 4.99991, 5)).toBe(5)
    expect(trayScoopRadius("chamfered", 4.9998, 5)).toBe(4.9998)
    expect(trayScoopRadius("chamfered", 5.00005, 5)).toBe(5.00005)
    expect(trayScoopRadius("rounded", 4.99995, 5)).toBe(4.99995)
  })

  it.each(QUALITIES)("R5.0006 over an R5 tray (no prism at the top, %s): a lamella on the front wall to 0.01 over the tray's top", (_, res) => {
    // The cut at the tray's top (z = 12) is under 1e-3 (TRAY_SCOOP_RAMP): a lamella ≤ 5e-4 thick stands on the front wall
    // up to 12.01 (TRAY_SCOOP_HANDOVER); the other walls have none. Seed 73 case 231.
    const p: BinParams = { ...mini, scoopRadius: 5.0006 }
    expect(binParamErrors(p)).toEqual([])
    const m = build(p, res)
    expectClosedExport(m)
    const lamella = air(m, 12.005)
    expect(lamella.y0 - FRONT).toBeGreaterThan(3e-4)
    expect(lamella.y0 - FRONT).toBeLessThanOrEqual(5e-4 + 1e-9)
    expect(lamella.y1).toBeCloseTo(19.8, 6)
    expect(lamella.w).toBeCloseTo(18.6, 6)
    expect(air(m, 12.02).y0).toBeCloseTo(FRONT, 6)
  })

  it("which scoops are built with the tray: radii within 1 % of the larger, or a chamfer within 1 % of tangent to the arc", () => {
    // Quarter circles: 5 / 5 and 5.0504 / 5 (1 % of 5.0504) join; 5.06 / 5 does not.
    expect(trayScoopNear("rounded", 5, 5)).toBe(true)
    expect(trayScoopNear("rounded", 5.0504, 5)).toBe(true)
    expect(trayScoopNear("rounded", 5.06, 5)).toBe(false)
    expect(trayScoopNear("rounded", 4.95, 5)).toBe(true)
    expect(trayScoopNear("rounded", 4.94, 5)).toBe(false)
    // A chamfer from (r, floor) to (0, floor + r) is tangent to the R5 tray's arc (centre 5 in, 5 up) at r = 5 (2 − √2)
    // = 2.9289: the line's distance (10 − r)/√2 from the centre equals 5.
    expect(trayScoopNear("chamfered", 5, 5)).toBe(true)
    expect(trayScoopNear("chamfered", 2.9289, 5)).toBe(true)
    expect(trayScoopNear("chamfered", 3, 5)).toBe(false)
    expect(trayScoopNear("rounded", 2.9289, 5)).toBe(false)
  })

  it.each(QUALITIES)("a 12 chamfer over a 2 tray, past a divider lowered to 9: above the divider only the ramp (%s)", (_, res) => {
    // The tray's air must not flare into the walls across the chamfer band: only the ramp stands on the divider at z = 10.
    const ctx = cavityContext({ ...DEFAULT_BIN, dividerThickness: 2.6 })
    const layout = withIds(splitLeaf(LEAF, [], "x", 0, ctx))
    const dividers = walls(layout, ctx)
    expect(dividers).toHaveLength(1)
    expect(dividers[0].pos).toBeCloseTo(0, 9)
    const p: BinParams = { ...DEFAULT_BIN, layout, dividerThickness: 2.6, dividerLowered: true, dividerHeight: 2, floorFillet: 2, scoopStyle: "chamfered", scoopRadius: 12 }
    expect(binParamErrors(p)).toEqual([])
    const m = build(p, res)
    expectClosedExport(m)
    // The divider's strip, x ∈ [−1.3, 1.3], inside the cavity (y ∈ [−19.8, 19.8]); the divider ends at 7 + 2 = 9.
    // Above it, the chamfer from (0, 19) to (12, 7) on the front face y = −19.8: 12 − (z − 7) in, both scoops' ends
    // reaching half the divider (1.3) into it, so 2.6 × that, from the front face.
    const { CrossSection } = wasm
    for (const [z, v] of [[9.5, 9.5], [10, 9], [14, 5], [18, 1]]) {
      const strip = CrossSection.square([2.6, 39.6], true)
      const slice = m.slice(z)
      const there = slice.intersect(strip)
      expect(Math.abs(there.area() - 2.6 * v)).toBeLessThan(1e-6)
      expect(there.bounds().max[1]).toBeCloseTo(FRONT + v, 6)
      for (const c of [strip, slice, there]) c.delete()
    }
  })
})

describe("scoop notes", () => {
  it("follow the language", () => {
    const notes = scoopNotes({ scoops: [], omitted: [3] })
    expect(notes.map((m) => messageText(m))).toEqual(["Compartimento 3: sem espaço para a concha (omitida)."])
    expect(messageText(notes[0], "en")).toBe("Compartment 3: no room for the scoop (left out).")
  })
})
