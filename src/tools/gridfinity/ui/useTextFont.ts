import { useEffect, useSyncExternalStore } from "react"

import { binTextFonts, type BinParams } from "@/tools/gridfinity/core/bin"
import {
  fontLoaded,
  loadFont,
  loadedFonts,
  onFontLoaded,
  type LoadedFonts,
} from "@/shared/text/fonts"

/** The same snapshot on the server renderer: tests render panels to markup. */
export function useLoadedFonts(): LoadedFonts {
  return useSyncExternalStore(onFontLoaded, loadedFonts, loadedFonts)
}

/** Every render-time read that depends on the fonts goes through `withFonts` with this snapshot. */
export function useTextFont(
  bins: BinParams | null | readonly (BinParams | null)[],
  attempt = 0
): LoadedFonts {
  const list = Array.isArray(bins)
    ? (bins as readonly (BinParams | null)[])
    : [bins as BinParams | null]
  const fonts = [...new Set(list.flatMap((p) => (p ? binTextFonts(p) : [])))]
    .sort()
    .join("|")
  useEffect(() => {
    // "Tentar novamente" (a new `attempt`) loads it again: the loader forgets failures.
    for (const font of fonts
      ? (fonts.split("|") as ReturnType<typeof binTextFonts>)
      : []) {
      if (!fontLoaded(font)) loadFont(font).catch(() => {})
    }
  }, [fonts, attempt])
  return useLoadedFonts()
}
