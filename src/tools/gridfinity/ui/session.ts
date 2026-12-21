import { historySlot, type DraftCodec } from "@/shared/ui/useHistory"
import type { BaseplateParams } from "@/tools/gridfinity/core/baseplate"
import type { BinParams } from "@/tools/gridfinity/core/bin"
import type { DrawersParams } from "@/tools/gridfinity/core/drawers"
import type { LidParams } from "@/tools/gridfinity/core/lid"
import { decodeBaseplateParams, decodeBinParams, decodeDrawersParams, decodeLidParams } from "@/tools/gridfinity/core/project/schema"

// The same decoders as a saved part: a draft from another build that they refuse is dropped, not migrated.
function codec<T>(name: string, decode: (value: unknown) => T): DraftCodec<T> {
  return {
    key: `printbench:rascunho:gridfinity:${name}`,
    encode: (value) => JSON.stringify(value),
    decode: (raw) => {
      try {
        return decode(JSON.parse(raw))
      } catch {
        return undefined
      }
    },
  }
}

// Each part opens a new editor. Drafts and their undo history live here for the page load; the last value of each
// also stays in the tab's sessionStorage, without its history, so a reload can offer it back.
export const session = {
  bin: historySlot(codec<BinParams>("caixa", decodeBinParams)),
  baseplate: historySlot(codec<BaseplateParams>("base", decodeBaseplateParams)),
  lid: historySlot(codec<LidParams>("tampa", decodeLidParams)),
  drawers: historySlot(codec<DrawersParams>("gavetas", decodeDrawersParams)),
}
