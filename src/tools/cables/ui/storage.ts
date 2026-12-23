import { historySlot } from "@/shared/ui/useHistory"
import {
  defaults,
  fills,
  measures,
  mounts,
  profiles,
  type Holder,
} from "../core/params"

export function decode(raw: string): Holder | undefined {
  try {
    const { v, ...p } = JSON.parse(raw)
    if (
      v !== 1 ||
      !fills.includes(p.fill) ||
      !profiles.includes(p.profile) ||
      !mounts.includes(p.mount) ||
      Object.keys(p).length !== Object.keys(defaults).length ||
      !measures.every((k) => Number.isFinite(p[k]))
    )
      return
    return p
  } catch {
    return undefined
  }
}

export const session = historySlot<Holder>({
  key: "printbench:rascunho:moveis:cabos",
  encode: (p) => JSON.stringify({ v: 1, ...p }),
  decode,
})

export function isDefault(p: Holder) {
  return (Object.keys(defaults) as (keyof Holder)[]).every(
    (k) => p[k] === defaults[k]
  )
}
