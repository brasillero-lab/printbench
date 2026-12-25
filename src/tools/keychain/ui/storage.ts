import { TEXT_ALIGNS } from "@/shared/text/layout"
import { currentFont, LETTER_FONTS } from "@/shared/text/fonts"
import { historySlot } from "@/shared/ui/useHistory"
import { defaults, edges, measures, plates, sides, type Keychain } from "../core/params"

const choices = {
  font: LETTER_FONTS,
  align: TEXT_ALIGNS,
  plate: plates,
  edge: edges,
  side: sides,
} as const

export function decode(raw: string): Keychain | undefined {
  try {
    const { v, ...p } = JSON.parse(raw)
    p.font = currentFont(p.font)
    if (
      v !== 1 ||
      typeof p.text !== "string" ||
      Object.keys(p).length !== Object.keys(defaults).length ||
      !Object.entries(choices).every(([k, list]) => (list as readonly string[]).includes(p[k])) ||
      !measures.every((k) => Number.isFinite(p[k]))
    )
      return
    return p
  } catch {
    return undefined
  }
}

export const session = historySlot<Keychain>({
  key: "printbench:rascunho:letras:chaveiro",
  encode: (p) => JSON.stringify({ v: 1, ...p }),
  decode,
})

export function isDefault(p: Keychain) {
  return (Object.keys(defaults) as (keyof Keychain)[]).every((k) => p[k] === defaults[k])
}
