// node scripts/font-samples.mjs: draws each letter font's name in its own shapes for the font picker.
import { readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { fileURLToPath } from "node:url"
import opentype from "opentype.js"

const root = resolve(import.meta.dirname, "..")
const FONTS = {
  fredoka: ["Fredoka-Bold", "Fredoka"],
  chewy: ["Chewy-Regular", "Chewy"],
  lilita: ["LilitaOne-Regular", "Lilita"],
  pacifico: ["Pacifico-Regular", "Pacifico"],
  "oleo-script": ["OleoScript-Bold", "Oleo"],
  righteous: ["Righteous-Regular", "Righteous"],
  bangers: ["Bangers-Regular", "Bangers"],
  bungee: ["Bungee-Regular", "Bungee"],
  anton: ["Anton-Regular", "Anton"],
  lora: ["Lora-Bold", "Lora"],
  "alfa-slab": ["AlfaSlabOne-Regular", "Alfa Slab"],
  atkinson: ["AtkinsonHyperlegible-Bold", "Atkinson"],
}

// The parser's own writer drops the space before a rounded zero.
const draw = (commands) =>
  commands
    .map(({ type, ...c }) => type + [c.x1, c.y1, c.x2, c.y2, c.x, c.y].filter((v) => v !== undefined).map((v) => Math.round(v) + 0).join(" "))
    .join("")

/** Units: 100 per capital height, y down, baseline at 0. */
export function fontSamples() {
  return Object.fromEntries(
    Object.entries(FONTS).map(([id, [file, name]]) => {
      const data = readFileSync(resolve(root, `src/shared/text/fonts/${file}.ttf`))
      const font = opentype.parse(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength))
      const size = (100 * font.unitsPerEm) / font.charToGlyph("H").getBoundingBox().y2
      // Letter by letter, as the parts are built: the parser cannot shape whole words in every font.
      const tables = font.position.getKerningTables("latn")
      const path = new opentype.Path()
      let pen = 0
      const glyphs = [...name].map((c) => font.charToGlyph(c))
      glyphs.forEach((glyph, i) => {
        path.extend(glyph.getPath(pen, 0, size))
        const next = glyphs[i + 1]
        const kern = !next ? 0 : tables?.length ? font.position.getKerningValue(tables, glyph.index, next.index) : font.getKerningValue(glyph, next)
        pen += ((glyph.advanceWidth + kern) * size) / font.unitsPerEm
      })
      const box = path.getBoundingBox()
      return [id, { x: Math.floor(box.x1), width: Math.ceil(box.x2 - box.x1), d: draw(path.commands) }]
    })
  )
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  writeFileSync(resolve(root, "src/shared/lettering/fontSamples.json"), JSON.stringify(fontSamples(), null, 1) + "\n")
