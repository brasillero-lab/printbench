import type { Manifold, ManifoldToplevel, Vec2 } from "manifold-3d"

import { scoped } from "@/shared/geometry/scope"
import { arcSteps, type Resolution } from "@/shared/geometry/shapes"
import { ROW_OFFSET, ROW_STEP, SLOT_END_RADIUS, SLOT_HEIGHT } from "./conventions"

export interface BoardPatch {
  thickness: number
  /** Installed x and z bounds of the patch. */
  x0: number
  x1: number
  z0: number
  z1: number
  /** x of a slot in the row through z = 0. */
  phase: number
}

/**
 * The slot template in (x, z), centred: the hull of two polygons whose edges are tangent to the end arcs, with a
 * vertex on each side's centre line. It contains the nominal capsule, so a part touching the true arc reads zero
 * overlap and any overlap found is a real collision.
 */
export function slotTemplate(wasm: ManifoldToplevel, res: Resolution): Vec2[] {
  const { CrossSection } = wasm
  const r = SLOT_END_RADIUS
  const reach = SLOT_HEIGHT / 2 - r
  const sides = 2 * arcSteps(180, r, res)
  return scoped((s) => {
    const end = s.own(CrossSection.circle(r / Math.cos(Math.PI / sides), sides))
    const top = s.own(end.translate([0, reach]))
    const bottom = s.own(end.translate([0, -reach]))
    return s.own(CrossSection.hull([top, bottom])).toPolygons()[0]
  })
}

const indices = (lo: number, hi: number) => Array.from({ length: Math.max(0, hi - lo + 1) }, (_, k) => lo + k)

/**
 * Centres of the slots lying wholly inside the patch, in (x, z). The slots fill a ROW_OFFSET × ROW_STEP lattice
 * wherever the column and row indices share parity (the row offset is half the pitch).
 */
export function slotCentres(p: BoardPatch, halfWidth: number, halfHeight: number): Vec2[] {
  const cols = indices(Math.ceil((p.x0 + halfWidth - p.phase) / ROW_OFFSET), Math.floor((p.x1 - halfWidth - p.phase) / ROW_OFFSET))
  const rows = indices(Math.ceil((p.z0 + halfHeight) / ROW_STEP), Math.floor((p.z1 - halfHeight) / ROW_STEP))
  return rows.flatMap((j) => cols.filter((c) => (c - j) % 2 === 0).map((c): Vec2 => [p.phase + c * ROW_OFFSET, j * ROW_STEP]))
}

/** A patch of the board, front face on y = 0, back face on y = thickness. */
export function buildBoardPatch(wasm: ManifoldToplevel, p: BoardPatch, res: Resolution): Manifold {
  const { CrossSection } = wasm
  return scoped((s) => {
    const slot = slotTemplate(wasm, res)
    const halfWidth = Math.max(...slot.map(([x]) => x))
    const halfHeight = Math.max(...slot.map(([, z]) => z))
    const holes = slotCentres(p, halfWidth, halfHeight).map(([cx, cz]) => slot.map(([x, z]): Vec2 => [x + cx, z + cz]))
    const rect: Vec2[] = [
      [p.x0, p.z0],
      [p.x1, p.z0],
      [p.x1, p.z1],
      [p.x0, p.z1],
    ]
    // The holes are disjoint and inside the rectangle: one even-odd section, no boolean.
    const section = s.own(new CrossSection([rect, ...holes], "EvenOdd"))
    const prism = s.own(section.extrude(p.thickness))
    const down = s.own(prism.translate([0, 0, -p.thickness]))
    // The section's (X, Y) become installed (x, z), and the extrusion's −Z the depth y.
    return down.rotate([90, 0, 0])
  })
}
