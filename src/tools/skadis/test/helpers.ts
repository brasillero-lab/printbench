import type { Manifold, ManifoldToplevel } from "manifold-3d"

import { buildBoardPatch } from "../core/board"
import { boardPatchFor } from "../core/placement"
import { RESOLUTION } from "../core/conventions"
import type { Accessory } from "../core/params"

/** A board patch with real capsule slots (thickness T) wide enough to hold the whole accessory and its path in. */
export function boardFor(wasm: ManifoldToplevel, acc: Accessory): Manifold {
  return buildBoardPatch(wasm, boardPatchFor(acc, 30), RESOLUTION.export)
}

/** mm³ of the part, moved by (dy, dz) from its seat, inside the board. */
export function overlap(part: Manifold, board: Manifold, dy = 0, dz = 0): number {
  const moved = part.translate([0, dy, dz])
  const both = moved.intersect(board)
  try {
    return both.volume()
  } finally {
    both.delete()
    moved.delete()
  }
}
