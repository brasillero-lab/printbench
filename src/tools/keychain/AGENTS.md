# Keychain: agent guide

The editor at `/letras/chaveiro/` raises typed text on a backing with a hole for a split ring. The backing, the ring and the letters must always come out as one solid, with the full wall around a free hole. Read the root [AGENTS.md](../../../AGENTS.md) first.

## Parts

- Chaveiro (`keychain`) has the backings Segue as letras (`contour`) and Retangular (`rect`). The ring goes on the left, on top or on the right. Keep it in beta pending print tests.

## Sources of truth

- `core/params.ts` owns ranges, defaults, the ring's place and derived extents in mm. The default hole and wall are cross-checked against split ring sizes and common keychains, not against a print.
- `src/shared/lettering/` turns text into contours, ties loose pieces and gives them height. It also holds the editor, the worker plumbing, the file formats and the text limits that this tool shares with Letreiro, so a change there reaches both. Fonts are listed in `src/shared/text/fonts.ts`.
- X runs along the text, y = 0 is the last baseline and the back lies at z = 0. The part prints as shown.

## Construction

- `frame` slides the ring towards the text until its hole is one margin away from the nearest letter, so the hole never thins the material under a letter. The filled space between lines counts as an obstacle too, or the hole would end up where no split ring can reach. `standoff` finds that place by rolling a disc over the outline from outside. The disc must stay at least as wide as every radius that `plateSection` closes with and as the ring's tab, or the backing closes over the hole. On a rectangle the hole starts at the edge and moves between the rounded corners. The editor says when a side leaves no room to move it.
- The outline has a single hole, the ring's. `frame` also places the bars between distant words, because the hole rests on them. Never cut a bar to free the hole: the two words would hang on a sliver. Where the ring sits across a gap, `standoff` also returns the seat below it, from the same surface that the hole rests on. The seat ends at the plate, never in the open. A second estimate of that surface would leave the ring loose at the limit.
- Letters sink into the plate to join by volume and start exactly at its face, the height the editor announces for a filament change.
- The bevel also breaks the edge of the hole. It stays outside the letters' feet and leaves half of the ring's wall flat, so it takes at most a quarter of the wall on each side.

## Validation and export

- `validate` needs the font. Until it loads, the part is pending. It refuses characters the font lacks, a bevel that reaches the letters and corners so round that a letter would hang over the edge.
- With one keychain per line, `core/list.ts` turns the text into keychains that share every other setting, checks each one and packs them on beds. A quantity counts only before the name, as in 3x Ana, because x3 after it can be part of the name. `core/markers.ts` finds the numbers or bullets of a pasted list. They leave the text only when the person asks, since tags can be numbered. The editor shows one at a time, and the rest of the code only ever sees single keychains. The count of beds on screen and the file come from the same `arrange`.
- 3MF and STL hold one solid. The files in two colors hold the backing and the letters apart, aligned, in one 3MF object or in a ZIP with an STL for each. There the letters start on the plate's face without sinking.

## Tests

- `core/build.test.ts` measures the hole, the wall around it, its distance to the letters and the neck for every side and for texts with gaps. The deep sweep crosses fonts, sides, positions and backings.

## Performance

- `bench/node.bench.ts` holds the cases and budgets. Run `scripts/smoke-keychain.mjs` for the browser checks and `scripts/smoke-sliders.mjs` for live edits.
