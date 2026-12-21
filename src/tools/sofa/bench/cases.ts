import { DEFAULT_CHAIN as DEFAULT_ORIGINAL_CHAIN, DEFAULT_TRAY, type ChainParams } from "../core/params"

import type { PreviewTarget } from "../worker/protocol"

// The flap cases keep measuring the collar hinge their budgets were set for; the sketch hinge has its own case.
const DEFAULT_CHAIN: ChainParams = { ...DEFAULT_ORIGINAL_CHAIN, hingeStyle: "collar" }

export interface SofaBenchCase {
  id: string
  label: string
  part: PreviewTarget
  edited: PreviewTarget
}

export const SOFA_BENCH_CASES: readonly SofaBenchCase[] = [
  {
    id: "sofa-tray-2cup",
    label: "Bandeja 120×200 (2 copos Ø85)",
    part: { kind: "tray", params: DEFAULT_TRAY },
    edited: { kind: "tray", params: { ...DEFAULT_TRAY, length: 210 } },
  },
  {
    id: "sofa-tray-4cup",
    label: "Bandeja 120×390 (4 copos Ø85)",
    part: { kind: "tray", params: { ...DEFAULT_TRAY, length: 390, cupCount: 4 } },
    edited: { kind: "tray", params: { ...DEFAULT_TRAY, length: 400, cupCount: 4 } },
  },
  {
    id: "sofa-chain-3",
    label: "Aba 50 mm (3 ripas)",
    part: { kind: "chain", params: DEFAULT_CHAIN },
    edited: { kind: "chain", params: { ...DEFAULT_CHAIN, length: 60 } },
  },
  {
    id: "sofa-chain-12",
    label: "Aba 50 mm (12 ripas)",
    part: { kind: "chain", params: { ...DEFAULT_CHAIN, linkCount: 12 } },
    edited: { kind: "chain", params: { ...DEFAULT_CHAIN, linkCount: 12, length: 60 } },
  },
  {
    // As long as the default tray's side, with as many hinges as fit: the heaviest realistic case.
    id: "sofa-chain-side",
    label: "Aba 200 mm (12 ripas, 9 dobradiças por ripa)",
    part: { kind: "chain", params: { ...DEFAULT_CHAIN, linkCount: 12, length: 200, hingesPerLink: 9 } },
    edited: { kind: "chain", params: { ...DEFAULT_CHAIN, linkCount: 12, length: 200, hingesPerLink: 9, maxBendDeg: 110 } },
  },
  {
    // The sketch hinge with the same 9 hinges per bar as the collar case.
    id: "sofa-chain-side-original",
    label: "Aba 200 mm (12 ripas, 9 dobradiças por ripa, dobradiça original)",
    part: { kind: "chain", params: { ...DEFAULT_ORIGINAL_CHAIN, linkCount: 12, length: 200, hingesPerLink: 9 } },
    edited: {
      kind: "chain",
      params: { ...DEFAULT_ORIGINAL_CHAIN, linkCount: 12, length: 200, hingesPerLink: 9, maxBendDeg: 100 },
    },
  },
  {
    // The largest flap the limits allow (20 bars × 20 hinges × 400 mm).
    id: "sofa-chain-max",
    label: "Aba 400 mm (20 ripas, 20 dobradiças por ripa)",
    part: { kind: "chain", params: { ...DEFAULT_CHAIN, linkCount: 20, length: 400, hingesPerLink: 20 } },
    edited: { kind: "chain", params: { ...DEFAULT_CHAIN, linkCount: 20, length: 400, hingesPerLink: 20, linkWidth: 15 } },
  },
]
