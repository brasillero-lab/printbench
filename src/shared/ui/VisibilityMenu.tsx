import { Layers01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Switch } from "@/components/ui/switch"
import { ActionTooltip } from "./Workbench"

interface Layer {
  label: string
  visible: boolean
  unavailable?: string
  onChange: (visible: boolean) => void
}

export function VisibilityMenu({
  layers,
  note,
}: {
  layers: Layer[]
  note: string
}) {
  const t = useTranslations("shared.visibility")
  return (
    <Popover>
      <ActionTooltip label={t("label")} description={t("description")}>
        <PopoverTrigger asChild>
          <Button
            size="sm"
            variant={
              layers.some((layer) => layer.visible) ? "default" : "ghost"
            }
            aria-label={t("label")}
            className="gap-1.5 px-2"
          >
            <HugeiconsIcon icon={Layers01Icon} className="size-4" />
            <span className="@max-[580px]/preview:sr-only">{t("label")}</span>
          </Button>
        </PopoverTrigger>
      </ActionTooltip>
      <PopoverContent
        align="start"
        side="bottom"
        collisionPadding={10}
        aria-label={t("label")}
        className="w-64 gap-1 p-3"
      >
        <h2 className="text-sm font-semibold">{t("title")}</h2>
        {layers.map(({ label, visible, unavailable, onChange }) => (
          <label
            key={label}
            className="flex min-h-9 cursor-pointer items-center justify-between gap-2 has-disabled:cursor-default has-disabled:text-muted-foreground"
          >
            <span className="text-control font-medium">
              {label}
              {unavailable && (
                <span className="block text-xs font-normal">{unavailable}</span>
              )}
            </span>
            <Switch
              aria-label={label}
              checked={visible}
              onCheckedChange={onChange}
              disabled={!!unavailable}
            />
          </label>
        ))}
        <p className="mt-1 border-t pt-2 text-xs text-muted-foreground">
          {note}
        </p>
      </PopoverContent>
    </Popover>
  )
}
