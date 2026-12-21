import type { Resolution } from "@/shared/geometry/shapes"

export type Quality = "preview" | "export"

export interface OpenGridResolution {
  /** Screw holes and slot arcs, per full turn. */
  circleSegments: number
  /** Engraved label glyph curves on calibration snaps. */
  text: Resolution
}

/** Openings are exact polygons at both qualities; only the round features change. */
export const OPENGRID_RESOLUTION: Record<Quality, OpenGridResolution> = {
  preview: { circleSegments: 24, text: { arcStepDeg: 20 } },
  export: { circleSegments: 64, text: { arcStepDeg: 8 } },
}
