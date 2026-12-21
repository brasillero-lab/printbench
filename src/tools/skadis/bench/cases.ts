import { DEFAULT_FIT, DEFAULT_HOOK, type Accessory } from "../core/params"
import type { ExportTarget, PreviewTarget } from "../worker/protocol"

export interface SkadisBenchCase {
  id: string
  label: string
  part: PreviewTarget
  edited: PreviewTarget
  export: ExportTarget
}

const BED: [number, number] = [260, 260]

const part = (acc: Accessory): PreviewTarget => ({ kind: "part", acc, board: true })

const CUP_MAX: Accessory = { kind: "cup", fit: DEFAULT_FIT, cup: { width: 130, depth: 90, height: 110, wall: 3.2, floor: 4, cornerRadius: 8 } }
const SHELF_WIDE: Accessory = { kind: "shelf", fit: DEFAULT_FIT, shelf: { width: 200, depth: 100, floor: 6, lipHeight: 20, spacing: 160 } }
const HOOK: Accessory = { kind: "hook", fit: DEFAULT_FIT, hook: DEFAULT_HOOK }

// Previews include the board patch behind the part, as the editor shows them by default.
export const SKADIS_BENCH_CASES: readonly SkadisBenchCase[] = [
  {
    id: "skadis-hook",
    label: "Gancho padrão (alcance 35)",
    part: part(HOOK),
    edited: part({ ...HOOK, hook: { ...DEFAULT_HOOK, reach: 40 } }),
    export: { kind: "part", acc: HOOK, format: "3mf", bed: BED },
  },
  {
    id: "skadis-cup-max",
    label: "Pote 130 × 90 × 110, parede 3,2, cantos R8",
    part: part(CUP_MAX),
    edited: part({ ...CUP_MAX, cup: { ...CUP_MAX.cup, height: 105 } }),
    export: { kind: "part", acc: CUP_MAX, format: "3mf", bed: BED },
  },
  {
    id: "skadis-shelf-200",
    label: "Prateleira 200 × 100, borda 20, encaixes a 160",
    part: part(SHELF_WIDE),
    edited: part({ ...SHELF_WIDE, shelf: { ...SHELF_WIDE.shelf, depth: 95 } }),
    export: { kind: "part", acc: SHELF_WIDE, format: "3mf", bed: BED },
  },
  {
    id: "skadis-test-set",
    label: "Série de larguras do corpo de prova (4 peças gravadas)",
    part: { kind: "testSet", fit: DEFAULT_FIT, series: "width", bed: BED },
    edited: { kind: "testSet", fit: { ...DEFAULT_FIT, clearance: 0.35 }, series: "width", bed: BED },
    export: { kind: "testSet", fit: DEFAULT_FIT, series: "width", bed: BED },
  },
]
