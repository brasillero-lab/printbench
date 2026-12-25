# Principles

These principles apply to every tool. The code and tests define each part's dimensions, constants, messages and rules. See [glossary.md](glossary.md) for terminology across tools.

## Product

- All geometry runs in the browser, with no request to a server. The server only serves the pages, picks their language and answers agents that search the list of generators.
- Offline, the browser can use only the app files it has already downloaded.
- Each system's official specification is the source of truth for compatibility. Keep dimensions fixed when consistency or compatibility depends on them. Use community defaults for adjustable dimensions that the specification does not fix.
- We do not invent print tolerances. Mating parts use the nominal dimensions. Slicer tuning stays in the slicer.
- Change values from a physical test only after a new test.
- The app has no printer setting, only one usable bed area for the whole app. Saved parts omit the bed. Each part adapts to the current bed. Bed presets use size only, with no brand or model.
- A part larger than the bed produces a warning. It produces an error only when the part cannot be split.
- Prefer geometry that prints without supports in its exported orientation.
- Accessories for third-party systems never use the maker's brand or logo and never suggest an official product. A system stays in beta until prints confirm the fit. We do not advertise load ratings.

## Combinations and validation

- Enable a combination only with its own geometric solution, never by loosening validation.
- When two options cannot combine, validation refuses them with a clear message. Never clamp values silently. A tool may reduce only a cosmetic detail, and only with a diagnostic.
- An error blocks the preview and the export. A warning blocks only the scopes it names. Info shows the requested and effective values when they differ.
- Show an adjustment note in the group of the field that caused it. Every field a diagnostic references must be reachable.
- An internal failure in a validation rule blocks certification. A rule waiting on a resource, such as a font, leaves the part pending, not invalid.
- An inactive option keeps its value without validation and restores it when the condition returns. An unavailable option does not exist in the current mode. If an unavailable option is enabled on load, such as in an imported file, the editor shows it with the error and the repair.
- A mode that turns features off lists the changes before activating, keeps the disabled values and records one history step. Activating the mode never produces an invalid part.
- Values above the computation limits show an error on the field without building geometry. The editor refuses a file above the limits before reading it in full. The editor never saves a set that it cannot reopen.

### Suggested repairs

- Offer only a repair verified on a copy that removes the problem without creating another.
- Valid repairs follow this priority order:
  1. Preserve the requested mode, because turning it off changes what the part is.
  2. Preserve the last explicit edit.
  3. Prefer adjusting a value over switching an option.
  4. Change fewer fields.
  5. Make the smallest change.
- Use the convention's value when it fits. Otherwise use a measured value, rounded inward.
- A repair never deletes user content, such as text or pockets, and never moves walls.
- Each repair records one history step. A repair does nothing if the parameters changed since validation.
- Turning a mode off is an interface command, not a verified repair.

## Saved data

- The saved format can change without migration. The editor refuses any file outside the schema without filling in defaults.
- A saved part stores the requested values, not the normalized values.
- A failure in browser storage never breaks the app. The app never deletes unreadable data on open.

## Export and integrity

- 3MF is the default export format. It writes one named object per printable part. STL exports a single mesh. A part in two colors can also export its colors as solids that touch without a gap or overlap: a 3MF with one object made of named parts for each printable part, or one STL per color. Slicers that don't read parts open that 3MF as aligned objects.
- Export uses the valid parameters at click time. Waiting for a preview never disables the export or format controls.
- The editor accepts one export at a time. Exporting does not freeze the interface or the preview.
- The user can cancel an export. The interface confirms the cancellation without announcing success or failure.
- The editor downloads the file only after building and certifying every object. On failure, the editor keeps the parameters and delivers no partial file.
- Each exported mesh is closed and matches the solid's volume. Exported placement preserves scale and orientation without mirroring.
- Certify each object on its own, so a valid accessory cannot hide an empty or invalid body.
- Export trusts output from the geometry kernel. Any mesh assembled outside the geometry kernel goes through full certification.
- Solids from different constructions join by volume overlap, never by face contact. Exact contact depends on boolean order and breaks in the Float32 mesh.
- The editor never retries an input or verification error. A transport or unexpected failure offers the "Tentar novamente" retry action, with no automatic retry.

## Preview

- Sidebar sliders update the preview while the pointer is down. When builds lag, skip superseded requests that are still waiting. Show completed frames from the same drag in order. After pointer release, only the final request replaces the displayed preview.
- The preview never goes backward. Only a response newer than the displayed one replaces it.
- On failure or with invalid parameters, the editor keeps the last valid preview and shows a notice on the scene.
- The preview may have less detail than the exported part, but it cannot have gaps at the seams.

## Interface

### Principles

- The layout stays stable when errors, warnings, labels or the restore button appear.
- Labels stay fixed. A field's name does not change with its value.
- No table repeats the fields or the preview.
- Every interface change applies to all editors.
- Changing the interface does not change the generated solids or files.
- Design for desktop first. Narrow screens have no horizontal scrolling.
- Every action has a tooltip. When an action is disabled, its tooltip explains why.
- Every visible text exists in pt-BR and English. Switching the language keeps the address and the work in progress.

### Navigation and editor

- Each part has its own address. Switching parts switches pages. Addresses, titles and search use the same part catalog.
- The library does not load the 3D engine.
- A user who does not know a part's name can search by task.
- The app redirects old saved addresses to the current address.
- Every part uses the same editor layout: the 3D preview, a continuous form beside it and export controls at the bottom.
- Each editor's default values produce a valid part.
- History and the "Restaurar" restore action belong to the part. The bed, theme and dimension style apply to the whole app.
- Quick consecutive edits to the same field form a single history step.

### Form and errors

- The restore button appears only when the value differs from the default of the part or the current combination. The first loaded value does not set the default. Each restore records one history step.
- Free text and derived dimensions have no individual restore action.
- When typing an intermediate number can erase data, apply the typed value on Enter or blur. For a size slider, derive each preview from the start of the drag so passing through a smaller size preserves cells that fit at release.
- When the part has problems, a row with the count and the "Corrigir" fix button replaces the export button. The full list opens on demand.
- Technical failures of the preview or export appear in the footer status line.
- When validation blocks only one export package, the part stays exportable.

### Draft

- The draft belongs to the browser tab. It survives a page reload. A new tab starts clean. The draft stores only the values. History stays in memory.
- Opening a draft that differs from the default shows a notice to resume it or start over. The notice disappears at the first edit and does not appear during normal navigation.
- The user can undo discarding the draft.

### Direct editing in 3D

- Only one interactive overlay is active at a time, so a click never reaches two overlays.
- A handle captures the pointer before camera orbit does. A drag starting on empty space rotates the camera.
- The editor builds no geometry during a 3D handle drag. Releasing the handle produces one edit, one preview and one history step.
- Esc, pointer loss, focus loss and a view change cancel the drag without recording the change.
- In the text editor over the preview, Esc keeps the typed text, closes the editor and returns focus to the preview.
- Releasing a handle on an invalid value keeps the requested value, the last valid mesh and the diagnostic.
- The section plane affects only the view. The editor does not save it or add it to history. Export and dimensions use the whole part. Only the visible side responds to clicks.
- The scene redraws only when something changes.

## Geometry

- Derive seating and fits from the profiles, never from a fixed number.
- Optional features only remove material and never change the specification's interfaces.
- Each piece of a split part matches the cut of the whole part plus the seam joints. The bed check includes the connectors.
