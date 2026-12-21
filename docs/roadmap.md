# Roadmap

This document tracks future ideas under consideration and features currently out of scope. To propose a new tool, part generator, or capability, start a topic in [Ideas discussions](https://github.com/brasillero-lab/printbench/discussions/categories/ideas) following [CONTRIBUTING.md](../CONTRIBUTING.md).

## Backlog

- Decide whether every parameter change made in 3D needs a keyboard alternative, and audit which editors already offer one.
- Saved format: schema migrations once v0 is frozen.
- Lip: top and side relief, clips between bins, a non-blocking lip on fractional bins, double reduced lip.
- Bin: fix, case by case, rare combinations with a known defect or that fall through to mesh reconstruction.
- Certification: decide whether to drop the thin-fin tolerance, which no case uses anymore.
- Rounded floor: measure whether the scoop still needs the special transitions.
- Removable dividers: rails on both sides of the T plate, a floor groove, curved plates, vase mode.
- Tall dividers: thickness and slope per wall, openings, asymmetric top, junctions, U cutout, removable, label tab, a 3D height handle.
- Baseplate: puzzle joint, alternating cuts, a self-sizing butterfly, holes per cell, a warning before download if a connector doesn't fit the bed.
- Fastening: a magnet embedded during printing, a center magnet, a thumbscrew with a chamfered tip and a knurled head.
- Set: a thumbnail per item, 3MF with components if slicers accept them.
- Performance improvements to evaluate:
  - Encode the 3MF in parallel.
  - In the full baseplate export, compare the current construction with a union of strips built in parallel.
  - Reduce the cost of subdivided feet and the lite floor.
- Text: on the underside, choosing the foot, more fonts, a preloaded font at export and fewer triangles; on the label tab, multicolor, multiple lines and labels printed separately.
- Lids: continuous foot, half-cell receptacle, magnets underneath; a sliding lid with text, a window and an open front.
- Vase mode: a registration key between foot and body, cheaper alternating dividers in large numbers, ribbed feet, label tab and scoop as folds of the wall.
- Pockets: hexagonal grid, standing coin, tilted, automatic height, free polygon, with rounded floor or lite floor.
- Patterns: new styles, partial depth, another color, on removable plates, per compartment, 3D handles.
- Tests: fit samples from real prints and reference dimensions, with clear provenance.
- Tests (technical debt): review assertions that only freeze a default value (such as "the default wall is 0.95"); remove the ones already covered by measured geometry tests and keep only those protecting something no other test sees.
- Interface (technical debt): normalize equivalent controls so they share consistent colors and sizes without per-instance overrides (segmented selector active styles, bed warning button, red outlined button, outline buttons inside warnings, number field heights, and `NativeSelect` / `InputGroup` height and background parity with `Input`).
- Pegboard: a straight lower peg, a locking plug, a gap to the wall, cleats, more accessories, thickness per finish.
- Drawers: stackable modules, a finger notch, magnets, a baseplate below and on top, a bottom with through openings, unequal drawers, a front with a label, 3D handles.

## Out of scope for now

These features are deliberately deferred and not planned for the near term:

- Generating 2D drawings of a baseplate for cutting sheet stock on a CNC or laser.
- Saving and reopening configurations in a preset library.
- Models for insulated tumblers, chess sets, and marble runs.
- Filament usage estimation.
