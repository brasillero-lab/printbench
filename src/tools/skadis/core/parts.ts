import type { CrossSection, Manifold, ManifoldToplevel, Vec2 } from "manifold-3d"

import type { Scope } from "@/shared/geometry/scope"
import { roundedRectPoints, type Resolution } from "@/shared/geometry/shapes"
import {
  BACK_PLATE,
  BEARING_BOTTOM,
  BODY_ABOVE_TONGUE,
  CUP_SPACING,
  FOOT_THICKNESS,
  HOOK_FILLET,
  HOOK_TIP_LAND,
  SHELF_LIP_THICKNESS,
  SHELF_PLATE,
  SHELF_PLATE_HEIGHT,
  SHELF_RIB_DEPTH,
  SHELF_RIB_DROP,
  SHELF_RIB_THICKNESS,
  TEST_TAB_DEPTH,
  TEST_TAB_HEIGHT,
} from "./conventions"
import { extrudeAcrossX, footDepth, STRAIGHT, tongueSection, tongueTemplate, tongueTop } from "./engagement"
import { roundCorners } from "./outline"
import type { Accessory, CupSettings, FitSettings, HookSettings, ShelfSettings } from "./params"

/** z of the body's top face: the same margin above the tongue on every accessory. */
export function bodyTop(fit: FitSettings): number {
  return tongueTop(fit) + BODY_ABOVE_TONGUE
}

/** x of each engaged slot's centre. */
export function engagedSlots(acc: Accessory): number[] {
  switch (acc.kind) {
    case "hook":
    case "test":
      return [0]
    case "cup":
      return [-CUP_SPACING / 2, CUP_SPACING / 2]
    case "shelf":
      return [-acc.shelf.spacing / 2, acc.shelf.spacing / 2]
  }
}

export interface Bounds {
  min: [number, number, number]
  max: [number, number, number]
}

/** Installed bounds, from the parameters alone. */
export function installedBounds(acc: Accessory): Bounds {
  const { fit } = acc
  const back = footDepth(fit) + FOOT_THICKNESS
  const top = bodyTop(fit)
  const w = fit.tongueWidth / 2
  switch (acc.kind) {
    case "hook": {
      const { reach, armThickness, tipHeight } = acc.hook
      return { min: [-w, -reach, BEARING_BOTTOM], max: [w, back, Math.max(top, BEARING_BOTTOM + armThickness + tipHeight)] }
    }
    case "test":
      return { min: [-w, -TEST_TAB_DEPTH, top - TEST_TAB_HEIGHT], max: [w, back, top] }
    case "cup":
      return { min: [-acc.cup.width / 2, -acc.cup.depth, top - acc.cup.height], max: [acc.cup.width / 2, back, top] }
    case "shelf":
      return { min: [-acc.shelf.width / 2, -acc.shelf.depth, top - SHELF_PLATE_HEIGHT], max: [acc.shelf.width / 2, back, top] }
  }
}

/** Back plate down to the bearing line, an arm forward along its bottom, a tip rising at the front. */
function hookSection(wasm: ManifoldToplevel, fit: FitSettings, hook: HookSettings, res: Resolution, s: Scope): CrossSection {
  const { reach, armThickness: a, tipHeight: h } = hook
  const zb = BEARING_BOTTOM
  const top = bodyTop(fit)
  const tip = Math.min(HOOK_FILLET, (a - HOOK_TIP_LAND) / 2)
  const corners: [Vec2, number][] = [
    [[0, zb], 0],
    [[0, top], 0],
    [[-BACK_PLATE, top], 0],
    [[-BACK_PLATE, zb + a], HOOK_FILLET],
    [[-reach + a, zb + a], HOOK_FILLET],
    [[-reach + a, zb + a + h], tip],
    [[-reach, zb + a + h], tip],
    [[-reach, zb], 0],
  ]
  const outline = roundCorners(
    corners.map(([p]) => p),
    corners.map(([, r]) => r),
    res
  )
  const body = s.own(new wasm.CrossSection([outline]))
  return s.own(s.own(body.add(tongueSection(wasm, fit, s))).simplify(STRAIGHT))
}

/** The test piece before its label: a grip tab whose back face is the bearing plate. */
export function testSection(wasm: ManifoldToplevel, fit: FitSettings, res: Resolution, s: Scope): CrossSection {
  const top = bodyTop(fit)
  const bottom = top - TEST_TAB_HEIGHT
  const tab = roundCorners(
    [
      [0, bottom],
      [0, top],
      [-TEST_TAB_DEPTH, top],
      [-TEST_TAB_DEPTH, bottom],
    ],
    [0, 0, HOOK_FILLET, HOOK_FILLET],
    res
  )
  const body = s.own(new wasm.CrossSection([tab]))
  return s.own(s.own(body.add(tongueSection(wasm, fit, s))).simplify(STRAIGHT))
}

function buildHook(wasm: ManifoldToplevel, fit: FitSettings, hook: HookSettings, res: Resolution, s: Scope): Manifold {
  const w = fit.tongueWidth / 2
  return extrudeAcrossX(hookSection(wasm, fit, hook, res, s), -w, w, s)
}

function placedTongues(wasm: ManifoldToplevel, fit: FitSettings, xs: readonly number[], s: Scope): Manifold[] {
  const template = s.own(tongueTemplate(wasm, fit, s))
  return xs.map((x) => s.own(template.translate([x, 0, 0])))
}

function buildCup(wasm: ManifoldToplevel, fit: FitSettings, cup: CupSettings, res: Resolution, s: Scope): Manifold {
  const { CrossSection } = wasm
  const bottom = bodyTop(fit) - cup.height
  const outer = s.own(new CrossSection([roundedRectPoints(cup.width, cup.depth, cup.cornerRadius, res)]))
  // The inward offset of the footprint by the wall: its corners turn sharp once the wall reaches the radius.
  const inner = s.own(
    new CrossSection([roundedRectPoints(cup.width - 2 * cup.wall, cup.depth - 2 * cup.wall, Math.max(0, cup.cornerRadius - cup.wall), res)])
  )
  const ring = s.own(outer.subtract(inner))
  const walls = s.own(s.own(ring.extrude(cup.height)).translate([0, -cup.depth / 2, bottom]))
  // The floor fills the ring's opening: a slab over the whole footprint would also share the walls' outer faces,
  // and that coplanar contact doubles the union's cost.
  const floor = s.own(s.own(inner.extrude(cup.floor)).translate([0, -cup.depth / 2, bottom]))
  const body = s.own(wasm.Manifold.union([walls, floor, ...placedTongues(wasm, fit, [-CUP_SPACING / 2, CUP_SPACING / 2], s)]))
  // As one original, the seams the union leaves on the shared bottom face collapse.
  return s.own(body.asOriginal()).simplify(STRAIGHT)
}

function buildShelf(wasm: ManifoldToplevel, fit: FitSettings, shelf: ShelfSettings, s: Scope): Manifold {
  const top = bodyTop(fit)
  const bottom = top - SHELF_PLATE_HEIGHT
  const floorTop = bottom + shelf.floor
  const front = -shelf.depth
  const lip: Vec2[] =
    shelf.lipHeight > 0
      ? [
          [front + SHELF_LIP_THICKNESS, floorTop],
          [front + SHELF_LIP_THICKNESS, floorTop + shelf.lipHeight],
          [front, floorTop + shelf.lipHeight],
        ]
      : [[front, floorTop]]
  const profile: Vec2[] = [[0, bottom], [0, top], [-SHELF_PLATE, top], [-SHELF_PLATE, floorTop], ...lip, [front, bottom]]
  const half = shelf.width / 2
  const body = extrudeAcrossX(s.own(new wasm.CrossSection([profile])), -half, half, s)

  const ribTop = top - SHELF_RIB_DROP
  const ribDepth = Math.min(SHELF_RIB_DEPTH, shelf.depth - SHELF_PLATE - SHELF_LIP_THICKNESS - 3)
  // Reaches 2 mm into the plate and 1 mm into the floor, so the union is volumetric.
  const rib = s.own(
    new wasm.CrossSection([
      [
        [-SHELF_PLATE - ribDepth, floorTop - 1],
        [-SHELF_PLATE + 2, floorTop - 1],
        [-SHELF_PLATE + 2, ribTop],
        [-SHELF_PLATE, ribTop],
        [-SHELF_PLATE - ribDepth, floorTop],
      ],
    ])
  )
  const xs = engagedSlots({ kind: "shelf", fit, shelf })
  const ribTemplate = extrudeAcrossX(rib, -SHELF_RIB_THICKNESS / 2, SHELF_RIB_THICKNESS / 2, s)
  s.own(ribTemplate)
  const ribs = xs.map((x) => s.own(ribTemplate.translate([x, 0, 0])))
  return wasm.Manifold.union([s.own(body), ...ribs, ...placedTongues(wasm, fit, xs, s)])
}

/** The accessory in the installed frame, without the test piece's label (see `label.ts`). */
export function buildInstalledBody(wasm: ManifoldToplevel, acc: Accessory, res: Resolution, s: Scope): Manifold {
  switch (acc.kind) {
    case "hook":
      return buildHook(wasm, acc.fit, acc.hook, res, s)
    case "test": {
      const w = acc.fit.tongueWidth / 2
      return extrudeAcrossX(testSection(wasm, acc.fit, res, s), -w, w, s)
    }
    case "cup":
      return buildCup(wasm, acc.fit, acc.cup, res, s)
    case "shelf":
      return buildShelf(wasm, acc.fit, acc.shelf, s)
  }
}
