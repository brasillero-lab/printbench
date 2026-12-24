/** The part of opentype.js 2.0.0 printbench uses (the package ships no types). Font units, y up. */
declare module "opentype.js" {
  export type PathCommand =
    | { type: "M"; x: number; y: number }
    | { type: "L"; x: number; y: number }
    | { type: "Q"; x1: number; y1: number; x: number; y: number }
    | { type: "C"; x1: number; y1: number; x2: number; y2: number; x: number; y: number }
    | { type: "Z" }

  export interface BoundingBox {
    x1: number
    y1: number
    x2: number
    y2: number
    isEmpty(): boolean
  }

  export interface Path {
    commands: PathCommand[]
    getBoundingBox(): BoundingBox
  }

  export interface Glyph {
    index: number
    name: string | null
    unicode?: number
    advanceWidth?: number
    /** At the origin, font units. */
    path: Path
    getBoundingBox(): BoundingBox
  }

  export type KerningTable = object

  export interface Font {
    unitsPerEm: number
    ascender: number
    descender: number
    numGlyphs: number
    glyphs: { get(index: number): Glyph; length: number }
    tables: { os2?: { sCapHeight?: number; sxHeight?: number } } & Record<string, unknown>
    charToGlyph(c: string): Glyph
    hasChar(c: string): boolean
    /** With the font's default substitutions (ligatures). */
    stringToGlyphs(s: string): Glyph[]
    /** GPOS pair adjustment or the kern table, font units. */
    getKerningValue(left: Glyph, right: Glyph): number
    position: {
      /** Undefined without a GPOS table. */
      getKerningTables(script: string): KerningTable[] | undefined
      getKerningValue(tables: KerningTable[], left: number, right: number): number
    }
  }

  export function parse(buffer: ArrayBuffer): Font
}
