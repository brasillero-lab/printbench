export async function checkPreviewControls(evaluate, check) {
  const result = await evaluate(`(() => {
    const rect = selector => document.querySelector(selector).getBoundingClientRect()
    const pane = rect('main')
    const footer = rect('[data-slot="preview-controls"]')
    const summary = rect('[data-slot="part-summary"]')
    const time = rect('[data-preview-stats]')
    const camera = document.querySelector('[data-slot="preview-controls"] [aria-label="Câmera"]')
    const buttons = [...document.querySelectorAll('[data-slot="preview-controls"] button')]
    return {
      centered: Math.abs(footer.left + footer.width / 2 - pane.left - pane.width / 2) < 1,
      bottom: footer.bottom <= pane.bottom && pane.bottom - footer.bottom < 20,
      top: summary.width > 0 && summary.right < time.left && Math.abs(summary.top - time.top) < 3,
      camera: camera?.querySelectorAll('button').length === 3,
      reachable: buttons.every(button => {
        const b = button.getBoundingClientRect()
        return b.left >= pane.left && b.right <= pane.right &&
          (button.disabled || button.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)))
      })
    }
  })()`)
  check(Object.values(result).every(Boolean), "3D controls centered below the scene with measurements and timing above", JSON.stringify(result))
}
