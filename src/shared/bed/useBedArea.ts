import { useCallback, useEffect, useState } from "react"

import type { BedArea } from "./bedArea"
import { BED_AREA_STORAGE_KEY, loadBedArea, saveBedArea, type BedAreaStorage } from "./storage"

function browserStorage(): BedAreaStorage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

// `notice`: unreadable saved data or a failed save (pt-BR).
export function useBedArea() {
  const [initial] = useState(() => loadBedArea(browserStorage()))
  const [bedArea, setBedAreaState] = useState<BedArea>(initial.bedArea)
  const [notice, setNotice] = useState<string | null>(initial.warning ?? null)

  const setBedArea = useCallback((next: BedArea) => {
    setBedAreaState(next)
    setNotice(saveBedArea(browserStorage(), next))
  }, [])

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== BED_AREA_STORAGE_KEY || e.newValue === null) return
      const loaded = loadBedArea(browserStorage())
      if (!loaded.warning) setBedAreaState(loaded.bedArea)
    }
    window.addEventListener("storage", onStorage)
    return () => window.removeEventListener("storage", onStorage)
  }, [])

  return { bedArea, setBedArea, notice }
}
