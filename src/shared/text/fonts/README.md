# Bottom-text fonts

Bundled with the app for the text engraved under bins: each file becomes its own chunk (inlined as a base64 data URL with `?inline`: Vitest's built-in, and a Turbopack rule in `next.config.ts` for the app), loaded with the parser only when a bin has text, never fetched from outside the app. Both are licensed under the **SIL Open Font License 1.1**; the licence text is next to each file and travels with it.

| File | Font | Licence | Source | SHA-256 |
|---|---|---|---|---|
| `AtkinsonHyperlegible-Bold.ttf` | Atkinson Hyperlegible Bold 1.006, © 2020 Braille Institute of America | [OFL-AtkinsonHyperlegible.txt](OFL-AtkinsonHyperlegible.txt) | google/fonts `ofl/atkinsonhyperlegible/` (upstream googlefonts/atkinson-hyperlegible @ 1cb3116), fetched 2026-11-18 | `5a3b0c8cc8ca545155150b4512a1fa248298df121c50d6557e651e61fbdab92f` |
| `BarlowCondensed-Bold.ttf` | Barlow Condensed Bold 1.4, © 2017 The Barlow Project Authors | [OFL-BarlowCondensed.txt](OFL-BarlowCondensed.txt) | google/fonts `ofl/barlowcondensed/` (upstream jpt/barlow @ b4726dd), fetched 2026-11-18 | `e476562ec9c1e16cf16475895b511f08c804f438cc9a9f80a44ea50a0eeb5b65` |

Why these: bold sans faces with even strokes, which engrave and print better than thin ones. Atkinson Hyperlegible was designed to tell similar characters apart (0/O, 1/l/I), which matters at a few millimetres; Barlow Condensed fits longer text into the 35.6 mm foot face. Both cover Portuguese and the × of the size line. Plain TTF (no WOFF2 decompression needed). Parsed with opentype.js 2.0.0 (MIT).
