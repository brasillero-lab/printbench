# printbench agent guide

printbench is a local-first workbench of 3D-printing tools. All geometry runs in the browser (manifold-3d WASM in a Web Worker).

## Module layout and boundaries

- `src/app/[locale]/` holds the site shell and routes. `[[...path]]/page.tsx` serves the library and every editor at `/<system>/<part>/`. In `_library/`, `library.ts` lists the parts and `Editor.tsx` loads each tool's `App` on demand. `_site/` holds the about, contact and legal pages and what crawlers and agents read: head tags, structured data, page dates, Markdown versions, WebMCP tools and the MCP server that `mcp/` and `.well-known/` publish. The routes in `v1/`, `skadis/` and `editores/` only forward saved links.
- `src/i18n/` and `src/proxy.ts` set up the languages. `messages/<locale>/` holds the catalogs. Read [docs/i18n.md](docs/i18n.md) before adding or changing copy.
- Each module in `src/tools/<tool>/` owns its domain core, workers, benchmarks and UI. Read the tool's `AGENTS.md` before working on it.
- `src/shared/` holds common geometry, text, UI, worker, bed and test helpers. Site components and their helpers live in `src/components/`, `src/hooks/`, `src/lib/` and `src/types/`.
- `src/tools/boundaries.test.ts` enforces import boundaries. Tools never import from another tool or from `src/app/`. Neither `src/shared/` nor the site shell imports from `src/tools/` or `src/app/`. Route files in `src/app/` may import tools.
- Each tool owns its entry in `src/app/[locale]/_library/Editor.tsx` and its browser smoke tests. The route hooks `useRoutePart` and `useOpenPart` live in `src/shared/ui/editorRoute.ts`.

## Designing a feature

- Read [docs/principles.md](docs/principles.md) before you design a feature. When a feature changes a principle, update that item in place.
- When a generator gains a feature, set its date in `src/app/[locale]/_site/pageDates.json` to that day. The sitemap publishes it. Fixes and refactors keep the date.
- `references/` is local study material, read-only and gitignored. Use it for ideas and numbers. Write original code without copying or translating the source. For openGrid, SKÅDIS and every new tool, save what you consult under `references/fontes/<tool>/` with a `FONTES.md` for the user to review.
- Code, comments, tests, UI copy, docs, commits and PR bodies explain things in our own words. They don't point at outside projects, files or links, which change and aren't in the repo. The one exception is the user's own sofa sketch, cited as `file:line`.
- When two features can't combine, validation refuses the combination with a clear pt-BR message. Never clamp values silently.

## Geometry code

- Manifold is the single source of geometry. Preview, export, analysis and tests all use the same Manifold construction. The preview can use a coarser resolution. Hand-built vertices are valid inputs to Manifold, including triangles passed through `rawManifold` in `src/shared/geometry/raw.ts`. Never maintain a second geometry path for the preview.
- A tool's core (domain model, validation, geometry) is pure TypeScript with no React. Geometry coordinates are mm, Z-up, part centred in XY, bottom at z = 0.
- The caller owns each returned Manifold or CrossSection. Track WASM intermediates with `Scope` in `src/shared/geometry/scope.ts`, including in test helpers. **Chaining calls such as `CrossSection.square(...).translate(...)` leaks the first object.**
- Exports go through `exportMesh` in `src/shared/geometry/mesh.ts` for a closed, welded mesh. Lay each printable part flat on z = 0 without overlap.

## Comments

Comment only on what the code can't show. Explain a non-obvious constraint, give missing units or identify the source of a number in our own words. Sources include a standard, a physical test, a design choice and the user's sketch.

Keep comments to one line when you can. Never restate code, narrate steps, paraphrase a name in JSDoc or record history.

## Tests

Every geometry feature needs Vitest tests on the real solid:

- Check slices at the key z levels, `status`, genus and export topology.
- Use literal expected values. Importing them from the code under test can hide a wrong constant.
- For parts that seat, slide or hinge together, verify near-zero intersection when seated and a collision after a small shift.
- Verify that breaking the constant or construction makes the test fail. Restore it and confirm the test passes.

`pnpm test` is the PR gate. Tag broad sweeps with `{ tags: ["deep"] }`. Examples include Cartesian matrices, all bed sizes and the same fixture at both resolutions. Keep a representative case for each branch in the gate. Before moving a check to `deep`, verify coverage as described in [docs/performance.md](docs/performance.md) under "Gate tests and deep tests". CI runs the sweeps nightly and on demand in `.github/workflows/deep.yml`.

## Performance

- Use [docs/performance.md](docs/performance.md) for user targets and measurement guidance. For the heaviest realistic case your feature enables, report timings before and after the change in Node and in the browser. Profile the whole interaction. The cost can lie outside the code you changed.
- Existing cases must not get slower. When a case gets faster, lower its budget in the same commit. Add a benchmark case for each new heavy configuration.
- Keep a test proving that optimized geometry matches the previous construction by symmetric difference and genus.
- **The React Compiler can reuse stale values when a render reads hidden state.** A render must never depend on changes to a module cache, a global or a ref that React cannot observe. Wrap every font-dependent read during render in `withFonts(fonts, …)` with the snapshot from `useFont` or `useLoadedFonts` in `src/shared/ui/useFonts.ts`. This includes indirect reads during validation and object counts. ESLint and Vitest can miss this problem.
- Every tool uses the timer in `src/shared/timing` with `usePreviewTimer` and `PreviewStats` in `src/shared/ui/`. The measurement covers the entire edit through the displayed frame, including worker timings. The timer must track the same object that `Viewport` receives as `previewKey`. See "Time from edit to screen" in [docs/performance.md](docs/performance.md).

## UI

- Copy lives in `messages/`, written in pt-BR first and translated to English in the same change. Code holds keys, never display text, as [docs/i18n.md](docs/i18n.md) describes. Numbers are formatted with `src/shared/format.ts`.
- Follow [docs/design-system.md](docs/design-system.md). The project owns the components in `src/components/ui`. Edit them in place. Use the shadcn CLI only for missing components. Never overwrite local edits. Preserve semantics, composition, `data-slot` and prop forwarding. Variants use `cva` and theme tokens for color, type and spacing.
- Shared workbench components belong in `src/shared/ui` or `src/components`. Domain behavior stays in the tool.
- Sidebar sliders update the 3D preview while the pointer is down. Keep completed frames in order during the gesture and skip superseded work still waiting. Use `ControlDragContext` and `usePreviewSequence` for worker replies. A field that can erase data derives each resize from the starting value supplied by `useHistory`. Only typing may wait for blur. On a touch screen, a slider takes a sideways drag or a tap and leaves an up or down swipe to the page.
- Keep export and format controls enabled through valid edits. Export the requested parameters at click time. A pending preview never blocks export.
- Cover every new editor in `scripts/smoke-sliders.mjs`. Run it against the production build. Require a new displayed frame before pointer release and watch for even transient export button changes.
- Keep the sidebar compact.
- When you change labels, public selectors or the visual design, update each affected tool's browser smoke test in the same change.
- Number fields use `NumberInput` in `src/shared/ui/NumberInput.tsx`. It takes a comma or a point and lets the field be cleared. `type="number"` reads the separator by the browser's language and drops the other one.
- **A controlled input in a 3D overlay can revert after every keystroke.** `Html` renders in its own React root after the editor commits. Use `useInputDraft` in `src/shared/ui/useInputDraft.ts` for the displayed value.

## Environment

- Leave the user's live dev server in tmux session `printbench-dev` and `tailscale serve` running. It reloads automatically on port 5173 of the tailnet host named by `PRINTBENCH_DEV_ORIGINS` in `.env.local`. For your own checks, `pnpm build` writes the production build to `.next/` and `pnpm preview --port <free port>` serves it with `next start`. Bind servers to `localhost`, never `127.0.0.1` (see [docs/i18n.md](docs/i18n.md)). Smoke scripts navigate like library links with `window.next.router.push`.
- Use a 1920 × 1080 viewport for desktop checks. For a headless screenshot, run `~/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome --headless=new --no-sandbox --use-angle=swiftshader --enable-unsafe-swiftshader --window-size=1920,1080 --virtual-time-budget=20000 --screenshot=/var/tmp/x.png <url>`. A white strip under the canvas is a headless artifact.
- Use `/var/tmp` for all scratch files, including snapshots, probes, browser profiles and downloads. Set `TMPDIR=/var/tmp` for scripts that use `os.tmpdir()`. **Never use `/tmp`.** A copy of `node_modules` alone can exhaust its inodes. Delete your scratch directories when you are done.
- The required checks are `pnpm lint && pnpm typecheck && pnpm test && pnpm build`. Add `pnpm bench` for changes to geometry, workers or export encoding.
- Once the checks pass, commit locally with one conventional commit per feature. Push, open a PR or merge only when the task says so. Otherwise the orchestrator pushes after review. Leave git config untouched. Undo work with `git revert` or `git reset --soft`.

## Tool guides

Every `src/tools/<tool>/AGENTS.md` follows the same outline, in English. Skip a section that doesn't apply and keep each one short.

1. Start with `# <Tool>: agent guide`. In one paragraph, state what the tool generates, where it is mounted and its hard requirement. End with a pointer to this file.
2. In "Parts", give each part's pt-BR UI name and code name.
3. In "Sources of truth", locate dimensions, defaults, parameters and ranges. Give units and coordinate frames.
4. In "Construction", state the invariants an edit must preserve, including shared templates and what tests prove. Skip implementation walkthroughs.
5. In "Validation and export", describe refusals, export layout and certification.
6. In "Tests", include only tool-specific requirements.
7. In "Performance", locate benchmark cases, budgets and browser smoke scripts.

A guide points at code files, never at sections of `docs/` that can be renamed, and follows "Designing a feature" on references.

## Reporting back

Report what changed and where. Include the reference approaches, conventions, decisions beyond the request and any uncertainty. Give commit hashes, test counts and what the tests prove. For a representative heavy case, report preview and export times in milliseconds and triangle counts.

## Reviewing

Reviews are read-only. Another agent may be working in the checkout. Review a pinned snapshot with its own copy of `node_modules`, never a symlink. The command `git archive <sha> | tar -x -C /var/tmp/<dir>` extracts the snapshot. Reproduce claims with numeric probes. The scratch space rules in "Environment" apply to both the snapshot and the probes.

Rank findings as blocker, should-fix or nit. Give each finding a `file:line` reference, a concrete failure scenario and a fix. List what you verified. A second geometry path is always a blocker.
