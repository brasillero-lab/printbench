import { baseplateErrors } from "@/tools/gridfinity/core/assembly"
import { baseplateSplit } from "@/tools/gridfinity/core/baseplate"
import { binParamErrors, binRemovable, thumbscrewSites } from "@/tools/gridfinity/core/bin"
import { PRINTED, planJoints } from "@/tools/gridfinity/core/joints"
import { vaseInsertFeet } from "@/tools/gridfinity/core/vase"
import { drawerCount } from "@/tools/gridfinity/core/drawers"
import type { BedArea } from "@/shared/bed/bedArea"
import { buildSpec, partErrors, type StoredPart } from "./part"
import { preflight } from "./preflight"

export interface PartObjects {
  total: number
  pieces?: number
  connectors?: number
}

/** Counted from the generators' plans, without building the part. */
export function partObjects(stored: StoredPart, bedArea: BedArea): PartObjects | null {
  if (preflight(stored).length) return null
  const part = buildSpec(stored, bedArea)
  try {
    if (part.kind === "bin") {
      const p = part.params
      if (binParamErrors(p).length) return null
      if (p.vaseMode) return { total: 1 + vaseInsertFeet(p).length }
      return { total: 1 + binRemovable(p).plates.length + thumbscrewSites(p).length + (p.slidingLid ? 1 : 0) }
    }
    if (part.kind === "lid") return partErrors(part).length ? null : { total: 1 }
    if (part.kind === "drawers") return partErrors(part).length ? null : { total: 1 + drawerCount(part.params) }
    const p = part.params
    if (baseplateErrors(p).length) return null
    const plan = baseplateSplit(p)
    const jp = planJoints(p, plan)
    const connectors = PRINTED[jp.ctx.method] ? jp.joints.length : 0
    return { total: plan.pieces.length + connectors, pieces: plan.pieces.length, connectors }
  } catch {
    return null
  }
}
