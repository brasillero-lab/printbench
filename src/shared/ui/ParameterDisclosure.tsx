import type { ReactElement, ReactNode } from "react"
import { ArrowDown01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { cn } from "cn"
import { useTranslations } from "next-intl"

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { ModifiedMark } from "./FieldReset"
import { StudioIcon, type SectionIcon } from "./studio/StudioIcon"

interface Props {
  title: string
  children: ReactNode
  open: boolean
  onOpenChange: (open: boolean) => void
  section?: boolean
  modified?: boolean
  flagged?: boolean
  fields?: readonly string[]
  searchTerms?: string
  icon?: SectionIcon | ReactElement
  summary?: ReactNode
  triggerSlot?: string
  contentClassName?: string
}

export function ParameterDisclosure({
  title, children, open, onOpenChange, section, modified, flagged,
  fields, searchTerms, icon, summary, triggerSlot, contentClassName,
}: Props) {
  const t = useTranslations("shared.field")
  const marked = modified && !open && !flagged
  return (
    <Collapsible
      open={open}
      onOpenChange={onOpenChange}
      data-parameter-subgroup={section ? undefined : ""}
      data-search-terms={searchTerms}
    >
      <CollapsibleTrigger asChild>
        <button
          type="button"
          data-slot={triggerSlot ?? "collapsible-trigger"}
          data-section-heading={section ? "" : undefined}
          aria-invalid={flagged || undefined}
          data-fields={fields?.join(" ")}
          aria-label={flagged ? t("flagged", { title }) : marked ? t("modifiedTitle", { title }) : summary ? undefined : title}
          className="group flex min-h-9 w-full items-center gap-2 rounded-lg px-3 py-1.5 text-left text-control font-medium hover:text-primary focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        >
          <span aria-hidden className="shrink-0 text-muted-foreground group-data-[state=open]:text-primary">
            {typeof icon === "object" ? icon : <StudioIcon icon={icon} />}
          </span>
          <span className="min-w-0 flex-1">{title}</span>
          {summary}
          {flagged && <span aria-hidden className="size-2 rounded-full bg-destructive" />}
          {marked && <ModifiedMark />}
          <HugeiconsIcon aria-hidden icon={ArrowDown01Icon} className="size-3.5 shrink-0 text-muted-foreground motion-safe:transition-transform group-data-[state=open]:rotate-180" />
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent className={cn("flex min-w-0 flex-col gap-3", section ? "pt-3" : "px-3 pt-1 pb-3", contentClassName)}>
        {children}
      </CollapsibleContent>
    </Collapsible>
  )
}
