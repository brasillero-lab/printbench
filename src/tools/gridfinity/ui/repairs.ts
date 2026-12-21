import { applyPatch, type Repair } from "@/tools/gridfinity/core/project/diagnostics"
import type { StoredPart } from "@/tools/gridfinity/core/project/part"

/** A stale press (another revision, or parameters that moved on) leaves the state as it is. */
export function repairUpdate<P extends object>(repair: Repair, kind: StoredPart["kind"], revision: number, current: number, verifiedOn: P): (p: P) => P {
  return (p) => {
    if (repair.revision !== current || revision !== current || p !== verifiedOn || repair.patch.part !== kind) return p
    return applyPatch({ kind, params: p } as StoredPart, repair.patch).params as P
  }
}
