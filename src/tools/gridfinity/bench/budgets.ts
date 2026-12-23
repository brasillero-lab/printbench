// ms, Node, reference host i5-14500T / Node 24: 1.2 × host median (at least +15 ms), rounded up to 10 ms.
export const METRICS = ["cold", "warm", "export"] as const
export type Metric = (typeof METRICS)[number]

// speedProbe() on the reference host (ms); other machines scale budgets by their probe / this.
export const HOST_PROBE_MS = 118

export const BUDGETS: Record<string, Record<Metric, number>> = {
  "bin-heavy": { cold: 160, warm: 160, export: 630 },
  "bin-heavy-text": { cold: 190, warm: 190, export: 750 },
  "bin-heavy-tab-text": { cold: 430, warm: 430, export: 1880 },
  "bin-heavy-tab-text-raised": { cold: 430, warm: 430, export: 1750 },
  "bin-heavy-patterns": { cold: 270, warm: 270, export: 780 },
  "bin-heavy-patterns-dense": { cold: 590, warm: 570, export: 1190 },
  "bin-heavy-lip": { cold: 180, warm: 180, export: 740 },
  "bin-thumbscrew": { cold: 370, warm: 380, export: 2490 },
  "bin-heavy-lite": { cold: 410, warm: 400, export: 1650 },
  "bin-tray-scoops": { cold: 250, warm: 260, export: 1350 },
  "bin-tray-scoops-near": { cold: 320, warm: 350, export: 1650 },
  "bin-tray-removable": { cold: 270, warm: 290, export: 940 },
  "bin-tray-removable-scoops": { cold: 400, warm: 430, export: 1800 },
  "bin-lite-scoops": { cold: 410, warm: 410, export: 1570 },
  "bin-removable": { cold: 60, warm: 60, export: 180 },
  "bin-lite-removable": { cold: 120, warm: 120, export: 440 },
  "bin-removable-extras": { cold: 80, warm: 80, export: 230 },
  "bin-quarter": { cold: 260, warm: 260, export: 1090 },
  "bin-vase": { cold: 100, warm: 110, export: 230 },
  "bin-vase-grid": { cold: 420, warm: 510, export: 590 },
  "bin-vase-limit": { cold: 510, warm: 450, export: 650 },
  "bin-vase-quarter": { cold: 120, warm: 130, export: 590 },
  "bin-sliding-lid": { cold: 220, warm: 220, export: 810 },
  "bin-tall-sorter": { cold: 110, warm: 110, export: 420 },
  "bin-pockets": { cold: 150, warm: 150, export: 600 },
  "bin-recessed": { cold: 160, warm: 160, export: 630 },
  "lid-receiver": { cold: 80, warm: 80, export: 300 },
  "lid-recessed": { cold: 80, warm: 80, export: 300 },
  "drawers-heavy": { cold: 80, warm: 40, export: 340 },
  "plate-weighted-split": { cold: 160, warm: 180, export: 900 },
  "plate-frame-clips": { cold: 100, warm: 110, export: 400 },
  "plate-light-irregular": { cold: 190, warm: 230, export: 1210 },
  "plate-unsplit": { cold: 160, warm: 150, export: 2210 },
}

export const SET_BUDGETS: Record<string, number> = {
  "set-drawer": 1430,
}
