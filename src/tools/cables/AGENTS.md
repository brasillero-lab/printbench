# Cable holder: agent guide

The editor at `/moveis/porta-cabos/` generates one comb for tape or two screws. The entry width must be independent of the seat diameter in both retaining profiles. Read the root [AGENTS.md](../../../AGENTS.md) first.

## Parts

- Porta-cabos (`cables`) has Redondo (`round`), Chanfrado (`bevel`) and U aberto (`open`) fins. Keep the part in beta pending print tests.

## Sources of truth

- `core/params.ts` owns the ranges, defaults and derived dimensions in mm. X spans the channels. The mounting face is at positive Y. The cable runs along Z from the print bed to the selected height.
- The pitch is the diameter plus the edge-to-edge gap between seats. The two outer walls each get an extra 2 mm. The extension lengthens the straight walls before the tips. The tape backing is 2 mm thick under hollow fins and 3 mm under solid ones. The screw backing and its 12 mm tabs are 4 mm thick.

## Construction

- `core/build.ts` extrudes the same section in both resolutions. Each hollow fin has one through cavity, including each half fin at the ends. The seat and tip circles are externally tangent. Keep the arc extrema in the samples. The bevel starts beyond the narrowest point. The open U keeps the full diameter up to the tip.
- Keep a 0.35 mm blend at each end of the straight cavity wall and 0.8 mm at the tab roots. Keep the screw axes at mid-height and the tab centres. The holes have a 45° roof for printing on their sides.

## Validation and export

- Refuse fractional counts, out-of-range dimensions and an entry wider than its seat. Require at least 1 mm of clear space in each half fin at the ends. Preserve the inactive wall thickness under solid fins, bore under tape and the inactive entry in the open U.
- `worker/build.ts` certifies one solid through `exportMesh` for both formats. Use only active geometry settings in filenames. Rotate it 90° when needed. Warn on bed overflow.

## Tests

- `core/build.test.ts` measures wall thickness, channel sections, retention, shank and head clearance, the roof and the decoded export. The deep sweep covers both fills and resolutions. The browser smoke compares automatic framing with an explicit top view after edits.

## Performance

- `bench/node.bench.ts` holds both cases and budgets. Run `scripts/smoke-cables.mjs` for edit-to-screen and download times and `scripts/smoke-sliders.mjs` for live edits.
