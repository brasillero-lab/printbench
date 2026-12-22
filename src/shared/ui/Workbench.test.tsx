import { renderToStaticMarkup as renderPlain } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"

import { TooltipProvider } from "@/components/ui/tooltip"
import { ThemeProvider } from "@/components/theme-provider"
import { DEFAULT_BED_AREA } from "@/shared/bed/bedArea"
import { EditorRoute } from "./editorRoute"
import { ParameterGroup } from "./ParameterGroup"
import { ExportBlocker, focusFirstInvalidField, INVALID_FIELD_SELECTOR, Inspector, PreviewPane, PreviewStage, PreviewStatus, ViewportControls, Workbench } from "./Workbench"
import type { Locale } from "next-intl"
import type { ReactNode } from "react"
import { IntlProvider } from "@/i18n/testing"

const renderToStaticMarkup = (node: ReactNode, locale?: Locale) => renderPlain(<IntlProvider locale={locale}>{node}</IntlProvider>)

describe("ExportBlocker focus target", () => {
  it("excludes disabled invalid inputs from the focus selector", () => {
    expect(INVALID_FIELD_SELECTOR).toContain('input[aria-invalid="true"]:not(:disabled)')
    expect(INVALID_FIELD_SELECTOR).toContain('[aria-invalid="true"] button:not(:disabled)')
  })

  it("scrolls and focuses the first enabled invalid field", () => {
    const field = { scrollIntoView: vi.fn(), focus: vi.fn() } as unknown as HTMLElement
    const querySelector = vi.fn((selector: string) => (selector === INVALID_FIELD_SELECTOR ? field : null))
    focusFirstInvalidField({ querySelector } as unknown as ParentNode)

    expect(querySelector).toHaveBeenCalledWith(INVALID_FIELD_SELECTOR)
    expect(field.scrollIntoView).toHaveBeenCalledWith({ block: "center" })
    expect(field.focus).toHaveBeenCalledWith({ preventScroll: true })
  })

  it("falls back to scrolling the first alert without focusing when no invalid field is enabled", () => {
    const alert = { scrollIntoView: vi.fn(), focus: vi.fn() } as unknown as HTMLElement
    const querySelector = vi.fn((selector: string) => (selector === '[role="alert"]' ? alert : null))
    focusFirstInvalidField({ querySelector } as unknown as ParentNode)

    expect(querySelector).toHaveBeenNthCalledWith(1, INVALID_FIELD_SELECTOR)
    expect(querySelector).toHaveBeenNthCalledWith(2, '[role="alert"]')
    expect(alert.scrollIntoView).toHaveBeenCalledWith({ block: "center" })
    expect(alert.focus).not.toHaveBeenCalled()
  })

  it("renders the blocker message and Corrigir button", () => {
    const html = renderToStaticMarkup(<ExportBlocker messages={["A largura deve ser positiva."]} />)
    expect(html).toContain("A largura deve ser positiva.")
    expect(html).toContain('data-slot="issue-trigger"')
    expect(html).toContain("Corrigir")
    expect(html).toContain("1 problema")
  })

  it("follows the language", () => {
    const html = renderToStaticMarkup(<ExportBlocker messages={["Width must be positive.", "Too tall."]} />, "en")
    expect(html).toContain('aria-label="2 issues. Show details and fixes"')
    expect(html).toContain(">Fix</button>")
  })
})

describe("PreviewStatus", () => {
  it("keeps a failure in the status row and opens details only on request", () => {
    const html = renderToStaticMarkup(<PreviewStatus previewError="Erro técnico" onRetry={vi.fn()}>Carregando…</PreviewStatus>)
    expect(html).toContain('data-preview-status=""')
    expect(html).toContain('data-preview-error=""')
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain("Falha na prévia")
    expect(html).not.toContain("Carregando…")
    expect(html).not.toContain("Erro técnico")
  })
})

describe("Workbench header", () => {
  it("shows the route's breadcrumb and compatibility note, with no tool rail or part tabs", () => {
    const html = renderToStaticMarkup(
      <ThemeProvider defaultTheme="light">
        <EditorRoute.Provider value={{ part: "hook", navigation: <nav aria-label="Caminho da peça">Painel perfurado › Gancho</nav>, compatNote: "Encaixe em teste.", open: vi.fn() }}>
          <Workbench
            tool="skadis"
            bedArea={DEFAULT_BED_AREA}
            onBedChange={vi.fn()}
            canUndo={false}
            canRedo={false}
            undo={vi.fn()}
            redo={vi.fn()}
            reset={vi.fn()}
            isDefault
          >
            <div />
          </Workbench>
        </EditorRoute.Provider>
      </ThemeProvider>
    )

    expect(html).toContain('aria-label="Caminho da peça"')
    expect(html).toContain("Painel perfurado › Gancho")
    expect(html).toMatch(/data-compat[^>]*>Encaixe em teste\.</)
    expect(html).not.toContain("IKEA")
    expect(html).not.toContain('data-slot="tool-rail"')
    expect(html).not.toContain('role="tablist"')
    expect(html).toContain('aria-label="Configurações"')
    expect(html).toContain('aria-label="Mesa 260 × 260 mm"')
    expect(html).not.toContain('data-bed-overflow="true"')
  })

  it("follows the language in the header", () => {
    const html = renderToStaticMarkup(
      <ThemeProvider defaultTheme="light">
        <Workbench tool="opengrid" bedArea={DEFAULT_BED_AREA} onBedChange={vi.fn()} canUndo={false} canRedo={false} undo={vi.fn()} redo={vi.fn()} reset={vi.fn()} isDefault>
          <div />
        </Workbench>
      </ThemeProvider>,
      "en"
    )
    expect(html).toContain('aria-label="Settings"')
    expect(html).toContain('aria-label="Bed 260 × 260 mm"')
    expect(html).toContain('title="Restore this part&#x27;s default dimensions"')
    expect(html).toContain(">Skip to parameters</a>")
  })

  it("renders part summary in the 3D HUD and marks the header Mesa button in warning amber on bed overflow", () => {
    const html = renderToStaticMarkup(
      <ThemeProvider defaultTheme="light">
        <Workbench
          tool="opengrid"
          bedArea={DEFAULT_BED_AREA}
          onBedChange={vi.fn()}
          bedStatus={{ overflows: true, reason: "Passa da mesa de 260 × 260 mm." }}
          summary={{ dimensions: "336 × 112 × 6,8 mm", details: ["12 × 4 células · Full"] }}
          canUndo={false}
          canRedo={false}
          undo={vi.fn()}
          redo={vi.fn()}
          reset={vi.fn()}
          isDefault={false}
        >
          <Inspector>
            <div>Campos</div>
          </Inspector>
          <PreviewPane>
            <PreviewStage>
              <div>Cena</div>
            </PreviewStage>
          </PreviewPane>
        </Workbench>
      </ThemeProvider>
    )

    const bedBtnMatch = html.match(/<button[^>]*data-bed-overflow="true"[^>]*>/)
    expect(bedBtnMatch).not.toBeNull()
    expect(bedBtnMatch![0]).toContain('aria-label="Mesa 260 × 260 mm — peça maior que a mesa"')
    expect(bedBtnMatch![0]).toContain("text-warning")
    expect(html).toContain('role="group" data-slot="part-summary" aria-label="Resumo da peça"')
    expect(html).toContain('role="group" data-slot="part-summary-compact" aria-label="Resumo da peça"')
    expect(html).toContain("336 × 112 × 6,8 mm")
    expect(html).toContain("12 × 4 células · Full")
    expect(html).not.toContain("Cabe na mesa")
    expect(html).toMatch(/<div data-slot="workbench" class="[^"]*"/)
    expect(html).toContain('<aside id="parametros" tabindex="-1" aria-label="Parâmetros" class="studio-inspector">')
    expect(html).toContain('aria-label="Buscar nas seções"')
  })

  it("titles every parameter section with its icon", () => {
    const html = renderToStaticMarkup(
      <ParameterGroup id="sec-x" title="Dimensões">
        <div />
      </ParameterGroup>
    )
    expect(html).toMatch(/<h2[^>]*data-section-heading=""[^>]*><svg[^>]*aria-hidden="true"[^>]*>.*<\/svg>Dimensões<\/h2>/)
  })

  it("renders ViewportControls split into Visualização, Modo do 3D, and Câmera in the footer", () => {
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <ViewportControls
          setView={vi.fn()}
          showDimensions={false}
          setShowDimensions={vi.fn()}
          editTools={<button type="button">Selecionar</button>}
        />
      </TooltipProvider>
    )
    expect(html).toContain('data-slot="preview-controls"')
    expect(html).toContain('aria-label="Visualização"')
    expect(html).toContain('aria-label="Modo do 3D"')
    expect(html).toContain('aria-label="Câmera"')
    expect(html).toContain('aria-label="Vista de cima"')
    expect(html).toContain('aria-label="De baixo"')
    expect(html).toContain('aria-label="Enquadrar em 3D"')
    expect(html).toContain('aria-label="Medidas"')
  })
})
