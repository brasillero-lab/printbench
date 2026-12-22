import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowDown01Icon } from "@hugeicons/core-free-icons"
import { useTranslations } from "next-intl"
import { catalogText, pieces, pathOf, systems, type Piece } from "./library"

// An icon-sized native select beside the title: the h1 keeps the name, the OS picker lists the parts.
export function PiecePicker({
  piece,
  onSelect,
}: {
  piece: Piece
  onSelect: (piece: Piece) => void
}) {
  const t = useTranslations("app.editor")
  const { systemName, label } = catalogText(useTranslations("catalog"))
  return (
    <span
      title={t("switchPart")}
      className="relative inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground focus-within:ring-2 focus-within:ring-ring hover:bg-muted hover:text-primary"
    >
      <HugeiconsIcon icon={ArrowDown01Icon} className="size-4" />
      <select
        aria-label={t("switchPart")}
        value={pathOf(piece)}
        onChange={(e) =>
          onSelect(pieces.find((p) => pathOf(p) === e.target.value)!)
        }
        className="absolute inset-0 cursor-pointer appearance-none opacity-0"
      >
        {systems.map((tool) => (
          <optgroup key={tool} label={systemName(tool)}>
            {pieces
              .filter((p) => p.tool === tool)
              .map((p) => (
                <option key={p.id} value={pathOf(p)}>
                  {label(p)}
                </option>
              ))}
          </optgroup>
        ))}
      </select>
    </span>
  )
}
