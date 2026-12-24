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
  righteous: ["Righteous-Regular", "Righteous"],
  bungee: ["Bungee-Regular", "Bungee"],
  "alfa-slab": ["AlfaSlabOne-Regular", "Alfa Slab"],
  anton: ["Anton-Regular", "Anton"],
  silkscreen: ["Silkscreen-Bold", "Silkscreen"],
  pacifico: ["Pacifico-Regular", "Pacifico"],
  damion: ["Damion-Regular", "Damion"],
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
      const path = font.getPath(name, 0, 0, size)
      const box = path.getBoundingBox()
      return [id, { x: Math.floor(box.x1), width: Math.ceil(box.x2 - box.x1), d: draw(path.commands) }]
    })
  )
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  writeFileSync(resolve(root, "src/shared/lettering/fontSamples.json"), JSON.stringify(fontSamples(), null, 1) + "\n")
