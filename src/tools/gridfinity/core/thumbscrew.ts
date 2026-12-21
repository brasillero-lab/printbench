import type { Manifold, ManifoldToplevel } from "manifold-3d"

import { scoped } from "@/shared/geometry/scope"
import type { Resolution } from "@/shared/geometry/shapes"
import { THUMBSCREW_MAJOR, THUMBSCREW_PITCH } from "./conventions"
import { basicPitchDiameter, threadedRod, type ThreadSpec } from "./thread"

/**
 * Central thumbscrew (not in the spec). The nut's flanks are offset by `c` along their normal;
 * on a 60° thread that is a radial offset of 2c (normal shift = radial shift · sin 30°).
 */

export const THUMBSCREW: ThreadSpec = {
  major: THUMBSCREW_MAJOR,
  pitch: THUMBSCREW_PITCH,
}

export const nutOffset = (c: number) => 2 * c

/** D + 4c. */
export const nutMajor = (c: number) => THUMBSCREW.major + 2 * nutOffset(c)

/** From 1 mm below the foot to `depth`. */
export function thumbscrewHole(
  wasm: ManifoldToplevel,
  depth: number,
  clearance: number,
  res: Resolution
): Manifold {
  return threadedRod(wasm, THUMBSCREW, -1, depth, nutOffset(clearance), res)
}

export interface ThumbscrewShape {
  /** mm above the head. */
  length: number
  headDiameter: number
  headHeight: number
  /** Across the head bottom; depth half the head. */
  slotWidth: number
}

/** Built in the absolute thread phase, so a screw built where it sits meshes with the hole without turning it. `plain`: a pitch-diameter cylinder instead. */
export function thumbscrewSolid(
  wasm: ManifoldToplevel,
  shape: ThumbscrewShape,
  zHead: number,
  res: Resolution,
  plain: boolean
): Manifold {
  const { Manifold } = wasm
  const top = zHead + shape.headHeight
  const seg = 4 * Math.ceil(360 / res.arcStepDeg / 4)
  return scoped((s) => {
    const r = shape.headDiameter / 2
    const head = s.own(
      s
        .own(Manifold.cylinder(shape.headHeight, r, r, seg))
        .translate([0, 0, zHead])
    )
    const slotDepth = shape.headHeight / 2
    const slot = s.own(
      s
        .own(
          Manifold.cube(
            [shape.headDiameter + 2, shape.slotWidth, slotDepth + 1],
            true
          )
        )
        .translate([0, 0, zHead + (slotDepth - 1) / 2])
    )
    const shank = plain
      ? s.own(
          s
            .own(
              Manifold.cylinder(
                shape.length + 0.5,
                basicPitchDiameter(THUMBSCREW) / 2,
                basicPitchDiameter(THUMBSCREW) / 2,
                seg
              )
            )
            .translate([0, 0, top - 0.5])
        )
      : s.own(
          threadedRod(wasm, THUMBSCREW, top - 0.5, top + shape.length, 0, res)
        )
    return s.keep(s.own(s.own(head.subtract(slot)).add(shank)))
  })
}

/** Nut major diameter, from 1 mm inside the weight pocket to 1 mm into the receiver opening. */
export function plateThumbscrewHole(
  wasm: ManifoldToplevel,
  pocketDepth: number,
  floor: number,
  clearance: number,
  seg: number
): Manifold {
  const r = nutMajor(clearance) / 2
  const cyl = wasm.Manifold.cylinder(floor - pocketDepth + 2, r, r, seg)
  try {
    return cyl.translate([0, 0, pocketDepth - 1])
  } finally {
    cyl.delete()
  }
}
