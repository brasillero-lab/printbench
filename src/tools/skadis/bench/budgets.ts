/** ms on Intel i5-14500T, Node 24: `max(1.2 * median, median + 15)` rounded up to 10 ms, scaled elsewhere by the speed probe. Cold and warm are the makespan of the preview jobs on parallel workers. */
export const METRICS = ["cold", "warm", "export"] as const
export type Metric = (typeof METRICS)[number]

/** ms on the reference host, the same probe as the other tools. */
export const HOST_PROBE_MS = 118

export const BUDGETS: Record<string, Record<Metric, number>> = {
  "skadis-hook": { cold: 20, warm: 20, export: 20 },
  "skadis-cup-max": { cold: 20, warm: 20, export: 30 },
  "skadis-shelf-200": { cold: 20, warm: 20, export: 20 },
  // Four engraved labels, the text boolean most of each; the preview builds the pieces in parallel, the export in turn.
  "skadis-test-set": { cold: 30, warm: 30, export: 150 },
}
