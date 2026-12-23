import { useId, type ReactNode } from "react"
import { cn } from "cn"

import { FieldSet } from "@/components/ui/field"

import { StudioIcon, type SectionIcon } from "./studio/StudioIcon"

export function ParameterGroup({
  id,
  title,
  icon,
  sectionName = title,
  badge,
  className,
  children,
}: {
  id?: string
  title?: string
  icon?: SectionIcon
  sectionName?: string
  badge?: ReactNode
  className?: string
  children: ReactNode
}) {
  const titleId = useId()
  return (
    <FieldSet
      data-parameter-group={sectionName}
      id={id}
      aria-labelledby={title ? titleId : undefined}
      className={cn(
        "min-w-0 scroll-mt-3 gap-3 border-t pt-4 first:border-t-0 first:pt-0",
        className
      )}
    >
      {title && (
        <div
          data-slot="section-header"
          className="flex items-center justify-between gap-2"
        >
          <h2
            id={titleId}
            tabIndex={-1}
            data-section-heading=""
            className="text-sm font-semibold tracking-tight"
          >
            <StudioIcon icon={icon} />
            {title}
          </h2>
          {badge}
        </div>
      )}
      {children}
    </FieldSet>
  )
}
