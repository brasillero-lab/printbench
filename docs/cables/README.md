# Cable holder fit test

Open **Móveis → Porta-cabos** at `/moveis/porta-cabos/`. Start with **Redondo** and **Ocas**. The four channels in the default part each have a circular seat. There are five hollow fins, including both ends.

![The default part with four channels and five hollow fins](round.webp)

## Choose the opening

Measure the outside of the cable jacket. Set **Diâmetro do canal** larger than that measurement so the cable can slide along the channel. **Abertura de entrada** controls the narrowest gap on the way into the seat. Start with a gap slightly smaller than the cable. If insertion takes too much force, widen the gap and leave the channel diameter alone.

**Espessura da parede** controls the material around each hollow fin. **Distância entre canais** controls the distance between the nearest edges of adjacent seats. Keep the same height, material and print settings when comparing two openings.

For a quick check, print one channel. Try inserting the cable from the front, sliding it along the seat and removing it. Check that the fins return to their starting positions. Repeat on the full part to check the middle fins, which have a different shape from the ends. Record the cable diameter, entry width, wall thickness, material and any permanent deformation.

**Chanfrado** gives the entry straight ramps. **U aberto** has no retaining lip. **Maciças** fills the fins and removes the cavity that lets each wall move inward.

## Check the mounting face

Tape goes on the flat back. For screws, select **Parafusos** and measure the shank and head. The hole diameter controls the round part of the opening. Its roof slopes to a point so the sides can print in the displayed orientation. Use a head with a flat underside that spans the opening and fits on the tab. Check the spacing shown under **Diâmetro dos furos** again after changing the channel count, diameter or gap.

![Side tabs and the hole diameter control](screws.webp)

On a phone, scroll the parameters below the preview to reach **Fixação**. Use the top view to inspect the entry and the hollow walls before exporting.

<img src="mobile.webp" width="320" alt="Mobile editor with the entry controls below the preview">

## Check bed orientation

When the holder fits only along the longer bed axis, the export rotates the part by 90° around Z. The preview keeps the channels facing forward. For example, a 220 mm holder fits a 180 × 220 mm bed with the following notice above the export button.

![The export notice for a rotated holder](rotation.webp)
