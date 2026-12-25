import { useMemo, useState } from "react"
import { useTranslations } from "next-intl"

import { formatMm, formatMmUp, formatNumber } from "@/shared/format"
import { LetteringEditor, useBodyFormats } from "@/shared/lettering/LetteringEditor"
import { useLetteringEditor, useOnRelease } from "@/shared/lettering/useLetteringEditor"
import { SCRIPT_FONTS, withFonts } from "@/shared/text/fonts"
import { defaults, dimensions, hasTails, largestSize, layout, validate, type Sign } from "../core/params"
import { createSignClient } from "../worker/client"
import { Controls } from "./Controls"
import { isDefault, session } from "./storage"

const isLoose = (p: Sign) => p.shape === "letters" && p.join === "loose"
// The advice on loose letters depends on the bed.
const tool = { defaults, session, isDefault, createClient: createSignClient, validate, dimensions, layout, previewReadsBed: isLoose }

export function App() {
  const t = useTranslations("sign.editor")
  const shared = useTranslations("lettering.editor")
  const common = useTranslations("shared.editor")
  const editor = useLetteringEditor(tool)
  const { p, fonts, valid, invalid, dragging, displayed, shown, overflow, bed } = editor
  const measured = useMemo(() => (valid ? withFonts(fonts, () => hasTails(p)) : null), [fonts, valid, p])
  // The last answer stays while a font loads or a value is wrong, so the form does not jump.
  const [tailed, setTailed] = useState(false)
  if (measured !== null && measured !== tailed) setTailed(measured)

  // Notes describe the sign on screen until the next one replaces it, so they don't blink during an edit.
  const built = displayed?.shape === p.shape && !invalid ? shown?.preview : undefined
  const thin = useOnRelease(!!built?.thin, dragging)
  const advice = built?.advice
  const fusedNote = SCRIPT_FONTS.includes(displayed?.font ?? p.font)
    ? t("fusedScript")
    : advice?.touching
      ? t("fusedPairs", { ...advice.touching, spacing: formatNumber(advice.touching.spacing) })
      : advice?.leading
        ? t("fusedLines", { leading: formatNumber(advice.leading) })
        : t("fused")
  const warnings = {
    fused: built?.fused ? fusedNote : undefined,
    chamfer: built?.chamfer !== undefined && p.edge === "chamfer" ? shared("chamferUsed", { used: formatMm(built.chamfer) }) : undefined,
    thin: thin ? t("thin") : undefined,
  }
  const swap = p.shape === "plate" ? shared("swap", { height: formatMm(p.plateDepth) }) : undefined
  const bodyFormats = useBodyFormats(p.shape === "plate" ? "placa" : "base", swap)
  const notes = built ? [built.links > 0 && t("links", { count: built.links }), swap, p.shape !== "letters" && shared("multicolor"), p.shape === "stand" && t("standHint")].filter((n) => typeof n === "string") : []

  function overflowNote(taken: { width: string; height: string }) {
    if (isLoose(p) && advice) {
      const { tooBig } = advice
      if (!tooBig) return t("bedSpread", taken)
      const piece = { width: formatMmUp(tooBig.width), height: formatMmUp(tooBig.height) }
      return tooBig.max ? t("bedPiece", { ...piece, max: formatMm(tooBig.max) }) : t("bedPieceNone", piece)
    }
    const max = withFonts(fonts, () => largestSize(p, bed.area))
    return max ? t("bedOverflow", { ...taken, max: formatMm(max) }) : t("bedSplit", taken)
  }

  return (
    <LetteringEditor
      editor={editor}
      notes={notes}
      bedNote={overflow && overflowNote(overflow)}
      details={shown ? [t("pieces", { count: shown.preview.pieces })] : undefined}
      copy={{ exportHint: t("exportHint"), lastValid: t("lastValid") }}
      formats={
        p.shape === "letters"
          ? [
              { format: "3mf", label: common("export3mf") },
              { format: "stl", label: shared("stl") },
            ]
          : bodyFormats
      }
      fitKey={displayed?.shape}
    >
      <Controls history={editor.history} issues={editor.issues} tailed={tailed} warnings={warnings} />
    </LetteringEditor>
  )
}
