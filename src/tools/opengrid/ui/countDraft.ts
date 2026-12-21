/** The number a count field's text stands for, or null while it is not one yet ("", "-", "1e"); decimals pass so validation refuses them. */
export function parseCount(text: string): number | null {
  const t = text.trim().replace(",", ".")
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : null
}
