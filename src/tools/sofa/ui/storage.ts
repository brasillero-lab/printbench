import { historySlot, legacyLocalDraft } from "@/shared/ui/useHistory"
import {
  DEFAULT_CHAIN_SETTINGS,
  DEFAULT_SOFA_STATE,
  DEFAULT_THICKNESS,
  DEFAULT_TRAY_SETTINGS,
  type ChainSettings,
  type EndConnector,
  type HingeStyle,
  type SofaPartKind,
  type SofaState,
  type TraySettings,
} from "../core/params"

export const SOFA_STORAGE_KEY = "printbench:sofa"

interface StoredSofaV0 {
  v: 0
  part: SofaPartKind
  thickness: number
  tray: TraySettings
  chain: ChainSettings
}

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v)

const TRAY_KEYS = Object.keys(DEFAULT_TRAY_SETTINGS) as (keyof TraySettings)[]
const CHAIN_NUMBER_KEYS = (Object.keys(DEFAULT_CHAIN_SETTINGS) as (keyof ChainSettings)[]).filter(
  (k) => typeof DEFAULT_CHAIN_SETTINGS[k] === "number"
)

function validPart(v: unknown): v is SofaPartKind {
  return v === "tray" || v === "chain"
}

function validConnector(v: unknown): v is EndConnector {
  return v === "none" || v === "rail" || v === "groove"
}

function validHingeStyle(v: unknown): v is HingeStyle {
  return v === "sketch" || v === "collar"
}

function record(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" ? (v as Record<string, unknown>) : null
}

function decodeTray(v: unknown): TraySettings | null {
  const t = record(v)
  if (!t || !TRAY_KEYS.every((k) => finite(t[k]))) return null
  const out = { ...DEFAULT_TRAY_SETTINGS }
  for (const k of TRAY_KEYS) out[k] = t[k] as number
  return out
}

function decodeChain(v: unknown): ChainSettings | null {
  const c = record(v)
  if (!c || !CHAIN_NUMBER_KEYS.every((k) => finite(c[k]))) return null
  if (!validConnector(c.startConnector) || !validConnector(c.endConnector) || !validHingeStyle(c.hingeStyle)) return null
  const out: ChainSettings = {
    ...DEFAULT_CHAIN_SETTINGS,
    startConnector: c.startConnector,
    endConnector: c.endConnector,
    hingeStyle: c.hingeStyle,
  }
  for (const k of CHAIN_NUMBER_KEYS) (out[k] as number) = c[k] as number
  return out
}

/** Falls back to defaults on anything unreadable (v0: no migrations). */
export function decodeSofaState(raw: string | null): SofaState {
  if (!raw) return DEFAULT_SOFA_STATE
  try {
    const parsed = record(JSON.parse(raw))
    if (!parsed || parsed.v !== 0 || !validPart(parsed.part) || !finite(parsed.thickness)) return DEFAULT_SOFA_STATE
    const tray = decodeTray(parsed.tray)
    const chain = decodeChain(parsed.chain)
    if (!tray || !chain) return DEFAULT_SOFA_STATE
    return { part: parsed.part, thickness: parsed.thickness, tray, chain }
  } catch {
    return DEFAULT_SOFA_STATE
  }
}

export function encodeSofaState(state: SofaState): string {
  const payload: StoredSofaV0 = {
    v: 0,
    part: state.part,
    thickness: state.thickness,
    tray: state.tray,
    chain: state.chain,
  }
  return JSON.stringify(payload)
}

// This tab's draft; the localStorage key of older builds is offered once.
export const sofaSession = historySlot<SofaState>({
  key: "printbench:rascunho:sofa",
  encode: encodeSofaState,
  decode: decodeSofaState,
  legacy: legacyLocalDraft(SOFA_STORAGE_KEY, decodeSofaState),
})

const sameSettings = <T extends object>(a: T, b: T) =>
  (Object.keys(b) as (keyof T)[]).every((k) => a[k] === b[k])

/** With the shared thickness. */
export function isDefaultPart(state: SofaState): boolean {
  if (state.thickness !== DEFAULT_THICKNESS) return false
  return state.part === "tray"
    ? sameSettings(state.tray, DEFAULT_TRAY_SETTINGS)
    : sameSettings(state.chain, DEFAULT_CHAIN_SETTINGS)
}
