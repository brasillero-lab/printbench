// Changing a case changes what its numbers mean: its budget and baseline must be re-measured.
import { DEFAULT_BASEPLATE, withBedArea, type BaseplateParams } from "@/tools/gridfinity/core/baseplate"
import { DEFAULT_LID, type LidParams } from "@/tools/gridfinity/core/lid"
import { DEFAULT_DRAWERS, withDrawersBedArea, type DrawersParams } from "@/tools/gridfinity/core/drawers"
import { DEFAULT_BIN, cavityContext, setWallMode, withDividerCutout, withWallMode, type BinParams } from "@/tools/gridfinity/core/bin"
import { DEFAULT_TALL } from "@/tools/gridfinity/core/tall"
import { DEFAULT_WALL_CUTOUT } from "@/tools/gridfinity/core/cutouts"
import { DEFAULT_FLOOR_PATTERN, DEFAULT_WALL_PATTERN } from "@/tools/gridfinity/core/patterns"
import { catalogItem, pocketFromCatalog } from "@/tools/gridfinity/core/pocketCatalog"
import { DEFAULT_POCKET_FILL } from "@/tools/gridfinity/core/pockets"
import { LEAF, compartments, moveWall, splitEqual, walls, withIds, type Layout } from "@/tools/gridfinity/core/layout"
import { addEntry, emptySet, type PartSet } from "@/tools/gridfinity/core/project/set"
import { snapshotPart } from "@/tools/gridfinity/core/project/snapshot"
import type { PartSpec } from "@/tools/gridfinity/worker/protocol"

export interface BenchCase {
  id: string
  label: string
  part: PartSpec
  edited: PartSpec
  edit: string
}

function grid12(p: BinParams): Layout {
  const ctx = cavityContext(p)
  let l = splitEqual(withIds(LEAF), [], "x", 4, ctx)
  for (let i = 0; i < 4; i++) l = splitEqual(l, [i], "y", 3, ctx)
  return l
}

function dragDivider(p: BinParams): BinParams {
  return { ...p, layout: moveWall(p.layout, [], 0, 3, cavityContext(p)) }
}

const HEAVY_BIN: BinParams = (() => {
  const p: BinParams = {
    ...DEFAULT_BIN,
    cellsX: 4,
    cellsY: 3,
    heightUnits: 6,
    holes: "magnet+screw",
    magnetRelease: "inner",
    supportlessHoles: true,
    tabStyle: "full",
    scoopStyle: "rounded",
  }
  return { ...p, layout: grid12(p) }
})()

const LITE_BIN: BinParams = { ...HEAVY_BIN, floorStyle: "lite", scoopStyle: "none" }

const TEXT_BIN: BinParams = { ...HEAVY_BIN, textSizeLine: true, textFree: "Parafusos M" }

const TAB_LABELS = ["Parafusos M3", "Porcas M4", "Arruelas", "Brocas 3 mm", "Ímãs 6×2", "Molas", "Rebites", "Buchas", "Cabos", "Fusíveis", "Terminais", "Conectores"]

const TAB_TEXT_BIN: BinParams = (() => {
  const ids = compartments(HEAVY_BIN.layout, cavityContext(HEAVY_BIN)).map((c) => c.id)
  return { ...HEAVY_BIN, tabTextOverrides: Object.fromEntries(ids.map((id, i) => [id, TAB_LABELS[i]])) }
})()

function typeInFirstLabel(p: BinParams): BinParams {
  const [id] = Object.keys(p.tabTextOverrides)
  return { ...p, tabTextOverrides: { ...p.tabTextOverrides, [id]: `${p.tabTextOverrides[id]}x` } }
}

const LIP_BIN: BinParams = { ...HEAVY_BIN, lipTop: "rounded", lipNotches: true }

const PATTERN_BIN: BinParams = {
  ...HEAVY_BIN,
  wallPattern: { ...DEFAULT_WALL_PATTERN, enabled: true, dividers: true },
  floorPattern: { ...DEFAULT_FLOOR_PATTERN, enabled: true },
}

// Just under MAX_PATTERN_HOLES (1 495 holes): the densest pattern the validation accepts on this bin.
const DENSE = { size: 2.8, strength: 1.2, border: 0.9 }
const DENSE_PATTERN_BIN: BinParams = {
  ...HEAVY_BIN,
  wallPattern: { ...DEFAULT_WALL_PATTERN, enabled: true, dividers: true, ...DENSE },
  floorPattern: { ...DEFAULT_FLOOR_PATTERN, enabled: true, ...DENSE },
}

const THUMBSCREW_BIN: BinParams = { ...HEAVY_BIN, thumbscrew: true }

const TRAY_SCOOP_BIN: BinParams = { ...HEAVY_BIN, floorFillet: 2, scoopRadius: 5 }

const TRAY_SCOOP_NEAR_BIN: BinParams = { ...HEAVY_BIN, floorFillet: 5, scoopRadius: 5 }

function withRemovableColumn(p: BinParams): BinParams {
  return withWallMode(p, walls(p.layout, cavityContext(p))[0].id, true)
}

const REMOVABLE_TRAY_BIN = withRemovableColumn({ ...HEAVY_BIN, floorFillet: 2, scoopStyle: "none" })
const REMOVABLE_TRAY_SCOOP_BIN = withRemovableColumn(TRAY_SCOOP_NEAR_BIN)

const LITE_SCOOP_BIN: BinParams = { ...HEAVY_BIN, floorStyle: "lite" }

const REMOVABLE_BIN: BinParams = (() => {
  let p: BinParams = { ...DEFAULT_BIN, cellsX: 4, cellsY: 3, heightUnits: 6 }
  p = { ...p, layout: grid12(p) }
  for (const w of walls(p.layout, cavityContext(p))) p = withWallMode(p, w.id, true)
  // Offsets clear of the plate rails: validation refuses a notch through a rail.
  const notch = (offset: number) => ({ ...DEFAULT_WALL_CUTOUT, enabled: true, width: 12, widthUnit: "mm" as const, depth: 15, depthUnit: "mm" as const, offset })
  return { ...p, wallCutouts: { ...p.wallCutouts, front: notch(-62.4), back: notch(62.4), left: notch(0), right: notch(0) } }
})()

const EXTRAS_BIN: BinParams = (() => {
  let p: BinParams = { ...DEFAULT_BIN, cellsX: 4, cellsY: 3, heightUnits: 6, plateNubs: true }
  const ctx = cavityContext(p)
  let l = splitEqual(withIds(LEAF), [], "x", 4, ctx)
  for (const i of [0, 2]) l = splitEqual(l, [i], "y", 3, ctx)
  p = { ...p, layout: l }
  const ws = walls(p.layout, cavityContext(p))
  for (const w of ws) p = withWallMode(p, w.id, true)
  for (const w of ws.filter((x) => x.path.length === 0)) {
    p = withDividerCutout(p, w.id, { ...DEFAULT_WALL_CUTOUT, enabled: true, width: 12, widthUnit: "mm", depth: 15, depthUnit: "mm" })
  }
  return p
})()

const LITE_REMOVABLE_BIN: BinParams = { ...REMOVABLE_BIN, floorStyle: "lite" }

const QUARTER_BIN: BinParams = { ...DEFAULT_BIN, cellsX: 4, cellsY: 3, heightUnits: 6, footDivision: 4 }

const VASE_BIN: BinParams = (() => {
  const p: BinParams = { ...DEFAULT_BIN, cellsX: 4, cellsY: 3, heightUnits: 6, vaseMode: true }
  return { ...p, layout: splitEqual(withIds(LEAF), [], "x", 3, cavityContext(p)) }
})()

const VASE_QUARTER_BIN: BinParams = { ...VASE_BIN, footDivision: 4 }

const VASE_LIMIT_BIN: BinParams = (() => {
  const p: BinParams = { ...DEFAULT_BIN, cellsX: 4, cellsY: 3, heightUnits: 12, vaseMode: true, vaseLayerHeight: 0.132, vaseInserts: "auto" }
  return { ...p, layout: splitEqual(withIds(LEAF), [], "x", 3, cavityContext(p)) }
})()

const VASE_GRID_BIN: BinParams = (() => {
  const p: BinParams = { ...DEFAULT_BIN, cellsX: 4, cellsY: 4, heightUnits: 6, vaseMode: true }
  const ctx = cavityContext(p)
  let layout = splitEqual(withIds(LEAF), [], "x", 4, ctx)
  for (let i = 0; i < 4; i++) layout = splitEqual(layout, [i], "y", 4, ctx)
  return { ...p, layout }
})()

const PLATE_10x8: BaseplateParams = { ...DEFAULT_BASEPLATE, cellsX: 10, cellsY: 8, splitMode: "auto" }
const WEIGHTED_SPLIT: BaseplateParams = { ...PLATE_10x8, style: "weighted", magnetHoles: true, joinMethod: "butterfly" }
const FRAME_CLIPS: BaseplateParams = { ...PLATE_10x8, style: "frame", joinMethod: "clip" }
const UNSPLIT: BaseplateParams = { ...PLATE_10x8, style: "weighted", magnetHoles: true, splitMode: "off" }
const LIGHT_IRREGULAR: BaseplateParams = {
  ...WEIGHTED_SPLIT,
  lightweight: true,
  fitWidth: 430,
  fitDepth: 346,
  offCells: [
    [8, 0],
    [9, 0],
    [8, 1],
    [9, 1],
    [4, 5],
    [0, 7],
  ],
}

/** The auto split on the 260 mm bed cuts 10 × 8 at 5 and 4; dragging the X cut one cell makes it manual at 4. */
function dragCut(p: BaseplateParams): BaseplateParams {
  return { ...p, splitMode: "manual", cutsX: [4], cutsY: [4] }
}

const TALL_SORTER_BIN: BinParams = (() => {
  let p: BinParams = { ...DEFAULT_BIN, cellsX: 3, cellsY: 4, holes: "magnet+screw", dividerThickness: 3 }
  p = { ...p, layout: splitEqual(withIds(LEAF), [], "y", 7, cavityContext(p)) }
  for (const w of walls(p.layout, cavityContext(p))) p = setWallMode(p, w.id, "tall")
  return { ...p, tall: { ...DEFAULT_TALL, top: 84, tilt: 15, sides: { front: true, back: true, left: false, right: false } } }
})()

const bin = (params: BinParams): PartSpec => ({ kind: "bin", params })
const lid = (params: LidParams): PartSpec => ({ kind: "lid", params })
const SLIDING_BIN: BinParams = { ...HEAVY_BIN, slidingLid: true }

// 8 × 6 = 48 upright AAA cells (Ø10.5, 44.5 / 4 = 11.125 deep).
const POCKET_BIN: BinParams = (() => {
  const p: BinParams = { ...DEFAULT_BIN, cellsX: 4, cellsY: 3, heightUnits: 6, holes: "magnet", floorTop: 17.5, layout: withIds(LEAF) }
  const aaa = pocketFromCatalog(catalogItem("battery-aaa")!, "upright", { chamfer: 0.5 })
  return { ...p, pocketFills: { c1: { ...DEFAULT_POCKET_FILL, ...aaa, countX: 8, countY: 6, finger: "notch", fingerWidth: 6 } } }
})()

function deeperPockets(p: BinParams): BinParams {
  return { ...p, pocketFills: Object.fromEntries(Object.entries(p.pocketFills).map(([k, f]) => [k, { ...f, depth: f.depth + 0.5 }])) }
}
const LID_4X3: LidParams = { ...DEFAULT_LID, cellsX: 4, cellsY: 3 }
const plate = (params: BaseplateParams): PartSpec => ({ kind: "baseplate", params: withBedArea(params) })
const drawers = (params: DrawersParams): PartSpec => ({ kind: "drawers", params: withDrawersBedArea(params) })
// One column of 2, 3, 4 and 6 u drawers of 5 × 4 cells: 4 distinct drawers of 20 receivers, 218.75 × 150.6 lying on the 260 mm bed.
const HEAVY_DRAWERS: DrawersParams = { ...DEFAULT_DRAWERS, cellsX: 5, cellsY: 4, rows: [2, 3, 4, 6] }

export const BENCH_CASES: readonly BenchCase[] = [
  {
    id: "bin-heavy",
    label: "Caixa 4×3×6, ímã+parafuso, alívio, sem suporte, 12 compartimentos, etiquetas, scoops",
    part: bin(HEAVY_BIN),
    edited: bin(dragDivider(HEAVY_BIN)),
    edit: "arrastar divisória 3 mm",
  },
  {
    id: "bin-heavy-text",
    label: "A caixa pesada com texto no fundo em duas linhas (tamanho e texto livre, automático)",
    part: bin(TEXT_BIN),
    edited: bin({ ...TEXT_BIN, textFree: "Parafusos M3" }),
    edit: "digitar uma letra no texto livre",
  },
  {
    id: "bin-heavy-tab-text",
    label: "A caixa pesada com texto gravado nas 12 etiquetas (12 textos diferentes, tamanho automático)",
    part: bin(TAB_TEXT_BIN),
    edited: bin(typeInFirstLabel(TAB_TEXT_BIN)),
    edit: "digitar uma letra numa etiqueta",
  },
  {
    id: "bin-heavy-tab-text-raised",
    label: "A mesma caixa com o texto das 12 etiquetas em relevo (0,4 mm: um rebaixo em volta das letras)",
    part: bin({ ...TAB_TEXT_BIN, tabTextMode: "raised" }),
    edited: bin(typeInFirstLabel({ ...TAB_TEXT_BIN, tabTextMode: "raised" })),
    edit: "digitar uma letra numa etiqueta",
  },
  {
    id: "bin-heavy-lip",
    label: "A caixa pesada com o topo do lip arredondado (R0,6) e entalhes por célula",
    part: bin(LIP_BIN),
    edited: bin(dragDivider(LIP_BIN)),
    edit: "arrastar divisória 3 mm",
  },
  {
    id: "bin-heavy-patterns",
    label: "A caixa pesada com hexágonos nas 4 paredes e nas divisórias fixas, e fundo furado (hex cortado)",
    part: bin(PATTERN_BIN),
    edited: bin(dragDivider(PATTERN_BIN)),
    edit: "arrastar divisória 3 mm",
  },
  {
    id: "bin-heavy-patterns-dense",
    label: "A caixa pesada com os padrões no limite de furos (hex 2,8, parede 1,2, margem 0,9: 1 495 furos)",
    part: bin(DENSE_PATTERN_BIN),
    edited: bin(dragDivider(DENSE_PATTERN_BIN)),
    edit: "arrastar divisória 3 mm",
  },
  {
    id: "bin-thumbscrew",
    label: "A caixa pesada com thumbscrew em todas as células (12 furos M15 e 12 parafusos no export)",
    part: bin(THUMBSCREW_BIN),
    edited: bin(dragDivider(THUMBSCREW_BIN)),
    edit: "arrastar divisória 3 mm",
  },
  {
    id: "bin-heavy-lite",
    // Kept without scoops so its numbers stay comparable; bin-lite-scoops has them.
    label: "O mesmo com piso econômico, sem scoops",
    part: bin(LITE_BIN),
    edited: bin({ ...LITE_BIN, liteWall: 1.1 }),
    edit: "slider da casca 0,95 → 1,1",
  },
  {
    id: "bin-tray-scoops",
    label: "A caixa pesada com fundo arredondado R2 e conchas R5 (a concha, à parte, passa do topo do fundo)",
    part: bin(TRAY_SCOOP_BIN),
    edited: bin(dragDivider(TRAY_SCOOP_BIN)),
    edit: "arrastar divisória 3 mm",
  },
  {
    id: "bin-tray-scoops-near",
    label: "A caixa pesada com fundo arredondado R5 sob conchas R5 (os dois perfis coincidem: um só perfil)",
    part: bin(TRAY_SCOOP_NEAR_BIN),
    edited: bin(dragDivider(TRAY_SCOOP_NEAR_BIN)),
    edit: "arrastar divisória 3 mm",
  },
  {
    id: "bin-tray-removable",
    label: "Caixa pesada com fundo arredondado R2 e uma divisória removível",
    part: bin(REMOVABLE_TRAY_BIN),
    edited: bin(dragDivider(REMOVABLE_TRAY_BIN)),
    edit: "arrastar divisória 3 mm",
  },
  {
    id: "bin-tray-removable-scoops",
    label: "Caixa pesada com fundo arredondado R5, conchas no mesmo perfil e uma divisória removível",
    part: bin(REMOVABLE_TRAY_SCOOP_BIN),
    edited: bin(dragDivider(REMOVABLE_TRAY_SCOOP_BIN)),
    edit: "arrastar divisória 3 mm",
  },
  {
    id: "bin-lite-scoops",
    label: "Caixa pesada com piso econômico e scoops (do fundo dos pés)",
    part: bin(LITE_SCOOP_BIN),
    edited: bin(dragDivider(LITE_SCOOP_BIN)),
    edit: "arrastar divisória 3 mm",
  },
  {
    id: "bin-removable",
    label: "Caixa 4×3×6, divisórias removíveis com cruzamentos, recortes nas paredes",
    part: bin(REMOVABLE_BIN),
    edited: bin(dragDivider(REMOVABLE_BIN)),
    edit: "arrastar divisória 3 mm",
  },
  {
    id: "bin-lite-removable",
    label: "A mesma com piso econômico (placas sobre calços maciços)",
    part: bin(LITE_REMOVABLE_BIN),
    edited: bin(dragDivider(LITE_REMOVABLE_BIN)),
    edit: "arrastar divisória 3 mm",
  },
  {
    id: "bin-removable-extras",
    label: "Caixa 4×3×6, placas com junções em T, travas e recortes nas placas (bloco 8)",
    part: bin(EXTRAS_BIN),
    edited: bin(dragDivider(EXTRAS_BIN)),
    edit: "arrastar divisória 3 mm",
  },
  {
    id: "bin-quarter",
    label: "Caixa 4×3×6 com pés de ¼",
    part: bin(QUARTER_BIN),
    edited: bin({ ...QUARTER_BIN, heightUnits: 7 }),
    edit: "altura 6 → 7",
  },
  {
    id: "bin-vase",
    label: "Caixa 4×3×6 modo vaso, 3 compartimentos",
    part: bin(VASE_BIN),
    edited: bin({ ...VASE_BIN, heightUnits: 7 }),
    edit: "altura 6 → 7",
  },
  {
    id: "bin-vase-grid",
    label: "Caixa 4×4×6 modo vaso, grade 4 × 4 (15 divisórias)",
    part: bin(VASE_GRID_BIN),
    edited: bin({ ...VASE_GRID_BIN, heightUnits: 7 }),
    edit: "altura 6 → 7",
  },
  {
    id: "bin-vase-limit",
    label: "Caixa 4×3×12 modo vaso, 2 divisórias, camada 0,132: no limite dos blocos alternados (1 190 de 1 215)",
    part: bin(VASE_LIMIT_BIN),
    edited: bin({ ...VASE_LIMIT_BIN, heightUnits: 11 }),
    edit: "altura 12 → 11",
  },
  {
    id: "bin-vase-quarter",
    label: "A mesma em modo vaso com pés de ¼ (192 pés separados)",
    part: bin(VASE_QUARTER_BIN),
    edited: bin({ ...VASE_QUARTER_BIN, heightUnits: 7 }),
    edit: "altura 6 → 7",
  },
  {
    id: "bin-sliding-lid",
    label: "A caixa pesada com tampa deslizante (guias, ranhuras, frente cortada; a tampa com a frente e o lip)",
    part: bin(SLIDING_BIN),
    edited: bin(dragDivider(SLIDING_BIN)),
    edit: "arrastar divisória 3 mm",
  },
  {
    id: "bin-tall-sorter",
    label: "Organizador de pastas 3×4×3: 6 divisórias altas de 3 mm até 84 mm, inclinadas 15°, frente e trás altas, ímã+parafuso",
    part: bin(TALL_SORTER_BIN),
    edited: bin(dragDivider(TALL_SORTER_BIN)),
    edit: "arrastar divisória alta 3 mm",
  },
  {
    id: "bin-pockets",
    label: "Caixa 4×3×6 com ímãs e 48 bolsões de pilha AAA com entalhe para o dedo",
    part: bin(POCKET_BIN),
    edited: bin(deeperPockets(POCKET_BIN)),
    edit: "profundidade dos bolsões +0,5",
  },
  {
    id: "bin-recessed",
    label: "Caixa 4×3×6 com piso econômico, ímãs e 48 bolsões de pilha AAA",
    part: bin({ ...POCKET_BIN, floorStyle: "recessed" }),
    edited: bin({ ...deeperPockets(POCKET_BIN), floorStyle: "recessed" }),
    edit: "profundidade dos bolsões +0,5",
  },
  {
    id: "lid-receiver",
    label: "Tampa 4×3 com receptor por célula e ímãs (48 furos)",
    part: lid(LID_4X3),
    edited: lid({ ...LID_4X3, floorTop: 7.5 }),
    edit: "piso do receptor 7 → 7,5",
  },
  {
    id: "lid-recessed",
    label: "A mesma tampa com pé econômico",
    part: lid({ ...LID_4X3, footStyle: "recessed" }),
    edited: lid({ ...LID_4X3, footStyle: "recessed", floorTop: 7.5 }),
    edit: "piso do receptor 7 → 7,5",
  },
  {
    id: "drawers-heavy",
    label: "Gaveteiro 5×4 com gavetas de 2, 3, 4 e 6 u, grade, trava e trilhos (4 gavetas distintas, 80 receptores)",
    part: drawers(HEAVY_DRAWERS),
    edited: drawers({ ...HEAVY_DRAWERS, rows: [2, 5, 4, 6] }),
    edit: "altura de uma gaveta 3 → 5 u",
  },
  {
    id: "plate-weighted-split",
    label: "Base 10×8 Weighted com ímãs, dividida na mesa de 260 mm, borboletas",
    part: plate(WEIGHTED_SPLIT),
    edited: plate(dragCut(WEIGHTED_SPLIT)),
    edit: "arrastar corte X 5 → 4",
  },
  {
    id: "plate-frame-clips",
    label: "Base 10×8 Frame dividida na mesa de 260 mm, clipes",
    part: plate(FRAME_CLIPS),
    edited: plate(dragCut(FRAME_CLIPS)),
    edit: "arrastar corte X 5 → 4",
  },
  {
    id: "plate-light-irregular",
    label: "Base 10×8 Weighted leve com ímãs, contorno irregular, sobra vazada, dividida na mesa de 260 mm, borboletas",
    part: plate(LIGHT_IRREGULAR),
    edited: plate(dragCut(LIGHT_IRREGULAR)),
    edit: "arrastar corte X 5 → 4",
  },
  {
    id: "plate-unsplit",
    label: "Base 10×8 Weighted com ímãs, sem divisão",
    part: plate(UNSPLIT),
    edited: plate({ ...UNSPLIT, magnetDepth: UNSPLIT.magnetDepth + 0.2 }),
    edit: "profundidade do ímã +0,2",
  },
]

export interface BenchSet {
  id: string
  label: string
  set: PartSet
}

function compartmentsOf(p: BinParams, n: number, m: number): BinParams {
  const ctx = cavityContext(p)
  let l = splitEqual(withIds(LEAF), [], "x", n, ctx)
  if (m > 1) for (let i = 0; i < n; i++) l = splitEqual(l, [i], "y", m, ctx)
  return { ...p, layout: l }
}

const DRAWER: PartSet = (() => {
  const b = (patch: Partial<BinParams>, quantity: number, layout?: [number, number]) => {
    const p: BinParams = { ...DEFAULT_BIN, ...patch }
    return { params: layout ? compartmentsOf(p, ...layout) : p, quantity }
  }
  const bins = [
    b({ cellsX: 1, cellsY: 1 }, 6),
    b({ cellsX: 1, cellsY: 2 }, 4),
    b({ cellsX: 2, cellsY: 1 }, 4),
    b({ cellsX: 2, cellsY: 2 }, 2),
    b({ cellsX: 1, cellsY: 1, heightUnits: 6 }, 4),
    b({ cellsX: 2, cellsY: 2, heightUnits: 6 }, 1, [2, 2]),
    b({ cellsX: 3, cellsY: 2, tabStyle: "full" }, 2, [3, 1]),
    b({ cellsX: 3, cellsY: 1, heightUnits: 4, scoopStyle: "rounded" }, 2, [3, 1]),
    b({ cellsX: 4, cellsY: 2, holes: "magnet" }, 1, [4, 2]),
    b({ cellsX: 2, cellsY: 3, heightUnits: 6, tabStyle: "full", scoopStyle: "rounded" }, 1, [1, 3]),
    b({ cellsX: 1, cellsY: 3, heightUnits: 2 }, 2),
    b({ cellsX: 4, cellsY: 1, heightUnits: 2, lip: false }, 1),
  ]
  const now = new Date("2026-11-18T00:00:00.000Z")
  let s = addEntry(emptySet(), snapshotPart(plate(WEIGHTED_SPLIT), { now }))
  for (const x of bins) s = addEntry(s, snapshotPart(bin(x.params), { now }), x.quantity)
  return s
})()

export const BENCH_SETS: readonly BenchSet[] = [
  {
    id: "set-drawer",
    label: "Conjunto: base 10×8 Weighted dividida (4 peças, 14 borboletas) + 12 tipos de caixa (30 caixas), 3MF único",
    set: DRAWER,
  },
]
