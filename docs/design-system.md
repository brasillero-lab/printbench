# printbench interface

At the workbench, a person needs to identify the part, check the result and know whether they can export without switching screens.

## Visual system

The theme in `src/index.css` and the component variants define color, typography, spacing, radius and shadow.

### Colors

- Use `background` for the workbench background, `card` for opaque panels and `popover` for menus and other floating elements. In the dark theme, distinguish the layers by lightness and border.
- Use `foreground` for values and labels. Reserve `muted-foreground` for units and supporting text. When a background has its own text color, use the theme's pair.
- Use `primary` for the export action and the active part of a control. Use `primary-hover` when the pointer is over the main action. Use `secondary` for less prominent actions.
- Use `accent` for a temporary highlight and `selection` for a choice that stays visible after the pointer leaves. Use `ring` for the focus ring in every state.
- Use `muted` to group fields, `border` to separate sections and `input` to outline input fields. Use `track` for the slider track and `toggle-off` for a switch that is off.
- Use `success` to confirm the result, `warning` for warnings and `destructive` for errors and destructive actions. Explain each state in text. Do not use `primary` to replace units, labels or warnings.

### Text and spacing

Use tabular figures. Place the unit next to the value. Format dimensions for reading. Preserve the input text while the person types. Avoid letter-spaced uppercase group titles.

When you combine classes with `cn`, mark the font size as a length, as in `text-(length:--text-control)`. Without that hint, `cn` may remove the text color.

Leave more space between groups than between fields. Keep a field's label, value and unit close together. Separate groups with a line. Reserve the solid outline for subgroups. Do not put a card inside another card.

Use a small radius for options, a medium radius for controls and a large radius for panels. You may add a short shadow to mark the selected option. Reserve the strongest shadow for elements that overlap the workbench.

## Workbench

If a library search returns no results, keep the query visible and offer a control to clear it.

Distinguish loading the editor from the part's first build. While loading, keep the control to return to the library available. If the editor fails to open, offer to reload the page.

Limit the form width to leave the rest of the window for the preview. On narrow screens, separate form scrolling from the gesture that rotates the part. In short windows, let the page scroll if the fixed footer blocks access to any control.

## Preview

Keep dimensions at the upper left, a short pointer hint in the middle and timing at the upper right. Center the toolbar at the bottom of the preview. On narrow screens, place the toolbar below the scene and wrap whole groups first.

Group the controls by view, direct editing and camera. Reserve the pressed state for modes that stay active. Framing the part is a command. Open secondary controls without shifting neighboring buttons.

Use the grid only in the scene to show the part's scale. The WebGL scene has its own palette. For each tool, choose colors that distinguish the bodies, their assembly roles and the handles. Style HTML labels and controls with the interface theme, even over the part.

Keep handles within touch reach, including at the edges of the preview. Open the timing details without resizing the scene. Keep the axes and the close button accessible.

Hide field highlights during direct editing in 3D or when the preview is out of date.

## Form

Place a choice before the fields whose meaning it changes. Show unit conversions outside the label. In long sections, keep the title visible while scrolling.

In collapsed groups, give the error indicator priority over the changed indicator. Open the group when a person clicks anywhere on the header.

Keep focus on the field through each edit. Show which values a restore affects. Include the target value in the tooltip and accessible name of a field restore button. After the restore, return focus to the field.

Explain which dimension prevents the build and how to fix it. Do not insert error cards into the form. If the bed size causes the problem, show the available alternatives for the part. Activating a diagnostic makes the target field visible and moves focus to it. This applies even when a filter or collapsed group hides the field.

## Accessibility

Order keyboard navigation by the task. Allow jumping to the parameters, the preview or the export. Keep a visible control for every shortcut. In text fields, preserve the browser's editing shortcuts.

Associate each field with its label and descriptions through stable IDs. When you add an error, preserve every existing ID in `aria-describedby`.

Keep the entire focus ring visible. Do not let neighboring options or sticky headers cover it. When you replace text with an icon, keep the accessible name and the tooltip. For small targets, enlarge the clickable area or leave space between them.

To meet level AA, maintain at least 4.5:1 contrast for normal text. Maintain at least 3:1 contrast for large text and for indicators needed to recognize controls and states.

Avoid animating the page on every adjustment. If the person prefers reduced motion, apply state changes without transitions.

## Export

Make the default format the most prominent option. Identify the other options by their format and what each file includes. When export is blocked, show the reason next to the export action.

After 1 s, show the current step and offer to cancel. Show progress only when you can measure it.

When export finishes, show the name of the file handed to the browser. Do not claim that the browser saved the file to disk. While the file is made, its button ignores presses with `busy` instead of `disabled`, so the keyboard keeps its place.

## Validating a tool

The summary and the preview must show the same edit, including after undo, redo or restoring a value from the keyboard.

In both themes, maintain contrast, visible focus and access to controls and handles. Maintain them in narrow or short windows and with reduced motion.
