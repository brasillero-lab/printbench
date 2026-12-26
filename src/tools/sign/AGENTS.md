# Sign: agent guide

The editor at `/letras/letreiro/` turns typed text into loose letters, a joined word, a plate with raised letters or a desk sign. A shape that promises one piece must always come out as one solid, whatever the text and font. Read the root [AGENTS.md](../../../AGENTS.md) first.

## Parts

- Letreiro (`sign`) has the shapes Só letras (`letters`, `loose` or `joined`), Com placa (`plate`, `contour` or `rect`) and De mesa (`stand`). Keep it in beta pending print tests.

## Sources of truth

- `core/params.ts` owns ranges, defaults, screw recesses and derived extents in mm. Letter and line spacing and the height of each line are percentages of the letter height, so they scale with it, and a search for the height that fits keeps the proportions.
- `src/shared/lettering/` turns text into contours (`layout.ts`), cleans them (`section.ts`), ties loose pieces (`links.ts`) and gives them height (`relief.ts`). It also holds what this editor and Chaveiro have in common: the limits of the text and the bed (`params.ts`), file names and formats (`files.ts`), the worker's two ends (`client.ts`, `serve.ts`), the editor's state (`useLetteringEditor.ts`) and its screen (`LetteringEditor.tsx`, `controls.tsx`). A change there reaches both tools. Fonts are listed in `src/shared/text/fonts.ts`. Hearts, stars and the other shapes are characters too: `drawings.ts` holds their outlines, one capital high, and the emoji that stand for each. They replace the font's own, so they look the same in every font.
- X runs along the text and y = 0 is the last baseline. Every shape is built in print position, lying on its back at z = 0. The preview stands the desk sign up.

## Construction

- Joined letters slide until they overlap, each one against the whole word before it. A script already overlaps, so it stays put. Two bars per pair of lines and then the shortest bridges tie whatever is still loose. The editor reports how many it added.
- The contour plate has no holes and fills the space between lines. Both screws always sit half way up. On a multiline plate, extend each line’s full width to the screw axis, including the margin even when the line is centred on the axis. Use the same line bounds at both resolutions. Don't choose their height by a threshold: a small edit would make them jump. Bars also widen most necks under 4 mm. They stay inside the margin, so the extents in `params.ts` hold.
- Letters sink into the plate and into the base to join by volume. For a file in two colors they only touch: raised letters start on the plate's face, and the base and its strip stay whole while the letters give way. The letters start exactly at the plate's face, because the editor announces that height for a filament change.
- The letters' backs are flush with the back of the base, so the desk sign prints without supports. Only the front corners of the base are rounded. A strip behind the text carries the letters when tails or cedillas are shown below the line. Hidden ones end inside the base.
- Bridges are trimmed to the text's box, so the announced size and the underside of the base hold.
- A shaped edge is a height field over inset contours. `band.ts` keeps its triangles compact, and `relief.ts` adds points where an edge or a long face lies off its true height. Without either, grooves and ridges show on the finished letters. `relief.ts` assembles its triangles, so exports certify it as an untrusted mesh.

## Validation and export

- `validate` needs the font. Until it loads, the part is pending and export stays enabled: the worker loads the font and validates again. It refuses characters the font lacks, long texts, a chamfer taller than the letters and a plate too thin or too short for the screw head.
- `core/advice.ts` tries every value it suggests for loose letters, a spacing or a height, on the real outlines before the editor shows it.
- The kernel measures what a warning needs on the built section: strokes under two nozzle passes, loose letters that touch and the chamfer in use when strokes are too narrow for the requested one.
- `worker/build.ts` writes one object per solid, so each loose letter is separate in the 3MF and named after the text it holds. A plate or a desk sign also exports with one part per color. Bed overflow is a warning.

## Tests

- `src/shared/lettering/lettering.test.ts` checks every font, the links and the relief against analytic solids. `core/build.test.ts` checks piece counts, margins, recesses, overhangs and the decoded exports. The deep sweep crosses every font, shape and finish.

## Performance

- `bench/node.bench.ts` holds the cases and budgets. The slowest one is a long script text with balloon letters. Run `scripts/smoke-sign.mjs` for the browser checks and `scripts/smoke-sliders.mjs` for live edits.
