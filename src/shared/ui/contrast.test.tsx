import { renderToStaticMarkup } from "react-dom/server"
import { expect, it } from "vitest"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"

it("keeps semantic text colors when merging typography with the primary action and bed warning", () => {
  const primary = renderToStaticMarkup(<Button>Exportar 3MF</Button>)
  const warning = renderToStaticMarkup(<Badge variant="destructive">Maior que a mesa</Badge>)
  expect(primary).toMatch(/\btext-primary-foreground\b/)
  expect(warning).toMatch(/\btext-destructive\b/)
})
