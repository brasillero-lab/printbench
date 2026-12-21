import { renderToStaticMarkup } from "react-dom/server"
import { expect, it, vi } from "vitest"
import { ParameterDisclosure } from "./ParameterDisclosure"

function render(open: boolean, flagged = false, section = false) {
  return renderToStaticMarkup(
    <ParameterDisclosure
      title="Ajustes"
      open={open}
      onOpenChange={vi.fn()}
      flagged={flagged}
      modified
      section={section}
      fields={["piece.gap"]}
    >
      <input aria-label="Folga" />
    </ParameterDisclosure>
  )
}

it("groups the trigger and fields, and keeps the section heading separate", () => {
  const open = render(true)
  expect(open).toContain("data-parameter-subgroup")
  expect(open).toContain('aria-expanded="true"')
  expect(open).toContain('aria-label="Folga"')
  expect(open).not.toContain("data-section-heading")
  const section = render(true, false, true)
  expect(section).toContain("data-section-heading")
  expect(section).not.toContain("data-parameter-subgroup")
})

it("keeps collapsed targets reachable and gives errors priority over changes", () => {
  const closed = render(false)
  expect(closed).toContain('data-fields="piece.gap"')
  expect(closed).toContain('aria-label="Ajustes (valores alterados)"')
  expect(closed).not.toContain('aria-label="Folga"')
  expect(render(false, true)).toContain('aria-label="Ajustes (com problema)"')
  expect(render(false, true)).not.toContain("valores alterados")
})
