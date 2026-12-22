import type { Manifold, ManifoldToplevel, Vec2 } from "manifold-3d"

import { scoped } from "@/shared/geometry/scope"
import { roundedPrism } from "@/shared/geometry/shapes"
import { buildVGrooveCutter, buildVRailSolid, grooveLength } from "./connector"
import { LINK_CORNER_RADIUS, OUTER_CHAMFER_LEG, SOFA_RESOLUTION, type Quality } from "./conventions"
import {
  buildBarBoreCutterTemplate,
  buildCollarBlankTemplate,
  buildKnuckleReliefBoxes,
  buildKnuckleTubeTemplate,
  buildOpenTopBox,
  buildPinTemplate,
  buildSketchSocketCutterTemplate,
  stationPositionsY,
} from "./hinge"
import { barWidths, chainBarSpan, chainDims, type ChainDims, type ChainParams, type EndConnector } from "./params"
import { validateChain } from "./validation"
import { MessageError } from "@/shared/errors"

/** mm; keeps chamfer cutters free of coplanar faces. */
const CHAMFER_OVERSHOOT = 1.0

type BarSide = { kind: "hinge" } | { kind: "end"; connector: EndConnector }

interface LinkSpec {
  width: number
  length: number
  left: BarSide
  right: BarSide
}

interface HingeTemplates {
  knuckleTube: Manifold
  collarBlank?: Manifold
  pin?: Manifold
  barBore?: Manifold
  sketchSocket?: Manifold
}

function buildEdgeChamferCutter(
  wasm: ManifoldToplevel,
  width: number,
  length: number,
  thickness: number,
  side: 1 | -1,
  leg: number
): Manifold {
  const hw = width / 2
  const h = thickness
  const o = CHAMFER_OVERSHOOT
  const len = length + 2 * o

  const profile: Vec2[] =
    side === 1
      ? [
          [hw - leg - o, h + o],
          [hw + o, h - leg - o],
          [hw + o, h + o],
        ]
      : [
          [-hw - o, h + o],
          [-hw - o, h - leg - o],
          [-hw + leg + o, h + o],
        ]

  return scoped((s) => {
    const cs = s.own(new wasm.CrossSection([profile]))
    const raw = s.own(cs.extrude(len))
    const centred = s.own(raw.translate([0, 0, -len / 2]))
    const turned = s.own(centred.rotate([90, 0, 0]))
    return s.keep(turned)
  })
}

/** The hinge chamfer (sets the bend) on hinge sides and free ends, a small finish chamfer at a rail or groove. */
function sideChamferLeg(side: BarSide, d: ChainDims): number {
  if (side.kind === "end" && side.connector !== "none") return OUTER_CHAMFER_LEG
  return d.chamferLeg
}

/** One batched union of cuts subtracted once from the base bar, then one batched union with all additions. */
function buildLinkTemplate(
  wasm: ManifoldToplevel,
  spec: LinkSpec,
  d: ChainDims,
  templates: HingeTemplates,
  quality: Quality
): Manifold {
  const res = SOFA_RESOLUTION[quality]
  const w = spec.width
  const l = spec.length
  const h = d.thickness
  const stations = stationPositionsY(l, d.hingesPerLink)
  const axisOffset = w / 2 + d.halfGap
  const z = d.axisZ

  return scoped((s) => {
    const bar = s.own(roundedPrism(wasm, w, l, LINK_CORNER_RADIUS, 0, h, res.corner))

    // Chamfers before the collars, so the collars keep their full round profile.
    const chamfers = s.own(
      wasm.Manifold.union([
        s.own(buildEdgeChamferCutter(wasm, w, l, h, -1, sideChamferLeg(spec.left, d))),
        s.own(buildEdgeChamferCutter(wasm, w, l, h, 1, sideChamferLeg(spec.right, d))),
      ])
    )
    const chamferedBar = s.own(bar.subtract(chamfers))

    const preCutAdds: Manifold[] = [chamferedBar]
    const cuts: Manifold[] = []
    const postCutAdds: Manifold[] = []

    // A socket always faces the neighbour's knuckle: right edge sockets at even stations, left edge at odd ones.
    const socket = (x: number, y: number) => {
      if (d.hingeStyle === "sketch") {
        cuts.push(s.own(templates.sketchSocket!.translate([x, y, 0])))
        return
      }
      // The collar blank goes in before the pocket cut, so the pocket slices bar and collar in one plane (no coplanar seam).
      preCutAdds.push(s.own(templates.collarBlank!.translate([x, y, z])))
      cuts.push(s.own(buildOpenTopBox(wasm, d, x, y, d.socketHalfY)))
      postCutAdds.push(s.own(templates.pin!.translate([x, y, z])))
    }
    const knuckle = (x: number, y: number) => {
      // Sketch style bores only the tube (Sofa chain.scad:119-123): the stock inside turns with this bar under the chamfer profile, meeting the neighbour's pin exactly when the bars meet.
      if (d.hingeStyle === "collar") {
        cuts.push(s.own(templates.barBore!.translate([x, y, z])))
        const [lo, hi] = buildKnuckleReliefBoxes(wasm, d, x, y)
        cuts.push(s.own(lo), s.own(hi))
      }
      postCutAdds.push(s.own(templates.knuckleTube.translate([x, y, z])))
    }

    stations.forEach((y, i) => {
      const even = i % 2 === 0
      if (spec.right.kind === "hinge") (even ? socket : knuckle)(axisOffset, y)
      if (spec.left.kind === "hinge") (even ? knuckle : socket)(-axisOffset, y)
    })

    if (spec.right.kind === "end" && spec.right.connector === "groove") {
      cuts.push(s.own(buildVGrooveCutter(wasm, grooveLength(l), w / 2, 1, h)))
    }
    if (spec.left.kind === "end" && spec.left.connector === "groove") {
      cuts.push(s.own(buildVGrooveCutter(wasm, grooveLength(l), -w / 2, -1, h)))
    }

    const withCollars = s.own(wasm.Manifold.union(preCutAdds))
    const allCuts = s.own(wasm.Manifold.union(cuts))
    const cutBar = s.own(withCollars.subtract(allCuts))

    if (spec.left.kind === "end" && spec.left.connector === "rail") {
      postCutAdds.push(s.own(buildVRailSolid(wasm, l, -w / 2, -1, h, d.rail.clearance)))
    }
    if (spec.right.kind === "end" && spec.right.connector === "rail") {
      postCutAdds.push(s.own(buildVRailSolid(wasm, l, w / 2, 1, h, d.rail.clearance)))
    }

    const link = s.own(wasm.Manifold.union([cutBar, ...postCutAdds]))
    return s.keep(link)
  })
}

export interface ChainLayoutX {
  leftFaceX: number
  rightFaceX: number
  linkCentresX: number[]
  axisX: number[]
}

/** Bars centred on X = 0. Default 3 bars: faces ±14.4, centres [-10.9, 0, +10.9], axes ±7.2. */
export function chainLayoutX(p: ChainParams): ChainLayoutX {
  const d = chainDims(p)
  const widths = barWidths(p)
  const span = chainBarSpan(p)
  const leftFaceX = -span / 2
  const linkCentresX: number[] = []
  const axisX: number[] = []
  let x = leftFaceX
  widths.forEach((w, i) => {
    linkCentresX.push(x + w / 2)
    x += w
    if (i < widths.length - 1) {
      axisX.push(x + d.halfGap)
      x += d.gap
    }
  })
  return { leftFaceX, rightFaceX: span / 2, linkCentresX, axisX }
}

export interface ChainTemplates {
  /** The caller deletes each template. */
  templates: Manifold[]
  placements: { template: number; x: number }[]
}

/** At most three distinct templates; the bars are disjoint by construction, so the flap's mesh is the template meshes copied to their places. */
export function buildChainTemplates(wasm: ManifoldToplevel, params: ChainParams, quality: Quality = "preview"): ChainTemplates {
  const n = params.linkCount
  const { linkCentresX } = chainLayoutX(params)
  const kinds: ChainTemplateKind[] = n > 2 ? [0, 1, 2] : [0, 1]
  const templates = buildChainTemplateSet(wasm, params, kinds, quality)
  const placements = linkCentresX.map((x, i) => ({ template: i === 0 ? 0 : i === n - 1 ? 1 : 2, x }))
  return { templates, placements }
}

export type ChainTemplateKind = 0 | 1 | 2

export function buildChainTemplate(
  wasm: ManifoldToplevel,
  params: ChainParams,
  kind: ChainTemplateKind,
  quality: Quality = "preview",
  checked = true
): Manifold {
  return buildChainTemplateSet(wasm, params, [kind], quality, checked)[0]
}

/** Owned by the caller. `checked = false` skips validation for a preview reference from settings that already passed it (a one-station interior bar is below the setting's range, not a geometric limit). */
function buildChainTemplateSet(
  wasm: ManifoldToplevel,
  params: ChainParams,
  kinds: readonly ChainTemplateKind[],
  quality: Quality,
  checked = true
): Manifold[] {
  const issues = checked ? validateChain(params) : []
  if (issues.length > 0) throw new MessageError(issues[0].message)

  const res = SOFA_RESOLUTION[quality]
  const d = chainDims(params)
  const l = params.length

  return scoped((s) => {
    const segments = res.hingeSegments
    const hingeTemplates: HingeTemplates =
      d.hingeStyle === "sketch"
        ? {
            knuckleTube: s.own(buildKnuckleTubeTemplate(wasm, d, segments)),
            sketchSocket: s.own(buildSketchSocketCutterTemplate(wasm, d, segments)),
          }
        : {
            knuckleTube: s.own(buildKnuckleTubeTemplate(wasm, d, segments)),
            collarBlank: s.own(buildCollarBlankTemplate(wasm, d, segments)),
            pin: s.own(buildPinTemplate(wasm, d, segments)),
            barBore: s.own(buildBarBoreCutterTemplate(wasm, d, segments)),
          }
    const hinge: BarSide = { kind: "hinge" }
    const template = (width: number, left: BarSide, right: BarSide) =>
      s.own(buildLinkTemplate(wasm, { width, length: l, left, right }, d, hingeTemplates, quality))
    const build: Record<ChainTemplateKind, () => Manifold> = {
      0: () => template(d.startWidth, { kind: "end", connector: params.startConnector }, hinge),
      1: () => template(d.endWidth, hinge, { kind: "end", connector: params.endConnector }),
      2: () => template(d.linkWidth, hinge, hinge),
    }
    // All built first: one that throws must not leak those already kept.
    const built = kinds.map((k) => build[k]())
    return built.map((t) => s.keep(t))
  })
}

/** ONE Manifold of `linkCount` disjoint shells, for the geometry tests; the worker meshes the templates instead. */
export function buildChain(wasm: ManifoldToplevel, params: ChainParams, quality: Quality = "preview"): Manifold {
  return scoped((s) => {
    const { templates, placements } = buildChainTemplates(wasm, params, quality)
    for (const t of templates) s.own(t)
    // Evaluate each lazy template once, or manifold-3d re-evaluates the CSG tree per translated copy.
    for (const t of templates) t.numTri()
    const placed = placements.map((p) => s.own(templates[p.template].translate([p.x, 0, 0])))
    const result = s.own(wasm.Manifold.union(placed))
    return s.keep(result)
  })
}
