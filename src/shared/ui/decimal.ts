/** A decimal typed with a comma or a point. Null while the text is not a number, such as empty or a lone sign. */
export function parseDecimal(text: string): number | null {
  const t = text.trim().replace("−", "-").replace(",", ".")
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(t)) return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}

/** The next multiple of the step above or below the value, as the arrow keys of a number field give. */
export function nextStep(value: number, step: number, up: boolean): number {
  const places = String(step).split(".")[1]?.length ?? 0
  // Fields show values rounded to 6 decimals, so 7 thirds arrive as 2.333333.
  const near = Math.round(value / step)
  const at = Math.abs(value / step - near) < 1e-3 ? near : value / step
  return +((up ? Math.floor(at) + 1 : Math.ceil(at) - 1) * step).toFixed(places)
}
