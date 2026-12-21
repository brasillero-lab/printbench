import type { Manifold, ManifoldToplevel } from "manifold-3d"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { scoped } from "@/shared/geometry/scope"
import { loadFont } from "@/shared/text/fonts"
import { boardFor, overlap } from "../test/helpers"
import { buildInstalled } from "./build"
import { entryLift } from "./engagement"
import { LABEL_FONT } from "./label"
import { DEFAULT_CUP, DEFAULT_FIT, DEFAULT_HOOK, DEFAULT_SHELF, type Accessory, type FitSettings } from "./params"

let wasm: ManifoldToplevel
beforeAll(async () => {
  wasm = await loadKernel()
  await loadFont(LABEL_FONT)
})

const owned: { delete(): void }[] = []
afterAll(() => owned.splice(0).forEach((m) => m.delete()))

function accessories(fit: FitSettings): Accessory[] {
  return [
    { kind: "hook", fit, hook: DEFAULT_HOOK },
    { kind: "test", fit },
    { kind: "cup", fit, cup: DEFAULT_CUP },
    { kind: "shelf", fit, shelf: DEFAULT_SHELF },
  ]
}

function solids(acc: Accessory): { part: Manifold; board: Manifold } {
  const part = buildInstalled(wasm, acc, "export")
  const board = boardFor(wasm, acc)
  owned.push(part, board)
  return { part, board }
}

/** mm³: Float rounding on touching faces, far below any real overlap. */
const TOUCH = 1e-6

/** mm: trims stop this far in front of the board's face, so a body face lying on it isn't kept as a flat sheet. */
const SKIN = 1e-4

/**
 * mm³ of board met while the part, raised by `lift`, is pushed straight in until its body meets the front face.
 * Everything that ends at y > 0 crosses the board's front face on the way, at a fixed (x, z), and the slots run
 * straight through, so the push is clear exactly when that material's shadow along y misses the board.
 */
function pushCollision(part: Manifold, board: Manifold, lift: number, thickness: number): number {
  return scoped((s) => {
    const raised = s.own(part.translate([0, 0, lift]))
    const ahead = s.own(raised.trimByPlane([0, 1, 0], SKIN))
    // y becomes the projection axis, then back: the shadow filling the board's thickness.
    const shadow = s.own(s.own(ahead.rotate([90, 0, 0])).project())
    const sweep = s.own(s.own(shadow.extrude(thickness)).rotate([-90, 0, 0]))
    return s.own(sweep.intersect(board)).volume()
  })
}

/** mm³ of board met while the pushed-in part drops by `lift` onto its seat; only material inside the board's thickness can meet it. */
function dropCollision(part: Manifold, board: Manifold, lift: number, thickness: number): number {
  return scoped((s) => {
    const front = s.own(part.trimByPlane([0, 1, 0], SKIN))
    const inBoard = s.own(front.trimByPlane([0, -1, 0], -thickness))
    // Each piece in the slots is a box, so its sweep along z is the hull of its two ends.
    const sweeps = inBoard.decompose().map((piece) => {
      s.own(piece)
      return s.own(wasm.Manifold.hull([piece, s.own(piece.translate([0, 0, lift]))]))
    })
    return sweeps.reduce((sum, sweep) => sum + s.own(sweep.intersect(board)).volume(), 0)
  })
}

describe("seated on the board (default fit)", () => {
  for (const acc of accessories(DEFAULT_FIT)) {
    const tongues = acc.kind === "cup" || acc.kind === "shelf" ? 2 : 1
    it(`${acc.kind}: no overlap seated; a 1 mm straight pull and a 0,5 mm drop collide`, () => {
      const { part, board } = solids(acc)
      expect(overlap(part, board)).toBeLessThan(TOUCH)
      // Per tongue, the foot against the board's back: 4,5 wide × ~0,7 deep × the board below the slot.
      expect(overlap(part, board, -1, 0)).toBeGreaterThan(15 * tongues)
      // Tongue corners into the lower end arcs.
      expect(overlap(part, board, 0, -0.5)).toBeGreaterThan(0.7 * tongues)
    })
  }
})

describe("the way in is clear: raise by q + 0,5, push in, drop onto the seat", () => {
  it("default fit, every accessory", () => {
    for (const acc of accessories(DEFAULT_FIT)) {
      const { part, board } = solids(acc)
      const lift = entryLift(acc.fit)
      expect(pushCollision(part, board, lift, acc.fit.thickness), `${acc.kind} push`).toBeLessThan(TOUCH)
      expect(dropCollision(part, board, lift, acc.fit.thickness), `${acc.kind} drop`).toBeLessThan(TOUCH)
    }
  })

  it("the push is tight: 0,59 mm of room, so 0,7 mm less lift hits the lower arcs and 0,7 mm more the upper ones", () => {
    const acc: Accessory = { kind: "hook", fit: DEFAULT_FIT, hook: DEFAULT_HOOK }
    const { part, board } = solids(acc)
    const lift = entryLift(acc.fit)
    expect(pushCollision(part, board, lift - 0.7, acc.fit.thickness)).toBeGreaterThan(0.01)
    expect(pushCollision(part, board, lift + 0.7, acc.fit.thickness)).toBeGreaterThan(0.01)
  })

  it("the tightest fit (w 4,8, T 5,8, folga 0,2) on the cup's two tongues", () => {
    const fit = { thickness: 5.8, tongueWidth: 4.8, clearance: 0.2 }
    const { part, board } = solids({ kind: "cup", fit, cup: DEFAULT_CUP })
    const lift = entryLift(fit)
    expect(pushCollision(part, board, lift, fit.thickness)).toBeLessThan(TOUCH)
    expect(dropCollision(part, board, lift, fit.thickness)).toBeLessThan(TOUCH)
    expect(overlap(part, board, -1, 0)).toBeGreaterThan(20)
  })

  const extremes: FitSettings[] = []
  for (const tongueWidth of [4.3, 4.8]) for (const thickness of [4.5, 5.8]) for (const clearance of [0.2, 0.7]) extremes.push({ thickness, tongueWidth, clearance })

  it("every extreme fit × every accessory: clear way in, no overlap seated, pull and drop collide", { tags: ["deep"] }, () => {
    for (const fit of extremes) {
      for (const acc of accessories(fit)) {
        const { part, board } = solids(acc)
        const at = `${acc.kind} ${JSON.stringify(fit)}`
        const lift = entryLift(fit)
        expect(overlap(part, board), at).toBeLessThan(TOUCH)
        expect(pushCollision(part, board, lift, fit.thickness), `${at} push`).toBeLessThan(TOUCH)
        expect(dropCollision(part, board, lift, fit.thickness), `${at} drop`).toBeLessThan(TOUCH)
        expect(overlap(part, board, -1, 0), at).toBeGreaterThan(5)
        expect(overlap(part, board, 0, -0.5), at).toBeGreaterThan(0.1)
      }
    }
  })
})
