import { useId } from "react"

import { Field, FieldTitle } from "@/components/ui/field"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { FONT_LABELS, LETTER_FONTS, type LetterFont } from "@/shared/text/fonts"
import { FieldReset } from "@/shared/ui/FieldReset"
import samples from "./fontSamples.json"

/** Every option shows the font's name in its own letters, without downloading the font. */
export function FontField({
  label,
  value,
  defaultValue,
  onChange,
}: {
  label: string
  value: LetterFont
  defaultValue: LetterFont
  onChange: (font: LetterFont) => void
}) {
  const id = useId()
  return (
    <Field className="gap-1.5">
      <div className="flex items-center justify-between gap-1">
        <FieldTitle className="min-w-0 flex-1 text-(length:--text-control)/4.5">{label}</FieldTitle>
        <FieldReset
          label={label}
          to={`“${FONT_LABELS[defaultValue]}”`}
          modified={value !== defaultValue}
          focusId={`${id}-${defaultValue}`}
          onReset={() => onChange(defaultValue)}
        />
      </div>
      <ToggleGroup
        type="single"
        size="sm"
        spacing={1}
        aria-label={label}
        className="isolate grid w-full grid-cols-3 gap-0.5 rounded-md bg-muted p-0.5"
        value={value}
        onValueChange={(next) => {
          const font = LETTER_FONTS.find((f) => f === next)
          if (font) onChange(font)
        }}
      >
        {LETTER_FONTS.map((font) => {
          const { x, width, d } = samples[font]
          return (
            <ToggleGroupItem
              key={font}
              id={`${id}-${font}`}
              value={font}
              aria-label={FONT_LABELS[font]}
              title={FONT_LABELS[font]}
              className="h-9 min-w-0 shrink rounded-sm px-1.5 text-foreground/80 hover:bg-card/60 hover:text-foreground data-[state=on]:bg-card data-[state=on]:text-primary data-[state=on]:shadow-xs data-[state=on]:ring-2 data-[state=on]:ring-primary data-[state=on]:ring-inset"
            >
              <svg
                aria-hidden="true"
                viewBox={`${x} -125 ${width} 175`}
                className="h-5! w-full! max-w-20"
                fill="currentColor"
              >
                <path d={d} />
              </svg>
            </ToggleGroupItem>
          )
        })}
      </ToggleGroup>
    </Field>
  )
}
