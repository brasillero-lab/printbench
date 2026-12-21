import type { Manifold, ManifoldToplevel, Vec2 } from "manifold-3d"

import { formatNumber } from "@/shared/format"
import type { Scope } from "@/shared/geometry/scope"
import type { Resolution } from "@/shared/geometry/shapes"
import type { FontId } from "@/shared/text/fonts"
import { blockContours, layoutText } from "@/shared/text/layout"
import { TEST_ENGRAVE_DEPTH, TEST_TAB_DEPTH, TEST_TAB_HEIGHT, TEST_TEXT_CAP, TEST_TEXT_MARGIN } from "./conventions"
import { extrudeAcrossX } from "./engagement"
import type { FitSettings } from "./params"
import { bodyTop } from "./parts"
import { bedBasis } from "./placement"

export const LABEL_FONT: FontId = "barlow-condensed"

/** L: tongue width, F: the foot's clearance behind the board. */
export function labelLines(fit: FitSettings): [string, string] {
  return [`L${formatNumber(fit.tongueWidth, 2)}`, `F${formatNumber(fit.clearance, 2)}`]
}

/**
 * The label's cutter on the side face that prints up, laid out to read from above on the bed: its lines run along
 * the bed's x and stack along its y. Needs LABEL_FONT loaded.
 */
export function labelCutter(wasm: ManifoldToplevel, fit: FitSettings, res: Resolution, s: Scope): Manifold {
  const [bedX, bedY, up] = bedBasis({ kind: "test", fit })
  if (up[1] !== 0 || up[2] !== 0) throw new Error("labelCutter: a face across x has to print up.")
  const lines = labelLines(fit)
  const room = (axis: readonly number[]) => Math.abs(axis[1]) * TEST_TAB_DEPTH + Math.abs(axis[2]) * TEST_TAB_HEIGHT - 2 * TEST_TEXT_MARGIN
  const first = layoutText(LABEL_FONT, lines, TEST_TEXT_CAP, "center")
  const shrink = Math.min(1, room(bedX) / (first.box.x1 - first.box.x0), room(bedY) / (first.box.y1 - first.box.y0))
  const block = shrink < 1 ? layoutText(LABEL_FONT, lines, TEST_TEXT_CAP * shrink, "center") : first
  const zc = bodyTop(fit) - TEST_TAB_HEIGHT / 2
  const yc = -TEST_TAB_DEPTH / 2
  // Text (u, v) to the face's (y, z) through the bed axes; a proper rotation keeps the glyph windings.
  const contours = blockContours(LABEL_FONT, block, res, ([u, v]): Vec2 => [yc + u * bedX[1] + v * bedY[1], zc + u * bedX[2] + v * bedY[2]])
  const section = s.own(new wasm.CrossSection(contours, "NonZero"))
  const face = (up[0] * fit.tongueWidth) / 2
  const inward = face - up[0] * TEST_ENGRAVE_DEPTH
  const outward = face + up[0] * 0.5
  return extrudeAcrossX(section, Math.min(inward, outward), Math.max(inward, outward), s)
}
