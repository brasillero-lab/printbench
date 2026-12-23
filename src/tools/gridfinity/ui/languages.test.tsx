import type { ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import type { Locale } from "next-intl"
import { IntlProvider } from "@/i18n/testing"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { DEFAULT_BASEPLATE } from "@/tools/gridfinity/core/baseplate"
import { DEFAULT_BIN } from "@/tools/gridfinity/core/bin"
import { DEFAULT_DRAWERS } from "@/tools/gridfinity/core/drawers"
import { DEFAULT_LID } from "@/tools/gridfinity/core/lid"
import { DEFAULT_POCKET_ITEM, shapeOf } from "@/tools/gridfinity/core/pockets"
import { BaseplatePanel } from "./BaseplatePanel"
import { BinPanel } from "./BinPanel"
import { CompartmentPopoverView } from "./CompartmentOverlay"
import { DrawersPanel } from "./DrawersPanel"
import { LidPanel } from "./LidPanel"
import { PocketEditorView } from "./PocketEditor"
import { Controls } from "../chargers/ui/Controls"
import { DEFAULT_GRID } from "../chargers/core/grid"
import type { History } from "@/shared/ui/useHistory"
import type { Draft } from "../chargers/core/draft"

const html = (el: ReactNode, locale: Locale) => renderToStaticMarkup(<IntlProvider locale={locale}>{el}</IntlProvider>)
const noop = () => {}

// Words that only the Portuguese copy of these screens uses.
const PORTUGUESE = /Dimensões|Profundidade|Etiqueta|Concha|Divisórias|Recortes|Tampa|Gaveta|Folga|Furos|Parede|Altura|Largura|Compartimento|Bolsão|Encaixe|Carregando/

const screens: [string, ReactNode][] = [
  ["bin panel", <BinPanel key="bin" params={DEFAULT_BIN} onChange={noop} selection={null} onSelect={noop} pocketSelection={null} onPocketSelect={noop} />],
  ["baseplate panel", <BaseplatePanel key="base" params={DEFAULT_BASEPLATE} summary={null} onChange={noop} bedArea={DEFAULT_BED_AREA} />],
  ["lid panel", <LidPanel key="lid" params={DEFAULT_LID} onChange={noop} />],
  ["drawers panel", <DrawersPanel key="drawers" params={DEFAULT_DRAWERS} onChange={noop} />],
  [
    "compartment popover",
    <CompartmentPopoverView
      key="comp"
      index={0}
      width={40}
      depth={40}
      vaseMode={false}
      canSplitX2
      canSplitX3
      canSplitY2
      canSplitY3
      tabStyle={undefined}
      tabFallback="full"
      tabSide={undefined}
      tabSideFallback="back"
      scoopStyle={undefined}
      scoopFallback="rounded"
      scoopSide={undefined}
      scoopSideFallback="front"
      hasPocketFill={false}
      onSplitEqual={noop}
      onTabStyle={noop}
      onTabSide={noop}
      onScoopStyle={noop}
      onScoopSide={noop}
      onAddPocket={noop}
      onClose={noop}
    />,
  ],
  [
    "pocket popover",
    <PocketEditorView
      key="pocket"
      target={{ kind: "item", id: "p1", number: 1, shape: shapeOf({ ...DEFAULT_POCKET_ITEM, shape: "rounded" }), anchor: [0, 0], entity: "p1" }}
      messages={[]}
      onChange={noop}
      onOpenPanel={noop}
      onClose={noop}
    />,
  ],
  ["charger controls", <Controls key="chargers" history={{ value: DEFAULT_GRID, set: noop } as unknown as History<Draft>} />],
]

describe("Gridfinity screens follow the language", () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: noop, removeEventListener: noop }))
  for (const [name, el] of screens) {
    it(name, () => {
      expect(html(el, "pt-BR")).toMatch(PORTUGUESE)
      const en = html(el, "en")
      expect(en.match(PORTUGUESE)?.[0] ?? null).toBeNull()
    })
  }

  it("spells the shared quoted option labels the way the rules quote them", () => {
    const holes = <BinPanel params={{ ...DEFAULT_BIN, holes: "magnet" }} onChange={noop} selection={null} onSelect={noop} pocketSelection={null} onPocketSelect={noop} />
    expect(html(holes, "en")).toContain("Only the 4 corners")
    const pt = html(holes, "pt-BR")
    expect(pt).toContain("Só nos 4 cantos")
  })
})
