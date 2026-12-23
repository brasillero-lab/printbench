import { DOMParser, type Document as XmlDocument, type Element as XmlElement } from "@xmldom/xmldom"
import { isValidElement, type ReactElement, type ReactNode } from "react"
import * as THREE from "three"
import { renderToStaticMarkup as renderToStaticMarkupRaw } from "react-dom/server"
import { IntlProvider, catalogs } from "@/i18n/testing"
import { shownText } from "@/tools/gridfinity/core/textTesting"
import { createTranslator } from "next-intl"
import { describe, expect, it, vi } from "vitest"

import { BinPanel } from "./BinPanel"
import { DividerPanel } from "./DividerPanel"
import { withIds } from "@/tools/gridfinity/core/layout"
import { NumberField } from "./NumberField"
import { BedAreaControlView } from "@/shared/bed/BedAreaControl"
import { SplitPanel } from "./SplitPanel"
import { computeCameraPose, frontMarkerLayout } from "@/shared/ui/Viewport"
import { Group } from "./controls"
import { DiagnosticsContext, type DiagnosticsUI } from "./diagnosticsContext"
import { enterDrawerSizing, exitDrawerSizing } from "../core/plateSizing"
import { isDefaultPart, isDefaultPlate, jumpToSection, partReadout } from "./workbench"
import { catalogPartIds } from "@/components/catalog"
import {
  THEME_STORAGE_KEY,
  ThemeProvider,
  getSystemTheme,
  readStoredTheme,
  useTheme,
  writeStoredTheme,
} from "@/components/theme-provider"
import { baseplateSummary } from "@/tools/gridfinity/core/assembly"
import { DEFAULT_BASEPLATE, withBedArea, type BaseplateParams } from "@/tools/gridfinity/core/baseplate"
import { DEFAULT_BIN, type BinParams } from "@/tools/gridfinity/core/bin"
import { DEFAULT_LID } from "@/tools/gridfinity/core/lid"
import { DEFAULT_BED_AREA, bedLabel } from "@/shared/bed/bedArea"
import type { Analysis } from "@/tools/gridfinity/core/project/diagnostics"
import { analyze } from "@/tools/gridfinity/core/project/rules"

const renderToStaticMarkup = (el: ReactNode) => renderToStaticMarkupRaw(<IntlProvider>{el}</IntlProvider>)

const bedCopy = createTranslator({ locale: "pt-BR", messages: catalogs["pt-BR"], namespace: "shared.bed.control" })

type AnyElement = ReactElement<Record<string, unknown>>

function collect(node: ReactNode, pred: (el: AnyElement) => boolean, out: AnyElement[] = []): AnyElement[] {
  if (Array.isArray(node)) {
    for (const child of node) collect(child, pred, out)
    return out
  }
  if (!isValidElement(node)) return out
  const el = node as AnyElement
  if (pred(el)) out.push(el)
  if ("children" in el.props) collect(el.props.children as ReactNode, pred, out)
  return out
}

function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node)
  if (Array.isArray(node)) return node.map(textOf).join("")
  if (isValidElement(node)) return textOf((node as AnyElement).props.children as ReactNode)
  return ""
}

function parseHtml(html: string): XmlDocument {
  return new DOMParser({ onError: () => {} }).parseFromString(`<div>${html}</div>`, "text/html")
}

function allElements(doc: XmlDocument): XmlElement[] {
  const list = doc.getElementsByTagName("*")
  const out: XmlElement[] = []
  for (let i = 0; i < list.length; i++) out.push(list[i])
  return out
}

function describedText(doc: XmlDocument, el: XmlElement | null | undefined): string {
  const ids = (el?.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean)
  return ids.map((id) => doc.getElementById(id)?.textContent?.trim() ?? "").join(" ").trim()
}

const uiOf = (analysis: Analysis | null): DiagnosticsUI => ({
  analysis,
  focus: null,
  requestFocus: () => {},
  claim: () => false,
  applyRepair: () => {},
  leaveVase: () => {},
  dragging: false,
})

describe("NumberField: description aria-describedby and slider thumbLabel", () => {
  it("links the field control to its description via aria-describedby and labels the slider thumb", () => {
    const html = renderToStaticMarkup(
      <DiagnosticsContext.Provider value={uiOf(null)}>
        <NumberField
          label="Piso do receptor"
          unit="mm"
          field="lid.floorTop"
          description="Onde apoia o pé da caixa empilhada acima."
          value={7}
          min={3}
          max={14}
          step={0.05}
          onChange={vi.fn()}
        />
      </DiagnosticsContext.Provider>
    )
    const doc = parseHtml(html)
    const input = doc.getElementsByTagName("input")[0]
    expect(input).toBeDefined()
    expect(describedText(doc, input)).toContain("Onde apoia o pé da caixa empilhada acima.")
    const thumb = allElements(doc).find((el) => el.getAttribute("role") === "slider")
    expect(thumb?.getAttribute("aria-label")).toBe("Piso do receptor (mm)")
  })
})

describe("ThemeProvider helpers and resolvedTheme", () => {
  it("persists under theme key, handles storage failures gracefully, and exposes resolvedTheme", () => {
    expect(THEME_STORAGE_KEY).toBe("theme")
    expect(getSystemTheme()).toBe("light")

    const map = new Map<string, string>()
    const store = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v)
      },
    }
    expect(readStoredTheme(THEME_STORAGE_KEY, "system", store)).toBe("system")
    writeStoredTheme("dark", THEME_STORAGE_KEY, store)
    expect(map.get("theme")).toBe("dark")
    expect(readStoredTheme(THEME_STORAGE_KEY, "system", store)).toBe("dark")
    writeStoredTheme("light", THEME_STORAGE_KEY, store)
    expect(readStoredTheme(THEME_STORAGE_KEY, "system", store)).toBe("light")

    const broken = {
      getItem: () => {
        throw new Error("blocked")
      },
      setItem: () => {
        throw new Error("blocked")
      },
    }
    expect(readStoredTheme(THEME_STORAGE_KEY, "light", broken)).toBe("light")
    expect(() => writeStoredTheme("dark", THEME_STORAGE_KEY, broken)).not.toThrow()

    function Probe() {
      const { theme, resolvedTheme } = useTheme()
      return <span data-theme={theme} data-resolved={resolvedTheme} />
    }

    const darkHtml = renderToStaticMarkup(
      <ThemeProvider defaultTheme="dark">
        <Probe />
      </ThemeProvider>
    )
    expect(darkHtml).toContain('data-theme="dark"')
    expect(darkHtml).toContain('data-resolved="dark"')

    const systemHtml = renderToStaticMarkup(
      <ThemeProvider defaultTheme="system">
        <Probe />
      </ThemeProvider>
    )
    expect(systemHtml).toContain('data-theme="system"')
    expect(systemHtml).toContain('data-resolved="light"')
  })
})

describe("Group accessible fieldset name", () => {
  it("links fieldset aria-labelledby to a focusable heading target and excludes badge text", () => {
    const html = renderToStaticMarkup(
      <Group id="sec-base-grade" title="Grade e contorno" badge={<span>Badge extra</span>}>
        <div>Conteúdo</div>
      </Group>
    )
    const doc = parseHtml(html)
    const fieldset = doc.getElementsByTagName("fieldset")[0]
    expect(fieldset).toBeDefined()
    expect(doc.getElementsByTagName("legend").length).toBe(0)
    const labelledBy = fieldset.getAttribute("aria-labelledby") ?? ""
    expect(labelledBy).not.toBe("")
    const heading = doc.getElementById(labelledBy)
    expect(heading).toBeTruthy()
    expect(heading?.getAttribute("tabindex")).toBe("-1")
    expect(heading?.textContent?.trim()).toBe("Grade e contorno")
    expect(heading?.textContent).not.toContain("Badge extra")
  })
})

describe("workbench helpers: default detection, visible sections, readout, section jump", () => {
  it("returning from drawer to grid without edits leaves no draft", () => {
    const drawer = enterDrawerSizing(DEFAULT_BASEPLATE)
    expect(isDefaultPlate(drawer)).toBe(false)
    expect(isDefaultPlate(exitDrawerSizing(drawer))).toBe(true)
    expect(isDefaultPlate({ ...exitDrawerSizing(drawer), cellsX: 4 })).toBe(false)
  })

  it("remembers inactive drawer preferences without offering an unchanged grid as a draft", () => {
    const plate = exitDrawerSizing({ ...enterDrawerSizing(DEFAULT_BASEPLATE), drawerFill: "manual", drawerClearance: 1 })
    expect(isDefaultPlate(plate)).toBe(true)
    expect(enterDrawerSizing(plate)).toMatchObject({ drawerFill: "manual", drawerClearance: 1 })
    expect(isDefaultPlate({ ...plate, fitWidth: 140 })).toBe(false)
  })

  it("detects default vs modified state for each part kind", () => {
    expect(catalogPartIds("gridfinity")).toEqual(["bin", "baseplate", "lid", "drawers"])
    expect(isDefaultPart("bin", DEFAULT_BIN, DEFAULT_BASEPLATE, DEFAULT_LID)).toBe(true)
    expect(isDefaultPart("bin", { ...DEFAULT_BIN, cellsX: 4 }, DEFAULT_BASEPLATE, DEFAULT_LID)).toBe(false)
    expect(isDefaultPart("baseplate", DEFAULT_BIN, DEFAULT_BASEPLATE, DEFAULT_LID)).toBe(true)
    expect(isDefaultPart("baseplate", DEFAULT_BIN, { ...DEFAULT_BASEPLATE, cellsX: 5 }, DEFAULT_LID)).toBe(false)
    expect(isDefaultPart("lid", DEFAULT_BIN, DEFAULT_BASEPLATE, DEFAULT_LID)).toBe(true)
    expect(isDefaultPart("lid", DEFAULT_BIN, DEFAULT_BASEPLATE, { ...DEFAULT_LID, top: "flat" })).toBe(false)
  })

  it("every section a 3D tool jumps to is rendered with a focusable heading", () => {
    const noop = () => {}
    const html = renderToStaticMarkup(
      <DiagnosticsContext.Provider value={uiOf(analyze({ kind: "bin", params: DEFAULT_BIN }, DEFAULT_BED_AREA))}>
        <BinPanel params={DEFAULT_BIN} onChange={noop} selection={null} onSelect={noop} pocketSelection={null} onPocketSelect={noop} />
      </DiagnosticsContext.Provider>
    )
    const doc = parseHtml(html)
    for (const id of ["sec-bin-paredes", "sec-bin-divisorias", "sec-bin-recortes", "sec-bin-bolsoes"]) {
      const el = doc.getElementById(id)
      expect(el, `rendered section #${id}`).toBeTruthy()
      const heading = allElements(parseHtml(el!.toString())).find((n) => n.hasAttribute("data-section-heading"))
      expect(heading, `focusable heading inside #${id}`).toBeTruthy()
    }
  })

  it("computes live readout with usable height for hollow bins and omits it when solid", () => {
    const hollow = partReadout("bin", DEFAULT_BIN, DEFAULT_BASEPLATE, DEFAULT_LID, 1, 3)
    expect(hollow.dimensions).toContain("mm")
    expect(shownText(hollow.secondary!)).toMatch(/^altura útil: /)
    expect(shownText(hollow.secondary!, "en")).toMatch(/^usable height: /)
    expect(hollow.chips.map((m) => shownText(m))).toContain("3 comp.")

    const solid = partReadout("bin", { ...DEFAULT_BIN, solid: true }, DEFAULT_BASEPLATE, DEFAULT_LID, 1, 1)
    expect(solid.secondary).toBeUndefined()
    expect(solid.chips.map((m) => shownText(m))).toContain("sólida")

    const plate = partReadout("baseplate", DEFAULT_BIN, { ...DEFAULT_BASEPLATE, style: "weighted" }, DEFAULT_LID, 4, 1)
    expect(plate.chips.map((m) => shownText(m))).toEqual(["Weighted", "4 peças"])

    const lid = partReadout("lid", DEFAULT_BIN, DEFAULT_BASEPLATE, { ...DEFAULT_LID, top: "flat" }, 1, 1)
    expect(lid.chips.map((m) => shownText(m))).toEqual(["Topo plano"])
  })

  it("jumpToSection expands a collapsed section card and focuses its heading without expanding nested accordions", () => {
    const scrollIntoView = vi.fn()
    const focused: { name: string; opts?: FocusOptions }[] = []
    const expanded: string[] = []

    const makeControl = (name: string, opts: { sectionHeading?: boolean; collapsed?: boolean; isButton?: boolean }) => ({
      name,
      sectionHeading: !!opts.sectionHeading,
      collapsed: !!opts.collapsed,
      isButton: !!opts.isButton,
      click: () => expanded.push(name),
      focus: (focusOpts?: FocusOptions) => focused.push({ name, opts: focusOpts }),
    })

    const makeCard = (controls: ReturnType<typeof makeControl>[]) => ({
      scrollIntoView,
      focus: (focusOpts?: FocusOptions) => focused.push({ name: "card", opts: focusOpts }),
      querySelector: (sel: string) => {
        if (sel.includes("aria-expanded") && sel.includes("data-section-heading")) {
          return controls.find((c) => c.isButton && c.sectionHeading && c.collapsed) ?? null
        }
        if (sel.includes("aria-expanded")) {
          return controls.find((c) => c.isButton && c.collapsed) ?? null
        }
        if (sel.includes("data-section-heading")) {
          return controls.find((c) => c.sectionHeading) ?? null
        }
        return null
      },
    })

    const cards = new Map([
      ["sec-base-perfil", makeCard([makeControl("perfil-heading", { sectionHeading: true, collapsed: true, isButton: true })])],
      [
        "sec-base-tipo",
        makeCard([
          makeControl("tipo-heading", { sectionHeading: true }),
          makeControl("nested-advanced", { collapsed: true, isButton: true }),
        ]),
      ],
    ])
    const fakeDoc = { getElementById: (id: string) => cards.get(id) ?? null } as unknown as Document

    expect(jumpToSection("missing", fakeDoc)).toBe(false)

    expect(jumpToSection("sec-base-perfil", fakeDoc)).toBe(true)
    expect(expanded).toEqual(["perfil-heading"])
    expect(focused).toEqual([{ name: "perfil-heading", opts: { preventScroll: true } }])
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "start" })

    expect(jumpToSection("sec-base-tipo", fakeDoc)).toBe(true)
    expect(expanded).toEqual(["perfil-heading"])
    expect(focused).toEqual([
      { name: "perfil-heading", opts: { preventScroll: true } },
      { name: "tipo-heading", opts: { preventScroll: true } },
    ])
  })
})

describe("BedAreaControlView invalid bed draft alert", () => {
  it("associates the invalid draft alert via role=alert, displays active dimensions, and restores via Manter or Escape", () => {
    const onDraftX = vi.fn()
    const onDraftY = vi.fn()
    const props = {
      bedArea: DEFAULT_BED_AREA,
      draftX: { base: DEFAULT_BED_AREA.bedWidth, text: "" },
      draftY: null,
      onDraftX,
      onDraftY,
      onChange: vi.fn(),
      errorId: "bed-err",
      t: bedCopy,
    }
    const html = renderToStaticMarkup(<BedAreaControlView {...props} />)
    const doc = parseHtml(html)
    const alert = allElements(doc).find((el) => el.getAttribute("role") === "alert")
    expect(alert).toBeTruthy()
    expect(alert?.textContent).toContain(bedLabel(DEFAULT_BED_AREA))

    const inputX = allElements(doc).find((el) => el.tagName.toLowerCase() === "input" && el.getAttribute("aria-label") === "Mesa X (mm)")
    expect(inputX?.getAttribute("aria-invalid")).toBe("true")
    expect(describedText(doc, inputX)).toContain(bedLabel(DEFAULT_BED_AREA))

    const tree = BedAreaControlView(props)
    const keepButtons = collect(tree, (el) => textOf(el.props.children as ReactNode).trim() === `Manter ${bedLabel(DEFAULT_BED_AREA)}` && typeof el.props.onClick === "function")
    expect(keepButtons).toHaveLength(1)
    ;(keepButtons[0].props.onClick as () => void)()
    expect(onDraftX).toHaveBeenCalledWith(null)
    expect(onDraftY).toHaveBeenCalledWith(null)

    onDraftX.mockClear()
    const bedInputs = collect(tree, (el) => typeof el.type === "function" && el.props.label === "Mesa X (mm)")
    const renderedX = (bedInputs[0].type as (p: Record<string, unknown>) => AnyElement)(bedInputs[0].props)
    ;(renderedX.props.onKeyDown as (e: { key: string }) => void)({ key: "Escape" })
    expect(onDraftX).toHaveBeenCalledWith(null)
  })
})

describe("SplitPanel and DividerPanel redesign behavior", () => {
  it("hides inert connection controls when the baseplate is unsplit without join diagnostics", () => {
    const p: BaseplateParams = { ...DEFAULT_BASEPLATE, cellsX: 3, cellsY: 3 }
    const summary = baseplateSummary(withBedArea(p, DEFAULT_BED_AREA))
    const analysis = analyze({ kind: "baseplate", params: p }, DEFAULT_BED_AREA)
    const html = renderToStaticMarkup(
      <DiagnosticsContext.Provider value={uiOf(analysis)}>
        <SplitPanel params={p} summary={summary} set={vi.fn()} bedArea={DEFAULT_BED_AREA} />
      </DiagnosticsContext.Provider>
    )
    expect(html).toContain("Disponível quando a base é dividida.")
    expect(html).not.toContain('aria-label="Método de conexão"')
  })

  it("shows live auto method description when split", () => {
    const p: BaseplateParams = { ...DEFAULT_BASEPLATE, cellsX: 8, cellsY: 3, splitMode: "auto", joinMethod: "auto" }
    const summary = baseplateSummary(withBedArea(p, DEFAULT_BED_AREA))
    const analysis = analyze({ kind: "baseplate", params: p }, DEFAULT_BED_AREA)
    const html = renderToStaticMarkup(
      <DiagnosticsContext.Provider value={uiOf(analysis)}>
        <SplitPanel params={p} summary={summary} set={vi.fn()} bedArea={DEFAULT_BED_AREA} />
      </DiagnosticsContext.Provider>
    )
    expect(html).toContain('aria-label="Método de conexão"')
    expect(html).toContain("Usará clipes nesta base")
    expect(html).not.toContain("(muda na barra lateral)")
  })

  it("reflects both editing states, wires the 3D divider toggle callback, and keeps Portuguese copy in DividerPanel", () => {
    const p: BinParams = { ...DEFAULT_BIN, dividerLowered: true }
    const analysis = analyze({ kind: "bin", params: p }, DEFAULT_BED_AREA)
    const renderWithCapture = (editing: boolean, onToggleEditing: () => void) => {
      let tree: ReactNode = null
      function Capture() {
        tree = DividerPanel({ params: p, onChange: vi.fn(), selection: null, onSelect: vi.fn(), editing, onToggleEditing })
        return tree
      }
      const html = renderToStaticMarkup(
        <DiagnosticsContext.Provider value={uiOf(analysis)}>
          <Capture />
        </DiagnosticsContext.Provider>
      )
      return { html, tree }
    }

    const onToggle = vi.fn()
    const off = renderWithCapture(false, onToggle)
    const offDoc = parseHtml(off.html)
    const offToggle = allElements(offDoc).find(
      (el) => el.tagName.toLowerCase() === "button" && el.textContent?.trim() === "Editar divisórias no 3D"
    )
    expect(offToggle).toBeTruthy()
    expect(offToggle?.getAttribute("aria-pressed")).toBe("false")
    expect(off.html).not.toContain("vista de cima")

    const toggleEls = collect(
      off.tree,
      (el) => textOf(el.props.children as ReactNode).trim() === "Editar divisórias no 3D" && typeof el.props.onClick === "function"
    )
    expect(toggleEls).toHaveLength(1)
    ;(toggleEls[0].props.onClick as () => void)()
    expect(onToggle).toHaveBeenCalledTimes(1)

    const on = renderWithCapture(true, onToggle)
    const onDoc = parseHtml(on.html)
    const onToggleEl = allElements(onDoc).find(
      (el) => el.tagName.toLowerCase() === "button" && el.textContent?.trim() === "Editar divisórias no 3D"
    )
    expect(onToggleEl).toBeTruthy()
    expect(onToggleEl?.getAttribute("aria-pressed")).toBe("true")
    expect(on.html).toContain("vista de cima")
    expect(on.html).toContain("pé de uma caixa empilhada")
    expect(on.html).not.toContain("pé de um bin empilhado")
  })

  it("renders global and per-compartment tab/scoop side controls with accessible labels", () => {
    const offBin: BinParams = { ...DEFAULT_BIN, tabStyle: "none", scoopStyle: "none" }
    const offHtml = renderToStaticMarkup(
      <DiagnosticsContext.Provider value={uiOf(analyze({ kind: "bin", params: offBin }, DEFAULT_BED_AREA))}>
        <BinPanel params={offBin} onChange={vi.fn()} selection={null} onSelect={vi.fn()} pocketSelection={null} onPocketSelect={vi.fn()} />
      </DiagnosticsContext.Provider>
    )
    expect(offHtml).not.toContain('aria-label="Lado da etiqueta"')
    expect(offHtml).not.toContain('aria-label="Lado da concha"')

    const onBin: BinParams = { ...DEFAULT_BIN, tabStyle: "full", tabSide: "left", scoopStyle: "rounded", scoopSide: "right" }
    const onAnalysis = analyze({ kind: "bin", params: onBin }, DEFAULT_BED_AREA)
    const onHtml = renderToStaticMarkup(
      <DiagnosticsContext.Provider value={uiOf(onAnalysis)}>
        <BinPanel params={onBin} onChange={vi.fn()} selection={null} onSelect={vi.fn()} pocketSelection={null} onPocketSelect={vi.fn()} />
      </DiagnosticsContext.Provider>
    )
    expect(onHtml).toContain('aria-label="Lado da etiqueta"')
    expect(onHtml).toContain('aria-label="Lado da concha"')
    expect(onHtml).toContain('id="campo-bin-tabSide"')
    expect(onHtml).toContain('id="campo-bin-scoopSide"')

    const layout = withIds(DEFAULT_BIN.layout)
    const compId = layout.id!
    const divHtml = renderToStaticMarkup(
      <DiagnosticsContext.Provider value={uiOf(onAnalysis)}>
        <DividerPanel
          params={{ ...onBin, layout }}
          onChange={vi.fn()}
          selection={{ kind: "compartment", id: compId }}
          onSelect={vi.fn()}
        />
      </DiagnosticsContext.Provider>
    )
    expect(divHtml).toContain('aria-label="Lado da etiqueta do compartimento 1"')
    expect(divHtml).toContain('aria-label="Lado da concha do compartimento 1"')
    expect(divHtml).toContain("Padrão (Esquerda)")
    expect(divHtml).toContain("Padrão (Direita)")

    const divOffHtml = renderToStaticMarkup(
      <DiagnosticsContext.Provider value={uiOf(analyze({ kind: "bin", params: { ...offBin, layout } }, DEFAULT_BED_AREA))}>
        <DividerPanel
          params={{ ...offBin, layout }}
          onChange={vi.fn()}
          selection={{ kind: "compartment", id: compId }}
          onSelect={vi.fn()}
        />
      </DiagnosticsContext.Provider>
    )
    expect(divOffHtml).not.toContain('aria-label="Lado da etiqueta do compartimento 1"')
    expect(divOffHtml).not.toContain('aria-label="Lado da concha do compartimento 1"')
  })

  it("frames the 3D FRENTE floor marker inside the viewport for small and large parts in orbit and top views", () => {
    const cases: [string, { min: [number, number, number]; max: [number, number, number] }][] = [
      ["1/2x1/2x2", { min: [-10.25, -10.25, 0], max: [10.25, 10.25, 17.8] }],
      ["1x1x2", { min: [-20.75, -20.75, 0], max: [20.75, 20.75, 17.8] }],
      ["2x1x3", { min: [-41.75, -20.75, 0], max: [41.75, 20.75, 24.8] }],
      ["6x6x3", { min: [-126, -126, 0], max: [126, 126, 24.8] }],
    ]
    for (const [label, bounds] of cases) {
      const marker = frontMarkerLayout(bounds)
      const corners = [
        new THREE.Vector3(marker.minX, marker.z, -marker.minY),
        new THREE.Vector3(marker.maxX, marker.z, -marker.minY),
        new THREE.Vector3(marker.minX, marker.z, -marker.maxY),
        new THREE.Vector3(marker.maxX, marker.z, -marker.maxY),
      ]
      for (const x of [bounds.min[0], bounds.max[0]]) {
        for (const y of [bounds.min[1], bounds.max[1]]) {
          for (const z of [bounds.min[2], bounds.max[2]]) corners.push(new THREE.Vector3(x, z, -y))
        }
      }
      for (const mode of ["orbit", "top"] as const) {
        for (const aspect of [16 / 10, 0.75, 0.5]) {
          const pose = computeCameraPose(bounds, mode, 35, aspect)
          const cam = new THREE.PerspectiveCamera(35, aspect, pose.near, pose.far)
          cam.position.copy(pose.position)
          cam.lookAt(pose.target)
          cam.updateMatrixWorld(true)
          cam.updateProjectionMatrix()
          for (const corner of corners) {
            const ndc = corner.clone().project(cam)
            expect(Math.abs(ndc.x), `${label} ${mode} aspect=${aspect} ndc.x`).toBeLessThan(0.98)
            expect(Math.abs(ndc.y), `${label} ${mode} aspect=${aspect} ndc.y`).toBeLessThan(0.98)
            expect(Math.abs(ndc.z), `${label} ${mode} aspect=${aspect} ndc.z`).toBeLessThanOrEqual(1)
          }
        }
      }
    }
  })
})
