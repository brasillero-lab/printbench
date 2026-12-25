import { useDeferredValue, useMemo } from "react"
import { useTranslations } from "next-intl"

import { formatCount, formatMm, formatMmUp, formatNumber } from "@/shared/format"
import { LetteringEditor, useBodyFormats, type FormatOption } from "@/shared/lettering/LetteringEditor"
import { useLetteringEditor, useOnRelease } from "@/shared/lettering/useLetteringEditor"
import { withFonts } from "@/shared/text/fonts"
import { arrange, check, items, keychains, largestForAll, nameOf, repeated } from "../core/list"
import { defaults, dimensions, frame, largestSize, layout, type Keychain } from "../core/params"
import { createKeychainClient } from "../worker/client"
import { Controls } from "./Controls"
import { isDefault, session } from "./storage"

const tool = { defaults, session, isDefault, createClient: createKeychainClient, validate: check, dimensions, layout, items }

export function App() {
  const t = useTranslations("keychain.editor")
  const shared = useTranslations("lettering.editor")
  const common = useTranslations("shared.editor")
  const editor = useLetteringEditor(tool)
  const { p, fonts, valid, invalid, dragging, overflow, bed } = editor
  // Notes describe the keychain on screen until the next one replaces it, so they don't blink during an edit.
  const built = invalid ? undefined : editor.shown?.preview
  const thin = useOnRelease(!!built?.thin, dragging)
  const stuck = useOnRelease(valid && withFonts(fonts, () => frame(p).travel) < 1, dragging)
  const warnings = {
    chamfer: built?.chamfer !== undefined && p.edge === "chamfer" ? shared("chamferUsed", { used: formatMm(built.chamfer) }) : undefined,
    thin: thin ? t("thin") : undefined,
    position: stuck ? t(p.plate === "rect" ? "fixedRing" : "fixedRingContour") : undefined,
  }
  const swap = shared("swap", { height: formatMm(p.plateDepth) })
  const single = useBodyFormats("fundo", swap)
  const { value } = editor.history
  // Packing 60 names takes about 100 ms, so a letter typed in the list shows before the new count.
  const list = useDeferredValue(useOnRelease<Keychain | undefined>(valid && value.batch === "each" ? value : undefined, dragging))
  const area = bed.area
  const largest = useMemo(() => overflow && withFonts(fonts, () => largestSize(p, area)), [overflow, fonts, p, area])
  const plan = useMemo(
    () =>
      list &&
      withFonts(fonts, () => {
        const parts = keychains(list)
        const { places, beds } = arrange(parts, area)
        const big = parts.filter((_, i) => !places[i].fits).map((p) => ({ name: nameOf(p), ...dimensions(p) }))
        big.sort((a, b) => b.width - a.width)
        return { count: parts.length, beds, twice: repeated(parts), big, max: big.length ? largestForAll(parts, area) : undefined }
      }),
    [list, fonts, area]
  )
  const each = value.batch === "each"
  const beds = plan?.beds ?? 1
  const bySheet = beds > 1 ? `${t("bedsOpen")} ${swap}` : swap
  const batch: [FormatOption, ...FormatOption[]] = [
    { format: "3mf", label: beds > 1 ? t("beds", { count: formatCount(beds) }) : common("export3mf"), menu: t("bedsMenu"), next: bySheet },
    { format: "3mf-colors", label: t("bedsColors"), hint: t("bedsColorsHint"), next: beds > 1 ? `${t("bedsOpen")} ${t("bedsColorsOpen")}` : t("bedsColorsOpen") },
    { format: "3mf-each", label: t("each3mf"), next: swap },
    { format: "stl", label: t("eachStl"), next: swap },
  ]
  const [worst] = plan?.big ?? []
  const tooBig = plan && worst && { count: plan.big.length, name: worst.name, width: formatMmUp(worst.width), height: formatMmUp(worst.height) }
  const batchNotes = plan
    ? [
        t("plan", { count: plan.count, beds: plan.beds, width: formatNumber(area.bedWidth), depth: formatNumber(area.bedDepth) }),
        ...(plan.twice.length ? [t("twice", { count: plan.twice.length, name: plan.twice[0] })] : []),
      ]
    : []
  return (
    <LetteringEditor
      editor={editor}
      notes={built ? [...(built.links > 0 ? [t("links", { count: built.links })] : []), swap, shared("multicolor")] : []}
      bedNote={
        tooBig
          ? plan.max
            ? t("listOverflow", { ...tooBig, max: formatMm(plan.max) })
            : t("listSplit", tooBig)
          : overflow && (largest ? t("bedOverflow", { ...overflow, max: formatMm(largest) }) : t("bedSplit", overflow))
      }
      batchNotes={batchNotes}
      copy={{ exportHint: t(each ? "listExportHint" : "exportHint"), lastValid: t("lastValid") }}
      formats={each ? batch : single}
      fitKey="keychain"
    >
      <Controls history={editor.history} issues={editor.issues} warnings={warnings} shown={editor.index} onLine={editor.setLine} />
    </LetteringEditor>
  )
}
