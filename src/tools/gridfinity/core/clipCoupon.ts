import { message, type Message } from "@/shared/message"
import type { Manifold, ManifoldToplevel, Vec2 } from "manifold-3d"

import { Scope } from "@/shared/geometry/scope"
import type { Resolution } from "@/shared/geometry/shapes"
import { blockContours, layoutText } from "@/shared/text/layout"
import type { FontId } from "@/shared/text/fonts"
import { layoutForBeds, bedSize, pieceRegion, type BaseplatePart } from "./assembly"
import { DEFAULT_BASEPLATE, baseplateMountHoles, baseplateSplit, buildPlateSolid, withBedArea, type BaseplateBuild } from "./baseplate"
import { PartValidationError } from "./errors"
import { clipBottom, clipHeight, clipParamErrors, pocketHalf, type ClipShape } from "./clip"
import {
  CLIP_CREST_DROP,
  CLIP_COUPON_APERTOS,
  CLIP_COUPON_CLEARANCES,
  CLIP_TAG_TEXT_SIZE,
  CLIP_TAG_THICKNESS,
  DEFAULT_TEXT_DEPTH,
} from "./conventions"
import { jointCutters, jointInserts, planJoints, seamCutters, type Joint } from "./joints"

export const CLIP_COUPON_TITLE = "Kit de calibração do clipe"

export const COUPON_FONT: FontId = "atkinson"

/** Margins past the pocket and the adjoining wall give each half a grip. */
const CROP_END = 8.4
const CROP_SIDE = 8.9

export function couponCrop(q: BaseplateBuild): { x0: number; x1: number; y0: number; y1: number } {
  const h = pocketHalf(q)
  const side = Math.max(14, h + CROP_SIDE)
  return { x0: -side, x1: side, y0: -21 - h - CROP_END, y1: h + CROP_END }
}

export interface CouponClip {
  shape: ClipShape
  tag: string
}

/** "C050" from 0.05 mm. */
const microns = (mm: number) => String(Math.round(mm * 1000)).padStart(3, "0")

export function couponClips(): CouponClip[] {
  const out: CouponClip[] = []
  for (const clearance of CLIP_COUPON_CLEARANCES) {
    for (const aperto of CLIP_COUPON_APERTOS) {
      out.push({ shape: { clearance, aperto, bedRelief: false }, tag: `M C${microns(clearance)} A${microns(aperto)}` })
    }
  }
  return out
}

export function couponPlate(p: BaseplateBuild): BaseplateBuild {
  return {
    ...withBedArea(DEFAULT_BASEPLATE, { bedWidth: p.bedWidth, bedDepth: p.bedDepth }),
    cellsX: 2,
    cellsY: 2,
    clipSize: p.clipSize,
    joinMethod: "clip",
    splitMode: "manual",
    cutsX: [1],
    cutsY: [],
  }
}

export function couponErrors(p: BaseplateBuild): Message[] {
  const q = couponPlate(p)
  const errs = couponClips().flatMap((c) => clipParamErrors({ ...q, clipClearance: c.shape.clearance, clipAperto: c.shape.aperto }))
  const jp = planJoints(q)
  if (jp.errors.length) return jp.errors
  if (!couponJoint(jp.joints)) return [message("gridfinity.rules.coupon.noClip")]
  const seen = new Set<string>()
  return errs.filter((m) => {
    const k = JSON.stringify(m)
    return seen.has(k) ? false : (seen.add(k), true)
  })
}

function couponJoint(joints: readonly Joint[]): Joint | undefined {
  return joints.find((j) => j.kind === "midpoint" && j.y < 0)
}

/** Print frame, mm. The sprue reaches 0.35 into the clip so the union is solid. */
const TAG_MARGIN = 1
const CREST = -(clipHeight() - CLIP_CREST_DROP)
const TAG_GAP = 1.5
const SPRUE = { halfWidth: 0.3, into: CREST + 0.35, z1: 0.3 }

/**
 * The sprue joins the crest, the one face that mates with nothing: it sits 0.30 below the receiver's ridge,
 * so the stub left after breaking the tag off stays inside the plate's own envelope.
 */
export function couponTag(wasm: ManifoldToplevel, label: string, res: Resolution): Manifold {
  const s = new Scope()
  try {
    const block = layoutText(COUPON_FONT, [label], CLIP_TAG_TEXT_SIZE, "center")
    const w = block.box.x1 - block.box.x0 + 2 * TAG_MARGIN
    const h = block.box.y1 - block.box.y0 + 2 * TAG_MARGIN
    const tagTop = CREST - TAG_GAP
    const cx = 0
    const cy = tagTop - h / 2
    const plateRaw = s.own(wasm.Manifold.cube([w, h, CLIP_TAG_THICKNESS]))
    const plate = s.own(plateRaw.translate([cx - w / 2, tagTop - h, 0]))
    const sprueRaw = s.own(wasm.Manifold.cube([2 * SPRUE.halfWidth, SPRUE.into - (tagTop - 0.05), SPRUE.z1]))
    const sprue = s.own(sprueRaw.translate([-SPRUE.halfWidth, tagTop - 0.05, 0]))
    const contours = blockContours(COUPON_FONT, block, res, ([u, v]) => [cx + u, cy + v] as Vec2)
    const cs = s.own(new wasm.CrossSection(contours, "NonZero"))
    const textRaw = s.own(cs.extrude(DEFAULT_TEXT_DEPTH + 1))
    const text = s.own(textRaw.translate([0, 0, CLIP_TAG_THICKNESS - DEFAULT_TEXT_DEPTH]))
    const tag = s.own(plate.subtract(text))
    return tag.add(sprue)
  } finally {
    s.dispose()
  }
}

export function buildClipCoupon(wasm: ManifoldToplevel, p: BaseplateBuild, res: Resolution): BaseplatePart[] {
  const errors = couponErrors(p)
  if (errors.length) throw new PartValidationError(errors)
  const q = couponPlate(p)
  const jp = planJoints(q)
  const mid = couponJoint(jp.joints)!
  const plan = baseplateSplit(q)
  const zc = clipBottom(q)
  const hc = q.clipSize / 2
  const parts: BaseplatePart[] = []
  const s = new Scope()
  try {
    const c = couponCrop(q)
    const crop = s.own(wasm.Manifold.cube([c.x1 - c.x0, c.y1 - c.y0, 100]))
    const cropBox = s.own(crop.translate([c.x0, c.y0, -10]))
    const cutters = [...jointCutters(wasm, jp.ctx, [mid], res), ...seamCutters(wasm, jp.ctx)].map((m) => s.own(m))
    const holes = baseplateMountHoles(q, plan)
    plan.pieces.forEach((piece, i) => {
      const half = s.own(buildPlateSolid(wasm, q, res, holes, cutters, undefined, pieceRegion(piece)))
      parts.push({ key: `piece:${i}`, name: `Metade ${i === 0 ? "esquerda" : "direita"}`, solid: half.intersect(cropBox), role: "piece" })
    })
    for (const c of couponClips()) {
      const [raw] = jointInserts(wasm, jp.ctx, [mid], res, { orient: "print", clipShape: c.shape })
      s.own(raw)
      // Print frame: shelf face at y = 0 (crown towards −y), bed end on z = 0.
      const clip = s.own(raw.translate([0, zc, hc]))
      const tag = s.own(couponTag(wasm, c.tag, res))
      parts.push({ key: `clip:${c.tag}`, name: `Clipe ${c.tag}`, solid: clip.add(tag), role: "connector" })
    }
    layoutForBeds(parts, ...bedSize(q))
    return parts
  } catch (e) {
    for (const part of parts) part.solid.delete()
    throw e
  } finally {
    s.dispose()
  }
}
