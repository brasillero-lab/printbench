/** A decimal typed with a comma or a point. Null while the text is not a number, such as empty or a lone sign. */
export function parseDecimal(text: string): number | null {
  const t = text.trim().replace("−", "-").replace(",", ".")
  return /^-?(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : null
}

/** The next multiple of the step above or below the value, as the arrow keys of a number field give. */
export function nextStep(value: number, step: number, up: boolean): number {
  const places = String(step).split(".")[1]?.length ?? 0
  const at = +(value / step).toFixed(6)
  return +((up ? Math.floor(at) + 1 : Math.ceil(at) - 1) * step).toFixed(places)
}
