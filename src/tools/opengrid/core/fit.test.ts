import type { Manifold, ManifoldToplevel } from "manifold-3d"
import { beforeAll, describe, expect, it } from "vitest"

import { loadKernel } from "@/shared/geometry/kernel"
import { scoped, type Scope } from "@/shared/geometry/scope"
import { overlap } from "../test/slices"
import { buildBoard } from "./board"
import { kitBoard } from "./layout"
import { DEFAULT_BOARD, type BoardVariant } from "./params"
import { buildPeg } from "./peg"
import { buildSnap } from "./snap"

let wasm: ManifoldToplevel

beforeAll(async () => {
  wasm = await loadKernel()
})

const cell = (variant: BoardVariant) => ({ ...DEFAULT_BOARD, variant, columns: 1, rows: 1, cornerChamfers: false, connectorSlots: false, screws: "nenhum" as const })

/** Overlap of the snap with a one-cell board, front faces flush, then moved by (dx, 0, dz). */
function snapInCell(s: Scope, snapVariant: BoardVariant, boardVariant: BoardVariant, clearance = 0.1) {
  const board = s.own(buildBoard(wasm, cell(boardVariant), "export"))
  const snap = s.own(buildSnap(wasm, { kind: "snap", variant: snapVariant, clearance }, "export"))
  const front = (boardVariant === "full" ? 6.8 : 4) - (snapVariant === "full" ? 6.8 : 3.4)
  return (dx: number, dz: number) => overlap(s.own(snap.translate([dx, 0, front + dz])), board)
}

// Measured on the original CAD: seated flush, the nubs sit 0.1 under the board's capture ramp and the lip's 45° corner faces
// rest on the board's front corner bevel. Pulled out, the nubs hit the land; pushed in, the lip hits the bevel.
describe("snap seated in a board cell", () => {
  const pairs: [BoardVariant, BoardVariant][] = [
    ["full", "full"],
    ["lite", "lite"],
    ["lite", "full"],
  ]
  for (const [snapVariant, boardVariant] of pairs) {
    it(`${snapVariant} snap in a ${boardVariant} board: free flush, collides when moved`, () => {
      scoped((s) => {
        const at = snapInCell(s, snapVariant, boardVariant)
        expect(at(0, 0)).toBeLessThan(1e-6)
        expect(at(0, 0.6)).toBeGreaterThan(1)
        expect(at(0, -0.01)).toBeGreaterThan(0.1)
        expect(at(0.15, 0)).toBeGreaterThan(1)
      })
    })
  }

  it("seats flush across the clearance range", () => {
    scoped((s) => {
      // At 0 the flats lie on the land: touching, so only rounding noise overlaps.
      expect(snapInCell(s, "full", "full", 0)(0, 0)).toBeLessThan(1e-4)
      expect(snapInCell(s, "full", "full", 0.3)(0, 0)).toBeLessThan(1e-6)
    })
  })
})

/** Two 2 × 1 boards meeting at y = 0, their facing slots at x = 0. */
function twoBoards(s: Scope, variant: BoardVariant): Manifold {
  const one = s.own(buildBoard(wasm, kitBoard(variant), "export"))
  return wasm.Manifold.union(s.own(one.translate([0, 14, 0])), s.own(one.translate([0, -14, 0])))
}

// Fitting probe on the original CAD: 0 seated, 0 at 0.05 lateral, collision at 0.1 lateral and 0.11 in z.
describe("edge peg across two boards", () => {
  for (const variant of ["full", "lite"] as const) {
    it(`${variant}: free seated in the slot pair, collides when moved`, () => {
      scoped((s) => {
        const boards = s.own(twoBoards(s, variant))
        const peg = s.own(buildPeg(wasm, 0, "export"))
        // Slot z 2.2–4.6 (Full) or 0.6–3.0 (Lite): 0.1 above and below the 2.2 peg.
        const bottom = variant === "full" ? 2.3 : 0.7
        const at = (dx: number, dy: number, dz: number) => overlap(s.own(peg.translate([dx, dy, bottom + dz])), boards)
        expect(at(0, 0, 0)).toBeLessThan(1e-6)
        expect(at(0.05, 0, 0)).toBeLessThan(1e-6)
        expect(at(0, 0.1, 0)).toBeLessThan(1e-6)
        expect(at(0.1, 0, 0)).toBeGreaterThan(0.05)
        expect(at(0, 0, 0.11)).toBeGreaterThan(0.1)
        expect(at(0, 0, -0.11)).toBeGreaterThan(0.1)
      })
    })
  }
})
