import { renderToStaticMarkup as renderPlain } from "react-dom/server"
import { expect, it, vi } from "vitest"
import { ParameterDisclosure } from "./ParameterDisclosure"
import type { Locale } from "next-intl"
import type { ReactNode } from "react"
import { IntlProvider } from "@/i18n/testing"

const renderToStaticMarkup = (node: ReactNode, locale?: Locale) => renderPlain(<IntlProvider locale={locale}>{node}</IntlProvider>)

function render(open: boolean, flagged = false, section = false, locale?: Locale) {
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
    </ParameterDisclosure>,
    locale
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
  expect(render(false, true, false, "en")).toContain('aria-label="Ajustes (has issues)"')
  expect(render(false, false, false, "en")).toContain('aria-label="Ajustes (values changed)"')
})
