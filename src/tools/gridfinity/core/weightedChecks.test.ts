import type { Manifold, ManifoldToplevel } from "manifold-3d"
import { beforeAll, describe, expect, it } from "vitest"
import { messageText } from "@/i18n/testing"

import { loadKernel } from "@/shared/geometry/kernel"
import { type Resolution } from "@/shared/geometry/shapes"
import { EXPORT_RESOLUTION, PREVIEW_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { buildBaseplate, buildPlateSolid, DEFAULT_BASEPLATE_BUILD, type BaseplateBuild } from "./baseplate"
import { entryChamfer } from "./magnets"
import { CHAMFER_RECEIVER_LIMIT, chamferIssue, checkWeightedSeats, cutDistance, seatIssue } from "./weightedChecks"
import { errorMessages } from "./errors"

/** The text the check throws, pt-BR unless told otherwise; "" when it passes. */
function thrownText(f: () => void, locale: "pt-BR" | "en" = "pt-BR"): string {
  try {
    f()
  } catch (e) {
    const list = errorMessages(e)
    return list ? list.map((m) => messageText(m, locale)).join(" ") : String(e)
  }
  return ""
}

// Spec: magnet Ø6.5 at (±13, ±13), receiver opening inset 0.7 + 2.15 = 2.85. Weighted defaults: floor 6.4,
// magnet 2.4 deep, pocket 21.4 × 4.

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
})

const W1: BaseplateBuild = { ...DEFAULT_BASEPLATE_BUILD, cellsX: 1, cellsY: 1, style: "weighted", magnetHoles: true, splitMode: "off" }

const POCKET_CHAMFER: BaseplateBuild = { ...W1, magnetChamfer: 0.4, weightPocketDepth: 6.2 }
const POCKET_WIDE: BaseplateBuild = { ...W1, weightPocketSize: 30, weightPocketDepth: 4.5 }
const POCKET_34: BaseplateBuild = { ...W1, weightPocketSize: 34, weightPocketDepth: 5 }
const CHAMFER_SIDE: BaseplateBuild = { ...W1, magnetDepth: 6.3, magnetChamfer: 6.2 }

/** 0.2 × 0.2 mm, independent of the oracle. */
function probe(solid: Manifold, x: number, y: number, z: number): number {
  const cs = solid.slice(z)
  const sq = wasm.CrossSection.square([0.2, 0.2], true)
  const at = sq.translate([x, y])
  const hit = cs.intersect(at)
  try {
    return hit.area()
  } finally {
    for (const c of [cs, sq, at, hit]) c.delete()
  }
}

function built<T>(p: BaseplateBuild, res: Resolution, f: (m: Manifold) => T): T {
  const m = buildBaseplate(wasm, p, res)
  try {
    return f(m)
  } finally {
    m.delete()
  }
}

describe("magnet seats against the weight pocket and slots", () => {
  it("the defaults keep the seats closed (the pocket's corner passes 0.0027 mm from the Ø6.5 circle)", () => {
    expect(seatIssue(W1)).toBeNull()
    // Pocket corner (10.7, 10.7), axis (13, 13), r = 3.25.
    expect(cutDistance(W1, Math.hypot(13 - 10.7, 13 - 10.7), 4)).toBeCloseTo(Math.hypot(2.3, 2.3) - 3.25, 9)
  })

  it("repro: a 6.2 mm pocket meets the 0.4 mm chamfer (opens), and without the chamfer leaves a thin wall", () => {
    expect(seatIssue(POCKET_CHAMFER)).toMatchObject({ cut: "pocket", where: "side", opens: true })
    const off = seatIssue({ ...POCKET_CHAMFER, magnetChamfer: 0 })
    expect(off).toMatchObject({ cut: "pocket", where: "side", opens: false })
    expect(off!.thickness).toBeCloseTo(Math.hypot(2.3, 2.3) - 3.25, 9)
  })

  it("repros: a pocket wider than the seats opens their bottom", () => {
    expect(seatIssue(POCKET_WIDE)).toMatchObject({ cut: "pocket", where: "under", opens: true, thickness: -0.5 })
    expect(seatIssue(POCKET_34)).toMatchObject({ cut: "pocket", where: "under", opens: true, thickness: -1 })
  })

  it("skin boundaries: 0.01 opens below, 0.9 warns below", () => {
    // Seat bottom 6.4 − 2.4 = 4.0.
    const skin = (s: number) => seatIssue({ ...POCKET_WIDE, weightPocketDepth: 4 - s })
    expect(skin(0.0099)).toMatchObject({ opens: true })
    expect(skin(0.01)).toMatchObject({ opens: false, where: "under" })
    expect(skin(0.8999)).toMatchObject({ opens: false })
    expect(skin(0.9)).toBeNull()
  })

  it("a slot reaching the seat is caught as a slot", () => {
    // Slots 8.5 wide at offset 10; widened to 20 a side reaches x = 10 < 13 − 3.25.
    const p = { ...W1, weightSlotWidth: 20, weightSlotDepth: 4.5 }
    expect(seatIssue(p)).toMatchObject({ cut: "slot", where: "under", opens: true })
  })

  for (const [res, name] of [
    [PREVIEW_RESOLUTION, "preview"],
    [EXPORT_RESOLUTION, "export"],
  ] as const) {
    it(`oracle (${name}): every repro is refused in sections, the defaults pass`, () => {
      // Skin 0 (only the support check sees it) and a 1.95 chamfer (only the receiver check sees it).
      for (const p of [POCKET_CHAMFER, POCKET_WIDE, POCKET_34, CHAMFER_SIDE, { ...W1, weightPocketSize: 30, weightPocketDepth: 4 }, { ...W1, magnetDepth: 3, magnetChamfer: 1.95 }]) {
        built(p, res, (m) => expect(thrownText(() => checkWeightedSeats(wasm, m, p, [0]))).toMatch(/célula 1, 1/))
      }
      for (const p of [W1, { ...W1, magnetChamfer: 0.8 }, { ...POCKET_CHAMFER, magnetChamfer: 0 }, { ...W1, screwHoles: true }, { ...W1, magnetStyle: "ribs" as const }]) {
        built(p, res, (m) => expect(() => checkWeightedSeats(wasm, m, p, [0])).not.toThrow())
      }
    })
  }

  it("sections independent of the oracle: the wide pocket leaves no material under the seat, the default does", () => {
    // Seat axis 0.1 below its bottom.
    built(POCKET_WIDE, PREVIEW_RESOLUTION, (m) => expect(probe(m, 13, 13, 3.9)).toBe(0))
    built(W1, PREVIEW_RESOLUTION, (m) => expect(probe(m, 13, 13, 3.9)).toBeCloseTo(0.04, 6))
    // A through hole per seat: genus 4.
    built(POCKET_CHAMFER, PREVIEW_RESOLUTION, (m) => expect(m.genus()).toBe(4))
    built({ ...POCKET_CHAMFER, magnetChamfer: 0 }, PREVIEW_RESOLUTION, (m) => expect(m.genus()).toBe(0))
  })
})

describe("magnet chamfer against its host", () => {
  it("the receiver limit is 21 − 2.85 − 13 − 3.25 = 1.9 mm", () => {
    expect(CHAMFER_RECEIVER_LIMIT).toBeCloseTo(1.9, 12)
  })

  it("repro: a 6.2 mm chamfer cuts through the side of a 1×1 plate", () => {
    expect(chamferIssue(CHAMFER_SIDE)).toMatchObject({ kind: "side", cells: [0] })
    built(CHAMFER_SIDE, PREVIEW_RESOLUTION, (m) => expect(probe(m, 20.55, 12.9, 5.5)).toBe(0))
    built({ ...CHAMFER_SIDE, magnetChamfer: 0 }, PREVIEW_RESOLUTION, (m) => expect(probe(m, 20.55, 12.9, 5.5)).toBeCloseTo(0.04, 6))
  })

  it("boundaries: the side at r + c = 8, the receiver at 1.9, the lightweight pad at its wall", () => {
    const at = (c: number, extra: Partial<BaseplateBuild> = {}) => chamferIssue({ ...W1, magnetDepth: 6.3, magnetChamfer: c, ...extra })
    expect(at(1.85)).toBeNull()
    expect(at(1.9)).toMatchObject({ kind: "receiver" })
    expect(at(4.7)).toMatchObject({ kind: "receiver" })
    expect(at(4.75)).toMatchObject({ kind: "side" })
    // 8 + 10 padding.
    expect(at(4.75, { fitWidth: 62, fitDepth: 62 })).toMatchObject({ kind: "receiver" })
    // r + lightWall (2) around the axis.
    expect(at(1.1, { lightweight: true })).toBeNull()
    expect(at(1.15, { lightweight: true })).toMatchObject({ kind: "thin" })
    expect(at(2, { lightweight: true, magnetChamfer: 2 })).toMatchObject({ kind: "side" })
    expect(at(0)).toBeNull()
  })
})

describe("the chamfer's overlap above the floor (construction change)", () => {
  /** What a widening overlap (r + c + 1 at F + 1) would also remove, against the straight one. */
  function oldExtra(c: number, profileStart = 0.35): number {
    const p = { ...W1, magnetChamfer: c, profileStart }
    const F = p.weightedFloor
    const seg = 36
    const owned: Manifold[] = []
    const own = (m: Manifold) => (owned.push(m), m)
    try {
      const plateSolid = own(buildBaseplate(wasm, p, PREVIEW_RESOLUTION))
      const cone = own(entryChamfer(wasm, 3.25, c, seg))
      const old = own(own(cone.mirror([0, 0, 1])).translate([0, 0, F]))
      const straight = own(own(wasm.Manifold.cylinder(1, 3.25 + c, 3.25 + c, seg)).translate([0, 0, F]))
      const below = own(own(wasm.Manifold.cube([20, 20, 20], true)).translate([0, 0, F - 10]))
      const keep = own(wasm.Manifold.union([straight, own(old.intersect(below))]))
      const extra = own(old.subtract(keep))
      let v = 0
      for (const [sx, sy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) v += own(own(extra.translate([13 * sx, 13 * sy, 0])).intersect(plateSolid)).volume()
      return v
    } finally {
      for (const m of owned) m.delete()
    }
  }

  it("up to c = 1.55 (profile start 0.35) the old overlap stayed in the receiver opening: same plate", () => {
    // A boolean of touching solids leaves ~1e-17 mm³.
    expect(Math.abs(oldExtra(0.8))).toBeLessThan(1e-9)
    expect(Math.abs(oldExtra(1.5))).toBeLessThan(1e-9)
  })

  it("past it the old overlap notched the foot of the receiver wall; the new one does not reach it below 1.9", () => {
    expect(oldExtra(1.7)).toBeGreaterThan(1e-3)
    expect(oldExtra(1, 1)).toBeGreaterThan(1e-3)
  })
})

describe("the oracle on injected solids", () => {
  /** The plate with the widening overlap's extra removal at each site. */
  function oldPlate(p: BaseplateBuild, res: Resolution): Manifold {
    const F = p.weightedFloor
    const c = p.magnetChamfer
    const seg = 4 * Math.ceil(360 / res.arcStepDeg / 4)
    const owned: Manifold[] = []
    const own = (m: Manifold) => (owned.push(m), m)
    try {
      const plate = own(buildPlateSolid(wasm, p, res, [], []))
      const cone = own(entryChamfer(wasm, 3.25, c, seg))
      const old = own(own(cone.mirror([0, 0, 1])).translate([0, 0, F]))
      const sites = [
        [13, 13],
        [13, -13],
        [-13, 13],
        [-13, -13],
      ].map(([x, y]) => own(old.translate([x, y, 0])))
      return plate.subtract(own(wasm.Manifold.union(sites)))
    } finally {
      for (const m of owned) m.delete()
    }
  }

  for (const [res, name] of [
    [PREVIEW_RESOLUTION, "preview"],
    [EXPORT_RESOLUTION, "export"],
  ] as const) {
    it(`${name}: a 21.55 × 4 pocket ends exactly at the seat bottom: 4 through-holes, refused (the 12-point probe missed it)`, () => {
      // Pocket corner (10.775, 10.775) is 3.147 from (13, 13), inside the Ø6.5 seat.
      const p: BaseplateBuild = { ...W1, weightPocketSize: 21.55, weightPocketDepth: 4 }
      expect(seatIssue(p)).toMatchObject({ where: "under", opens: true })
      const m = buildPlateSolid(wasm, p, res, [], [])
      try {
        expect(m.genus()).toBe(4)
        expect(thrownText(() => checkWeightedSeats(wasm, m, p, [0]))).toMatch(/ficou sem fundo na célula 1, 1/)
        expect(thrownText(() => checkWeightedSeats(wasm, m, p, [0]), "en")).toMatch(/^the magnet hole lost its bottom at cell 1, 1 \(.* from the bottom\)\.$/)
      } finally {
        m.delete()
      }
    })

    it(`${name}: the cd9760f solid at chamfer 1.7 cut the receiver wall above the floor: refused; today's 1.7 passes`, () => {
      const p: BaseplateBuild = { ...W1, magnetChamfer: 1.7 }
      const m = oldPlate(p, res)
      const today = buildPlateSolid(wasm, p, res, [], [])
      try {
        // 1.27–1.45 mm³ of the wall gone.
        expect(today.volume() - m.volume()).toBeGreaterThan(1)
        expect(thrownText(() => checkWeightedSeats(wasm, m, p, [0]))).toMatch(/cortou a base da parede do receptor/)
        expect(() => checkWeightedSeats(wasm, today, p, [0])).not.toThrow()
      } finally {
        m.delete()
        today.delete()
      }
    })
  }
})

describe("ribbed seats", () => {
  // Rib tips on the diagonals face the pocket's corners: (13 − S/2)·√2 reaches the tip (2.95) at S = 21.828.
  const ribs = (S: number): BaseplateBuild => ({ ...W1, magnetStyle: "ribs", magnetRibCount: 4, magnetRibDiameter: 5.9, weightPocketSize: S, weightPocketDepth: 4.5 })

  it("the review's 21.6 × 4.5 pocket is a thin wall (warning), not an opening; built genus 0, the oracle passes", () => {
    expect(seatIssue(ribs(21.6))).toMatchObject({ where: "side", opens: false })
    for (const res of [PREVIEW_RESOLUTION, EXPORT_RESOLUTION]) {
      const m = buildPlateSolid(wasm, ribs(21.6), res, [], [])
      try {
        expect(m.genus()).toBe(0)
        expect(() => checkWeightedSeats(wasm, m, ribs(21.6), [0])).not.toThrow()
      } finally {
        m.delete()
      }
    }
  })

  it("both sides of the tip: 21.82 a wall, 21.83 an opening, as built at both qualities", () => {
    expect(seatIssue(ribs(21.82))).toMatchObject({ opens: false })
    expect(seatIssue(ribs(21.83))).toMatchObject({ where: "under", opens: true })
    for (const res of [PREVIEW_RESOLUTION, EXPORT_RESOLUTION]) {
      for (const [S, genus] of [
        [21.82, 0],
        [21.83, 4],
      ] as const) {
        const m = buildPlateSolid(wasm, ribs(S), res, [], [])
        try {
          expect(m.genus(), `${S}`).toBe(genus)
        } finally {
          m.delete()
        }
      }
    }
  })

  it("3 ribs: the sites differ (tips not on every diagonal), each is measured", () => {
    // Tips at 60°, 180°, 300°; the site faces the pocket at 225°.
    const three = (S: number): BaseplateBuild => ({ ...ribs(S), magnetRibCount: 3 })
    // r(225°) = 3.1 + 0.15·cos 45° = 3.206 > 3.111 at (+13, ±13); 2.994 at the other two.
    expect(seatIssue(three(21.6))?.opens).toBe(true)
    const m = buildPlateSolid(wasm, three(21.6), PREVIEW_RESOLUTION, [], [])
    try {
      expect(m.genus()).toBe(2)
    } finally {
      m.delete()
    }
  })

  it("7 ribs: the (+13, +13) site is clear and two others open; every site is measured", () => {
    // Tips at 25.7° + k · 51.4°: r = 2.994 at (+13, ±13), 3.206 at (−13, ±13), corner at 3.111.
    const seven: BaseplateBuild = { ...ribs(21.6), magnetRibCount: 7 }
    expect(seatIssue(seven)).toMatchObject({ where: "under", opens: true })
    const m = buildPlateSolid(wasm, seven, PREVIEW_RESOLUTION, [], [])
    try {
      expect(m.genus()).toBe(2)
    } finally {
      m.delete()
    }
  })

  it("chamfer starting within PLANE of the seat bottom: genus-0 plate passes, through-hole still fails", () => {
    const magnetDepth = 1.700001
    const ok: BaseplateBuild = {
      ...W1,
      magnetChamfer: 1.7,
      magnetDepth,
      weightPocketDepth: W1.weightedFloor - magnetDepth,
    }
    expect(seatIssue(ok)).toBeNull()
    for (const res of [PREVIEW_RESOLUTION, EXPORT_RESOLUTION]) {
      const m = buildPlateSolid(wasm, ok, res, [], [])
      try {
        expect(m.genus()).toBe(0)
        expect(() => checkWeightedSeats(wasm, m, ok, [0])).not.toThrow()
      } finally {
        m.delete()
      }
    }
    const open: BaseplateBuild = { ...ok, weightPocketSize: 21.55 }
    const bad = buildPlateSolid(wasm, open, EXPORT_RESOLUTION, [], [])
    try {
      expect(bad.genus()).toBe(4)
      expect(thrownText(() => checkWeightedSeats(wasm, bad, open, [0]))).toMatch(/sem fundo/)
    } finally {
      bad.delete()
    }
  })
})
