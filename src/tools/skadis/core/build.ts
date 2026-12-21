import type { Manifold, ManifoldToplevel } from "manifold-3d"

import { scoped } from "@/shared/geometry/scope"
import { buildBoardPatch } from "./board"
import { BOARD_MARGIN, LABEL_RESOLUTION, RESOLUTION, type Quality } from "./conventions"
import { labelCutter } from "./label"
import type { Accessory } from "./params"
import { buildInstalledBody, installedBounds } from "./parts"
import { boardPatchFor, centring, printMatrix } from "./placement"

/** The finished accessory in the installed frame. The test piece's label needs its font loaded. */
export function buildInstalled(wasm: ManifoldToplevel, acc: Accessory, quality: Quality): Manifold {
  const res = RESOLUTION[quality]
  return scoped((s) => {
    const body = s.own(buildInstalledBody(wasm, acc, res, s))
    if (acc.kind !== "test") return s.keep(body)
    return body.subtract(s.own(labelCutter(wasm, acc.fit, LABEL_RESOLUTION[quality], s)))
  })
}

/** Laid in its print orientation, centred in XY, bottom on z = 0. Takes ownership of `m`. */
export function toPrint(m: Manifold, acc: Accessory): Manifold {
  return scoped((s) => s.own(m).transform(printMatrix(acc)))
}

/** The preview's frame: installed, centred in XY, bottom on z = 0. */
export function previewShift(acc: Accessory): [number, number, number] {
  return centring(installedBounds(acc))
}

export function buildBoard(wasm: ManifoldToplevel, acc: Accessory, quality: Quality, margin = BOARD_MARGIN): Manifold {
  return buildBoardPatch(wasm, boardPatchFor(acc, margin), RESOLUTION[quality])
}
