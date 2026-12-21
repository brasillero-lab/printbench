// Blocked or full storage and unreadable data fall back to the default with a pt-BR notice instead of throwing.
import { DEFAULT_BED_AREA, bedLabel, validBedArea, type BedArea } from "./bedArea"

export const BED_AREA_STORAGE_KEY = "printbench:mesa"

/** Tests pass fakes; may throw. */
export type BedAreaStorage = Pick<Storage, "getItem" | "setItem">

/** `{ bedWidth, bedDepth }` in mm. */
export function decodeBedArea(raw: unknown): BedArea | null {
  return validBedArea(raw) ? { bedWidth: raw.bedWidth, bedDepth: raw.bedDepth } : null
}

export function loadBedArea(storage: BedAreaStorage | null): { bedArea: BedArea; warning?: string } {
  let text: string | null
  try {
    text = storage?.getItem(BED_AREA_STORAGE_KEY) ?? null
  } catch {
    return { bedArea: DEFAULT_BED_AREA }
  }
  if (text === null) return { bedArea: DEFAULT_BED_AREA }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    raw = null
  }
  const bedArea = decodeBedArea(raw)
  return bedArea ? { bedArea } : { bedArea: DEFAULT_BED_AREA, warning: `A mesa salva não pôde ser lida; usando ${bedLabel(DEFAULT_BED_AREA)}.` }
}

export function saveBedArea(storage: BedAreaStorage | null, bedArea: BedArea): string | null {
  const failed = "Não foi possível salvar a mesa neste navegador (armazenamento cheio ou bloqueado); ela vale só até recarregar."
  if (!storage) return failed
  try {
    storage.setItem(BED_AREA_STORAGE_KEY, JSON.stringify({ bedWidth: bedArea.bedWidth, bedDepth: bedArea.bedDepth }))
    return null
  } catch {
    return failed
  }
}
