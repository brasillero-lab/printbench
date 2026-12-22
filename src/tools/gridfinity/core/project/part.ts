import { withBedArea, type BaseplateBuild, type BaseplateParams } from "@/tools/gridfinity/core/baseplate"
import { baseplateErrors } from "@/tools/gridfinity/core/assembly"
import { binParamErrors, limitFloorToHeight, type BinParams } from "@/tools/gridfinity/core/bin"
import { lidErrors, type LidParams } from "@/tools/gridfinity/core/lid"
import { drawersErrors, withDrawersBedArea, type DrawersBuild, type DrawersParams } from "@/tools/gridfinity/core/drawers"
import type { BedArea } from "@/shared/bed/bedArea"
import type { Message } from "@/shared/message"
import { preflightMessage } from "./messages"
import { preflight } from "./preflight"

export type StoredPart =
  | { kind: "bin"; params: BinParams }
  | { kind: "baseplate"; params: BaseplateParams }
  | { kind: "lid"; params: LidParams }
  | { kind: "drawers"; params: DrawersParams }

export type PartSpec =
  | { kind: "bin"; params: BinParams }
  | { kind: "baseplate"; params: BaseplateBuild }
  | { kind: "lid"; params: LidParams }
  | { kind: "drawers"; params: DrawersBuild }

export type PartKind = PartSpec["kind"]

export const PART_KINDS: readonly PartKind[] = ["bin", "baseplate", "lid", "drawers"]

/** Saved parts keep the stored parameters; validation, builds and counts use this (floor limited to height, bed area). */
export function buildSpec(part: StoredPart, bedArea: BedArea): PartSpec {
  if (part.kind === "bin") return { kind: "bin", params: limitFloorToHeight(part.params).params }
  if (part.kind === "lid") return part
  if (part.kind === "drawers") return { kind: "drawers", params: withDrawersBedArea(part.params, bedArea) }
  return { kind: "baseplate", params: withBedArea(part.params, bedArea) }
}

/** The allocation preflight runs first: an over-budget part is refused before any validator plans it. */
export function partErrors(part: PartSpec): Message[] {
  const over = preflight(part as StoredPart)
  if (over.length) return over.map((i) => preflightMessage(part.kind, i))
  if (part.kind === "bin") return binParamErrors(part.params)
  if (part.kind === "lid") return lidErrors(part.params)
  if (part.kind === "drawers") return drawersErrors(part.params)
  return baseplateErrors(part.params)
}
