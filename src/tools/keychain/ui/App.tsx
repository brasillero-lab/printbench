import { useEffect, useMemo, useState } from "react"
import { useTranslations } from "next-intl"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { formatCount, formatMm, formatMmUp, formatNumber } from "@/shared/format"
import { LetteringEditor, useBodyFormats, type FormatOption } from "@/shared/lettering/LetteringEditor"
import { RewriteButton } from "@/shared/lettering/RewriteButton"
import { goToLine } from "@/shared/lettering/TextLinesField"
import { useRewrites } from "@/shared/lettering/useRewrites"
import { useLetteringEditor, useOnRelease } from "@/shared/lettering/useLetteringEditor"
import { withFonts } from "@/shared/text/fonts"
import { arrange, check, items, keychains, largestForAll, nameOf, repeats, splitOf, textKey, total, withoutRepeats } from "../core/list"
import { defaults, dimensions, frame, largestSize, layout, type Keychain } from "../core/params"
import { createKeychainClient } from "../worker/client"
import { Controls } from "./Controls"
import { isDefault, session } from "./storage"

const tool = { defaults, session, isDefault, createClient: createKeychainClient, validate: check, dimensions, layout, items }

/** Repeated names in the note, and lines of each. More would fill the panel of a phone. */
const SHOWN = 3
/** ms without a change of the text. Someone who types Ana Lia passes through Ana. */
const PAUSE = 700

export function App() {
  const t = useTranslations("keychain.editor")
  const shared = useTranslations("lettering.editor")
  const common = useTranslations("shared.editor")
  const editor = useLetteringEditor(tool)
  const { p, fonts, valid, drawable, outdated, ready, dragging, overflow, bed } = editor
  const each = editor.history.value.batch === "each"
  // Notes describe the keychain on screen until the next one replaces it, so they don't blink during an edit.
  const built = outdated ? undefined : editor.shown?.preview
  const thin = useOnRelease(!!built?.thin, dragging)
  const stuck = useOnRelease(drawable && withFonts(fonts, () => frame(p).travel) < 1, dragging)
  const warnings = {
    chamfer: built?.chamfer !== undefined && p.edge === "chamfer" ? shared("chamferUsed", { used: formatMm(built.chamfer) }) : undefined,
    thin: thin ? t("thin") : undefined,
    position: stuck ? t(p.plate === "rect" ? "fixedRing" : "fixedRingContour") : undefined,
  }
  const swap = shared("swap", { height: formatMm(p.plateDepth) })
  const single = useBodyFormats("fundo", swap)
  const { value } = editor.history
  const list = useOnRelease<Keychain | undefined>(valid && value.batch === "each" ? value : undefined, dragging)
  const area = bed.area
  const largest = useMemo(() => overflow && withFonts(fonts, () => largestSize(p, area)), [overflow, fonts, p, area])
  const plan = useMemo(
    () =>
      list &&
      withFonts(fonts, () => {
        const parts = keychains(list)
        const { places, beds } = arrange(parts, area)
        const keys = parts.map(textKey)
        const big = parts.filter((_, i) => !places[i].fits && keys.indexOf(keys[i]) === i).map((p) => ({ name: nameOf(p), ...dimensions(p) }))
        big.sort((a, b) => b.width - a.width)
        return { count: parts.length, beds, tight: beds.flatMap((b) => (b.tight === undefined ? [] : [nameOf(parts[b.tight])])), big, max: big.length ? largestForAll(parts, area) : undefined }
      }),
    [list, fonts, area]
  )
  const found = useMemo(() => (value.batch === "each" ? repeats(items(value)) : []), [value])
  // Delay each new occurrence, including another line of an already announced name.
  const [said, setSaid] = useState(found)
  useEffect(() => {
    const timer = setTimeout(() => setSaid(found), PAUSE)
    return () => clearTimeout(timer)
  }, [found])
  const twice = found.flatMap((group) => {
    const old = said.find(({ key }) => key === group.key)
    if (!old) return []
    const lines = group.lines.filter((line) => old.lines.includes(line))
    return lines.length < 2 ? [] : [{ ...group, lines }]
  }).sort((a, b) => Number(!!b.extra.length) - Number(!!a.extra.length))
  const { rewritten, fieldHistory } = useRewrites(value, editor.setLine)
  const clean = withoutRepeats(value.text, found, editor.line)
  const shortened = twice.length > SHOWN || twice.some(({ lines }) => lines.length > SHOWN)
  const some = (lines: readonly number[]) => ({ lines: lines.slice(0, SHOWN).map(formatCount).join(", "), more: lines.length > SHOWN ? formatCount(lines.length - SHOWN) : "none" })
  const names = [
    ...twice.slice(0, SHOWN).map(({ name, lines }) => t("repeat", { name, ...some(lines) })),
    ...(twice.length > SHOWN ? [t("moreRepeats", { count: formatCount(twice.length - SHOWN) })] : []),
  ]
  // The beds are unknown while a font loads. The line for them stays, so that the button does not move.
  const pending = each && !ready && !editor.fontFailed
  const beds = plan?.beds.length ?? 1
  // The file is of the settings at the click, which the count on screen can still be behind.
  const zipped = (text: string) => (filename: string) => (filename.endsWith(".zip") ? `${t("bedsOpen")} ${text}` : text)
  const batch: [FormatOption, ...FormatOption[]] = [
    { format: "3mf", label: pending ? t("exportList") : beds > 1 ? t("beds", { count: formatCount(beds) }) : common("export3mf"), menu: t("bedsMenu"), next: zipped(swap) },
    { format: "3mf-colors", label: t("bedsColors"), hint: t("bedsColorsHint"), next: zipped(t("bedsColorsOpen")) },
    { format: "3mf-each", label: t("each3mf"), next: swap },
    { format: "stl", label: t("eachStl"), next: swap },
  ]
  const [worst] = plan?.big ?? []
  const tooBig = each && plan && worst && { count: plan.big.length, name: worst.name, width: formatMmUp(worst.width), height: formatMmUp(worst.height) }
  const batchNotes = pending ? [t("planPending", { count: total(items(value)) })] : each && plan
    ? [
        t("plan", { count: plan.count, beds: plan.beds.length, split: splitOf(plan.beds) ?? "none", width: formatNumber(area.bedWidth), depth: formatNumber(area.bedDepth) }),
        ...(plan.tight.length ? [t("tight", { count: plan.tight.length, name: plan.tight[0] })] : []),
      ]
    : []
  return (
    <LetteringEditor
      editor={editor}
      notes={built ? [...(built.links > 0 ? [t("links", { count: built.links })] : []), swap, each ? t("listMulticolor") : shared("multicolor")] : []}
      bedNote={
        tooBig
          ? plan.max
            ? t("listOverflow", { ...tooBig, max: formatMm(plan.max) })
            : t("listSplit", tooBig)
          : overflow && (largest ? t("bedOverflow", { ...overflow, max: formatMm(largest) }) : t("bedSplit", overflow))
      }
      batchNotes={batchNotes}
      batchChoice={{
        text: names.length ? `${t("repeats")} ${names.join("; ")}` : undefined,
        action: names.length > 0 && (
          <div className="flex flex-col gap-1">
            {shortened && (
              <Dialog>
                <DialogTrigger asChild>
                  <Button size="sm" variant="outline">{t("showRepeats")}</Button>
                </DialogTrigger>
                <DialogContent aria-describedby={undefined}>
                  <DialogTitle>{t("repeatList")}</DialogTitle>
                  <ul className="max-h-[60dvh] space-y-1 overflow-auto wrap-anywhere" tabIndex={0}>
                    {found.map(({ key, name, lines }) => (
                      <li key={key}>{t("repeat", { name, lines: lines.map(formatCount).join(", "), more: "none" })}</li>
                    ))}
                  </ul>
                </DialogContent>
              </Dialog>
            )}
            {clean.text !== value.text && (
              <RewriteButton history={editor.history} text={clean.text} onDone={() => rewritten(editor.line, clean.line)}>
                {t("removeRepeats")}
              </RewriteButton>
            )}
          </div>
        ),
      }}
      onFix={() => {
        const wrong = editor.issues.text?.values?.line
        const field = document.activeElement
        if (typeof wrong !== "number" || !(field instanceof HTMLTextAreaElement)) return
        goToLine(field, wrong)
        editor.setLine(wrong)
      }}
      copy={{ exportHint: t(each ? "listExportHint" : "exportHint"), lastValid: t("lastValid") }}
      formats={each ? batch : single}
      fitKey="keychain"
    >
      <Controls history={editor.history} issues={editor.issues} warnings={warnings} shown={editor.index} line={editor.line} onLine={editor.setLine} onFieldHistory={fieldHistory} />
    </LetteringEditor>
  )
}
