import { useEffect, useState, useSyncExternalStore } from "react"

import { fontLoaded, loadedFonts, loadFont, onFontLoaded, type FontId, type LoadedFonts } from "@/shared/text/fonts"

/** The same snapshot on the server renderer: tests render panels to markup. */
export function useLoadedFonts(): LoadedFonts {
  return useSyncExternalStore(onFontLoaded, loadedFonts, loadedFonts)
}

/** Loads one font and reports a failure. A new `attempt` tries again. */
export function useFont(font: FontId, attempt: number) {
  const fonts = useLoadedFonts()
  const request = `${font}|${attempt}`
  const [failed, setFailed] = useState<string | null>(null)
  useEffect(() => {
    if (fontLoaded(font)) return
    let live = true
    loadFont(font).catch(() => live && setFailed(request))
    return () => {
      live = false
    }
  }, [font, request])
  return { fonts, ready: fonts.has(font), failed: failed === request && !fonts.has(font) }
}
