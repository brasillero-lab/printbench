import { renderToStaticMarkup as renderPlain } from "react-dom/server"
import { describe, expect, it } from "vitest"

import { ChoiceField, Segments } from "./ChoiceField"
import { FieldReset, differs, measureText } from "./FieldReset"
import { MeasureField } from "./MeasureField"
import type { Locale } from "next-intl"
import type { ReactNode } from "react"
import { IntlProvider } from "@/i18n/testing"

const renderToStaticMarkup = (node: ReactNode, locale?: Locale) => renderPlain(<IntlProvider locale={locale}>{node}</IntlProvider>)

const noop = () => {}
const resets = (html: string) => html.match(/<button[^>]*data-slot="field-reset"[^>]*>/g) ?? []
const slots = (html: string) => html.match(/data-slot="field-reset"/g)?.length ?? 0

it("a choice without a default renders in a 3D popover, whose React root has no translations", () => {
  const options = [
    { value: "fixed", label: "fixa" },
    { value: "tall", label: "alta" },
  ] as const
  expect(renderPlain(<Segments label="Modo" value="fixed" options={options} onChange={noop} />)).toContain('aria-label="Modo"')
})

describe("field reset", () => {
  it("shows ↺ only on a changed field, in a slot that is always there", () => {
    const changed = renderToStaticMarkup(<MeasureField label="Largura" value={150} defaultValue={120} min={0} max={300} unit="mm" onChange={noop} />)
    const same = renderToStaticMarkup(<MeasureField label="Comprimento" value={220} defaultValue={220} min={0} max={300} unit="mm" onChange={noop} />)
    const without = renderToStaticMarkup(<MeasureField label="Livre" value={1} min={0} max={3} onChange={noop} />)
    expect(resets(changed)).toHaveLength(1)
    expect(resets(changed)[0]).toContain('aria-label="Restaurar Largura para 120 mm"')
    const en = renderToStaticMarkup(<MeasureField label="Width" value={150} defaultValue={120} min={0} max={300} unit="mm" onChange={noop} />, "en")
    expect(resets(en)[0]).toContain('aria-label="Restore Width to 120 mm"')
    expect([resets(same).length, slots(same)]).toEqual([0, 1])
    expect(slots(without)).toBe(0)
  })

  it("names the option a choice goes back to, and stays hidden on a disabled field", () => {
    const options = [
      { value: "rail", label: "Trilho" },
      { value: "none", label: "Nenhum" },
    ] as const
    const html = renderToStaticMarkup(<ChoiceField label="Encaixe" value="none" defaultValue="rail" options={options} onChange={noop} />)
    expect(resets(html)[0]).toContain("Restaurar Encaixe para “Trilho”")
    const off = renderToStaticMarkup(<MeasureField label="Raio" value={2} defaultValue={1} min={0} max={3} disabled onChange={noop} />)
    expect(resets(off)).toHaveLength(0)
  })

  it("reads a switch's default as on or off in the current language", () => {
    const at = (to: boolean, locale?: Locale) =>
      renderToStaticMarkup(<FieldReset label="Ímãs" to={to} modified onReset={noop} />, locale)
    expect(at(true)).toContain('aria-label="Restaurar Ímãs para ligado"')
    expect(at(false)).toContain('aria-label="Restaurar Ímãs para desligado"')
    expect(at(true, "en")).toContain('aria-label="Restore Ímãs to on"')
  })

  it("formats the default as the user reads it and ignores float noise", () => {
    expect([measureText(120, "mm"), measureText(0.15, "mm"), measureText(90, "°"), measureText(3)]).toEqual(["120 mm", "0,15 mm", "90°", "3"])
    expect(differs(0.1 + 0.2, 0.3)).toBe(false)
    expect(differs(0.31, 0.3)).toBe(true)
    expect(differs("a", "a")).toBe(false)
  })

  it("keeps the reset slot with the label above the options, including at the default", () => {
    const options = [{ value: "a", label: "A" }, { value: "b", label: "B" }]
    for (const value of ["a", "b"]) {
      const html = renderToStaticMarkup(<ChoiceField label="Posição" value={value} defaultValue="a" options={options} onChange={noop} />)
      expect(html).toMatch(/data-slot="choice-heading".*>Posição<.*data-slot="field-reset".*data-slot="toggle-group"/)
      expect(html.match(/>Posição</g)).toHaveLength(1)
      expect(slots(html)).toBe(1)
      expect(resets(html)).toHaveLength(value === "a" ? 0 : 1)
    }
    const axis = renderToStaticMarkup(<Segments label="Eixo" options={options} value="a" onChange={noop} />)
    expect(axis).not.toContain('data-slot="choice-heading"')
    expect(axis).toContain('aria-label="Eixo"')
  })
})
