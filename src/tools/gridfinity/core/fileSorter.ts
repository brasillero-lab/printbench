import type { Message } from "@/shared/message"
import { binChecks, binEnvelope, binTall, cavityContext, checkMessages, setWallMode, wallModeOf, type BinParams } from "./bin"
import { DEFAULT_TALL_TOP, TALL_QUICK_THICKNESS } from "./conventions"
import { splitEqual, wallCount, walls, withIds } from "./layout"
import { tallOf } from "./tall"

/** mm above the rim: the default 70 over a 3 u rim of 24.8. */
const FREE_HEIGHT = 45

/** Only on a bin without walls: the quick start would otherwise replace the user's layout. */
export function canFileSorter(p: BinParams): boolean {
  return !p.solid && !p.vaseMode && wallCount(p.layout) === 0
}

/** The top inset leaves a flat top on the shortest plate, so it fits small bins too. */
export function withFileSorter(p: BinParams): BinParams {
  const thick: BinParams = { ...p, dividerThickness: TALL_QUICK_THICKNESS }
  const layout = splitEqual(withIds(p.layout), [], "y", Math.max(2, Math.round(p.cellsY)), cavityContext(thick))
  let out: BinParams = { ...thick, layout }
  for (const w of walls(layout, cavityContext(out))) out = setWallMode(out, w.id, "tall")
  const t = tallOf(p)
  const top = Math.max(t.top, DEFAULT_TALL_TOP, Math.ceil(binEnvelope(out).z + FREE_HEIGHT))
  out = { ...out, tall: { ...t, top, sides: { ...t.sides, front: true, back: true } } }
  const plan = binTall(out)
  const shortest = Math.min(...[...plan.blades, ...plan.raised].map((x) => x.u1 - x.u0))
  return { ...out, tall: { ...out.tall!, topInset: Math.min(t.topInset, Math.floor(shortest / 3)) } }
}

/** The refusal and its advice, shown one after the other. */
export function fileSorterIssue(p: BinParams): readonly Message[] | null {
  const errors = binChecks(withFileSorter(p)).filter((c) => (c.severity ?? "error") === "error")
  return errors[0] ? checkMessages(errors[0]) : null
}

export function withAllTall(p: BinParams): BinParams {
  return walls(withIds(p.layout), cavityContext(p))
    .filter((w) => wallModeOf(p, w.id) === "fixed")
    .reduce((q, w) => setWallMode(q, w.id, "tall"), p)
}
