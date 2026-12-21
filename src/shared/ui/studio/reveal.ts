// Reveal synchronously, before the caller scrolls to a diagnostic or a 3D tool's controls.
export function revealParameter(target: Element | null | undefined) {
  target
    ?.closest?.('[data-slot="inspector-body"] > *')
    ?.dispatchEvent(new Event("reveal-parameter", { bubbles: true }))
}
