import { useCallback, useSyncExternalStore } from "react"

import {
  DEFAULT_PREFERENCES,
  PREFERENCES_STORAGE_KEY,
  loadPreferences,
  savePreferences,
  type DimensionStyle,
  type PreferencesStorage,
  type WorkbenchPreferences,
} from "./preferences"

function browserStorage(): PreferencesStorage | null {
  if (typeof window === "undefined") return null
  try {
    return window.localStorage
  } catch {
    return null
  }
}

const listeners = new Set<() => void>()
let cached: WorkbenchPreferences | null = null
let storageBound = false

function readSnapshot(): WorkbenchPreferences {
  if (cached === null) cached = loadPreferences(browserStorage())
  return cached
}

function serverSnapshot(): WorkbenchPreferences {
  return DEFAULT_PREFERENCES
}

function emit(): void {
  for (const listener of listeners) listener()
}

function preferencesEqual(a: WorkbenchPreferences, b: WorkbenchPreferences): boolean {
  return (Object.keys(DEFAULT_PREFERENCES) as (keyof WorkbenchPreferences)[]).every((key) => a[key] === b[key])
}

function bindStorage(): void {
  if (storageBound || typeof window === "undefined") return
  storageBound = true
  window.addEventListener("storage", (e) => {
    if (e.key !== PREFERENCES_STORAGE_KEY) return
    const next = loadPreferences(browserStorage())
    if (cached && preferencesEqual(cached, next)) return
    cached = next
    emit()
  })
}

function subscribe(listener: () => void): () => void {
  bindStorage()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function updateWorkbenchPreferences(patch: Partial<WorkbenchPreferences>): void {
  const current = readSnapshot()
  const next: WorkbenchPreferences = { ...current, ...patch }
  if (preferencesEqual(next, current)) return
  cached = next
  savePreferences(browserStorage(), next)
  emit()
}

export function resetWorkbenchPreferencesCache(): void {
  cached = null
}

export function useWorkbenchPreferences(): {
  preferences: WorkbenchPreferences
  setDimensionStyle: (style: DimensionStyle) => void
} {
  const preferences = useSyncExternalStore(subscribe, readSnapshot, serverSnapshot)
  const setDimensionStyle = useCallback((dimensionStyle: DimensionStyle) => {
    updateWorkbenchPreferences({ dimensionStyle })
  }, [])
  return { preferences, setDimensionStyle }
}
