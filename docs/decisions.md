# Decisions

These principles apply to every tool. Each part's dimensions, constants, messages and rules live in the code and the tests.

## Glossary

The English term is the usual community term, useful for discussion and for reading references. The Portuguese column uses the interface label when one exists. Other entries give the Portuguese name of the concept.

### General

| English term | Portuguese (UI term) | Meaning |
|---|---|---|
| System | Sistema | A family of parts that fit together. |
| Part | Peça | What an editor generates, which may export as several objects. |
| Model | Modelo configurável | A part configured for storing a specific kind of object. |
| Object | Objeto | Each named solid inside the exported file. |
| Set | Conjunto | Several parts exported together. |
| Bed | Mesa | The usable print area in X and Y, with no height, brand or model. |
| Slicer | Fatiador | The program that turns the exported file into printer instructions. |
| Spec | Especificação | The official document that defines a system's dimensions for compatibility. |
| Nominal | Nominal | The exact dimension in the specification, with no clearance. |
| Clearance | Folga | Deliberate space between two mating parts. |
| Interference | Aperto | How much a part is larger than its opening so that it stays in place. |
| Seating | Assentamento | The final position of a part resting on another. |
| Fit test | Teste de encaixe | A small part that checks clearances on the user's printer before the real part. |
| Split | Divisão | Cutting a part larger than the bed into smaller ones. |
| Seam | Emenda | The line where two split pieces meet. |
| Connector | Conector | What joins the pieces at a seam. |

### Editor

| English term | Portuguese (UI term) | Meaning |
|---|---|---|
| Preview | Prévia | The 3D part in the editor, coarser than the exported file. |
| Geometry kernel | Motor de geometria | The library that builds every solid for the preview and the file. |
| Default | Padrão | The initial value of a field for the part or the current combination. |
| Draft | Rascunho | The unsaved state of the part, kept in the browser tab. |
| 3D mode | Modo do 3D | What a click does in the preview. |
| Overlay | Overlay | An interactive layer drawn over the 3D view. |
| Handle | Alça | A point dragged in the preview to change a dimension. |
| Section plane | Plano de corte | A view-only cut of the preview that shows the inside of the part. |
| Export package | Pacote de exportação | The output form of an export. |

### Validation and export

| English term | Portuguese (UI term) | Meaning |
|---|---|---|
| Diagnostic | Diagnóstico | A validation message with a severity. |
| Error | Erro | A diagnostic that blocks the preview and the export. |
| Warning | Aviso | A diagnostic that doesn't block unless an export package says otherwise. |
| Info | Info | A diagnostic that shows the requested and effective values when they differ. |
| Repair | Correção | A suggested change that resolves a diagnostic. |
| Inactive option | Opção inativa | An option that exists in the current mode but has no effect now. |
| Unavailable option | Opção indisponível | An option that doesn't exist in the current mode. |
| Pending | Pendente | A part waiting on something, such as a font, before it can be checked. |
| Certification | Certificação | The final check of each object before download. |

### Gridfinity

| English term | Portuguese (UI term) | Meaning |
|---|---|---|
| Unit | Unidade | The grid module in plan and in height. |
| Cell | Célula | One grid unit in plan. |
| Bin | Caixa | The container that seats on the baseplate or on another bin. |
| Baseplate | Base | The grid at the bottom of a drawer that receives the bins. |
| Foot | Pé | The underside of a bin, one per cell, that seats in a receptacle. |
| Subdivided feet | Subdivisão do pé | Feet smaller than a cell, for bins of fractional size. |
| Receptacle | Receptor | The negative profile that receives a foot. |
| Stacking lip | Borda de empilhamento (lip) | The rim on top of a bin where the bin above seats. |
| Floor | Piso | The inner bottom of a bin, above the feet. |
| Lite floor | Leve (pés ocos) | Hollow feet that use less material. |
| Recessed feet | Econômico | The recess underneath is 4 mm deep on whole feet and 3 mm on half feet. Both keep a 4 mm contact band, 45° slopes and the same interior. |
| Solid bin | Sólido (sem cavidade) | A filled bin with no cavity, where items go into pockets. |
| Vase mode | Modo vaso | A bin printed as one continuous wall in the slicer's spiral mode. |
| Compartment | Compartimento | Each space in a bin separated by dividers. |
| Divider | Divisória fixa | An inner wall printed with the bin. |
| Removable divider | Divisória removível | A plate that slides in rails and lifts out of the bin. |
| Tall divider | Divisória alta | A divider or wall that rises above the rim. |
| Wall cutout | Recorte | A U-shaped opening at the top of a wall to reach the contents. |
| Pocket | Bolsão | A cavity shaped like an item. |
| Label tab | Etiqueta | A sloped tab at the top of a compartment for a name. |
| Scoop | Concha | A curved ramp at the front of a compartment for picking out small items with a finger. |
| Rounded floor | Fundo arredondado | A curved joint between the floor and the walls. |
| Patterns | Padrões | Repeated holes in the walls, floor or dividers. |
| Thumbscrew | Thumbscrew | A large finger-tightened screw that holds a bin to the baseplate. |
| Frame baseplate | Frame | A baseplate style with only the grid of receptacles. |
| Weighted baseplate | Weighted | A baseplate style with a solid floor and pockets for weights. |
| Lightweight baseplate | Base leve | A baseplate with voids in its floor to use less material. |
| Sizing mode | Por grade / Por gaveta | Sizing the baseplate by cell count or by the drawer interior. |
| Padding | Margens impressas | The solid strip that fills the gap between the grid and the drawer. |
| Lid | Tampa | A separate part that seats on a bin's lip. |
| Sliding lid | Tampa deslizante | A lid that runs in guides inside the bin. |
| Drawers | Gaveteiro | A cabinet with drawers that hold bins. |

### openGrid

| English term | Portuguese (UI term) | Meaning |
|---|---|---|
| Board | Placa | A wall panel with a grid of square holes. |
| Full / Lite | Full / Lite | The two board thicknesses. |
| Snap | Snap | A part that fits in a board hole and holds accessories. |
| Peg | Pino de borda | A part that joins two boards at their edges. |
| Edge slot | Encaixes nas bordas | The slot in a board's edge that takes a peg. |

### Pegboard

| English term | Portuguese (UI term) | Meaning |
|---|---|---|
| Pegboard | Painel perfurado | A store-bought perforated panel for which the app makes only the accessories. |
| Slot | Rasgo | Each capsule-shaped opening in the panel. |
| Tongue | Língua | The accessory bar that passes through a slot. |
| Foot | Pé | The tab behind the panel that holds the accessory. |
| Test piece | Corpo de prova | A fit test for the panel, single or in a series. |

### Sofa

| English term | Portuguese (UI term) | Meaning |
|---|---|---|
| Tray | Bandeja | The flat part with cutouts for cups. |
| Hinged flap | Aba articulada | A chain of bars that follows the sofa arm. |
| Bar | Ripa | Each rigid segment of the flap. |
| Hinge | Dobradiça | The joint between bars, printed already assembled. |
| Rail / groove | Trilho / Canal | The male and female joint between the tray and the flap. |

### Furniture

| English term | Portuguese (UI term) | Meaning |
|---|---|---|
| Furniture | Móveis | A category of standalone parts for furniture, not a system of parts that fit together. |
| Drawer pull | Puxador de alça | A handle fixed to the drawer front with two screws. |
| Hole spacing | Distância entre furos | The centre-to-centre distance between the two screws. |
| Pilot hole | Pré-furo | A blind hole the screw cuts its own thread into. |
| Heat-set insert | Inserto metálico | A threaded metal bush pressed into the plastic with heat. |
| Substrate | Substrato | The drawer front the screw passes through. Shown only in the preview, never exported. |

## Product

- The app is fully local, with no server. All geometry runs in the browser, and the static build works on any host.
- Offline, the browser can only use the app files it has already downloaded.
- Each system's official specification is the source of truth. Keep dimensions fixed when consistency or compatibility depends on them. Use community defaults for adjustable dimensions the specification leaves open. See the [audit of adjustable interface dimensions](standard-dimension-audit.md) for measured examples and proposed changes.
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

## Backlog

- Decide whether every parameter change made in 3D needs a keyboard alternative. Check which editors already offer one.
- Saved format: migrations once the user closes v0.
- Lip: top and side relief, clips between bins, a non-blocking lip on fractional bins, double reduced lip.
- Bin: fix, case by case, rare combinations with a known defect or that fall through to mesh reconstruction.
- Certification: decide whether to drop the thin-fin tolerance, which no case uses anymore.
- Rounded floor: measure whether the scoop still needs the special transitions.
- Removable dividers: rails on both sides of the T plate, a floor groove, curved plates, vase mode.
- Tall dividers: thickness and slope per wall, openings, asymmetric top, junctions, U cutout, removable, label tab, a 3D height handle.
- Baseplate: puzzle joint, alternating cuts, a self-sizing butterfly, holes per cell (a product question), a warning before download if a connector doesn't fit the bed.
- Fastening: a magnet embedded during printing, a center magnet, a thumbscrew with a chamfered tip and a knurled head.
- Set: a thumbnail per item, 3MF with components if slicers accept them.
- Evaluate performance improvements:
  - Encode the 3MF in parallel.
  - In the full baseplate export, compare the current construction with a union of strips built in parallel.
  - Reduce the cost of subdivided feet and the lite floor.
- Text: on the underside, choosing the foot, more fonts, a preloaded font at export and fewer triangles; on the label tab, multicolor, multiple lines and labels printed separately.
- Lids: continuous foot, half-cell receptacle, magnets underneath; a sliding lid with text, a window and an open front.
- Vase mode: a registration key between foot and body, cheaper alternating dividers in large numbers, ribbed feet, label tab and scoop as folds of the wall.
- Pockets: hexagonal grid, standing coin, tilted, automatic height, free polygon, with rounded floor or lite floor.
- Patterns: new styles, partial depth, another color, on removable plates, per compartment, 3D handles.
- Tests: fit samples from other generators, with their provenance.
- Tests (technical debt): review the assertions that only freeze a default value, such as "the default wall is 0.95". Remove the ones that a geometry test already covers by measuring the part, and keep only those that protect something no other test sees.
- Interface (technical debt): normalize the components. Equivalent controls should share consistent colors and sizes without per-instance overrides. Known cases: the segmented selector, with four active-option styles, the bed warning button, the red outlined button, the outline buttons inside warnings, the height of the number fields, and `NativeSelect` and `InputGroup`, which don't follow the height and background of `Input`.
- Pegboard: a straight lower peg, a locking plug, a gap to the wall, cleats, more accessories, thickness per finish.
- Drawers: stackable modules, a finger notch, magnets, a baseplate below and on top, a bottom with through openings, unequal drawers, a front with a label, 3D handles.
