import {
  BORE_APOTHEM,
  COLLAR_LENGTH,
  GROOVE_DEPTH,
  GROOVE_MOUTH,
  KNUCKLE_LENGTH,
  KNUCKLE_RADIUS,
} from "./conventions"

export const SOFA_TOOL_NAME = "Suporte de braço de sofá"

export type SofaPartKind = "tray" | "chain"

export type EndConnector = "none" | "rail" | "groove"

/** `sketch`: the pin is the bar's own stock left in the socket pocket (a "D" trimmed by the chamfer), no collars; `collar`: a round pin held by Ø6 collars. */
export type HingeStyle = "sketch" | "collar"

export interface TraySettings {
  /** X, mm */
  width: number
  /** Y, mm */
  length: number
  cupCount: number
  cupDiameter: number
  cupDepth: number
  cornerRadius: number
  /** Quarter-round at each cup rim, mm; 0 = sharp. */
  cupRimRadius: number
}

export interface ChainSettings {
  /** Along the hinge axis (Y, mm). */
  length: number
  linkCount: number
  /** Interior bar, across the hinges (X, mm); ends with a connector are half of it. */
  linkWidth: number
  startConnector: EndConnector
  endConnector: EndConnector
  hingeClearance: number
  /** Per face, mm. */
  railClearance: number
  hingesPerLink: number
  /** Toward the chamfered side, degrees. */
  maxBendDeg: number
  barGap: number
  hingeStyle: HingeStyle
}

export interface TrayParams extends TraySettings {
  /** Z, mm; shared with the flap so rail and groove line up. */
  thickness: number
}

export interface ChainParams extends ChainSettings {
  thickness: number
}

export interface SofaState {
  part: SofaPartKind
  /** Shared by both parts: rail and groove sit at mid-thickness. */
  thickness: number
  tray: TraySettings
  chain: ChainSettings
}

/** Sofa cup holder.scad:6-18. */
export const DEFAULT_TRAY_SETTINGS: TraySettings = {
  width: 120,
  length: 200,
  cupCount: 2,
  cupDiameter: 85,
  cupDepth: 2,
  cornerRadius: 4,
  cupRimRadius: 1,
}

/** Sofa cup holder.scad:7, Sofa chain.scad:12. */
export const DEFAULT_THICKNESS = 8

/** The sketch's chamfer (`chamfer_std = 2.5`, legs 2.5·√2, Sofa chain.scad:38,96-105): 180° − 2·atan(3 / (0.2 + 2.5·√2)) ≈ 102.465°. */
export const SKETCH_BEND_DEG = 180 - (2 * Math.atan(KNUCKLE_RADIUS / (0.2 + 2.5 * Math.SQRT2)) * 180) / Math.PI

/** Sofa chain.scad:7-39, 218-221; bend 102.465° rounded to 102.5° for a clean field value. */
export const DEFAULT_CHAIN_SETTINGS: ChainSettings = {
  length: 50,
  linkCount: 3,
  linkWidth: 14,
  startConnector: "rail",
  endConnector: "groove",
  hingeClearance: 0.32,
  railClearance: 0.15,
  hingesPerLink: 3,
  maxBendDeg: 102.5,
  barGap: 0.4,
  hingeStyle: "sketch",
}

export const DEFAULT_SOFA_STATE: SofaState = {
  part: "tray",
  thickness: DEFAULT_THICKNESS,
  tray: DEFAULT_TRAY_SETTINGS,
  chain: DEFAULT_CHAIN_SETTINGS,
}

export const DEFAULT_TRAY: TrayParams = { ...DEFAULT_TRAY_SETTINGS, thickness: DEFAULT_THICKNESS }
export const DEFAULT_CHAIN: ChainParams = { ...DEFAULT_CHAIN_SETTINGS, thickness: DEFAULT_THICKNESS }

export function trayParams(state: Pick<SofaState, "thickness" | "tray">): TrayParams {
  return { ...state.tray, thickness: state.thickness }
}

export function chainParams(state: Pick<SofaState, "thickness" | "chain">): ChainParams {
  return { ...state.chain, thickness: state.thickness }
}

/** mm; also from the ends to the first and last cup wall. */
export function cupSpacing(params: Pick<TraySettings, "length" | "cupCount" | "cupDiameter">): number {
  return (params.length - params.cupCount * params.cupDiameter) / (params.cupCount + 1)
}

export function cupCentresY(params: Pick<TraySettings, "length" | "cupCount" | "cupDiameter">): number[] {
  if (params.cupCount <= 0) return []
  const s = cupSpacing(params)
  const pitch = params.cupDiameter + s
  const first = -params.length / 2 + s + params.cupDiameter / 2
  return Array.from({ length: params.cupCount }, (_, i) => first + i * pitch)
}

const DEG = Math.PI / 180

/** 45° chamfer leg b stopping a joint at `bendDeg`: bend ≥ 90°: b = R / tan((180° − bend) / 2) − g; else b = R − g / tan(bend / 2) (R = barrel radius, g = half gap). */
export function chamferLegForBend(bendDeg: number, halfGap: number): number {
  const R = KNUCKLE_RADIUS
  if (bendDeg >= 90) return R / Math.tan(((180 - bendDeg) / 2) * DEG) - halfGap
  return R - halfGap / Math.tan((bendDeg / 2) * DEG)
}

export function bendForChamferLeg(leg: number, halfGap: number): number {
  const R = KNUCKLE_RADIUS
  if (leg + halfGap >= R) return 180 - (2 * Math.atan(R / (halfGap + leg))) / DEG
  return (2 * Math.atan(halfGap / (R - leg))) / DEG
}

export interface ChainDims {
  thickness: number
  radius: number
  /** The pin radius is this minus the clearance. */
  boreApothem: number
  clearance: number
  pinRadius: number
  knuckleLength: number
  collarLength: number
  gap: number
  halfGap: number
  chamferLeg: number
  axisZ: number
  socketHalfY: number
  collarOuterY: number
  reliefInnerY: number
  /** Y reach of a hinge station into a bar (relief bands or socket pocket); sets how many hinges fit. */
  reliefOuterY: number
  hingeStyle: HingeStyle
  pocketHalfX: number
  pocketBottomZ: number
  hingesPerLink: number
  linkWidth: number
  startWidth: number
  endWidth: number
  rail: { mouth: number; depth: number; clearance: number }
  /** Degrees: forward toward the chamfers, reverse the other way. */
  travel: { forward: number; reverse: number }
}

export function endWidth(linkWidth: number, connector: EndConnector): number {
  return connector === "none" ? linkWidth : linkWidth / 2
}

export function chainDims(p: ChainParams): ChainDims {
  const R = KNUCKLE_RADIUS
  const c = p.hingeClearance
  const g = p.barGap / 2
  const axisZ = p.thickness - R
  const socketHalfY = KNUCKLE_LENGTH / 2 + c
  const collarOuterY = socketHalfY + COLLAR_LENGTH
  const chamferLeg = chamferLegForBend(p.maxBendDeg, g)
  return {
    thickness: p.thickness,
    radius: R,
    boreApothem: BORE_APOTHEM,
    clearance: c,
    pinRadius: BORE_APOTHEM - c,
    knuckleLength: KNUCKLE_LENGTH,
    collarLength: COLLAR_LENGTH,
    gap: p.barGap,
    halfGap: g,
    chamferLeg,
    axisZ,
    socketHalfY,
    collarOuterY,
    reliefInnerY: KNUCKLE_LENGTH / 2,
    reliefOuterY: p.hingeStyle === "collar" ? collarOuterY + c : socketHalfY,
    hingeStyle: p.hingeStyle,
    pocketHalfX: R + c,
    pocketBottomZ: axisZ - R - c,
    hingesPerLink: p.hingesPerLink,
    linkWidth: p.linkWidth,
    startWidth: endWidth(p.linkWidth, p.startConnector),
    endWidth: endWidth(p.linkWidth, p.endConnector),
    rail: { mouth: GROOVE_MOUTH - 2 * p.railClearance, depth: GROOVE_DEPTH - p.railClearance, clearance: p.railClearance },
    travel: {
      forward: bendForChamferLeg(chamferLeg, g),
      reverse: (2 * Math.atan(g / axisZ)) / DEG,
    },
  }
}

/** Allocates one entry per bar: only for validated parameters. */
export function barWidths(p: ChainParams): number[] {
  const d = chainDims(p)
  const n = p.linkCount
  return Array.from({ length: n }, (_, i) => (i === 0 ? d.startWidth : i === n - 1 ? d.endWidth : d.linkWidth))
}

export function chainBarSpan(p: ChainParams): number {
  const d = chainDims(p)
  const n = p.linkCount
  return d.startWidth + d.endWidth + (n - 2) * d.linkWidth + (n - 1) * d.gap
}

/** XZ area (mm²) of the ring `inner ≤ r ≤ outer` around a hinge axis, within bar stock trimmed by the hinge chamfer (`z ≤ x − g + R − b`); a deep chamfer cuts it all away. */
export function hingeRootArea(d: ChainDims, inner: number, outer: number = d.radius): number {
  const R = d.radius
  const g = d.halfGap
  const steps = 2000
  const dx = Math.max(outer - g, 0) / steps
  let area = 0
  for (let i = 0; i < steps; i++) {
    const x = g + (i + 0.5) * dx
    const ring = Math.sqrt(Math.max(outer * outer - x * x, 0))
    const hole = x < inner ? Math.sqrt(inner * inner - x * x) : 0
    const top = Math.min(R, x - g + R - d.chamferLeg)
    const bottom = -d.axisZ
    for (const [lo, hi] of [
      [-ring, -hole],
      [hole, ring],
    ]) {
      area += Math.max(0, Math.min(hi, top) - Math.max(lo, bottom)) * dx
    }
  }
  return area
}

export function chainRailOverhang(p: ChainParams): { start: number; end: number } {
  const depth = chainDims(p).rail.depth
  return { start: p.startConnector === "rail" ? depth : 0, end: p.endConnector === "rail" ? depth : 0 }
}
