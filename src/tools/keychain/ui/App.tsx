import { useMemo } from "react"
import { useTranslations } from "next-intl"

import { formatMm } from "@/shared/format"
import { LetteringEditor } from "@/shared/lettering/LetteringEditor"
import { useLetteringEditor, useOnRelease } from "@/shared/lettering/useLetteringEditor"
import { withFonts } from "@/shared/text/fonts"
import { defaults, dimensions, frame, largestSize, layout, validate } from "../core/params"
import { createKeychainClient } from "../worker/client"
import { Controls } from "./Controls"
import { isDefault, session } from "./storage"

const tool = { defaults, session, isDefault, createClient: createKeychainClient, validate, dimensions, layout }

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
  const area = bed.area
  const largest = useMemo(() => overflow && withFonts(fonts, () => largestSize(p, area)), [overflow, fonts, p, area])
  return (
    <LetteringEditor
      editor={editor}
      notes={built ? [...(built.links > 0 ? [t("links", { count: built.links })] : []), swap] : []}
      bedNote={overflow && (largest ? t("bedOverflow", { ...overflow, max: formatMm(largest) }) : t("bedSplit", overflow))}
      copy={{ exportHint: t("exportHint"), chooseFormat: t("chooseFormat"), lastValid: t("lastValid") }}
      formats={[
        { format: "3mf", label: common("export3mf"), next: swap },
        { format: "stl", label: t("stl"), next: swap },
        { format: "colors", label: t("colors"), hint: t("colorsHint"), next: t("colorsOpen") },
      ]}
      fitKey="keychain"
    >
      <Controls history={editor.history} issues={editor.issues} warnings={warnings} />
    </LetteringEditor>
  )
}
