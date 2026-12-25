const cache = new Map<string, Intl.NumberFormat>()

function formatter(min: number, max: number, grouping: boolean): Intl.NumberFormat {
  const key = `${min}|${max}|${grouping}`
  let f = cache.get(key)
  if (!f) {
    f = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: min, maximumFractionDigits: max, useGrouping: grouping })
    cache.set(key, f)
  }
  return f
}

/** Exactly `min` decimals at least. */
export function formatNumber(v: number, max = 2, min = 0): string {
  return formatter(min, max, false).format(v)
}

export function formatMm(v: number, max = 2): string {
  return `${formatNumber(v, max)} mm`
}

/** Rounded up to a tenth, for a size that must not look smaller than it is. */
export const formatMmUp = (v: number): string => formatMm(Math.ceil(10 * v - 1e-6) / 10, 1)

export function formatCount(v: number): string {
  return formatter(0, 0, true).format(v)
}
