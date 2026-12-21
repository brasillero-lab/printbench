import { historySlot, legacyLocalDraft } from "@/shared/ui/useHistory"
import { SHELF_SPACINGS } from "../core/conventions"
import {
  DEFAULT_CUP,
  DEFAULT_FIT,
  DEFAULT_HOOK,
  DEFAULT_SHELF,
  DEFAULT_STATE,
  DEFAULT_TEST,
  PARTS,
  type CupSettings,
  type FitSettings,
  type HookSettings,
  type ShelfSettings,
  type ShelfSpacing,
  type SkadisPart,
  type SkadisState,
  type TestSeries,
} from "../core/params"

export const SKADIS_STORAGE_KEY = "printbench:skadis"

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v)

function record(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" ? Object.fromEntries(Object.entries(v)) : null
}

/** Every numeric key of `defaults` must be a finite number in `raw`. */
function numbers<T extends object>(raw: unknown, defaults: T): T | null {
  const r = record(raw)
  if (!r) return null
  const out = { ...defaults }
  for (const [k, v] of Object.entries(defaults)) {
    if (typeof v !== "number") continue
    const got = r[k]
    if (!finite(got)) return null
    Object.assign(out, { [k]: got })
  }
  return out
}

const isPart = (v: unknown): v is SkadisPart => PARTS.some((p) => p === v)
const isSeries = (v: unknown): v is TestSeries => v === "single" || v === "width" || v === "clearance"
const isSpacing = (v: unknown): v is ShelfSpacing => SHELF_SPACINGS.some((s) => s === v)

/** Falls back to the defaults on anything unreadable (v0: no migrations). */
export function decodeSkadisState(raw: string | null): SkadisState {
  if (!raw) return DEFAULT_STATE
  try {
    const p = record(JSON.parse(raw))
    if (!p || p.v !== 0 || !isPart(p.part)) return DEFAULT_STATE
    const fit: FitSettings | null = numbers(p.fit, DEFAULT_FIT)
    const hook: HookSettings | null = numbers(p.hook, DEFAULT_HOOK)
    const cup: CupSettings | null = numbers(p.cup, DEFAULT_CUP)
    const shelfNumbers = numbers(p.shelf, DEFAULT_SHELF)
    const spacing = record(p.shelf)?.spacing
    const series = record(p.test)?.series
    if (!fit || !hook || !cup || !shelfNumbers || !isSpacing(spacing) || !isSeries(series)) return DEFAULT_STATE
    const shelf: ShelfSettings = { ...shelfNumbers, spacing }
    return { part: p.part, fit, hook, cup, shelf, test: { ...DEFAULT_TEST, series } }
  } catch {
    return DEFAULT_STATE
  }
}

export function encodeSkadisState(state: SkadisState): string {
  return JSON.stringify({ v: 0, ...state })
}

// This tab's draft; the localStorage key of older builds is offered once.
export const skadisSession = historySlot<SkadisState>({
  key: "printbench:rascunho:skadis",
  encode: encodeSkadisState,
  decode: decodeSkadisState,
  legacy: legacyLocalDraft(SKADIS_STORAGE_KEY, decodeSkadisState),
})

const same = <T extends object>(a: T, b: T) => Object.entries(b).every(([k, v]) => Object.is(Reflect.get(a, k), v))

/** The current part's settings and the shared fit are the defaults. */
export function isDefaultPart(state: SkadisState): boolean {
  if (!same(state.fit, DEFAULT_FIT)) return false
  switch (state.part) {
    case "hook":
      return same(state.hook, DEFAULT_HOOK)
    case "cup":
      return same(state.cup, DEFAULT_CUP)
    case "shelf":
      return same(state.shelf, DEFAULT_SHELF)
    case "test":
      return same(state.test, DEFAULT_TEST)
  }
}
