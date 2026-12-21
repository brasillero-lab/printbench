/**
 * Local frame of one clip: u across the seam (+X), v along it (+Y), origin on the seam point, h = z − shelf.
 * Only clipClearance (per flank) and clipAperto (per leg) move with the fit; the pocket, roof planes,
 * lip heights and cap outline are fixed.
 */
import { check, texts, type Check } from "./checks"
import type { CrossSection, Manifold, ManifoldToplevel, Vec2 } from "manifold-3d"

import { formatMm, formatNumber } from "@/shared/format"
import { Scope } from "@/shared/geometry/scope"
import { arcSteps, type Resolution } from "@/shared/geometry/shapes"
import { BASEPLATE_OUTER_RADIUS, BASEPLATE_PROFILE } from "./spec"
import { plateFloor, type BaseplateParams } from "./baseplate"
import {
  CLIP_BED_RELIEF,
  CLIP_CREST_BLEND_RADIUS,
  CLIP_CREST_DROP,
  CLIP_END_CLEARANCE,
  CLIP_ENTRY_HALF,
  CLIP_LEG_OUTER,
  CLIP_LIP_HIGH,
  CLIP_LIP_LOW,
  CLIP_MIN_SIZE,
  CLIP_MIN_SPRING_WALL,
  CLIP_NECK_HALF,
  CLIP_NECK_TOP,
  CLIP_POCKET_LOW,
  CLIP_RAIL_TOP,
  CLIP_RAIL_TOP_HALF,
  CLIP_SEAM_CHAMFER,
  CLIP_SHOULDER_HALF,
  CLIP_SHOULDER_HIGH,
  CLIP_SHOULDER_LOW,
  CLIP_SIDE_RELIEF_TOP,
  CLIP_VAULT_APEX,
} from "./conventions"

export type ClipKind = "intersection" | "midpoint" | "padding"

/**
 * Reaches where the receiver's corner fillet (spec) turns 45° from the seam, 4 − 1.85 / √2 = 2.692,
 * so every face it takes from the fillet leans at most 45° when the clip prints on end.
 */
export const INTERSECTION_HALF_WIDTH = BASEPLATE_OUTER_RADIUS - (BASEPLATE_OUTER_RADIUS - BASEPLATE_PROFILE.upperChamfer) * Math.SQRT1_2

export function clipHalfAcross(kind: ClipKind, clipSize: number): number {
  return kind === "intersection" ? Math.min(INTERSECTION_HALF_WIDTH, clipSize / 2) : clipSize / 2
}

/** Cutter overlap so no cut face is coplanar with a face it cuts (numeric handling, not a fit). */
const NUM = 0.01

/** The top of the receiver's lower chamfer. */
export function clipBottom(p: Pick<BaseplateParams, "style" | "weightedFloor" | "profileStart">): number {
  return plateFloor(p) + p.profileStart + BASEPLATE_PROFILE.lowerChamfer
}

export function clipHeight(): number {
  return BASEPLATE_PROFILE.vertical + BASEPLATE_PROFILE.upperChamfer
}

export function pocketHalf(p: Pick<BaseplateParams, "clipSize">): number {
  return p.clipSize / 2 + CLIP_END_CLEARANCE
}

export function pocketHalfAcross(p: Pick<BaseplateParams, "clipSize">, kind: ClipKind): number {
  return clipHalfAcross(kind, p.clipSize) + CLIP_END_CLEARANCE
}

export const VAULT_APEX = CLIP_VAULT_APEX

/** Extends 0.10 below the shelf so the cut leaves no coplanar face at h = 0. */
export function railSection(): Vec2[] {
  return [
    [-CLIP_NECK_HALF, -0.1],
    [CLIP_NECK_HALF, -0.1],
    [CLIP_NECK_HALF, CLIP_NECK_TOP],
    [CLIP_SHOULDER_HALF, CLIP_SHOULDER_LOW],
    [CLIP_SHOULDER_HALF, CLIP_SHOULDER_HIGH],
    [CLIP_RAIL_TOP_HALF, CLIP_RAIL_TOP],
    [-CLIP_RAIL_TOP_HALF, CLIP_RAIL_TOP],
    [-CLIP_SHOULDER_HALF, CLIP_SHOULDER_HIGH],
    [-CLIP_SHOULDER_HALF, CLIP_SHOULDER_LOW],
    [-CLIP_NECK_HALF, CLIP_NECK_TOP],
  ]
}

/** Extends to h = −0.20 for a clean boolean cut. */
export function vaultSection(c: number, aperto: number): Vec2[] {
  const pocket = CLIP_SHOULDER_HALF + c
  const mouth = CLIP_SHOULDER_HALF - aperto
  const entry = Math.max(CLIP_ENTRY_HALF, pocket)
  const pocketTop = VAULT_APEX - pocket
  return [
    [-entry, -0.2],
    [entry, -0.2],
    [entry, 0],
    [mouth, CLIP_LIP_LOW],
    [mouth, CLIP_LIP_HIGH],
    [pocket, CLIP_POCKET_LOW],
    [pocket, pocketTop],
    [0, VAULT_APEX],
    [-pocket, pocketTop],
    [-pocket, CLIP_POCKET_LOW],
    [-mouth, CLIP_LIP_HIGH],
    [-mouth, CLIP_LIP_LOW],
    [-entry, 0],
  ]
}

export interface ClipWalls {
  leg: number
  toe: number
  roof: number
  wall: number
  tenonHalf: number
  /** Least perpendicular gap from the rail top bevel to the vault roof. */
  headroom: number
}

function segDist([px, py]: Vec2, [ax, ay]: Vec2, [bx, by]: Vec2): number {
  const dx = bx - ax
  const dy = by - ay
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
  return Math.hypot(px - ax - t * dx, py - ay - t * dy)
}

/** Heights above the shelf. */
export function crestGeometry(): { top: number; flat: number; blend: number; centre: Vec2 } {
  const R = CLIP_CREST_BLEND_RADIUS
  const stock = clipHeight()
  const top = stock - CLIP_CREST_DROP
  // The flat ends where a radius-R arc tangent to it meets the 45° face tangentially.
  const flat = CLIP_CREST_DROP - R * Math.tan(Math.PI / 8)
  return { top, flat, blend: top - R * (1 - Math.SQRT1_2), centre: [flat, top - R] }
}

/** Analytic on a straight wall: at an intersection the cross wall only adds material. */
export function clipWalls(p: Pick<BaseplateParams, "clipClearance">): ClipWalls {
  const c = p.clipClearance
  const pocket = CLIP_SHOULDER_HALF + c
  const entry = Math.max(CLIP_ENTRY_HALF, pocket)
  const pocketTop = VAULT_APEX - pocket
  const leg = CLIP_LEG_OUTER - pocket
  const toe = CLIP_LEG_OUTER - entry
  const roof = (clipHeight() - VAULT_APEX) * Math.SQRT1_2
  const shoulder: Vec2 = [pocket, pocketTop]
  const apex: Vec2 = [0, VAULT_APEX]
  const headroom = Math.min(
    segDist([CLIP_RAIL_TOP_HALF, CLIP_RAIL_TOP], shoulder, apex),
    segDist([CLIP_SHOULDER_HALF, CLIP_SHOULDER_HIGH], shoulder, apex)
  )
  return {
    leg,
    toe,
    roof,
    wall: Math.min(leg, toe, roof),
    tenonHalf: CLIP_NECK_HALF,
    headroom,
  }
}

export const CLIP_TENON_HALF = CLIP_NECK_HALF

/** Beyond this the lip touches the rail neck when seated. */
export const MAX_APERTO = Math.round((CLIP_SHOULDER_HALF - CLIP_NECK_HALF) * 1000) / 1000

export function clipParamChecks(p: Pick<BaseplateParams, "clipClearance" | "clipAperto" | "clipSize" | "minWall">): Check<"clipClearance" | "clipAperto" | "clipSize" | "minWall">[] {
  const c = p.clipClearance
  const d = p.clipAperto
  const m = p.minWall
  if (!(Number.isFinite(c) && c >= 0)) return [check("clearance", ["clipClearance"], "A folga do clipe não pode ser negativa.")]
  if (!(Number.isFinite(d) && d >= 0)) return [check("aperto", ["clipAperto"], "O aperto do clipe não pode ser negativo.")]
  if (!(d < MAX_APERTO - 1e-9)) {
    return [check("aperto", ["clipAperto"], `O aperto do clipe precisa ficar abaixo de ${formatMm(MAX_APERTO, 3)}: acima disso o lábio encosta no pescoço do trilho da base e trava.`)]
  }
  if (!(Number.isFinite(p.clipSize) && p.clipSize >= CLIP_MIN_SIZE - 1e-9)) {
    return [check("size", ["clipSize"], `O clipe precisa de pelo menos ${formatMm(CLIP_MIN_SIZE)} de lado.`)]
  }
  // The rail neck is fixed: a thicker minimum wall conflicts with this connector, the clearance can't fix it.
  if (!(CLIP_TENON_HALF >= m - 1e-9)) {
    return [
      check(
        "tenon",
        ["minWall"],
        `O trilho do clipe deixa ${formatMm(CLIP_TENON_HALF, 2)} de encaixe em cada peça da base (fixo), menos que a parede mínima de ${formatMm(m)}. Baixe a parede mínima para ${formatMm(CLIP_TENON_HALF, 2)} ou escolha outro método de conexão.`
      ),
    ]
  }
  const w = clipWalls(p)
  if (!(w.wall >= CLIP_MIN_SPRING_WALL - 1e-9)) {
    const where = w.wall === w.toe ? "no apoio de cada perna" : w.wall === w.leg ? "na perna flexível" : "no teto do clipe"
    return [check("walls", ["clipClearance"], `O clipe deixaria parede de ${formatMm(w.wall, 3)} ${where}, menos que o mínimo de ${formatMm(CLIP_MIN_SPRING_WALL, 2)}: reduza a folga do clipe.`)]
  }
  const pocketTop = VAULT_APEX - (CLIP_SHOULDER_HALF + c)
  if (!(pocketTop > CLIP_SHOULDER_HIGH + 1e-9)) {
    return [check("roof", ["clipClearance"], `Com essa folga o teto do clipe desce até o ombro do trilho (${formatMm(pocketTop, 3)}): reduza a folga do clipe.`)]
  }
  return []
}

export const clipParamErrors = (p: Pick<BaseplateParams, "clipClearance" | "clipAperto" | "clipSize" | "minWall">): string[] => texts(clipParamChecks(p))

export function clipFitText(p: Pick<BaseplateParams, "clipClearance" | "clipAperto">): string {
  return `${formatNumber(p.clipClearance, 3)} mm por flanco no ombro, aperto ${formatNumber(p.clipAperto, 3)} mm por perna; trilho da base fixo (${formatNumber(CLIP_END_CLEARANCE, 2)} nas pontas)`
}

/**
 * +u side only (mirror for −u). Each point must be plate material at every station of the clip, so the
 * spring legs stay inside the receiver wall and the floor under the pocket keeps full minWall.
 */
export function clipWallPoints(c: number, m: number): Vec2[] {
  const pocket = CLIP_SHOULDER_HALF + c
  const entry = Math.max(CLIP_ENTRY_HALF, pocket)
  const pocketTop = VAULT_APEX - pocket
  const sw = Math.max(0, Math.min(m, CLIP_MIN_SPRING_WALL) - 1e-6)
  const floorM = Math.max(0, m - 1e-6)
  const out: Vec2[] = []
  const span = (a: number, b: number, n: number) => Array.from({ length: n + 1 }, (_, k) => a + ((b - a) * k) / n)
  out.push([entry + sw, 0])
  for (const h of span(CLIP_POCKET_LOW, pocketTop, 3)) out.push([pocket + sw, h])
  const n = Math.SQRT1_2
  for (const a of span(0, Math.PI / 4, 3)) out.push([pocket + sw * Math.cos(a), pocketTop + sw * Math.sin(a)])
  for (const t of span(0, 1, 5)) out.push([pocket * (1 - t) + sw * n, pocketTop + pocket * t + sw * n])
  for (const a of span(Math.PI / 4, Math.PI / 2, 3)) out.push([sw * Math.cos(a), VAULT_APEX + sw * Math.sin(a)])
  for (const u of span(0, CLIP_NECK_HALF, 4)) out.push([u, -floorM])
  return out
}

export function sectionPrism(wasm: ManifoldToplevel, section: readonly Vec2[], v0: number, v1: number, z0: number): Manifold {
  const s = new Scope()
  try {
    // Section y = −h: rotating −90° about X sends extrude +Z to +Y (v) and −y to +Z (h).
    const cs = s.own(new wasm.CrossSection([section.map(([u, h]) => [u, -h] as Vec2)], "EvenOdd"))
    const raw = s.own(cs.extrude(v1 - v0))
    const turned = s.own(raw.rotate([-90, 0, 0]))
    return turned.translate([0, v0, z0])
  } finally {
    s.dispose()
  }
}

function box(wasm: ManifoldToplevel, u: [number, number], v: [number, number], z: [number, number]): Manifold {
  const raw = wasm.Manifold.cube([u[1] - u[0], v[1] - v[0], z[1] - z[0]])
  try {
    return raw.translate([u[0], v[0], z[0]])
  } finally {
    raw.delete()
  }
}

export function clipPocket(wasm: ManifoldToplevel, p: BaseplateParams, kind: ClipKind, top: number): Manifold {
  const s = new Scope()
  try {
    const zc = clipBottom(p)
    const h = pocketHalf(p)
    const w = pocketHalfAcross(p, kind)
    const region = s.own(box(wasm, [-w, w], [-h, h], [zc, top + 1]))
    const rail = s.own(sectionPrism(wasm, railSection(), -h - 1, h + 1, zc))
    return region.subtract(rail)
  } finally {
    s.dispose()
  }
}

export interface ClipShape {
  clearance: number
  aperto: number
  /** Off by default: slicers handle elephant's-foot compensation. */
  bedRelief: boolean
  /** Tests only. */
  crest?: boolean
}

export const clipShapeOf = (p: Pick<BaseplateParams, "clipClearance" | "clipAperto">): ClipShape => ({ clearance: p.clipClearance, aperto: p.clipAperto, bedRelief: false })

/** `plate`: the cap box from the shelf to the plate top, already cut by the receivers and the plate outline. */
export function shapeClip(wasm: ManifoldToplevel, p: BaseplateParams, kind: ClipKind, plate: Manifold, shape: ClipShape, res: Resolution): Manifold {
  const s = new Scope()
  try {
    const zc = clipBottom(p)
    const hc = p.clipSize / 2
    const far = hc + 1
    const vault = s.own(sectionPrism(wasm, vaultSection(shape.clearance, shape.aperto), -far, far, zc))
    const cutters: Manifold[] = [vault]
    // Legs as thin as at an edge midpoint wherever the plate had more beside them.
    if (kind !== "midpoint") {
      const lo = CLIP_LEG_OUTER
      cutters.push(s.own(box(wasm, [lo, far], [-far, far], [zc - 1, zc + CLIP_SIDE_RELIEF_TOP])), s.own(box(wasm, [-far, -lo], [-far, far], [zc - 1, zc + CLIP_SIDE_RELIEF_TOP])))
    }
    let clip = s.own(plate.subtract(s.own(wasm.Manifold.union(cutters))))
    if (kind !== "padding" && shape.crest !== false) clip = s.own(crestTrim(wasm, clip, zc, res))
    if (shape.bedRelief) clip = s.own(bedEndRelief(wasm, clip, hc, res))
    return s.keep(clip)
  } finally {
    s.dispose()
  }
}

/**
 * A height remap of the material between the blend start and the flat: a 45° face point at height z lies at
 * |u| = top − z, so remapping z traces the arc. Vertical faces stay vertical.
 */
export function crestTrim(wasm: ManifoldToplevel, solid: Manifold, zc: number, res: Resolution): Manifold {
  const s = new Scope()
  try {
    const stock = zc + clipHeight()
    const { top, flat, blend } = crestGeometry()
    const R = CLIP_CREST_BLEND_RADIUS
    const n = arcSteps(45, R, res)
    const zOf = (k: number) => stock - flat - R * Math.sin((Math.PI / 4) * (k / n))
    const hOf = (k: number) => (k === n ? zc + blend : zc + top - R + R * Math.cos((Math.PI / 4) * (k / n)))
    // One split of the whole clip; the slabs come from the small top part only.
    const [top0, below] = solid.splitByPlane([0, 0, 1], zOf(n)).map((m) => s.own(m))
    let rest = top0
    const parts = [below]
    for (let k = n - 1; k >= 0; k--) {
      const [a, b] = [zOf(k + 1), zOf(k)]
      const [ha, hb] = [hOf(k + 1), hOf(k)]
      const [above, slab] = rest.splitByPlane([0, 0, 1], b).map((m) => s.own(m))
      parts.push(
        s.own(
          slab.warp((q) => {
            q[2] = ha + ((hb - ha) * (q[2] - a)) / (b - a)
          })
        )
      )
      rest = above
    }
    return wasm.Manifold.union(parts)
  } finally {
    s.dispose()
  }
}

/** 0.08 each at export, under half a 0.2 layer. */
export const bedReliefSteps = (res: Resolution) => (res.arcStepDeg <= 3 ? 4 : 2)

/** The clip prints on its v = −half end; each step insets the section by the 45° chamfer's depth at its bed side. */
export function bedEndRelief(wasm: ManifoldToplevel, solid: Manifold, half: number, res: Resolution): Manifold {
  const s = new Scope()
  try {
    const R = CLIP_BED_RELIEF
    const steps = bedReliefSteps(res)
    const step = R / steps
    const [rest, end] = solid.splitByPlane([0, 1, 0], -half + R).map((m) => s.own(m))
    // v → z: rotating +90° about X maps (u, v, z) to (u, −z, v). Only the end piece is sliced.
    const upright = s.own(end.rotate([90, 0, 0]))
    const parts = [rest]
    for (let k = 0; k < steps; k++) {
      const a = -half + k * step
      const section: CrossSection = s.own(upright.slice(a + step / 2))
      // Mitred: at concave corners the cut goes past the true 0.32 erosion, never short of it.
      const inset = s.own(section.offset(-(R - k * step), "Miter", 2))
      if (inset.isEmpty()) continue
      const prism = s.own(inset.extrude(step))
      const placed = s.own(prism.translate([0, 0, a]))
      parts.push(s.own(placed.rotate([-90, 0, 0])))
    }
    return wasm.Manifold.union(parts)
  } finally {
    s.dispose()
  }
}

export function printOriented(local: Manifold): Manifold {
  return local.rotate([90, 0, 0])
}

export function seamChamferPrism(wasm: ManifoldToplevel, axis: "x" | "y", at: number, from: number, to: number): Manifold {
  const R = CLIP_SEAM_CHAMFER
  const section: Vec2[] = [
    [-R - NUM, -NUM],
    [R + NUM, -NUM],
    [0, R],
  ]
  const local = sectionPrism(wasm, section, from - 1, to + 1, 0)
  try {
    if (axis === "x") return local.translate([at, 0, 0])
    // Rz(−90): local u → −y (symmetric section), local v → +x.
    const turned = local.rotate([0, 0, -90])
    try {
      return turned.translate([0, at, 0])
    } finally {
      turned.delete()
    }
  } finally {
    local.delete()
  }
}
