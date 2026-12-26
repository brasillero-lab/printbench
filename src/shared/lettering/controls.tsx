import { Fragment, type ReactNode } from "react"
import { useTranslations } from "next-intl"

import { formatMm } from "@/shared/format"
import type { Message } from "@/shared/message"
import { TEXT_ALIGNS } from "@/shared/text/layout"
import { ChoiceField } from "@/shared/ui/ChoiceField"
import { MeasureField } from "@/shared/ui/MeasureField"
import { ParameterGroup } from "@/shared/ui/ParameterGroup"
import type { History } from "@/shared/ui/useHistory"
import { useMessage } from "@/shared/ui/useMessage"
import { FontField } from "./FontField"
import { LINE_KEYS, textLines } from "./layout"
import { edges, type LetteringSettings } from "./params"
import { TextLinesField } from "./TextLinesField"

type Measures<M extends string> = Record<M, number>
/** Measures that every part made of text has. */
type Common = "size" | "spacing" | "leading" | "chamfer" | "thicken" | "line1" | "line2" | "line3"
export type Field<M extends string> = (key: M, label: string, hint?: string, unit?: string, note?: string | null) => ReactNode

/** The settings of a part, a way to change some of them, and a number field for each measure. */
export function useSettings<M extends string, P extends LetteringSettings & Measures<M>>(
  history: History<P>,
  issues: Partial<Record<M | "text", Message>>,
  tool: { defaults: P; ranges: Readonly<Record<M, readonly [number, number, number]>> }
) {
  const msg = useMessage()
  const { value: p, set } = history
  const patch = (next: Partial<P>) => set((prev) => ({ ...prev, ...next }))
  const field: Field<M> = (key, label, hint, unit = "mm", note) => {
    const [min, max, step] = tool.ranges[key]
    const error = issues[key]
    return (
      <MeasureField
        id={key}
        label={label}
        value={p[key]}
        min={min}
        max={max}
        step={step}
        unit={unit}
        hint={hint}
        note={note}
        defaultValue={tool.defaults[key]}
        error={error && msg(error)}
        onChange={(value) => set((prev) => ({ ...prev, [key]: value }), key)}
      />
    )
  }
  return { p, patch, field }
}

/** Enough of a line to know it by. */
const short = (row: string) => {
  const chars = [...row]
  return chars.length > 20 ? `${chars.slice(0, 18).join("")}…` : row
}

/** The text, its font and its size. `children` go between the text and the font. */
export function TextGroup<P extends LetteringSettings>({
  label,
  history,
  issue,
  font,
  align,
  field,
  spaced = true,
  thin,
  hint,
  notice,
  rows = textLines(history.value.text),
  line,
  shownLine,
  onLine,
  onFieldHistory,
  before,
  children,
}: {
  label: string
  history: History<P>
  issue?: Message
  /** Defaults, for the ↺ of each choice. */
  font: P["font"]
  align: P["align"]
  field: Field<Common>
  /** The letters keep the spacing that the person asks for. */
  spaced?: boolean
  thin?: string
  /** For a list: how to write it, the lines that a part can have, without their text, and the lines of the caret and of the part on screen. */
  hint?: string
  notice?: ReactNode
  rows?: readonly string[]
  line?: number
  shownLine?: number
  onLine?: (line: number) => void
  onFieldHistory?: (text: string, undo: boolean) => void
  /** What changes the meaning of the text. */
  before?: ReactNode
  children?: ReactNode
}) {
  const t = useTranslations("lettering.controls")
  const msg = useMessage()
  const { value: p, set } = history
  return (
    <ParameterGroup title={t("text")} icon="text">
      {before}
      <TextLinesField
        id="text"
        label={label}
        hint={hint ?? t("textHint")}
        notice={notice}
        line={line}
        shownLine={shownLine}
        onFieldHistory={onFieldHistory}
        onLine={onLine}
        value={p.text}
        error={issue && msg(issue)}
        onChange={(text) => set((prev) => ({ ...prev, text }), "text")}
      />
      {children}
      <FontField label={t("font")} value={p.font} defaultValue={font} onChange={(font) => set((prev) => ({ ...prev, font }))} />
      {field("size", t("size"), t("sizeHint"), "mm", thin)}
      {rows.length > 1 &&
        rows.map((row, i) => {
          const key = LINE_KEYS[i]
          const height = (p.size * (p[key] ?? 100)) / 100
          // A tool with fewer lines refuses the text before it gets here.
          return key && key in p && <Fragment key={key}>{field(key as Common, row ? t("line", { n: String(i + 1), text: short(row) }) : t("lineOfEach", { n: String(i + 1) }), Number.isFinite(height) ? t("lineHint", { height: formatMm(height) }) : undefined, "%")}</Fragment>
        })}
      {spaced && field("spacing", t("spacing"), undefined, "%")}
      {rows.length > 1 && (
        <>
          {field("leading", t("leading"), undefined, "%")}
          <ChoiceField
            label={t("align")}
            value={p.align}
            options={TEXT_ALIGNS.map((value) => ({ value, label: t(value) }))}
            defaultValue={align}
            onChange={(align) => set((prev) => ({ ...prev, align }))}
          />
        </>
      )}
    </ParameterGroup>
  )
}

/** The finish and the stroke of the letters, under the tool's own field for how far they stand out. */
export function LettersGroup<P extends LetteringSettings>({
  history,
  edge,
  field,
  chamfer,
  children,
}: {
  history: History<P>
  edge: P["edge"]
  field: Field<Common>
  /** The chamfer that the strokes allowed. */
  chamfer?: string
  children: ReactNode
}) {
  const t = useTranslations("lettering.controls")
  const { value: p, set } = history
  return (
    <ParameterGroup title={t("letters")} icon="layers">
      {children}
      <ChoiceField
        label={t("edge")}
        value={p.edge}
        options={edges.map((value) => ({ value, label: t(value) }))}
        defaultValue={edge}
        hint={p.edge === "balloon" ? t("balloonHint") : undefined}
        onChange={(edge) => set((prev) => ({ ...prev, edge }))}
      />
      {p.edge === "chamfer" && field("chamfer", t("chamferWidth"), undefined, "mm", chamfer ?? null)}
      {field("thicken", t("thicken"), t("thickenHint"))}
    </ParameterGroup>
  )
}
