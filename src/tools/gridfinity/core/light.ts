/**
 * Weighted cells: the floor is cut through inside the receiver's bottom opening (spec), keeping a pad at each
 * corner, so the receiver walls stand on solid material.
 */
import type { CrossSection, ManifoldToplevel, Vec2 } from "manifold-3d"

import type { Resolution } from "@/shared/geometry/shapes"
import { circleSegments } from "./mount"
import { cellOf, outlineLoops, type PlateGrid } from "./outline"
import { BASEPLATE_PROFILE, HOLE_OFFSET, MAGNET_HOLE_DIAMETER, PITCH, SCREW_HOLE_DIAMETER } from "./spec"

export const LIGHT_OPENING_HALF = PITCH / 2 - (BASEPLATE_PROFILE.lowerChamfer + BASEPLATE_PROFILE.upperChamfer)

export const lightPadRadius = (lightWall: number) => MAGNET_HOLE_DIAMETER / 2 + lightWall

export const lightArmHalf = (lightWall: number) => HOLE_OFFSET - lightPadRadius(lightWall)

export interface Rect2 {
  x0: number
  x1: number
  y0: number
  y1: number
}

const rect = (wasm: ManifoldToplevel, r: Rect2): CrossSection => {
  const sq = wasm.CrossSection.square([r.x1 - r.x0, r.y1 - r.y0])
  try {
    return sq.translate([r.x0, r.y0])
  } finally {
    sq.delete()
  }
}

/** Consumes `cs`. */
function rounded(cs: CrossSection, r: number, seg: number): CrossSection {
  const inner = cs.offset(-r, "Round", 2, seg)
  cs.delete()
  try {
    return inner.offset(r, "Round", 2, seg)
  } finally {
    inner.delete()
  }
}

/** Caller owns it. */
export function lightCellSection(wasm: ManifoldToplevel, lightWall: number, lightRadius: number, res: Resolution): CrossSection {
  const seg = circleSegments(res)
  const h = LIGHT_OPENING_HALF
  const owned: CrossSection[] = []
  const own = (c: CrossSection) => (owned.push(c), c)
  try {
    const opening = own(rect(wasm, { x0: -h, x1: h, y0: -h, y1: h }))
    const far = PITCH / 2 + 1
    const pads = [
      [-1, -1],
      [-1, 1],
      [1, -1],
      [1, 1],
    ].map(([sx, sy]) => {
      const q = own(rect(wasm, { x0: Math.min(sx * HOLE_OFFSET, sx * far), x1: Math.max(sx * HOLE_OFFSET, sx * far), y0: Math.min(sy * HOLE_OFFSET, sy * far), y1: Math.max(sy * HOLE_OFFSET, sy * far) }))
      return own(q.offset(lightPadRadius(lightWall), "Round", 2, seg))
    })
    const kept = own(wasm.CrossSection.union(pads))
    return rounded(opening.subtract(kept), lightRadius, seg)
  } finally {
    for (const c of owned) c.delete()
  }
}

export interface PaddingInput {
  grid: PlateGrid
  cells: readonly number[]
  gridX0: number
  gridY0: number
  lightWall: number
  lightRadius: number
  keep: readonly Rect2[]
  discs: readonly { x: number; y: number; r: number }[]
}

/** Caller owns it. */
export function lightPaddingSection(wasm: ManifoldToplevel, input: PaddingInput, res: Resolution): CrossSection | null {
  const { grid: g, lightWall: lw } = input
  const seg = circleSegments(res)
  const owned: CrossSection[] = []
  const own = (c: CrossSection) => (owned.push(c), c)
  try {
    const parts: CrossSection[] = []
    let outline: CrossSection | null = null
    for (const i of input.cells) {
      const [ix, iy] = cellOf(g, i)
      const sx = [g.xs[ix], input.gridX0 + ix * PITCH, input.gridX0 + (ix + 1) * PITCH, g.xs[ix + 1]]
      const sy = [g.ys[iy], input.gridY0 + iy * PITCH, input.gridY0 + (iy + 1) * PITCH, g.ys[iy + 1]]
      for (let a = 0; a < 3; a++) {
        for (let b = 0; b < 3; b++) {
          if (a === 1 && b === 1) continue
          const r = { x0: sx[a], x1: sx[a + 1], y0: sy[b], y1: sy[b + 1] }
          if (!(r.x1 - r.x0 > 2 * lw && r.y1 - r.y0 > 2 * lw)) continue
          outline ??= own(new wasm.CrossSection(outlineLoops(g, input.cells, res), "Positive"))
          const inside = own(own(rect(wasm, r)).intersect(outline))
          const inset = inside.offset(-lw, "Miter", 2)
          if (inset.isEmpty()) inset.delete()
          else parts.push(own(inset))
        }
      }
    }
    if (!parts.length) return null
    let cut = own(wasm.CrossSection.union(parts))
    const keeps = [
      ...input.keep.map((k) => own(rect(wasm, k))),
      ...input.discs.map((d) => {
        const c = own(wasm.CrossSection.circle(d.r + lw, seg))
        return own(c.translate([d.x, d.y]))
      }),
    ]
    if (keeps.length) cut = own(cut.subtract(own(wasm.CrossSection.union(keeps))))
    const out = rounded(cut.translate([0, 0]), input.lightRadius, seg) // a copy: `cut` stays owned
    if (out.isEmpty()) {
      out.delete()
      return null
    }
    return out
  } finally {
    for (const c of owned) c.delete()
  }
}

function slotPoints(p: { weightSlotWidth: number; weightSlotLength: number; weightSlotOffset: number }, seg: number): Vec2[] {
  const r = p.weightSlotWidth / 2
  const y0 = p.weightSlotOffset - p.weightSlotLength / 2
  const y1 = p.weightSlotOffset + p.weightSlotLength / 2
  const pts: Vec2[] = [
    [-r, y0],
    [r, y0],
  ]
  for (let i = 0; i < seg; i++) {
    const a = (2 * Math.PI * i) / seg
    pts.push([r * Math.cos(a), y1 + r * Math.sin(a)])
  }
  return pts
}

export interface CellSavingInput {
  weightedFloor: number
  lightWall: number
  lightRadius: number
  weightPocketSize: number
  weightPocketDepth: number
  weightSlotWidth: number
  weightSlotLength: number
  weightSlotOffset: number
  weightSlotDepth: number
  magnetHoles: boolean
  magnetDepth: number
  screwHoles: boolean
}

/** mm³, against the same cell with its weight pocket and slots; band cutters are united so overlaps count once. */
export function cellSaving(wasm: ManifoldToplevel, p: CellSavingInput, res: Resolution): number {
  const seg = circleSegments(res)
  const owned: CrossSection[] = []
  const own = (c: CrossSection) => (owned.push(c), c)
  try {
    const F = p.weightedFloor
    const cut = own(lightCellSection(wasm, p.lightWall, p.lightRadius, res))
    const h = p.weightPocketSize / 2
    const pocket = own(rect(wasm, { x0: -h, x1: h, y0: -h, y1: h }))
    const slot = own(wasm.CrossSection.hull([[slotPoints(p, seg)]]))
    const slots = own(wasm.CrossSection.union([0, 90, 180, 270].map((d) => own(slot.rotate(d)))))
    const discs = (r: number) =>
      own(
        wasm.CrossSection.union(
          [
            [-1, -1],
            [-1, 1],
            [1, -1],
            [1, 1],
          ].map(([sx, sy]) => own(own(wasm.CrossSection.circle(r, seg)).translate([sx * HOLE_OFFSET, sy * HOLE_OFFSET])))
        )
      )
    const magnets = p.magnetHoles ? discs(MAGNET_HOLE_DIAMETER / 2) : null
    const screws = p.screwHoles ? discs(SCREW_HOLE_DIAMETER / 2) : null
    const clip = (z: number) => Math.min(Math.max(z, 0), F)
    const breaks = [...new Set([0, clip(p.weightSlotDepth), clip(p.weightPocketDepth), p.magnetHoles ? clip(F - p.magnetDepth) : 0, F])].sort((a, b) => a - b)
    let saved = 0
    for (let k = 0; k + 1 < breaks.length; k++) {
      const z = (breaks[k] + breaks[k + 1]) / 2
      const holes = [...(magnets && z > F - p.magnetDepth ? [magnets] : []), ...(screws ? [screws] : [])]
      const light = own(wasm.CrossSection.union([cut, ...holes]))
      const ref = own(wasm.CrossSection.union([...(z < p.weightPocketDepth ? [pocket] : []), ...(z < p.weightSlotDepth ? [slots] : []), ...holes, own(wasm.CrossSection.square([0, 0]))]))
      saved += (light.area() - ref.area()) * (breaks[k + 1] - breaks[k])
    }
    return saved
  } finally {
    for (const c of owned) c.delete()
  }
}
