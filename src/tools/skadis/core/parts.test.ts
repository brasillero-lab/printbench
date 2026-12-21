import type { Manifold, ManifoldToplevel } from "manifold-3d"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { loadFont } from "@/shared/text/fonts"
import { slotTemplate } from "./board"
import { buildBoard, buildInstalled, toPrint } from "./build"
import { RESOLUTION } from "./conventions"
import { LABEL_FONT } from "./label"
import { DEFAULT_CUP, DEFAULT_FIT, DEFAULT_HOOK, DEFAULT_SHELF, type Accessory } from "./params"
import { installedBounds } from "./parts"
import { bedBasis, printSize } from "./placement"

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
  await loadFont(LABEL_FONT)
})

const owned: { delete(): void }[] = []
afterAll(() => owned.splice(0).forEach((m) => m.delete()))
const own = <T extends { delete(): void }>(m: T): T => (owned.push(m), m)

const area = (m: Manifold, z: number) => own(m.slice(z)).area()

const HOOK: Accessory = { kind: "hook", fit: DEFAULT_FIT, hook: DEFAULT_HOOK }
const TEST: Accessory = { kind: "test", fit: DEFAULT_FIT }
const CUP: Accessory = { kind: "cup", fit: DEFAULT_FIT, cup: DEFAULT_CUP }
const SHELF: Accessory = { kind: "shelf", fit: DEFAULT_FIT, shelf: DEFAULT_SHELF }

// Default fit: q = 6,08972, so the body's top sits at z = −q + 5 + 3 = 1,91028. Values from the design.
describe("installed solids", () => {
  it("hook: one genus-0 solid; slices through the arm and through the tongue", () => {
    const m = own(buildInstalled(wasm, HOOK, "export"))
    expect(m.status()).toBe("NoError")
    expect(m.genus()).toBe(0)
    expect(m.decompose().map(own)).toHaveLength(1)
    // Arm from the tip to the plate (35) plus the foot (3), 4,5 wide.
    expect(area(m, -9.1)).toBeCloseTo(38 * 4.5, 3)
    // Plate and tongue (−3 … 8,5) plus the tip (6), below its rounded top.
    expect(area(m, -3)).toBeCloseTo((11.5 + 6) * 4.5, 3)
    // Above the plate, only the tip's rounded top.
    expect(area(m, 1.95)).toBeGreaterThan(0)
    expect(area(m, 1.95)).toBeLessThan(6 * 4.5)
  })

  it("hook tip: its top keeps a 1,2 mm flat between the rounds; the rounds reach R2 from a 5,2 mm arm", () => {
    // Land = a − 2·min(2, (a − 1,2) / 2): 1,2 with a 4 mm arm, 1,5 with 5,5, 6 with 10. A 20 mm tip puts its top
    // above the plate, so a slice just under it holds only the tip.
    for (const [a, land] of [
      [4, 1.2],
      [5.5, 1.5],
      [10, 6],
    ]) {
      const hook: Accessory = { kind: "hook", fit: DEFAULT_FIT, hook: { reach: 35, tipHeight: 20, armThickness: a } }
      const m = own(buildInstalled(wasm, hook, "export"))
      const ys = own(m.slice(-14 + a + 20 - 1e-4))
        .toPolygons()
        .flat()
        .map(([, y]) => y)
      expect(Math.max(...ys) - Math.min(...ys), `arm ${a}`).toBeCloseTo(land, 2)
    }
  })

  it("cup: open shell with a floor; the tongues stick out behind the back wall", () => {
    const m = own(buildInstalled(wasm, CUP, "export"))
    expect(m.status()).toBe("NoError")
    expect(m.genus()).toBe(0)
    // 75 × 60, R4 outside; 70,2 × 55,2, R1,6 inside.
    const outer = 75 * 60 - (4 - Math.PI) * 16
    const inner = 70.2 * 55.2 - (4 - Math.PI) * 1.6 ** 2
    expect(area(m, -30)).toBeCloseTo(outer - inner, 0)
    // Each tongue adds its 8,5 mm behind the wall.
    expect(area(m, -3)).toBeCloseTo(outer - inner + 2 * 8.5 * 4.5, 0)
    // In the 2,8 mm floor.
    expect(area(m, 1.91028 - 70 + 1)).toBeCloseTo(outer, 0)
  })

  it("shelf: plate, floor, lip and two ribs as one solid", () => {
    const m = own(buildInstalled(wasm, SHELF, "export"))
    expect(m.status()).toBe("NoError")
    expect(m.genus()).toBe(0)
    const bottom = 1.91028 - 35
    expect(area(m, bottom + 1)).toBeCloseTo(110 * 65, 3)
    // Above the ribs (3 below the top) and the tongues: only the 4 mm plate.
    expect(area(m, 1.91028 - 1)).toBeCloseTo(110 * 4, 3)
    // Just above the floor: plate, lip and the two ribs at full depth (25 + 2 into the plate, 3 wide).
    expect(area(m, bottom + 4.01)).toBeCloseTo(110 * 4 + 110 * 3 + 2 * 3 * 25, 0)
  })

  it("test piece: the label is engraved 0,6 mm into the face that prints up, and only there", () => {
    const m = own(buildInstalled(wasm, TEST, "export"))
    expect(m.status()).toBe("NoError")
    expect(m.genus()).toBe(0)
    const laid = own(toPrint(buildInstalled(wasm, TEST, "export"), TEST))
    // 14 × 24 tab with R2 front corners, plus the tongue and foot outside the board face.
    const profile = 14 * 24 - 2 * (1 - Math.PI / 4) * 4 + 8.5 * 5 + 3 * 6
    expect(area(laid, 0.3)).toBeCloseTo(profile, 1)
    expect(area(laid, 4.5 - 0.3)).toBeLessThan(profile - 10)
    expect(area(laid, 4.5 - 0.7)).toBeCloseTo(profile, 1)
  })

  it("analytic bounds match the solids, installed and laid for print", () => {
    const fits = [DEFAULT_FIT, { thickness: 4.5, tongueWidth: 4.8, clearance: 0.7 }]
    for (const fit of fits) {
      const accs: Accessory[] = [
        { kind: "hook", fit, hook: { reach: 65, tipHeight: 20, armThickness: 10 } },
        { kind: "hook", fit, hook: { reach: 15, tipHeight: 5, armThickness: 4 } },
        { kind: "test", fit },
        { kind: "cup", fit, cup: { ...DEFAULT_CUP, width: 130, cornerRadius: 8 } },
        { kind: "shelf", fit, shelf: { ...DEFAULT_SHELF, lipHeight: 0 } },
      ]
      for (const acc of accs) {
        const m = own(buildInstalled(wasm, acc, "preview"))
        const bb = m.boundingBox()
        const ab = installedBounds(acc)
        for (let k = 0; k < 3; k++) {
          expect(bb.min[k], `${acc.kind} min ${k}`).toBeCloseTo(ab.min[k], 6)
          expect(bb.max[k], `${acc.kind} max ${k}`).toBeCloseTo(ab.max[k], 6)
        }
        const laid = own(toPrint(buildInstalled(wasm, acc, "preview"), acc))
        const pb = laid.boundingBox()
        const size = printSize(acc)
        for (let k = 0; k < 3; k++) expect(pb.max[k] - pb.min[k]).toBeCloseTo(size[k], 6)
        expect(pb.min[2]).toBeCloseTo(0, 6)
        expect(pb.min[0] + pb.max[0]).toBeCloseTo(0, 6)
        expect(pb.min[1] + pb.max[1]).toBeCloseTo(0, 6)
      }
    }
  })

  it("each print orientation is a proper rotation: orthonormal rows, determinant 1", () => {
    for (const acc of [HOOK, TEST, CUP, SHELF]) {
      const [a, b, c] = bedBasis(acc)
      const dot = (u: readonly number[], v: readonly number[]) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2]
      expect([dot(a, a), dot(b, b), dot(c, c), dot(a, b), dot(b, c), dot(a, c)]).toEqual([1, 1, 1, 0, 0, 0])
      const det = a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])
      expect(det, acc.kind).toBe(1)
    }
  })

  it("the hook lies on its side for print: 4,5 mm tall, profile on the bed", () => {
    expect(printSize(HOOK)).toEqual([16, 43.5, 4.5])
    expect(printSize(CUP)).toEqual([75, 68.5, 70])
  })
})

describe("board patch", () => {
  it("the slot template holds the nominal capsule and strays at most 0,002 mm from it at export resolution", () => {
    // Capsule: R2,5 about the axis from (0, −5) to (0, 5). Edges tangent to the arcs at 4,5° steps put the vertices
    // at 2,5 / cos 2,25° = 2,50193.
    const fromAxis = ([x, z]: readonly number[]) => Math.hypot(x, z - Math.max(-5, Math.min(5, z)))
    const pts = slotTemplate(wasm, RESOLUTION.export)
    expect(Math.max(...pts.map(fromAxis))).toBeCloseTo(2.50193, 5)
    let closest = Infinity
    pts.forEach((p, i) => {
      const q = pts[(i + 1) % pts.length]
      for (let k = 0; k <= 64; k++) closest = Math.min(closest, fromAxis([p[0] + ((q[0] - p[0]) * k) / 64, p[1] + ((q[1] - p[1]) * k) / 64]))
    })
    expect(closest).toBeGreaterThan(2.5 - 1e-9)
    expect(closest).toBeLessThan(2.5 + 1e-9)
  })

  it("is T thick with slots on the engaged ones and none cut by the edge", () => {
    const board = own(buildBoard(wasm, CUP, "export", 30))
    const bb = board.boundingBox()
    expect(bb.min[1]).toBeCloseTo(0, 9)
    expect(bb.max[1]).toBeCloseTo(5.2, 9)
    expect(board.genus()).toBeGreaterThan(10)
    // A slot at each tongue (x = ±20) in the row through the centre: the slice at the slot centre's height is open there.
    const section = own(own(board.rotate([90, 0, 0])).slice(2.6))
    const holeAt = (x: number) =>
      section.toPolygons().some((poly) => poly.length > 4 && poly.every(([px, py]) => Math.abs(px - x) < 3.2 && Math.abs(py) < 8))
    expect(holeAt(20)).toBe(true)
    expect(holeAt(-20)).toBe(true)
    expect(holeAt(0)).toBe(false)
  })

  it("stays one shell when a slot's polygonal cap reaches the patch edge", () => {
    // A 11,5 mm tip puts the patch top at z = 27,5, the nominal top of a slot row; the polygon overshoots it.
    const hook: Accessory = { kind: "hook", fit: DEFAULT_FIT, hook: { ...DEFAULT_HOOK, tipHeight: 11.5 } }
    for (const quality of ["preview", "export"] as const) {
      const board = own(buildBoard(wasm, hook, quality))
      expect(board.decompose().map(own)).toHaveLength(1)
    }
  })
})
