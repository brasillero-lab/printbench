export type DimensionStyle = "line" | "floating"

export interface WorkbenchPreferences {
  dimensionStyle: DimensionStyle
}

export const PREFERENCES_STORAGE_KEY = "printbench:preferencias"

export const DEFAULT_PREFERENCES: WorkbenchPreferences = {
  dimensionStyle: "line",
}

export type PreferencesStorage = Pick<Storage, "getItem" | "setItem">

export function isDimensionStyle(value: unknown): value is DimensionStyle {
  return value === "line" || value === "floating"
}

export function decodePreferences(raw: unknown): WorkbenchPreferences {
  if (typeof raw !== "object" || raw === null) return DEFAULT_PREFERENCES
  const candidate = raw as Partial<Record<keyof WorkbenchPreferences, unknown>>
  return {
    dimensionStyle: isDimensionStyle(candidate.dimensionStyle) ? candidate.dimensionStyle : DEFAULT_PREFERENCES.dimensionStyle,
  }
}

export function loadPreferences(storage: PreferencesStorage | null): WorkbenchPreferences {
  let text: string | null
  try {
    text = storage?.getItem(PREFERENCES_STORAGE_KEY) ?? null
  } catch {
    return DEFAULT_PREFERENCES
  }
  if (text === null) return DEFAULT_PREFERENCES
  try {
    return decodePreferences(JSON.parse(text))
  } catch {
    return DEFAULT_PREFERENCES
  }
}

export function savePreferences(storage: PreferencesStorage | null, prefs: WorkbenchPreferences): boolean {
  if (!storage) return false
  try {
    storage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify(prefs))
    return true
  } catch {
    return false
  }
}
