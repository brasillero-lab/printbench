import { formatNumber } from "@/shared/format"

// mm.
export const DEFAULT_BED_WIDTH = 260
export const DEFAULT_BED_DEPTH = 260

// App-wide, not part of any part's parameters.
export interface BedArea {
  /** mm. */
  bedWidth: number
  bedDepth: number
}

export const DEFAULT_BED_AREA: BedArea = { bedWidth: DEFAULT_BED_WIDTH, bedDepth: DEFAULT_BED_DEPTH }

export const isDefaultBedArea = (p: BedArea) => p.bedWidth === DEFAULT_BED_AREA.bedWidth && p.bedDepth === DEFAULT_BED_AREA.bedDepth

const positive = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0

export function validBedArea(p: unknown): p is BedArea {
  return typeof p === "object" && p !== null && positive((p as BedArea).bedWidth) && positive((p as BedArea).bedDepth)
}

export const bedLabel = (p: BedArea) => `${formatNumber(p.bedWidth)} × ${formatNumber(p.bedDepth)} mm`
