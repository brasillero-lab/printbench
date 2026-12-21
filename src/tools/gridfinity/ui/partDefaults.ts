import { differs } from "@/shared/ui/FieldReset"

/** For a collapsed group's mark: one of its diagnostic fields ("bin.wallThickness") differs from its default. */
export function fieldsChanged<T extends object>(value: T, fallback: T, fields: readonly string[]): boolean {
  return fields.some((field) => {
    const key = field.slice(field.indexOf(".") + 1)
    return differs(Reflect.get(value, key), Reflect.get(fallback, key))
  })
}
