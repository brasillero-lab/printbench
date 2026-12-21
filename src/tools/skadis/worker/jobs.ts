import { planTestSet } from "../core/layout"
import type { Bed, PreviewJob, PreviewTarget } from "./protocol"

export type Offset = [number, number, number]

/** A preview job and where its mesh goes on screen. */
export interface PlannedJob {
  job: PreviewJob
  offset: Offset
}

export const bedAreaOf = ([bedWidth, bedDepth]: Bed) => ({ bedWidth, bedDepth })

/** The part and its board patch, or each test piece of a series at its spot on the bed: independent, so they build in parallel. */
export function previewJobs(target: PreviewTarget): PlannedJob[] {
  if (target.kind === "part") {
    const part: PlannedJob = { job: { type: "part", acc: target.acc }, offset: [0, 0, 0] }
    return target.board ? [part, { job: { type: "board", acc: target.acc }, offset: [0, 0, 0] }] : [part]
  }
  const plan = planTestSet(target.fit, target.series, bedAreaOf(target.bed))
  return plan.items.map(({ fit, at }) => ({ job: { type: "piece", fit }, offset: [at[0], at[1], 0] }))
}
