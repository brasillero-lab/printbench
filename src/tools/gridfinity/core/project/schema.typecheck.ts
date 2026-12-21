// Compile-time checks run by tsc, never imported: each @ts-expect-error below must stay an error.

import type { BaseplateParams } from "@/tools/gridfinity/core/baseplate"
import type { BinParams } from "@/tools/gridfinity/core/bin"
import type { LidParams } from "@/tools/gridfinity/core/lid"
import type { DrawersParams } from "@/tools/gridfinity/core/drawers"
import { BASEPLATE_FIELDS, BIN_FIELDS, DRAWERS_FIELDS, LID_FIELDS, type Fields } from "./schema"

export function schemaTypeChecks(): unknown[] {
  const { lip, ...withoutLip } = BIN_FIELDS
  // @ts-expect-error the required `lip` has no schema
  const a: Fields<BinParams> = withoutLip
  const { internalFloorCap, ...withoutCap } = BIN_FIELDS
  // @ts-expect-error the optional `internalFloorCap` has no schema
  const b: Fields<BinParams> = withoutCap
  // @ts-expect-error a new optional parameter needs a schema
  const c: Fields<BinParams & { newOption?: number }> = BIN_FIELDS
  // @ts-expect-error a new baseplate parameter needs one too
  const d: Fields<BaseplateParams & { newOption: boolean }> = BASEPLATE_FIELDS
  // @ts-expect-error and a new lid parameter
  const e: Fields<LidParams & { newOption: boolean }> = LID_FIELDS
  // @ts-expect-error and a new drawers parameter
  const f: Fields<DrawersParams & { newOption: boolean }> = DRAWERS_FIELDS
  return [lip, internalFloorCap, a, b, c, d, e, f]
}
