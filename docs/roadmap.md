# Roadmap

This document tracks ideas under consideration and features out of scope. To propose a new tool, part generator, or feature, start a topic in [Ideas discussions](https://github.com/brasillero-lab/printbench/discussions/categories/ideas) and follow [CONTRIBUTING.md](../CONTRIBUTING.md).

## Backlog

- Decide whether every parameter change made in 3D needs a keyboard alternative. Audit which editors offer one.
- Add schema migrations for the saved format once a maintainer closes v0.
- Lip: top and side relief, clips between bins, a non-blocking lip on fractional bins, and a double reduced lip.
- Fix rare bin combinations that have a known defect or fall through to mesh reconstruction, case by case.
- In certification, decide whether to drop the thin-fin tolerance that no case uses.
- Measure whether the scoop with a rounded floor still needs the special transitions.
- Removable dividers: rails on both sides of the T plate, a floor groove, curved plates, and vase mode.
- Tall dividers: thickness and slope per wall, openings, asymmetric top, junctions, U cutout, removable option, label tab, and 3D height handle.
- Baseplate: puzzle joint, alternating cuts, self-sizing butterfly, decide whether to support holes per cell, and a warning before download if a connector does not fit the bed.
- Fastening: a magnet embedded during printing, a center magnet, and a thumbscrew with a chamfered tip and a knurled head.
- Set: a thumbnail per item and 3MF with components if slicers accept them.
- Performance improvements to evaluate:
  - Encode the 3MF in parallel.
  - In the full baseplate export, compare the current construction with a union of strips built in parallel.
  - Reduce the cost of subdivided feet and the lite floor.
- Text: underside text, choosing the foot, more fonts, a preloaded font at export, and fewer triangles; on the label tab, multicolor, multiple lines, and labels printed separately.
- Lids: continuous foot, half-cell receptacle, and magnets underneath; a sliding lid with text, a window, and an open front.
- Vase mode: a registration key between foot and body, cheaper alternating dividers in large numbers, ribbed feet, and a label tab and scoop as folds of the wall.
- Pockets: hexagonal grid, standing coin, tilted pocket, automatic height, free polygon, and use with a rounded floor or lite floor.
- Patterns: new styles, partial depth, another color, on removable plates, per compartment, and 3D handles.
- Add fit samples from other generators and record their provenance.
- Clean up test technical debt. Review assertions that check only a default value, such as "the default wall is 0.95". Remove assertions that measured geometry tests cover. Keep only assertions that check behavior no other test covers.
- Clean up interface technical debt. Normalize equivalent controls so they share colors and sizes without per-instance overrides: the segmented selector's four active-option styles, bed warning button, red outlined button, outline buttons inside warnings, number field heights, and `NativeSelect` and `InputGroup` height and background parity with `Input`.
- Pegboard: a straight lower peg, a locking plug, a gap to the wall, cleats, more accessories, and thickness per finish.
- Drawers: stackable modules, a finger notch, magnets, a baseplate below and on top, a bottom with through openings, unequal drawers, a front with a label, and 3D handles.

## Out of scope for now

The project maintainers have deferred these features from near-term work:

- Generating 2D drawings of a baseplate for cutting sheet stock on a CNC or laser.
- Saving and reopening configurations in a preset library.
- Models for insulated tumblers, chess sets, and marble runs.
- Estimating filament usage.
