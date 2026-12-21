# printbench interface

At the workbench, a person needs to identify the part, check the result and know whether they can export, without switching screens.

## Visual system

The theme in `src/index.css` and the component variants define the values for color, typography, spacing, radius and shadow.

### Colors

- Use `background` for the workbench background, `card` for opaque panels and `popover` for menus and other floating elements. In the dark theme, tell the layers apart by lightness and border.
- Use `foreground` for values and labels. Reserve `muted-foreground` for units and supporting text. When a background has its own text color, use the theme's pair.
- Use `primary` for the export action and the active part of a control. Use `primary-hover` when the pointer is over the main action. Use `secondary` for less prominent actions.
- Use `accent` for a passing highlight and `selection` for a choice that stays visible after the pointer leaves. The focus ring uses `ring` in every state.
- Use `muted` to group fields, `border` to separate sections and `input` to outline input fields. Use `track` for the slider track and `toggle-off` for a switch that is off.
- Use `success` to confirm the result, `warning` for warnings and `destructive` for errors and destructive actions. Explain each state in text. The brand color doesn't replace units, labels or warnings.

### Text and spacing

Use tabular figures and place the unit next to the value. Format dimensions for reading and preserve the text while the person types. Avoid letter-spaced uppercase group titles.

When you combine classes with `cn`, mark the font size as a length, as in `text-(length:--text-control)`. Without that hint, `cn` can **remove the text color**.

Leave more space between groups than between fields. Keep the label, the value and the unit of a field close together. Separate groups with a line. Reserve the solid outline for subgroups. Don't put a card inside another card.

Use a small radius for options, a medium one for controls and a large one for panels. A short shadow can highlight the selected option. Reserve the strongest shadow for elements that overlap the workbench.

## Workbench

If a library search finds nothing, keep the query visible and offer a way to clear it.

Distinguish loading the editor from the part's first build. Keep the way back to the library available while loading. If the editor fails to open, offer to reload the page.

Limit the width of the form to leave the rest of the window to the preview. On narrow screens, separate scrolling the fields from the gesture that rotates the part. In short windows, let the page scroll if the fixed footer blocks access to any control.

## Preview

Keep dimensions at the upper left, a short pointer hint in the middle and timing at the upper right. Center the toolbar at the bottom of the preview. On narrow screens, place it below the scene and wrap whole groups first.

Group the controls by view, direct editing and camera. Reserve the pressed state for modes that stay active. Framing the part is a command. Open secondary controls without shifting the neighboring buttons.

Use the grid only in the scene, to show the part's scale. The WebGL scene has its own palette. Each tool chooses the colors that tell apart the bodies, their roles in the assembly and the handles. HTML labels and controls follow the interface theme, even over the part.

Keep handles within touch reach, including at the edges of the preview. Open the timing details without resizing the scene. Keep the axes and the close button accessible.

Hide field highlights during direct editing in 3D or when the preview is out of date.

## Form

Present first the choice that changes the meaning of the fields after it. Show unit conversions outside the label. In long sections, keep the title visible while scrolling.

In collapsed groups, give the error indicator priority over the changed indicator. Let a click anywhere on the header open the group.

Keep focus on the field through each edit. Show which values a restore affects. On the button that restores a field, give the target value in the tooltip and in the accessible name. After the restore, return focus to the field.

Explain which dimension prevents the build and how to fix it. Don't insert error cards into the form. If the problem is the bed size, show the alternatives available for the part. Following a diagnostic takes the person to the field, visible and focused. This holds even when a filter or a collapsed group was hiding the field.

## Accessibility

Order keyboard navigation by the task. Allow jumping straight to the parameters, the preview or the export. Keep a visible control for every shortcut. In text fields, preserve the browser's editing shortcuts.

Associate the label and the descriptions with the field through stable IDs. When you add an error, preserve every ID already listed in `aria-describedby`.

Keep the focus ring fully visible. Don't let neighboring options or sticky headers cover it. When you replace text with an icon, keep the accessible name and the tooltip. For small targets, enlarge the clickable area or leave free space between them.

To meet level AA, ensure a contrast of at least 4.5:1 for normal text. For large text and for indicators needed to recognize controls and states, the minimum is 3:1.

Avoid page animations on every adjustment. If the person prefers reduced motion, apply state changes without transitions.

## Export

Give the default format prominence. Identify the other options by their format and by what the file includes. Show the reason for a block next to the export action.

After 1 s, show the current step and offer to cancel. Show progress only when it can be measured.

On completion, give the name of the file handed to the browser. Don't claim that the browser saved the file to disk.

## Validating a tool

The summary and the preview must reflect the same edit, including after undo, redo or restoring a value from the keyboard.

In both themes, the workbench must keep its contrast, visible focus and access to the controls and handles. This also holds in narrow or short windows and with reduced motion.
