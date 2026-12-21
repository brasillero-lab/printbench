/** ms on Intel i5-14500T, Node 24: `max(1.2 · median, median + 15)` rounded up to 10 ms, scaled elsewhere by the speed probe. Preview and edit are the makespan of the region jobs on 4 workers. */
export const METRICS = ["preview", "edit", "export"] as const
export type Metric = (typeof METRICS)[number]

/** The speed probe's median on the reference host, ms; shared with the other tools' benches. */
export const HOST_PROBE_MS = 118

export const BUDGETS: Record<string, Record<Metric, number>> = {
  "opengrid-full-9x9": { preview: 30, edit: 40, export: 160 },
  "opengrid-full-9x9-cutout": { preview: 40, edit: 40, export: 160 },
  "opengrid-full-20x20": { preview: 60, edit: 60, export: 670 },
  "opengrid-split-20x20": { preview: 60, edit: 60, export: 710 },
  "opengrid-lite-4x4": { preview: 30, edit: 30, export: 50 },
  "opengrid-snap-full": { preview: 20, edit: 20, export: 30 },
  "opengrid-kit-full": { preview: 20, edit: 20, export: 110 },
}
