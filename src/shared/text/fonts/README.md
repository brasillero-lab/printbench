# Fonts

Bundled with the app for engraved labels and for parts made of text: each file becomes its own chunk (inlined as a base64 data URL with `?inline`: Vitest's built-in, and a Turbopack rule in `next.config.ts` for the app), loaded with the parser only when a part uses it, never fetched from outside the app. All are licensed under the **SIL Open Font License 1.1**, except Chewy, under the **Apache License 2.0**. The licence text is next to each file and travels with it.

| File | Font | Licence | Source | SHA-256 |
|---|---|---|---|---|
| `AtkinsonHyperlegible-Bold.ttf` | Atkinson Hyperlegible Bold 1.006, © 2020 Braille Institute of America | [OFL-AtkinsonHyperlegible.txt](OFL-AtkinsonHyperlegible.txt) | google/fonts `ofl/atkinsonhyperlegible/` (upstream googlefonts/atkinson-hyperlegible @ 1cb3116), fetched 2026-11-18 | `5a3b0c8cc8ca545155150b4512a1fa248298df121c50d6557e651e61fbdab92f` |
| `BarlowCondensed-Bold.ttf` | Barlow Condensed Bold 1.4, © 2017 The Barlow Project Authors | [OFL-BarlowCondensed.txt](OFL-BarlowCondensed.txt) | google/fonts `ofl/barlowcondensed/` (upstream jpt/barlow @ b4726dd), fetched 2026-11-18 | `e476562ec9c1e16cf16475895b511f08c804f438cc9a9f80a44ea50a0eeb5b65` |
| `Fredoka-Bold.ttf` | Fredoka Bold 2.001, 2016 The Fredoka Project Authors | [OFL-Fredoka.txt](OFL-Fredoka.txt) | googlefonts/Fredoka-One @ 35c584f, fetched 2026-12-24 | `457525f9e9296784b79e3bb12b808f739ee802404f51043ae5094ce783a6e52c` |
| `Chewy-Regular.ttf` | Chewy 1.001, © 2010 by Font Diner, Inc DBA Sideshow | [LICENSE-Chewy.txt](LICENSE-Chewy.txt) | google/fonts `apache/chewy/` (upstream googlefonts/chewy @ 5e436e3), fetched 2026-12-24 | `7cf75ea288f82fd20badea8ab4da7a656a96a7277c170811e813b3d3d6294147` |
| `LilitaOne-Regular.ttf` | Lilita One 1.002, © 2011 Juan Montoreano | [OFL-LilitaOne.txt](OFL-LilitaOne.txt) | google/fonts `ofl/lilitaone/` (upstream googlefonts/lilitaone @ d368786), fetched 2026-12-24 | `f5b641c45c69d772ee4eda687bc9fda411d5cad6b0b45371491da4580cbc8d59` |
| `Righteous-Regular.ttf` | Righteous 1.000, © 2011 by Brian J. Bonislawsky DBA Astigmatic (AOETI) | [OFL-Righteous.txt](OFL-Righteous.txt) | google/fonts `ofl/righteous/`, fetched 2026-12-24 | `2ffb3fe5c27d7e6571210b800448c4e234e651b46c6b4426c1bb567e5341348a` |
| `Bungee-Regular.ttf` | Bungee 2.000, 2023 The Bungee Project Authors | [OFL-Bungee.txt](OFL-Bungee.txt) | google/fonts `ofl/bungee/` (upstream djrrb/Bungee v2.000), fetched 2026-12-24 | `c4f5361ce120af3e6b9156d0bf379fa19cda2ea0cd18ac01fd99596c6bf66e3f` |
| `AlfaSlabOne-Regular.ttf` | Alfa Slab One 2.000, 2016 The Alfa Slab One Project Authors | [OFL-AlfaSlabOne.txt](OFL-AlfaSlabOne.txt) | google/fonts `ofl/alfaslabone/` (upstream googlefonts/alfaslabone @ b49726a), fetched 2026-12-24 | `28664afa698a3393bd5a29eec750230a0645c5301d62200e5f2d3a027fb2299d` |
| `Anton-Regular.ttf` | Anton 2.116, 2020 The Anton Project Authors | [OFL-Anton.txt](OFL-Anton.txt) | google/fonts `ofl/anton/` (upstream googlefonts/AntonFont @ beb92fc), fetched 2026-12-24 | `a4ba3a92350ebb031da0cb47630ac49eb265082ca1bc0450442f4a83ab947cab` |
| `Silkscreen-Bold.ttf` | Silkscreen Bold 1.001, 2001 The Silkscreen Project Authors | [OFL-Silkscreen.txt](OFL-Silkscreen.txt) | google/fonts `ofl/silkscreen/` (upstream googlefonts/silkscreen @ 206ccf3), fetched 2026-12-24 | `768476aa712d4f5c3e18d3bce80f980a8bd3f72b7094d22ec5e768df3acfed61` |
| `Pacifico-Regular.ttf` | Pacifico 3.001, 2018 The Pacifico Project Authors | [OFL-Pacifico.txt](OFL-Pacifico.txt) | google/fonts `ofl/pacifico/` (upstream googlefonts/Pacifico @ aff5d08), fetched 2026-12-24 | `5b6c0d5334a7bf77dea52b975c5a0c408878c0f7115ed5b6fb151f634b7bf701` |
| `Damion-Regular.ttf` | Damion 1.100, 2014 The Damion Project Authors | [OFL-Damion.txt](OFL-Damion.txt) | google/fonts `ofl/damion/` (upstream googlefonts/damionFont @ 6408c98), fetched 2026-12-24 | `a51fd6c3c517feb9924b98139c2e902a7317caee52c22a2ec9682973969562bf` |

## Labels

Atkinson and Barlow are bold sans faces with even strokes, which engrave and print better than thin ones. Atkinson Hyperlegible was designed to tell similar characters apart (0/O, 1/l/I), which matters at a few millimetres; Barlow Condensed fits longer text into the 35.6 mm foot face. Both cover Portuguese and the × of the size line. Plain TTF (no WOFF2 decompression needed). Parsed with opentype.js 2.0.0 (MIT).

## Letters

`LETTER_FONTS` in `../fonts.ts` lists the display fonts. Each covers Portuguese, has a static file and works with the parser: some Google Fonts use substitutions that make it throw, and a variable font always comes out at its default weight. Only Pacifico and Damion join their letters, and not every pair. Dots and accents stay separate in all of them. Run `node scripts/font-samples.mjs` after changing a file, because the font picker draws from the samples it writes.
