# Principles

These principles apply to every tool. Each part's dimensions, constants, messages and rules live in the code and the tests. For terminology across tools, see [glossary.md](glossary.md).

## Product

- The app is fully local, with no server. All geometry runs in the browser, and the static build works on any host.
- Offline, the browser can only use the app files it has already downloaded.
- Each system's official specification is the source of truth. Keep dimensions fixed when consistency or compatibility depends on them. Use community defaults for adjustable dimensions the specification leaves open.
- We don't invent print tolerances. Mating parts follow the nominal dimensions, and slicer tuning stays in the slicer.
- Values that came from a physical test change only with a new test.
- There is no "printer", only the usable bed area, one for the whole app. It stays out of the saved part, and the part adapts to the current bed. Presets go by size only, with no brand or model.
- A part larger than the bed is a warning, not an error, unless the part can't be split.
- We prefer geometry that prints without supports in the orientation it has in the file.
- Accessories for third-party systems don't use the maker's brand or logo and don't suggest an official product. A system stays in beta until prints confirm the fit, and we don't advertise load ratings.

## Combinations and validation

- A combination is enabled only with its own geometric solution, never with looser validation.
- When two options can't combine, validation refuses them with a clear message. We never clamp values silently. Only a cosmetic detail may be reduced, and only with a note.
- An error blocks the preview and the export. A warning blocks only the scopes it explicitly names. Info shows the requested and effective values when they differ.
- The note appears in the group of the field that causes it, and every field a diagnostic points at is reachable.
- A rule that fails internally prevents certifying the part. A rule waiting on something, such as a font, leaves the part pending, not invalid.
- An inactive option keeps its value without validating it and restores it when the condition returns. An unavailable option doesn't exist in the mode. If it arrives turned on, as in an imported file, it shows with the error and the repair.
- A mode that turns features off lists the changes before it activates, keeps the disabled values and enters as one history step. It never produces an invalid part.
- Above the computation limits, the field shows an error without building, and a file is refused before it is read in full. The editor never saves a set that can't be reopened.

### Suggested repairs

- We only offer a repair verified on a copy, one that removes the problem without creating another.
- Among valid repairs, the priorities are:
  1. Preserve the requested mode, because turning it off changes what the part is.
  2. Preserve the last explicit edit.
  3. Prefer adjusting a value over switching an option.
  4. Change fewer fields.
  5. Make the smallest change.
- The suggested value is the convention's value when it fits. Otherwise it is a measured value, rounded inward.
- A repair never deletes user content, such as text or pockets, and never moves walls.
- Each repair is one history step and does nothing if the parameters changed since the check.
- Turning a mode off is an interface command, not a verified repair.

## Saved data

- The saved format can change without migration. A file outside the schema is refused, without filling in defaults.
- The saved part keeps what the user asked for, not the normalized values.
- A failure in browser data never breaks the app. Unreadable data is never deleted on open.

## Export and integrity

- 3MF is the default, with one named object per printable part and no components, because each slicer handles components differently. STL is a single mesh.
- Export uses the valid settings at the time of the click. Waiting for a preview never disables the export or format controls.
- The editor accepts one export at a time. Exporting doesn't freeze the interface or the preview.
- The user can cancel an export. The interface confirms the cancellation without announcing success or failure.
- The file downloads only after everything is built and certified. On failure, the editor keeps the parameters and doesn't deliver a partial file.
- Each exported mesh is closed and matches the solid's volume. Placement keeps scale and orientation, with no mirroring.
- Each object is certified on its own, so that a valid accessory can't hide an empty or invalid body.
- The kernel's output is trusted. A mesh assembled outside it goes through full certification.
- Solids from different constructions join by volume overlap, **never by face contact**. Exact contact depends on the order of the booleans and breaks in the Float32 mesh.
- An input or verification error isn't retried. A transport or unexpected failure offers "Tentar novamente" (Try again), with no automatic retry.

## Preview

- Sidebar sliders update the part while the pointer is down. When builds lag, skip superseded requests still waiting and show completed frames from the same drag in order. After release only the final request can replace the displayed part.
- The display never goes backwards. Only a response newer than the one shown appears.
- On failure or with invalid parameters, the last valid preview stays, with a notice on the scene.
- The preview may have less detail than the exported part, but it can't have gaps at the seams.

## Interface

### Principles

- The layout stays stable even when errors, warnings, labels or the restore button appear.
- Labels are stable. A field's name doesn't change with its value.
- No table repeats the fields or the preview.
- Every UI change applies to all editors.
- Changing the interface doesn't change the generated solids or files.
- We design for the desktop first. Narrow screens have no horizontal scrolling.
- Every action has a tooltip. When the action is disabled, the tooltip says why.

### Navigation and editor

- Each part has its own address, and switching parts means switching pages. Addresses, titles and search use the same part catalog.
- The library doesn't load the 3D engine.
- Someone who doesn't know a part's name can search by task.
- Old saved addresses are forwarded to the current one.
- Every part uses the same editor, with the 3D preview, the continuous form beside it and the export at the bottom.
- Each editor's default values produce a valid part.
- History and "Restaurar" (Restore) belong to the part. The bed, the theme and the dimension style apply to the whole app.
- Quick consecutive edits to the same field form a single undo step.

### Form and errors

- The restore button appears only when the value differs from the default of the part or the current combination. The first loaded value doesn't set the default. Each restore is one undo step.
- Free text and derived dimensions have no individual restore.
- If typing an intermediate number could erase data, apply the typed value on Enter or blur. For a size slider, derive each preview from the start of the gesture so passing through a smaller size preserves cells that fit at release.
- When there are problems, the export button gives way to a row with the count and "Corrigir" (Fix). The full list opens on demand.
- Technical failures of the preview or the export go to the status line in the footer.
- When only one export package is blocked, the part stays exportable.

### Draft

- The draft belongs to the tab. It survives a page reload, and a new tab starts clean. Only the value is kept, and the history stays in memory.
- A draft that differs from the default opens with a notice to resume it or start over. The notice disappears at the first edit and doesn't appear during normal navigation.
- The user can undo discarding the draft.

### Direct editing in 3D

- Only one interactive overlay is active, so that a click never reaches two.
- A handle captures the pointer before the orbit does. A drag that starts on empty space rotates the camera.
- Nothing is built during a 3D handle drag. Releasing produces one edit, one preview and one undo step.
- Esc, pointer loss, focus loss and a view change cancel the drag without recording the change.
- In the text editor over the preview, Esc keeps the typed text, closes the editor and returns focus to the preview.
- An invalid release stays as requested, with the last valid mesh and the diagnostic.
- The section plane belongs only to the view. It isn't saved or added to the history, and export and dimensions use the whole part. Only the visible side responds to clicks.
- The scene redraws only when something changes.

## Geometry

- Seating and fits come from the profiles, never from a fixed number.
- Optional features only remove material and never change the specification's interfaces.
- Each piece of a split part matches the cut of the whole part plus the seam joints. The bed check takes the connectors into account.
