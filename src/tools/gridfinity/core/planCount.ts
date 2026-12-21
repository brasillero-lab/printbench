/** Incremented only when a heavy plan actually computes (a memo hit does not count). */
const counts: Record<string, number> = {}

export function countPlan(name: string): void {
  counts[name] = (counts[name] ?? 0) + 1
}

export function planCounts(): Record<string, number> {
  return { ...counts }
}

export function resetPlanCounts(): void {
  for (const k of Object.keys(counts)) delete counts[k]
}
