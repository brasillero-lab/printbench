import { renderToStaticMarkup as renderToStaticMarkupRaw } from "react-dom/server"
import type { ReactNode } from "react"
import { IntlProvider } from "@/i18n/testing"
import { describe, expect, it } from "vitest"

import { historyReducer, type State } from "@/shared/ui/useHistory"
import { TallFields } from "./TallFields"
import { DEFAULT_BIN, cavityContext, setWallMode, type BinParams } from "@/tools/gridfinity/core/bin"
import { withAllTall, withFileSorter } from "@/tools/gridfinity/core/fileSorter"
import { walls } from "@/tools/gridfinity/core/layout"

const renderToStaticMarkup = (el: ReactNode) => renderToStaticMarkupRaw(<IntlProvider>{el}</IntlProvider>)

const CUP: BinParams = { ...DEFAULT_BIN, cellsX: 2, cellsY: 3 }

function render(params: BinParams): { html: string; changes: ((p: BinParams) => BinParams)[] } {
  const changes: ((p: BinParams) => BinParams)[] = []
  const html = renderToStaticMarkup(<TallFields params={params} onChange={(f) => changes.push(f)} />)
  return { html, changes }
}

describe("TallFields", () => {
  it("an empty bin offers the quick start only", () => {
    const { html } = render(CUP)
    expect(html).toContain("Organizador de pastas")
    expect(html).not.toContain("Divisórias altas")
  })

  it("the quick start is one undo step", () => {
    const { changes } = render({ ...CUP, tall: undefined })
    expect(changes).toEqual([])
    let state: State<BinParams> = { past: [], present: CUP, future: [], base: undefined, lastKey: undefined, lastAt: 0 }
    state = historyReducer(state, { type: "set", update: withFileSorter, at: 1 })
    expect(state.past).toEqual([CUP])
    expect(state.present).toEqual(withFileSorter(CUP))
    state = historyReducer(state, { type: "undo" })
    expect(state.present).toEqual(CUP)
  })

  it("with tall walls: the settings, the raised sides and no quick start", () => {
    const { html } = render(withFileSorter(CUP))
    for (const label of ["Divisórias altas", "Altura", "Inclinação", "Recuo do topo", "Ângulo do topo", "Raio do topo"]) expect(html).toContain(label)
    expect(html).toMatch(/aria-pressed="true"[^>]*>frente</)
    expect(html).toMatch(/aria-pressed="false"[^>]*>esquerda</)
    expect(html).not.toContain("Organizador de pastas")
    expect(html).not.toContain("Tornar todas altas")
  })

  it("Tornar todas altas makes the fixed walls tall", () => {
    const sorter = withFileSorter(CUP)
    const [a] = walls(sorter.layout, cavityContext(sorter))
    const mixed = setWallMode(sorter, a.id, "fixed")
    expect(render(mixed).html).toContain("Tornar todas altas")
    expect(withAllTall(mixed).wallModes).toEqual(sorter.wallModes)
  })

  it("hidden in vase and solid bins", () => {
    expect(render({ ...withFileSorter(CUP), vaseMode: true }).html).toBe("")
    expect(render({ ...CUP, solid: true }).html).toBe("")
  })
})
