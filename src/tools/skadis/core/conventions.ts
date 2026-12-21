import type { Resolution } from "@/shared/geometry/shapes"

// Installed frame (mm, z up): origin at the engaged slot's centre on the front face, the board between y = 0 and y = T.

// Board slots.
export const SLOT_WIDTH = 5
// End to end.
export const SLOT_HEIGHT = 15
// Capsule ends, half the slot width.
export const SLOT_END_RADIUS = SLOT_WIDTH / 2
// Centre to centre within a row.
export const SLOT_PITCH = 40
// Between adjacent rows.
export const ROW_STEP = 20
// Alternate rows shift by this in x.
export const ROW_OFFSET = 20

// Tongue profile, our design choice.
export const TONGUE_HEIGHT = 5
export const FOOT_DROP = 6
export const FOOT_THICKNESS = 3
/** How far the tongue reaches into the body in front of the board, for a volumetric union. */
export const TONGUE_EMBED = 1
/** Body material above the tongue's top face. */
export const BODY_ABOVE_TONGUE = 3

// The hook and test piece bear on the board down to this z.
export const BEARING_BOTTOM = -14
export const BACK_PLATE = 3

export const HOOK_FILLET = 2
/** Flat top kept on the hook's tip between its rounds: three 0,4 mm extrusion widths. */
export const HOOK_TIP_LAND = 1.2
/** Usable gap between the back plate and the hook's tip. */
export const HOOK_MIN_OPENING = 5

export const CUP_SPACING = 40

export const SHELF_PLATE = 4
export const SHELF_PLATE_HEIGHT = 35
export const SHELF_LIP_THICKNESS = 3
export const SHELF_RIB_THICKNESS = 3
export const SHELF_RIB_DEPTH = 25
/** Rib top below the plate's top. */
export const SHELF_RIB_DROP = 3
/** Outer tongue centre to the side edge. */
export const SHELF_EDGE_MARGIN = 7.5
export const SHELF_SPACINGS = [40, 80, 120, 160] as const

// Fit test piece.
export const TEST_TAB_DEPTH = 14
export const TEST_TAB_HEIGHT = 24
export const TEST_WIDTHS = [4.3, 4.5, 4.6, 4.8] as const
export const TEST_CLEARANCES = [0.2, 0.3, 0.5, 0.7] as const
export const TEST_ENGRAVE_DEPTH = 0.6
export const TEST_TEXT_MARGIN = 1.2
/** Cap height of the engraved label, before shrinking to fit. */
export const TEST_TEXT_CAP = 4.5
/** Between pieces of a set on the bed. */
export const SET_GAP = 6

type Range = readonly [number, number]

export const FIT_LIMITS = {
  thickness: [4.5, 5.8],
  tongueWidth: [4.3, 4.8],
  clearance: [0.2, 0.7],
} as const satisfies Record<string, Range>

export const HOOK_LIMITS = {
  reach: [15, 65],
  tipHeight: [5, 20],
  armThickness: [4, 10],
} as const satisfies Record<string, Range>

export const CUP_LIMITS = {
  width: [55, 130],
  depth: [35, 90],
  height: [40, 110],
  wall: [1.6, 3.2],
  floor: [2, 4],
  cornerRadius: [2, 8],
} as const satisfies Record<string, Range>

export const SHELF_LIMITS = {
  width: [60, 200],
  depth: [35, 100],
  floor: [3, 6],
  lipHeight: [0, 20],
} as const satisfies Record<string, Range>

export type Quality = "preview" | "export"

export const RESOLUTION: Record<Quality, Resolution> = {
  preview: { arcStepDeg: 12, minSegment: 0.6 },
  export: { arcStepDeg: 3, minSegment: 0.2 },
}

/** The label's glyphs: at 4,5 mm cap height, an 8° turn per segment strays ~0,002 mm from a 1 mm curve. */
export const LABEL_RESOLUTION: Record<Quality, Resolution> = {
  preview: { arcStepDeg: 20 },
  export: { arcStepDeg: 8 },
}

/** Margin of the board patch around the part. */
export const BOARD_MARGIN = 24
