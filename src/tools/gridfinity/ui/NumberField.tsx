import { MeasureField, type MeasureFieldProps } from "@/shared/ui/MeasureField"
import { FieldMessages } from "./Diagnostics"
import { useFieldAnchor } from "./diagnosticsContext"

export function NumberField({ field, value, ...props }: MeasureFieldProps & { field?: string }) {
  const anchor = useFieldAnchor(field)
  return (
    <MeasureField {...props} {...anchor} value={+value.toFixed(6)}>
      {field && <FieldMessages field={field} />}
    </MeasureField>
  )
}
