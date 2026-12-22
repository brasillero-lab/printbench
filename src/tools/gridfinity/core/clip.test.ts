// Literals pin the C6 calibrated section (design): pocket cut 10.20 (cap 10 + 0.10 per end); rail neck
// ±0.90 to 0.55, 47° shoulder to ±1.34 at 1.02..1.11, 45° chamfer to ±0.98 at 1.48; vault lip
// ±(1.34 − δ) at 0.26..0.46, shoulder pocket ±(1.34 + c) from 1.00, roof apex (0, 2.74), crest at 3.65
// with R0.25 blends; c = 0.10, δ = 0.40; shelf at floor + 0.35 + 0.7, plate top 3.95 above it.
import type { CrossSection, Manifold, Vec2, Vec3 } from "manifold-3d"
import { afterAll, describe, expect, it } from "vitest"
import { messageText } from "@/i18n/testing"

import { exportMesh, isClosedManifold } from "@/shared/geometry/mesh"
import { EXPORT_RESOLUTION } from "@/tools/gridfinity/core/resolution"
import { buildBaseplateParts, pieceRegion } from "./assembly"
import { baseplateMountHoles, baseplateSplit, buildBaseplate, buildPlateSolid, seatedFootZOnBaseplate, type BaseplateBuild } from "./baseplate"
import { DEFAULT_BIN, buildBin } from "./bin"
import { bedEndRelief, clipParamErrors as clipErrors, clipWalls, vaultSection, type ClipShape } from "./clip"
import { jointCutter, jointInserts, planJoints, type Joint } from "./joints"
import { setupJointTests, wasm, HIT, SMALL, VOL_EPS, interVol, own, plate, vol } from "./joints.fixtures"

setupJointTests()

const RES = EXPORT_RESOLUTION
const DEFAULT_SHAPE: ClipShape = { clearance: 0.1, aperto: 0.4, bedRelief: false }
const STYLES = ["frame", "weighted"] as const

const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): Manifold => own(own(wasm.Manifold.cube([x1 - x0, y1 - y0, z1 - z0])).translate([x0, y0, z0]))

interface Site {
  p: BaseplateBuild
  j: Joint
  /** floor + 0.35 + 0.7 */
  zc: number
  near: Manifold
  whole: Manifold
  clip: Manifold
}

/** Seam along Y at x = 0, so local u = x, v = y − j.y. */
const siteCache = new Map<string, Site>()
let sharedBin2x1: Manifold | undefined
afterAll(() => {
  for (const s of siteCache.values()) {
    s.near.delete()
    s.whole.delete()
    s.clip.delete()
  }
  siteCache.clear()
  sharedBin2x1?.delete()
  sharedBin2x1 = undefined
})

function baseSite(style: (typeof STYLES)[number]): Site {
  const cached = siteCache.get(style)
  if (cached) return cached
  const p = plate({ ...SMALL, style, magnetHoles: false, joinMethod: "clip" })
  const jp = planJoints(p)
  expect(jp.errors).toEqual([])
  const j = jp.joints[0]
  expect(j, `${style}`).toBeTruthy()
  expect(j.axis).toBe("x")
  const pieces = buildBaseplateParts(wasm, p, RES, { select: { pieces: [0, 1], connectors: [] } }).map((x) => x.solid)
  const rawCrop = wasm.Manifold.cube([16, 16, 31])
  const crop = rawCrop.translate([j.x - 8, j.y - 8, -1])
  rawCrop.delete()
  const cropped = pieces.map((m) => m.intersect(crop))
  const near = wasm.Manifold.union(cropped)
  for (const m of cropped) m.delete()
  crop.delete()
  for (const m of pieces) m.delete()
  const [clip] = jointInserts(wasm, jp.ctx, [j], RES)
  const whole = buildBaseplate(wasm, p, RES)
  const s: Site = { p, j, zc: (style === "weighted" ? 6.4 : 0) + 0.35 + 0.7, near, whole, clip }
  siteCache.set(style, s)
  return s
}

function site(style: (typeof STYLES)[number], patch: Partial<BaseplateBuild> = {}, shape?: ClipShape): Site {
  const keys = Object.keys(patch)
  if (keys.length === 0 && !shape) return baseSite(style)
  const clipOnly = keys.every((k) => k === "clipClearance" || k === "clipAperto")
  if (clipOnly) {
    const base = baseSite(style)
    const p = plate({ ...SMALL, style, magnetHoles: false, joinMethod: "clip", ...patch })
    const jp = planJoints(p)
    expect(jp.errors).toEqual([])
    const j = jp.joints[0]
    const [clip] = jointInserts(wasm, jp.ctx, [j], RES, shape ? { clipShape: shape } : {})
    own(clip)
    return { ...base, p, j, clip }
  }
  const p = plate({ ...SMALL, style, magnetHoles: false, joinMethod: "clip", ...patch })
  const jp = planJoints(p)
  expect(jp.errors).toEqual([])
  const j = jp.joints[0]
  expect(j, `${style}`).toBeTruthy()
  expect(j.axis).toBe("x")
  const pieces = buildBaseplateParts(wasm, p, RES, { select: { pieces: [0, 1], connectors: [] } }).map((x) => own(x.solid))
  const crop = box(j.x - 8, j.x + 8, j.y - 8, j.y + 8, -1, 30)
  const near = own(wasm.Manifold.union(pieces.map((m) => own(m.intersect(crop)))))
  const [clip] = jointInserts(wasm, jp.ctx, [j], RES, shape ? { clipShape: shape } : {})
  own(clip)
  return { p, j, zc: (style === "weighted" ? 6.4 : 0) + 0.35 + 0.7, near, whole: own(buildBaseplate(wasm, p, RES)), clip }
}

const at = (s: Site, m: Manifold, d: Vec3) => interVol(own(m.translate(d)), s.near)

function crossings(cs: CrossSection, axis: 0 | 1, value: number): number[] {
  const out: number[] = []
  for (const poly of cs.toPolygons()) {
    poly.forEach((a, i) => {
      const b = poly[(i + 1) % poly.length]
      if ((a[axis] - value) * (b[axis] - value) < 0) out.push(a[1 - axis] + ((b[1 - axis] - a[1 - axis]) * (value - a[axis])) / (b[axis] - a[axis]))
    })
  }
  cs.delete()
  return out.sort((x, y) => x - y)
}

function section(s: Site, m: Manifold, v: number): CrossSection {
  // Rx(+90): (x, y, z) → (x, −z, y); the slice at y = j.y + v is the (u, −h) section.
  const upright = own(own(m.translate([-s.j.x, -s.j.y, -s.zc])).rotate([90, 0, 0]))
  const cs = upright.slice(v)
  const flipped = cs.mirror([0, 1])
  cs.delete()
  return flipped
}

const uAt = (s: Site, m: Manifold, h: number, v: number) => crossings(own(m.translate([-s.j.x, -s.j.y, 0])).slice(s.zc + h), 1, v)

const r4 = (xs: number[]) => xs.map((x) => +x.toFixed(4))

describe("C-clip section (Frame edge midpoint, literal C6 values)", () => {
  it("clip: entry ±1.50 (toe 0.65), lip ±0.94 (0.26..0.46), pocket ±1.44 (leg 0.71, 1.00..1.30), roof h + |u| = 2.74, crest 3.65", () => {
    const s = site("frame")
    // Toe land 2.15 − 1.50 = 0.65.
    const land = crossings(section(s, s.clip, 0), 1, 0.0001)
    expect(land[3] - land[2]).toBeCloseTo(0.65, 3)
    expect(r4(crossings(section(s, s.clip, 0), 1, 0.36))).toEqual([-2.15, -0.94, 0.94, 2.15])
    // Leg 2.15 − 1.44 = 0.71.
    expect(r4(crossings(section(s, s.clip, 0), 1, 1.15))).toEqual([-2.15, -1.44, 1.44, 2.15])
    for (const v of [-4.99, 0, 4.99]) {
      expect(r4(uAt(s, s.clip, 0.36, v)), `lip at v=${v}`).toEqual([-2.15, -0.94, 0.94, 2.15])
      expect(r4(uAt(s, s.clip, 1.15, v)), `pocket at v=${v}`).toEqual([-2.15, -1.44, 1.44, 2.15])
    }
    // Crest 3.95 − 0.30 = 3.65, crown 0.91.
    const centre = crossings(section(s, s.clip, 0), 0, 0.001)
    expect(centre[0]).toBeCloseTo(2.739, 4)
    expect(centre[1]).toBeCloseTo(3.65, 4)
    // Roof 2.74 − 0.5 = 2.24, outer 45° face 3.95 − 0.5 = 3.45.
    expect(r4(crossings(section(s, s.clip, 0), 0, 0.5))).toEqual([2.24, 3.45])
    // Roof shoulder 2.74 − 1.44 = 1.30.
    const shoulder = crossings(section(s, s.clip, 0), 0, 1.439)
    expect(shoulder).toHaveLength(4)
    expect(shoulder[2]).toBeCloseTo(1.301, 3)
    expect(shoulder[3]).toBeCloseTo(3.95 - 1.439, 3)
    // Crest flat 2 · (0.30 − 0.25 tan 22.5°) = 0.393.
    const sec = section(s, s.clip, 0)
    const top = sec.toPolygons().flat().filter(([, h]) => Math.abs(h - 3.65) < 1e-6).map(([u]) => u)
    sec.delete()
    expect(Math.max(...top) - Math.min(...top)).toBeCloseTo(0.393, 3)
    const sec2 = section(s, s.clip, 0)
    const arc = sec2.toPolygons().flat().filter(([u, h]) => u > 0 && h > 3.5767 && h < 3.6499)
    sec2.delete()
    expect(arc.length).toBeGreaterThanOrEqual(2)
    for (const [u, h] of arc) {
      expect(Math.hypot(u - 0.1964, h - 3.4)).toBeLessThanOrEqual(0.2501)
      expect(Math.hypot(u - 0.1964, h - 3.4)).toBeGreaterThanOrEqual(0.25 * Math.cos((11.25 * Math.PI) / 180) - 1e-4)
    }
    expect(Math.max(...arc.map(([u]) => u))).toBeCloseTo(0.3732, 3)
    const bb = s.clip.boundingBox()
    expect(bb.max[1] - bb.min[1]).toBeCloseTo(10, 6)
    expect(bb.min[2]).toBeCloseTo(1.05, 9)
    expect(bb.max[2]).toBeCloseTo(1.05 + 3.65, 6)
  })

  it("pocket: cut 10.20, continuous undercut rail (neck ±0.90 to 0.55, shoulder ±1.34 at 1.02..1.11, top ±0.98 at 1.48)", () => {
    const s = site("frame")
    const rail = (h: number, v: number) => r4(uAt(s, s.near, h, v).filter((u) => Math.abs(u) < 1.8))
    for (const v of [-4.9, 0, 4.9]) {
      expect(rail(0.3, v), `neck v=${v}`).toEqual([-0.9, 0.9])
      expect(rail(1.06, v), `shoulder v=${v}`).toEqual([-1.34, 1.34])
      expect(rail(1.47, v)[1], `near top v=${v}`).toBeCloseTo(0.98 + (0.36 / 0.37) * 0.01, 3)
      expect(rail(1.49, v), `above top v=${v}`).toEqual([])
    }
    // h = (0.55 + 1.02) / 2 = 0.785, u = (0.90 + 1.34) / 2 = 1.12.
    expect(rail(0.785, 1)).toEqual([-1.12, 1.12])
    expect(r4(uAt(s, own(s.near.intersect(box(-8, 0, -40, 40, -1, 30))), 0.3, 0).filter((u) => Math.abs(u) < 1.8))).toEqual([-0.9, 0])
    // Pocket half 5 + 0.10.
    const along = crossings(own(s.near.translate([-s.j.x, -s.j.y, 0])).slice(s.zc + 2), 0, 0.5).filter((v) => Math.abs(v) < 7)
    expect(r4(along)).toEqual([-5.1, 5.1])
  })

  it("only the clip changes with the clearance and the Aperto: the plate is identical (symmetric difference ≈ 0)", () => {
    const pieces = (patch: Partial<BaseplateBuild>) => {
      const p = plate({ ...SMALL, joinMethod: "clip", ...patch })
      return own(wasm.Manifold.union(buildBaseplateParts(wasm, p, RES, { select: { pieces: [0, 1], connectors: [] } }).map((x) => own(x.solid))))
    }
    const base = pieces({})
    for (const patch of [
      { clipClearance: 0.08, clipAperto: 0.32 },
      { clipClearance: 0.12, clipAperto: 0.36 },
      { clipClearance: 0, clipAperto: 0 },
    ]) {
      const other = pieces(patch)
      expect(vol(own(other.subtract(base))) + vol(own(base.subtract(other))), JSON.stringify(patch)).toBeLessThan(1e-6)
    }
  })

  it("independent axes: clearance moves shoulder pocket, Aperto moves lip mouth; cap, heights and roof fixed", () => {
    const ref = site("frame")
    const bbRef = ref.clip.boundingBox()
    for (const [c, d] of [
      [0.08, 0.4],
      [0.12, 0.4],
      [0.1, 0.32],
      [0.1, 0.36],
    ]) {
      const s = site("frame", { clipClearance: c, clipAperto: d })
      const bb = s.clip.boundingBox()
      for (let k = 0; k < 3; k++) {
        expect(bb.min[k]).toBeCloseTo(bbRef.min[k], 6)
        expect(bb.max[k]).toBeCloseTo(bbRef.max[k], 6)
      }
      expect(r4(uAt(s, s.clip, 1.15, 0))).toEqual(r4([-2.15, -(1.34 + c), 1.34 + c, 2.15]))
      expect(r4(uAt(s, s.clip, 0.36, 0))).toEqual(r4([-2.15, -(1.34 - d), 1.34 - d, 2.15]))
      expect(r4(crossings(section(s, s.clip, 0), 0, 0.5))).toEqual([2.24, 3.45])
    }
  })

  it("the crest trim only removes material", () => {
    const trimmed = site("frame")
    const raw = site("frame", {}, { ...DEFAULT_SHAPE, crest: false })
    expect(vol(own(trimmed.clip.subtract(raw.clip)))).toBeLessThan(VOL_EPS)
    expect(vol(own(raw.clip.subtract(trimmed.clip)))).toBeGreaterThan(0.1)
  })
})

function vaultPrism(c = 0.1, d = 0.4): Manifold {
  const sec = vaultSection(c, d).map(([u, h]) => [u, -h] as Vec2)
  const cs = own(new wasm.CrossSection([sec], "EvenOdd"))
  return own(own(own(cs.extrude(12)).rotate([-90, 0, 0])).translate([0, -6, 0]))
}

function seatedChecks(style: (typeof STYLES)[number]) {
  const bin = (sharedBin2x1 ??= buildBin(wasm, { ...DEFAULT_BIN, cellsX: 2, cellsY: 1 }, RES))
  const s = site(style)
  const label = `${style}`
  expect(s.clip.status(), label).toBe("NoError")
  expect(at(s, s.clip, [0, 0, 0]), label).toBeLessThan(VOL_EPS)
  expect(vol(own(s.clip.subtract(s.whole))), label).toBeLessThan(VOL_EPS)
  const seatedBin = own(bin.translate([0, s.j.y > 0 ? 21 : -21, seatedFootZOnBaseplate(s.p, { cellsX: 2, cellsY: 1 })]))
  expect(interVol(seatedBin, s.clip) + interVol(seatedBin, s.near), label).toBeLessThan(HIT)
  // 0.02 lower collides; 0.10 up is free; pulling +0.20 catches and +0.65 locks hard (> 0.1 mm³).
  expect(at(s, s.clip, [0, 0, -0.02]), label).toBeGreaterThan(HIT)
  expect(at(s, s.clip, [0, 0, 0.1]), label).toBeLessThan(HIT)
  expect(at(s, s.clip, [0, 0, 0.2]), label).toBeGreaterThan(HIT)
  expect(at(s, s.clip, [0, 0, 0.65]), label).toBeGreaterThan(0.1)
  // 0.04 of lash: lip 0.94 to rail neck 0.90.
  expect(at(s, s.clip, [0.035, 0, 0]), label).toBeLessThan(HIT)
  expect(at(s, s.clip, [0.06, 0, 0]), label).toBeGreaterThan(HIT)
  expect(at(s, s.clip, [0, 0.09, 0]), label).toBeLessThan(HIT)
  expect(at(s, s.clip, [0, -0.09, 0]), label).toBeLessThan(HIT)
  expect(at(s, s.clip, [0, 0.12, 0]), label).toBeGreaterThan(HIT)
  // Design: shoulder leg 0.71, roof 0.856, spring floor 0.60.
  const band = box(s.j.x - 4.6, s.j.x + 4.6, s.j.y - 4.6, s.j.y + 4.6, s.zc + 0.3, s.zc + 6)
  const cavity = own(own(vaultPrism().translate([s.j.x, s.j.y, s.zc])).intersect(band))
  const inside = own(cavity.subtract(s.clip))
  const exterior = own(own(band.subtract(s.clip)).subtract(cavity))
  const wall = inside.minGap(exterior, 2)
  expect(wall, label).toBeGreaterThanOrEqual(0.6)
  expect(wall, label).toBeCloseTo(0.71, 2)
  // Rail top bevel u + h = 2.46 to roof u + h = 2.74: (2.74 − 2.46) / √2 = 0.198.
  const railTop = own(s.near.intersect(box(s.j.x - 4.99, s.j.x + 4.99, s.j.y - 4.99, s.j.y + 4.99, s.zc + 1.11, s.zc + 1.5)))
  const roof = own(s.clip.intersect(box(s.j.x - 5.1, s.j.x + 5.1, s.j.y - 5.1, s.j.y + 5.1, s.zc + 1.3, s.zc + 5)))
  expect(roof.minGap(railTop, 1), label).toBeCloseTo((2.74 - 2.46) * Math.SQRT1_2, 3)
}

describe("clip seated at every site (Frame and Weighted, at cell centres)", () => {
  for (const style of STYLES) {
    it(`${style}: seated ≈ 0, 2×1 bin ≈ 0, inside receiver; +0.65 lift locked (> 0.1 mm³); leg 0.71, roof headroom 0.198`, () => seatedChecks(style))
  }

  it("varying aperto across [0.28, 0.32, 0.36, 0.40] strictly increases pull-off retention while keeping seated interference < 1e-6", () => {
    const pulls: number[] = []
    for (const aperto of [0.28, 0.32, 0.36, 0.4]) {
      const s = site("frame", { clipAperto: aperto })
      expect(at(s, s.clip, [0, 0, 0]), `seated aperto=${aperto}`).toBeLessThan(VOL_EPS)
      const pull = at(s, s.clip, [0, 0, 0.65])
      expect(pull, `pull aperto=${aperto}`).toBeGreaterThan(0.1)
      pulls.push(pull)
    }
    for (let i = 1; i < pulls.length; i++) {
      expect(pulls[i], `pull[${i}] > pull[${i - 1}]`).toBeGreaterThan(pulls[i - 1])
    }
  })
})

/** Prescribed motion: full below the lip top (0.46), fading to 0 at the vault shoulder (1.30). */
function splay(s: Site, clip: Manifold, amount: number): Manifold {
  return own(
    clip.warp((q) => {
      const u = q[0] - s.j.x
      const h = q[2] - s.zc
      const vertical = Math.max(0, Math.min(1, (1.3 - h) / (1.3 - 0.46)))
      q[0] += amount * vertical * Math.sign(u)
    })
  )
}

function sweep(s: Site, clip: Manifold): number {
  let worst = 0
  for (let i = 0; i <= 30; i++) worst = Math.max(worst, at(s, clip, [0, 0, i * 0.05]))
  return worst
}

function insertion(style: (typeof STYLES)[number]) {
  const s = site(style)
  // Splayed by the full Aperto (0.40) they pass; 0.38 collides.
  expect(sweep(s, s.clip)).toBeGreaterThan(0.5)
  expect(sweep(s, splay(s, s.clip, 0.4))).toBeLessThan(VOL_EPS)
  expect(sweep(s, splay(s, s.clip, 0.38))).toBeGreaterThan(1e-4)
}

describe("insertion and first layer", () => {
  it("Frame midpoint: the lips need the full Aperto (0.40 clears, 0.38 collides)", () => {
    insertion("frame")
  })
  for (const style of STYLES) {
    it(`deep: ${style}: insertion sweep at 0.38 / 0.40`, { tags: ["deep"] }, () => insertion(style))
  }

  it("a bigger Aperto needs a bigger splay (0.42: 0.40 collides, 0.42 clears)", () => {
    const s = site("frame", { clipAperto: 0.42 })
    expect(sweep(s, splay(s, s.clip, 0.42))).toBeLessThan(VOL_EPS)
    expect(sweep(s, splay(s, s.clip, 0.4))).toBeGreaterThan(1e-4)
  })

  it("+0.09 on both pieces' first 0.20 at the seam: the 0.32 seam chamfers keep the heels apart (without them they collide)", () => {
    const p = plate({ ...SMALL, joinMethod: "clip" })
    const plan = baseplateSplit(p)
    const jp = planJoints(p)
    const pieces = buildBaseplateParts(wasm, p, RES, { select: { pieces: [0, 1], connectors: [] } }).map((x) => own(x.solid))
    const cutters = jp.joints.map((j) => own(jointCutter(wasm, jp.ctx, j, RES)))
    const plain = plan.pieces.map((piece) => own(buildPlateSolid(wasm, p, RES, baseplateMountHoles(p, plan), cutters, undefined, pieceRegion(piece))))
    const heel = (m: Manifold, dx: number) => own(m.add(own(own(m.intersect(box(-8, 8, -84, 84, -1, 0.2))).translate([dx, 0, 0]))))
    expect(interVol(heel(pieces[0], 0.09), heel(pieces[1], -0.09))).toBeLessThan(VOL_EPS)
    expect(interVol(heel(plain[0], 0.09), heel(plain[1], -0.09))).toBeGreaterThan(1)
    const lo = crossings(pieces[1].slice(0.1), 1, 0).filter((x) => Math.abs(x) < 1)
    expect(lo[0]).toBeCloseTo(0.22, 4)
    expect(crossings(pieces[1].slice(0.4), 1, 0).filter((x) => Math.abs(x) < 1)[0]).toBeCloseTo(0, 6)
  })

  it("production clips have a flat, continuous face at the bed end (no stepped bed-end relief)", () => {
    const prod = site("frame")
    expect(r4(uAt(prod, prod.clip, 1.15, -4.99))).toEqual([-2.15, -1.44, 1.44, 2.15])
    expect(r4(uAt(prod, prod.clip, 1.15, -4.6))).toEqual([-2.15, -1.44, 1.44, 2.15])
    const local = own(prod.clip.translate([-prod.j.x, -prod.j.y, 0]))
    const upright = own(local.rotate([90, 0, 0]))
    const bb = upright.boundingBox()
    const atBed = own(upright.slice(bb.min[2] + 0.01))
    const above = own(upright.slice(bb.min[2] + 1.0))
    const mid = own(upright.slice(bb.min[2] + 5.0))
    expect(atBed.area()).toBeCloseTo(above.area(), 6)
    expect(atBed.area()).toBeCloseTo(mid.area(), 6)
  })

  it("optional bed-end relief (bedRelief: true): the end face is inset 0.32 all round, back to the full section 0.32 up", () => {
    const s = site("frame", {}, { ...DEFAULT_SHAPE, bedRelief: true })
    expect(r4(uAt(s, s.clip, 1.15, -4.99))).toEqual([-1.83, -1.76, 1.76, 1.83])
    expect(r4(uAt(s, s.clip, 1.15, -4.6))).toEqual([-2.15, -1.44, 1.44, 2.15])
    const bare = site("frame")
    const removed = own(bare.clip.subtract(s.clip))
    expect(removed.boundingBox().max[1] - s.j.y).toBeCloseTo(-4.68, 6)
    const local = own(bare.clip.translate([-s.j.x, -s.j.y, 0]))
    const again = own(own(bedEndRelief(wasm, local, 5, RES)).translate([s.j.x, s.j.y, 0]))
    expect(vol(own(again.subtract(s.clip))) + vol(own(s.clip.subtract(again)))).toBeLessThan(VOL_EPS)
  })
})

describe("clip validation", () => {
  it("walls, toe, roof and headroom (analytic): 0.71, 0.65, 0.856, 0.198 at C6 defaults; limits refuse with pt-BR messages", () => {
    const w = clipWalls({ clipClearance: 0.1 })
    expect(w.leg).toBeCloseTo(0.71, 9)
    expect(w.toe).toBeCloseTo(0.65, 9)
    expect(w.roof).toBeCloseTo((3.95 - 2.74) * Math.SQRT1_2, 6)
    expect(w.wall).toBeCloseTo(0.65, 9)
    expect(w.tenonHalf).toBeCloseTo(0.9, 9)
    expect(w.headroom).toBeCloseTo((2.74 - 2.46) * Math.SQRT1_2, 6)
    expect(clipWalls({ clipClearance: 0.2 }).leg).toBeCloseTo(2.15 - 1.54, 9)

    const ok = { clipSize: 10, minWall: 0.9 }
    const clipParamErrors = (p: Parameters<typeof clipErrors>[0]) => clipErrors(p).map((m) => messageText(m))
    for (const c of [0, 0.08, 0.1, 0.12, 0.2, 0.21]) expect(clipParamErrors({ ...ok, clipClearance: c, clipAperto: 0.4 }), `c ${c}`).toEqual([])
    // 2.15 − 1.56 = 0.59.
    expect(clipParamErrors({ ...ok, clipClearance: 0.22, clipAperto: 0.4 })[0]).toMatch(/parede de 0,59 mm .* menos que o mínimo de 0,6/)
    expect(clipParamErrors({ ...ok, clipClearance: -0.01, clipAperto: 0.4 })[0]).toMatch(/negativa/)
    expect(clipParamErrors({ ...ok, clipClearance: 0.1, clipAperto: -0.01 })[0]).toMatch(/negativo/)
    expect(clipParamErrors({ ...ok, clipClearance: 0.1, clipAperto: 0.44 })[0]).toMatch(/aperto do clipe precisa ficar abaixo de 0,44/)
    expect(clipParamErrors({ ...ok, clipClearance: 0.1, clipAperto: 0.43 })).toEqual([])
    expect(clipParamErrors({ ...ok, minWall: 0.95, clipClearance: 0.1, clipAperto: 0.4 })[0]).toMatch(
      /O trilho do clipe deixa 0,9 mm de encaixe em cada peça .* Baixe a parede mínima para 0,9 mm ou escolha outro método de conexão\./
    )
    expect(clipParamErrors({ ...ok, clipSize: 3.5, clipClearance: 0.1, clipAperto: 0.4 })[0]).toMatch(/pelo menos 4 mm de lado/)
    expect(clipParamErrors({ ...ok, clipSize: 4, clipClearance: 0.1, clipAperto: 0.4 })).toEqual([])
    expect(messageText(clipErrors({ ...ok, clipSize: 3.5, clipClearance: 0.1, clipAperto: 0.4 })[0], "en")).toBe("The clip needs at least 4 mm per side.")
  })

  it("puts clips only at the centre of each cell crossed by a cut, including on a padded plate", () => {
    const p = plate({ cellsX: 4, cellsY: 4, fitWidth: 190, fitDepth: 190, splitMode: "manual", cutsX: [2], cutsY: [2], joinMethod: "clip" })
    const jp = planJoints(p)
    expect(jp.errors).toEqual([])
    const centres = [-63, -21, 21, 63]
    expect(jp.joints.filter((j) => j.axis === "x").map((j) => [j.kind, j.x, j.y])).toEqual(centres.map((y) => ["midpoint", 0, y]))
    expect(jp.joints.filter((j) => j.axis === "y").map((j) => [j.kind, j.x, j.y])).toEqual(centres.map((x) => ["midpoint", x, 0]))
  })
})

describe("clip export orientation and mesh health", () => {
  /** Normal −Z within 2.6°. */
  function undersides(m: Manifold, above: number): Map<number, number> {
    const z0 = m.boundingBox().min[2]
    const mesh = m.getMesh()
    const P = mesh.vertProperties
    const n = mesh.numProp
    const out = new Map<number, number>()
    for (let i = 0; i < mesh.triVerts.length; i += 3) {
      const v = [0, 1, 2].map((k) => [P[mesh.triVerts[i + k] * n], P[mesh.triVerts[i + k] * n + 1], P[mesh.triVerts[i + k] * n + 2] - z0])
      const a = [v[1][0] - v[0][0], v[1][1] - v[0][1], v[1][2] - v[0][2]]
      const b = [v[2][0] - v[0][0], v[2][1] - v[0][1], v[2][2] - v[0][2]]
      const c = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
      const len = Math.hypot(c[0], c[1], c[2])
      if (len < 1e-12 || c[2] / len > -0.999) continue
      const z = Math.round(((v[0][2] + v[1][2] + v[2][2]) / 3) * 100) / 100
      if (z > above) out.set(z, (out.get(z) ?? 0) + len / 2)
    }
    return out
  }

  it("printed on end, no clip has any overhanging horizontal face above the build plate (continuous C-profile)", () => {
    for (const style of STYLES) {
      const p = plate({ ...SMALL, style, magnetHoles: false, joinMethod: "clip" })
      const jp = planJoints(p)
      const j = jp.joints[0]
      const [m] = jointInserts(wasm, jp.ctx, [j], RES, { orient: "print" })
      own(m)
      expect(undersides(m, 0.01).size, `${style}`).toBe(0)
    }
  })

  it("exported base pieces + clips are closed manifolds, single connected components, fast weld path, standing flat on z = 0", () => {
    for (const style of STYLES) {
      const p = plate({ ...SMALL, style, magnetHoles: false, joinMethod: "clip" })
      const ps = buildBaseplateParts(wasm, p, RES)
      for (const x of ps) own(x.solid)
      expect(ps.filter((x) => x.role === "piece")).toHaveLength(2)
      const clips = ps.filter((x) => x.role === "connector")
      expect(clips).toHaveLength(2)
      for (const part of ps) {
        const comps = part.solid.decompose()
        expect(comps, `${style} ${part.name}`).toHaveLength(1)
        for (const comp of comps) comp.delete()
        const { mesh, warning } = exportMesh(part.solid, wasm, "operations")
        expect(warning, `${style} ${part.name}`).toBeUndefined()
        expect(isClosedManifold(mesh), `${style} ${part.name}`).toBe(true)
      }
      for (const c of clips) {
        const bb = c.solid.boundingBox()
        const size = [0, 1, 2].map((k) => bb.max[k] - bb.min[k])
        // x = u (4.30 at midpoints), y = h, z = v (10 along the seam).
        expect(size[1], c.name).toBeCloseTo(3.65, 6)
        expect(size[2], c.name).toBeCloseTo(10, 6)
        expect(size[0], c.name).toBeCloseTo(4.3, 6)
        const first = c.solid.slice(bb.min[2] + 0.01)
        const above = c.solid.slice(bb.min[2] + 1.0)
        const mid = c.solid.slice(bb.min[2] + 5.0)
        expect(first.area()).toBeCloseTo(above.area(), 6)
        expect(first.area()).toBeCloseTo(mid.area(), 6)
        first.delete()
        above.delete()
        mid.delete()
        expect(c.transform![11]).toBeCloseTo(-bb.min[2], 9)
      }
    }
  })
})
