import { historySlot } from "@/shared/ui/useHistory"
import { hasInsert, threads } from "../core/fasteners"
import { defaults, measures, type Pull } from "../core/params"

export function decode(raw: string): Pull | undefined {
  try {
    const { v, ...p } = JSON.parse(raw)
    if (
      v !== 5 ||
      (p.mounting !== "direct" && p.mounting !== "insert") ||
      Object.keys(p).length !== Object.keys(defaults).length ||
      !measures.every((key) => Number.isFinite(p[key])) ||
      !threads.includes(p.directThread) ||
      !threads.includes(p.insertThread) ||
      !hasInsert(p.insertThread) ||
      !Number.isFinite(p.panel) ||
      p.panel < 0 ||
      p.panel > 40 ||
      ![p.directLength, p.insertLength].every(
        (n) => Number.isFinite(n) && n > 0 && n <= 51
      )
    )
      return
    return p
  } catch {
    return undefined
  }
}

export const session = historySlot<Pull>({
  key: "printbench:rascunho:moveis:alca",
  encode: (p) => JSON.stringify({ v: 5, ...p }),
  decode,
})

export function isDefault(p: Pull) {
  return (Object.keys(defaults) as (keyof Pull)[]).every(
    (k) => p[k] === defaults[k]
  )
}
