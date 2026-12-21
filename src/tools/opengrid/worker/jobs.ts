import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { previewRegions } from "../core/board"
import { partLayout } from "../core/layout"
import type { OpenGridPart } from "../core/params"
import { deduplicateSubBoards, hasBoardCuts, planBoardSplit } from "../core/split"
import type { PreviewJob, PreviewItem } from "./protocol"

const bedAreaOf = (bed?: [number, number]) => (bed ? { bedWidth: bed[0], bedDepth: bed[1] } : DEFAULT_BED_AREA)

/** A whole board splits into strips; a split board builds each distinct sub-board once in parallel; other parts build each distinct piece once. */
export function previewJobs(part: OpenGridPart, workers: number, bed?: [number, number]): PreviewJob[] {
  if (part.kind === "board") {
    if (hasBoardCuts(part)) {
      const split = planBoardSplit(part, bedAreaOf(bed))
      if (split.isSplit && split.subBoards.length > 0) {
        const { unique } = deduplicateSubBoards(split.subBoards)
        return unique.map((sub): PreviewJob => ({ type: "subBoard", board: sub.board, chamfers: sub.chamfers }))
      }
    }
    return previewRegions(part, workers).map((region): PreviewJob => ({ type: "preview", target: part, region }))
  }
  return partLayout(part).pieces.map((_, piece): PreviewJob => ({ type: "piece", target: part, piece }))
}

/** Where each job's mesh goes on screen: whole-board strips in place, split sub-boards assembled as the wall, other pieces on the bed. */
export function previewItems(part: OpenGridPart, jobs: number, bed?: [number, number]): PreviewItem[] {
  if (part.kind === "board") {
    if (hasBoardCuts(part)) {
      const split = planBoardSplit(part, bedAreaOf(bed))
      if (split.isSplit && split.subBoards.length > 0) {
        const { unique, map } = deduplicateSubBoards(split.subBoards)
        if (unique.length === jobs) {
          return split.subBoards.map((sub, i): PreviewItem => ({ mesh: map[i], at: [sub.assembleAt[0], sub.assembleAt[1]] }))
        }
      }
    }
    return Array.from({ length: jobs }, (_, mesh): PreviewItem => ({ mesh, at: [0, 0] }))
  }
  return partLayout(part).items.map(({ piece, at }): PreviewItem => ({ mesh: piece, at: [at[0], at[1]] }))
}
