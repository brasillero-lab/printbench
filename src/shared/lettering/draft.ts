import { TEXT_ALIGNS } from "@/shared/text/layout"
import { currentFont, LETTER_FONTS } from "@/shared/text/fonts"
import { historySlot } from "@/shared/ui/useHistory"
import type { TextSettings } from "./layout"
import { edges, plates } from "./params"

/** The tab's draft of a part made of text. `choices` lists what each of its own options accepts. */
export function letteringDraft<P extends TextSettings>(part: string, defaults: P, measures: readonly (keyof P)[], choices: Partial<Record<keyof P, readonly string[]>>) {
  const keys = Object.keys(defaults) as (keyof P)[]
  const lists = Object.entries({ font: LETTER_FONTS, align: TEXT_ALIGNS, edge: edges, plate: plates, ...choices }) as [keyof P, readonly string[]][]
  function decode(raw: string): P | undefined {
    try {
      const { v, ...p } = JSON.parse(raw)
      p.font = currentFont(p.font)
      if (
        v !== 1 ||
        typeof p.text !== "string" ||
        Object.keys(p).length !== keys.length ||
        !lists.every(([k, list]) => list.includes(p[k])) ||
        !measures.every((k) => Number.isFinite(p[k]))
      )
        return
      return p
    } catch {
      return undefined
    }
  }
  return {
    decode,
    session: historySlot<P>({ key: `printbench:rascunho:letras:${part}`, encode: (p) => JSON.stringify({ v: 1, ...p }), decode }),
    isDefault: (p: P) => keys.every((k) => p[k] === defaults[k]),
  }
}
