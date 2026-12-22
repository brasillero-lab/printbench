import { Search01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useTranslations } from "next-intl"
import { useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { formatCount } from "@/shared/format"
import { useMessage } from "@/shared/ui/useMessage"
import {
  emptyFilterMessage,
  filterSections,
  normalize,
  type Section,
} from "./sectionFilter"
import "./studio.css"

const groups = (body: HTMLElement) =>
  Array.from(
    body.querySelectorAll<HTMLElement>(
      ":scope > [data-parameter-group], :scope > :has(> [data-parameter-group])"
    )
  )
const groupOf = (el: HTMLElement) =>
  el.dataset.parameterGroup
    ? el
    : el.querySelector<HTMLElement>(":scope > [data-parameter-group]")!
const keyOf = (el: HTMLElement) =>
  groupOf(el).id || groupOf(el).dataset.parameterGroup!
const bodyOf = (panel: HTMLElement) =>
  panel.querySelector<HTMLElement>('[data-slot="inspector-body"]')!

// Index the mounted controls so conditional sections and model-specific parameters stay in sync.
function indexSections(body: HTMLElement): Section[] {
  return groups(body).map((el) => ({
    key: keyOf(el),
    name: groupOf(el).dataset.parameterGroup!,
    text: normalize(
      [
        el.textContent,
        ...Array.from(
          el.querySelectorAll<HTMLElement>("[data-search-terms]"),
          (node) => node.dataset.searchTerms
        ),
      ].join(" ")
    ),
    modified: !!el.querySelector(
      'button[data-slot="field-reset"], [data-slot="modified-mark"]'
    ),
    invalid: !!el.querySelector('[aria-invalid="true"]'),
  }))
}

export function StudioInspector({ children }: { children: ReactNode }) {
  const t = useTranslations("shared.inspector")
  const text = useMessage()
  const root = useRef<HTMLElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const [sections, setSections] = useState<Section[]>([])
  const [query, search] = useState("")
  const [changed, filter] = useState(false)
  const matches = filterSections(sections, query, changed)

  useLayoutEffect(() => {
    const panel = root.current!
    const body = bodyOf(panel)
    let previous = ""
    const update = () => {
      const next = indexSections(body)
      const signature = JSON.stringify(next)
      if (previous !== signature) {
        previous = signature
        setSections(next)
      }
    }
    const reveal = (event: Event) => {
      const items = groups(body)
      if (!items.includes(event.target as HTMLElement)) return
      // The caller scrolls right after the event, so every group must be back in the layout first.
      for (const group of items) group.removeAttribute("data-studio-hidden")
      search("")
      filter(false)
    }
    update()
    const observer = new MutationObserver(update)
    observer.observe(body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributeFilter: ["aria-invalid", "aria-label", "data-parameter-group"],
    })
    panel.addEventListener("reveal-parameter", reveal)
    return () => {
      observer.disconnect()
      panel.removeEventListener("reveal-parameter", reveal)
    }
  }, [])

  useLayoutEffect(() => {
    for (const el of groups(bodyOf(root.current!)))
      el.toggleAttribute(
        "data-studio-hidden",
        !matches.some((s) => s.key === keyOf(el))
      )
  }, [matches])

  useLayoutEffect(() => {
    const term = normalize(query.trim())
    if (!term) return
    const body = bodyOf(root.current!)
    const target = Array.from(
      body.querySelectorAll<HTMLElement>("[data-search-terms]")
    ).find(
      (node) =>
        normalize(node.dataset.searchTerms!).split(/\s+/).includes(term) &&
        node.offsetHeight > 0
    )
    if (target) target.scrollIntoView({ block: "nearest" })
    else body.scrollTop = 0
  }, [query, changed])

  return (
    <aside
      id="parametros"
      tabIndex={-1}
      aria-label={t("label")}
      ref={root}
      className="studio-inspector"
    >
      <div className="studio-search">
        <label>
          <HugeiconsIcon icon={Search01Icon} />
          <input
            ref={field}
            type="search"
            aria-label={t("search")}
            placeholder={t("search")}
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <Button
          size="sm"
          variant={changed ? "default" : "outline"}
          aria-pressed={changed}
          onClick={() => filter(!changed)}
        >
          {t("changed", { count: formatCount(sections.filter((s) => s.modified).length) })}
        </Button>
      </div>
      {!matches.length && sections.length > 0 && (
        <div className="studio-empty" role="status">
          {text(emptyFilterMessage(query, changed))}
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              search("")
              filter(false)
              field.current?.focus()
            }}
          >
            {t("showAll")}
          </Button>
        </div>
      )}
      {children}
    </aside>
  )
}
