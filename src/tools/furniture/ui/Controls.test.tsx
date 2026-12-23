import { renderToStaticMarkup } from "react-dom/server"
import type { Locale } from "next-intl"
import { expect, it } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import { IntlProvider } from "@/i18n/testing"
import type { History } from "@/shared/ui/useHistory"
import { defaults, validate, type Pull } from "../core/params"
import { Controls } from "./Controls"

function render(p: Pull, locale?: Locale) {
  const history = { value: p, set: () => {} } as unknown as History<Pull>
  return renderToStaticMarkup(
    <IntlProvider locale={locale}>
      <TooltipProvider>
        <Controls history={history} issues={validate(p)} />
      </TooltipProvider>
    </IntlProvider>
  )
}

it("shows the pull's fields, hints and refusals from the catalog", () => {
  const html = render({ ...defaults, taper: 10 })
  expect(html).toContain("Distância entre furos")
  expect(html).toContain("Perfil da alça")
  expect(html).toContain("Configurar parafuso")
  expect(html).toContain("Direto no plástico")
  expect(html).toContain("Abra a rosca no pré-furo com um macho.")
  expect(html).toContain("Reduza o afinamento para manter pelo menos 3 mm no centro.")
})

it("follows the language", () => {
  const html = render({ ...defaults, taper: 10 }, "en")
  expect(html).toContain("Hole spacing")
  expect(html).toContain("Configure screw")
  expect(html).toContain("Straight into plastic")
  expect(html).toContain("Reduce the taper to keep at least 3 mm in the center.")
  expect(html).not.toContain("Distância entre furos")
})

it("shows the insert wall warning in each language", () => {
  const low = { ...defaults, mounting: "insert", insertThread: "M5", socketDiameter: 6.5, insertLength: 22, thickness: 14, height: 9.5 } as const
  expect(render(low)).toContain("Para a parede mínima deste inserto, use pelo menos 12 mm de altura.")
  expect(render(low, "en")).toContain("For the minimum wall of this insert, use a height of at least 12 mm.")
})
