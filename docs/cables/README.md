# Cable holder fit test

Open **Móveis → Porta-cabos** at `/moveis/porta-cabos/`. Start with **Redondo** and **Ocas**. The four channels in the default part each have a circular seat. There are five hollow fins, including both ends.

![The default part with four channels and five hollow fins](round.webp)

## Choose the opening

The default 1 mm entry reproduces a narrow opening. Measure the outside of the cable jacket before choosing the entry for your cable. Set **Diâmetro do canal** larger than that measurement so the cable can slide along the channel. **Abertura de entrada** controls the narrowest gap on the way into the seat. Start with a gap slightly smaller than the cable. If insertion takes too much force, widen the gap and leave the channel diameter alone.

**Espessura da parede** controls the material around each hollow fin. **Distância entre canais** controls the distance between the nearest edges of adjacent seats. Keep the same height, material and print settings when comparing two openings.

A one-channel trial has two end fins. Print three channels to also try a cable between two inner fins. Insert it from the front, slide it along the seat and remove it. Check whether the fins return to their starting positions. Compare an outer channel with the middle one and repeat on the full part. Record the cable diameter, entry width, wall thickness, material and any permanent deformation.

The filename identifies the channel count and diameter, entry width, profile, wall or solid fill, gap, height, extension and mounting method. For example, `3x8mm-entrada5` means three 8 mm channels with a 5 mm entry. Open U entries match the channel diameter.

**Chanfrado** gives the entry straight ramps. **U aberto** has no retaining lip. **Maciças** fills the fins and removes the cavity that lets each wall move inward.

## Inspect the channels

Choose the top view to compare the openings. When you release a slider, the holder fits the selected view again. If you zoom or rotate the camera manually, select a view to resume automatic framing.

Switch from tape to screws in the top view to see the mounting tabs on both ends.

![Top view with screw tabs and four channels](screws-top.webp)

Check the outer fins again after increasing the channel count or diameter.

![Sixteen channels in the top view after widening them](expanded.webp)

Select the X axis to inspect an end fin from the side. This keeps the side view while you edit the holder. Choose **Cima** to return to the openings.

![Side view after selecting the X axis and changing the channel count](side.webp)

## Check the mounting face

Tape goes on the flat back. For screws, select **Parafusos** and measure the shank and head. The hole diameter controls the round part of the opening. Its roof slopes to a point so the sides can print in the displayed orientation. Use a head with a flat underside that spans the opening and fits on the tab. Check the spacing shown under **Diâmetro dos furos** again after changing the channel count, diameter or gap.

![Side tabs and the hole diameter control](screws.webp)

On a phone, scroll the parameters below the preview to reach **Fixação**. Use the top view to inspect the entry and the hollow walls before exporting.

<img src="mobile.webp" width="320" alt="Mobile editor with the entry controls below the preview">

## Check bed orientation

When the holder fits only along the longer bed axis, the export rotates the part by 90° around Z. The preview keeps the channels facing forward. For example, a 220 mm holder fits a 180 × 220 mm bed with the following notice above the export button.

![The export notice for a rotated holder](rotation.webp)
