import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"

import { DEFAULT_CHAIN, DEFAULT_TRAY } from "../core/params"
import { text } from "../core/testText"
import { validateChain, validateTray } from "../core/validation"
import { NumberField } from "./NumberField"

describe("sofa NumberField non-integer count handling", () => {
  it("displays fractional count values verbatim (no silent rounding to integer) alongside validation error", () => {
    const chainErr = text(validateChain({ ...DEFAULT_CHAIN, linkCount: 2.0000001 })[0]?.message)
    expect(chainErr).toMatch(/inteiro/)
    const chainHtml = renderToStaticMarkup(
      <NumberField
        label="Número de ripas"
        value={2.0000001}
        min={2}
        max={20}
        step={1}
        error={chainErr ?? undefined}
        onChange={() => {}}
      />
    )
    expect(chainHtml).toContain('value="2,0000001"')
    expect(chainHtml).toContain('aria-invalid="true"')
    expect(chainHtml).toContain(chainErr!)

    const trayErr = text(validateTray({ ...DEFAULT_TRAY, cupCount: 0.9999999 })[0]?.message)
    expect(trayErr).toMatch(/inteiro/)
    const trayHtml = renderToStaticMarkup(
      <NumberField
        label="Quantidade de copos"
        value={0.9999999}
        min={0}
        max={4}
        step={1}
        error={trayErr ?? undefined}
        onChange={() => {}}
      />
    )
    expect(trayHtml).toContain('value="0,9999999"')
    expect(trayHtml).toContain('aria-invalid="true"')
    expect(trayHtml).toContain(trayErr!)
  })
})
