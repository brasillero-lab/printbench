import type { Font } from "opentype.js"

import { MessageError } from "@/shared/errors"
import { message } from "@/shared/message"

// Parser and font files load on first use via dynamic imports, so sessions without text never fetch them.
// Before a font loads, `getFont` throws and the bin code reports the text as pending.
export type FontId = LetterFont | "barlow-condensed"

/** Fonts for labels engraved on other parts. */
export const FONT_IDS: readonly FontId[] = ["atkinson", "barlow-condensed"]

/** Fonts for parts made of text. */
export const LETTER_FONTS = [
  "fredoka",
  "chewy",
  "lilita",
  "pacifico",
  "oleo-script",
  "righteous",
  "bangers",
  "bungee",
  "anton",
  "lora",
  "alfa-slab",
  "atkinson",
] as const
/** Letters that connect at normal spacing. */
export const SCRIPT_FONTS: readonly LetterFont[] = ["pacifico"]
export type LetterFont = (typeof LETTER_FONTS)[number]

/** Fonts no longer offered, and the closest one for drafts that still name them. */
const RETIRED: Readonly<Record<string, LetterFont>> = { silkscreen: "bungee", damion: "pacifico" }
export const currentFont = (id: unknown): unknown => (typeof id === "string" && Object.hasOwn(RETIRED, id) ? RETIRED[id] : id)

export const FONT_LABELS: Readonly<Record<FontId, string>> = {
  atkinson: "Atkinson Hyperlegible Bold",
  "barlow-condensed": "Barlow Condensed Bold",
  fredoka: "Fredoka Bold",
  chewy: "Chewy",
  lilita: "Lilita One",
  righteous: "Righteous",
  bungee: "Bungee",
  "alfa-slab": "Alfa Slab One",
  anton: "Anton",
  pacifico: "Pacifico",
  "oleo-script": "Oleo Script Bold",
  bangers: "Bangers",
  lora: "Lora Bold",
}

const FILES: Readonly<Record<FontId, () => Promise<{ default: string }>>> = {
  atkinson: () => import("./fonts/AtkinsonHyperlegible-Bold.ttf?inline"),
  "barlow-condensed": () => import("./fonts/BarlowCondensed-Bold.ttf?inline"),
  fredoka: () => import("./fonts/Fredoka-Bold.ttf?inline"),
  chewy: () => import("./fonts/Chewy-Regular.ttf?inline"),
  lilita: () => import("./fonts/LilitaOne-Regular.ttf?inline"),
  righteous: () => import("./fonts/Righteous-Regular.ttf?inline"),
  bungee: () => import("./fonts/Bungee-Regular.ttf?inline"),
  "alfa-slab": () => import("./fonts/AlfaSlabOne-Regular.ttf?inline"),
  anton: () => import("./fonts/Anton-Regular.ttf?inline"),
  pacifico: () => import("./fonts/Pacifico-Regular.ttf?inline"),
  "oleo-script": () => import("./fonts/OleoScript-Bold.ttf?inline"),
  bangers: () => import("./fonts/Bangers-Regular.ttf?inline"),
  lora: () => import("./fonts/Lora-Bold.ttf?inline"),
}

// atob exists in browsers, workers and Node.
function dataUrlBytes(url: string): ArrayBuffer {
  const comma = url.indexOf(",")
  if (comma < 0 || !url.slice(0, comma).endsWith(";base64")) throw new MessageError(message("shared.fonts.unreadable"))
  const bin = atob(url.slice(comma + 1))
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return bytes.buffer
}

const parsed = new Map<FontId, Font>()
const loading = new Map<FontId, Promise<Font>>()
const listeners = new Set<() => void>()

/** Replaced with a new identity each time a font loads. */
export type LoadedFonts = ReadonlySet<FontId>
let loadedSnapshot: LoadedFonts = new Set()

export function fontLoaded(id: FontId): boolean {
  return parsed.has(id)
}

export function loadFont(id: FontId): Promise<Font> {
  return loadFontFrom(id, FILES[id])
}

// A rejected load is forgotten, never cached, so "Tentar novamente" or the next build retries it.
export function loadFontFrom(id: FontId, file: () => Promise<{ default: string }>): Promise<Font> {
  const done = parsed.get(id)
  if (done) return Promise.resolve(done)
  let p = loading.get(id)
  if (!p) {
    // On any rejection in the chain (import, file or parse), not only the imports'.
    const forget = (err: unknown): never => {
      loading.delete(id)
      throw err
    }
    p = Promise.all([import("opentype.js"), file()])
      .then(([{ parse }, file]) => {
        const font = parse(dataUrlBytes(file.default))
        parsed.set(id, font)
        loadedSnapshot = new Set(parsed.keys())
        loading.delete(id)
        for (const l of [...listeners]) l()
        return font
      })
      .catch(forget)
    loading.set(id, p)
  }
  return p
}

export async function loadAllFonts(): Promise<void> {
  await Promise.all(FONT_IDS.map(loadFont))
}

export function onFontLoaded(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

// Same object until a font loads (useSyncExternalStore snapshot).
export function loadedFonts(): LoadedFonts {
  return loadedSnapshot
}

// The font cache is invisible to React: passing the snapshot makes it an input so memos (and the React
// Compiler's) recompute when a font loads. Handlers and the worker read the cache directly.
export function withFonts<T>(fonts: LoadedFonts, read: () => T): T {
  void fonts
  return read()
}

export function getFont(id: FontId): Font {
  const font = parsed.get(id)
  if (!font) throw new MessageError(message("shared.fonts.notLoaded", { font: FONT_LABELS[id] ?? id }))
  return font
}

/** Font units; OS/2 sCapHeight, else the flat top of "H". */
export function capHeightUnits(font: Font): number {
  const cap = font.tables.os2?.sCapHeight
  if (cap && cap > 0) return cap
  return font.charToGlyph("H").getBoundingBox().y2
}
