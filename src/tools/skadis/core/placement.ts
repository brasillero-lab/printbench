import type { Mat4 } from "manifold-3d"

import type { BoardPatch } from "./board"
import { BOARD_MARGIN, SLOT_PITCH } from "./conventions"
import type { Accessory } from "./params"
import { engagedSlots, installedBounds, type Bounds } from "./parts"

type Axis = readonly [number, number, number]

/** A rotation from the installed frame to the bed's: row i is the installed direction that becomes the bed's axis i. */
export type BedBasis = readonly [Axis, Axis, Axis]

const UPRIGHT: BedBasis = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
]

// The profile on the bed: the +x face prints up, and the bed's x runs down the installed z.
const ON_SIDE: BedBasis = [
  [0, 0, -1],
  [0, 1, 0],
  [1, 0, 0],
]

/** The hook and the test piece print on their side (profile on the bed); the cup and shelf print upright. */
export function printsOnSide(acc: Accessory): boolean {
  return acc.kind === "hook" || acc.kind === "test"
}

export function bedBasis(acc: Accessory): BedBasis {
  return printsOnSide(acc) ? ON_SIDE : UPRIGHT
}

function rotatedBounds(basis: BedBasis, b: Bounds): Bounds {
  const min: [number, number, number] = [0, 0, 0]
  const max: [number, number, number] = [0, 0, 0]
  basis.forEach((row, i) => {
    row.forEach((c, k) => {
      const lo = c * b.min[k]
      const hi = c * b.max[k]
      min[i] += Math.min(lo, hi)
      max[i] += Math.max(lo, hi)
    })
  })
  return { min, max }
}

/** Bounds in print orientation, before centring. */
export function printBounds(acc: Accessory): Bounds {
  return rotatedBounds(bedBasis(acc), installedBounds(acc))
}

/** Print-orientation size (mm): x and y on the bed, z up. */
export function printSize(acc: Accessory): [number, number, number] {
  const b = printBounds(acc)
  return [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]]
}

/** Moves bounds to centred in XY with the bottom on z = 0. */
export function centring(b: Bounds): [number, number, number] {
  return [-(b.min[0] + b.max[0]) / 2, -(b.min[1] + b.max[1]) / 2, -b.min[2]]
}

/** Installed frame to the bed: the basis, then centred in XY with the bottom on z = 0. */
export function printMatrix(acc: Accessory): Mat4 {
  const [bx, by, bz] = bedBasis(acc)
  const [tx, ty, tz] = centring(printBounds(acc))
  // Column-major: column k is where the installed axis k lands.
  return [bx[0], by[0], bz[0], 0, bx[1], by[1], bz[1], 0, bx[2], by[2], bz[2], 0, tx, ty, tz, 1]
}

/** The board patch behind an accessory, in the installed frame, with slots on the engaged ones. */
export function boardPatchFor(acc: Accessory, margin = BOARD_MARGIN): BoardPatch {
  const b = installedBounds(acc)
  const first = engagedSlots(acc)[0]
  return {
    thickness: acc.fit.thickness,
    x0: b.min[0] - margin,
    x1: b.max[0] + margin,
    z0: b.min[2] - margin,
    z1: b.max[2] + margin,
    // The engaged slots sit 40·n apart, so one phase puts a slot at each.
    phase: ((first % SLOT_PITCH) + SLOT_PITCH) % SLOT_PITCH,
  }
}
