# Furniture: agent guide

Móveis contains independent furniture parts. Its pull editor at `/moveis/puxador-de-alca/` must preserve the mounting hole spacing through every profile change. Read the root [AGENTS.md](../../../AGENTS.md) first.

## Parts

- Puxador de alça (`pull`) has two blind holes for screws driven from inside the drawer. Direto no plástico (`direct`) and Inserto metálico (`insert`) keep separate screw lengths and drill diameters.

## Sources of truth

- `core/params.ts` defines defaults, ranges, slider steps, derived dimensions and bed fit. Lengths are in mm. The angle in degrees is measured from the drawer normal.
- `core/fasteners.ts` defines screw series, pilot sizes, insert bodies and panel clearance. Store lengths in mm even for inch screws. A thread identifies the hardware independently of custom bore diameters. Derive depth in `assembly` from the length under the head minus panel thickness. Never save depth as a separate input.
- `ui/ScrewDialog.tsx` stages edits locally. Apply commits the active mounting and panel as one edit. Keep the other mounting intact on reload. A zero panel uses the full screw length. `ui/ScrewProfile.tsx` illustrates the assembly only. Neither panel nor hardware is printable geometry.
- X spans the drawer, the drawer face is at positive Y and the grip faces negative Y. Z is the installed height. The bottom rests on z = 0.

## Construction

- `core/build.ts` sweeps rounded sections around concentric bends. The outside of the grip is straight. Taper moves only its inside. Mirror the lower section about mid-height. Mirror one 45° chamfer and its tangent fillet onto both sides of each section, including the tapered grip and both arms. Both flat feet sit on the same plane. The bores remain perpendicular to it.
- The editor and export use the same Manifold build with different sampling densities.
- `core/assembly.ts` builds the optional panel and hardware in Manifold. `ui/AssemblyView.tsx` seats a pair of each fastener on the same axes as the bores. Hiding the panel leaves the screw heads in place. Only the pull contributes to measurements and export. `ui/wood.ts` shares the substrate palette with the screw diagram and shades the board in local mm.

## Validation and export

- `validate` in `core/params.ts` checks the straight span, residual stock, remaining 45° segment, fillet radius and the active bores against the inclined arms and bends. Direct pilots leave 2 mm beyond the tip. Insert sockets take the greater of the body length plus 2 mm rounded up to whole mm for displaced plastic and the screw reach plus 1 mm. Refuse a 1.5 mm bore wall breach over the entire hole, accounting for arm inclination, and an insert socket no wider than its screw. The maker's insert wall is strength advice: `insertWallNote` warns, without blocking, when thickness along the body or height falls short.
- `worker/build.ts` certifies the swept mesh with full intersection checks for export. It places one named object flat in the 3MF and turns it 90 degrees when needed. Bed overflow is a warning.

## Tests

- `core/build.test.ts` measures all four chamfers, fillet tangencies, grip and preset bore sections, seating against the drawer, pin collisions after small shifts and topology after 3MF decoding.
- `core/assembly.test.ts` checks the fit against the drilled panel, insert clearance and reuse of the screw mesh.

## Performance

- `bench/cases.ts` defines large insert and assembly cases. `bench/node.bench.ts` benchmarks both mounts and the first and subsequent assembly previews and sets their budgets. Run `scripts/smoke-furniture.mjs` for edit-to-screen measurements and 3MF downloads.
