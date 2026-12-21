/** ms on Intel i5-14500T, Node 24: `max(1.2 * median, median + 15)` rounded up to 10 ms, scaled elsewhere by the speed probe. */
export const METRICS = ["cold", "warm", "export"] as const
export type Metric = (typeof METRICS)[number]

/** ms on the reference host. */
export const HOST_PROBE_MS = 118

export const BUDGETS: Record<string, Record<Metric, number>> = {
  // Warm re-places cached pieces for length and count edits (0–1 ms), cuts new ones for bend and bar width.
  "sofa-tray-2cup": { cold: 30, warm: 20, export: 40 },
  "sofa-tray-4cup": { cold: 30, warm: 20, export: 60 },
  // Cold runs every pieces job in one thread here; the editor runs them in parallel workers.
  "sofa-chain-3": { cold: 50, warm: 20, export: 120 },
  "sofa-chain-12": { cold: 50, warm: 20, export: 290 },
  "sofa-chain-side": { cold: 50, warm: 50, export: 860 },
  "sofa-chain-side-original": { cold: 40, warm: 40, export: 270 },
  "sofa-chain-max": { cold: 50, warm: 50, export: 3720 },
}
