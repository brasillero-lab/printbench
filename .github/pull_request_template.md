<!--
Read CONTRIBUTING.md and AGENTS.md before opening a PR. Review capacity is limited, and meeting
the requirements does not guarantee review or merging. Solve one underlying problem.
Draft PRs follow the same rules.
Use a conventional commit title in plain language, such as "fix(gridfinity): keep bin lip watertight at 1U".
-->

## Problem

<!-- Explain the problem in a sentence or two. Include expected behavior and reproduction details. -->

## Change

<!-- Explain how this fixes the problem. Split unrelated refactors or second fixes into separate PRs. -->

## Surfaces

<!-- For each line, write "done", or state why it was not affected ("geometry only", "no UI change").
Delete this section only when the PR touches none of these (for example, docs or CI). -->

- Desktop web (1440px+):
- Mobile web (320px–390px):
- Geometry, worker, and export (3MF / STL / ZIP):

## Scope

<!-- External PRs are limited to bug fixes unless you are listed in .github/VOUCHED.td or a
maintainer asked for the PR. Link the issue that shows the bug, explain why a small obvious fix
needs no issue, or link the maintainer request. -->

## Geometry and performance

<!-- Fill this in for geometry, worker, or export changes; delete if not applicable.
- Single geometry source: confirmed (Manifold only, no second preview path)
- Representative heavy case: preview ___ ms, export ___ ms, ___ triangles -->

## Verification

<!-- Describe the focused tests or manual checks you ran and the observed results.
"Tests pass" alone is not sufficient.

For UI or 3D preview changes, include clear before/after screenshots (and a short recording for
drag, animation, or timing changes). Upload evidence to GitHub and embed or link it here;
never commit PR-only assets. -->

<!-- If you used an AI agent, end with the model and harness that did the work. -->
