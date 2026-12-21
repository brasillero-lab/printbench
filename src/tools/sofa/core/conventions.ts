import type { Resolution } from "@/shared/geometry/shapes"

/** Sources: `references/sofa-sketch/<file>:<line>`, or design. */

/** 45° leg, mm. Sofa cup holder.scad:17; design. */
export const TRAY_TOP_CHAMFER = 0.5

/** mm, between cup mouths, to the edges/grooves and under the cup floor. Sofa cup holder.scad:36; design. */
export const MIN_CUP_WEB = 1.0

/** Along Z at the side face, mm. Sofa cup holder.scad:21, Sofa chain.scad:34. */
export const GROOVE_MOUTH = 4.0

/** Apex depth from the side face, mm. Sofa cup holder.scad:22, Sofa chain.scad:35. */
export const GROOVE_DEPTH = 1.5

/** At each Y end, mm. Sofa cup holder.scad:23, Sofa chain.scad:36. */
export const GROOVE_END_LAND = 2.0

/** Above and below the groove mouth, mm. Design. */
export const MIN_GROOVE_LIP = 1.0

/** Plan view, mm. Sofa chain.scad:27. */
export const LINK_CORNER_RADIUS = 0.5

/** Knuckle and collar, Ø6 mm. Sofa chain.scad:15. */
export const KNUCKLE_RADIUS = 3.0

/** Ø3.5 mm; the pin is this minus the hinge clearance. Sofa chain.scad:16; design. */
export const BORE_APOTHEM = 1.75

/** mm. Sofa chain.scad:17. */
export const KNUCKLE_LENGTH = 5.0

/** Each side of the pin, mm. Design. */
export const COLLAR_LENGTH = 1.25

/** True 45° leg on a connector edge, 0.2·√2 mm. Sofa chain.scad:39,96-105; design. */
export const OUTER_CHAMFER_LEG = 0.2 * Math.SQRT2

/** mm. Design. */
export const MIN_HINGE_STOCK = 1.2

/** mm². The sketch's 1.38 mm² roots held in the user's prints; this keeps twice that. Design. */
export const MIN_HINGE_ROOT_AREA = 3.0

/** mm², nominal; about the 1.38 mm² that held in the user's prints. Larger bends need the collar style. Design. */
export const MIN_SKETCH_PIN_AREA = 1.35

/** mm. Design. */
export const SET_PART_GAP = 6.0

export const THICKNESS_LIMITS = [6, 15] as const

export const TRAY_LIMITS = {
  width: [40, 400] as const,
  length: [20, 420] as const,
  cupCount: [0, 4] as const,
  cupDiameter: [30, 110] as const,
  cupDepth: [1.2, 12] as const,
  cornerRadius: [1, 30] as const,
  cupRimRadius: [0, 3] as const,
}

export const CHAIN_LIMITS = {
  length: [40, 400] as const,
  linkCount: [2, 20] as const,
  linkWidth: [12, 30] as const,
  hingeClearance: [0.2, 0.5] as const,
  railClearance: [0.05, 0.4] as const,
  hingesPerLink: [2, 20] as const,
  maxBendDeg: [30, 150] as const,
  barGap: [0.3, 0.8] as const,
}

export type Quality = "preview" | "export"

export interface SofaResolution {
  corner: Resolution
  cupSegments: number
  cupFilletSteps: number
  /** Pin, collars, knuckle tube, bore. */
  hingeSegments: number
}

/** Design: cups 48/96, R1 arc 4/8, hinge 24/64. */
export const SOFA_RESOLUTION: Record<Quality, SofaResolution> = {
  preview: {
    corner: { arcStepDeg: 11.25 }, // 8 steps per 90° corner (32/turn)
    cupSegments: 48,
    cupFilletSteps: 4,
    hingeSegments: 24,
  },
  export: {
    corner: { arcStepDeg: 5.625 }, // 16 steps per 90° corner (64/turn)
    cupSegments: 96,
    cupFilletSteps: 8,
    hingeSegments: 64,
  },
}
