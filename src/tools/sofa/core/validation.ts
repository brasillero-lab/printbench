import { formatMm, formatNumber } from "@/shared/format"
import { message, type Message, type MessageKey } from "@/shared/message"
import {
  CHAIN_LIMITS,
  GROOVE_DEPTH,
  GROOVE_MOUTH,
  LINK_CORNER_RADIUS,
  MIN_CUP_WEB,
  MIN_GROOVE_LIP,
  MIN_HINGE_ROOT_AREA,
  MIN_SKETCH_PIN_AREA,
  MIN_HINGE_STOCK,
  OUTER_CHAMFER_LEG,
  THICKNESS_LIMITS,
  TRAY_LIMITS,
  TRAY_TOP_CHAMFER,
} from "./conventions"
import { railLength, trayGrooveLength } from "./connector"
import { chainDims, cupSpacing, hingeRootArea, type ChainParams, type EndConnector, type HingeStyle, type TrayParams } from "./params"

export interface ValidationIssue {
  field: string
  message: Message
}

/** Not a printing tolerance. */
const EPS = 1e-6

const inRange = (v: number, [min, max]: readonly [number, number]) =>
  Number.isFinite(v) && v >= min - EPS && v <= max + EPS

/** Down, so a value just under a minimum never shows as equal to it. */
const roundDown = (v: number, digits: number) => Math.floor(v * 10 ** digits) / 10 ** digits

const inIntRange = (v: number, [min, max]: readonly [number, number]) =>
  Number.isInteger(v) && v >= min && v <= max

// Each key carries its unit: degrees sit on the number (150°), millimetres take a space (400 mm).
const range = (field: string, key: MessageKey, [min, max]: readonly [number, number]): ValidationIssue => ({
  field,
  message: message(key, { min: formatNumber(min), max: formatNumber(max) }),
})

/** The groove needs a lip above and below its mouth. */
function thicknessIssue(thickness: number): ValidationIssue | null {
  if (!inRange(thickness, THICKNESS_LIMITS)) {
    return range("thickness", "sofa.validation.range.thickness", THICKNESS_LIMITS)
  }
  if ((thickness - GROOVE_MOUTH) / 2 < MIN_GROOVE_LIP - EPS) {
    return { field: "thickness", message: message("sofa.validation.thicknessForGroove") }
  }
  return null
}

export function validateTray(p: TrayParams): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const thick = thicknessIssue(p.thickness)
  if (thick) issues.push(thick)
  if (!inRange(p.width, TRAY_LIMITS.width)) {
    issues.push(range("width", "sofa.validation.range.trayWidth", TRAY_LIMITS.width))
  }
  if (!inRange(p.length, TRAY_LIMITS.length)) {
    issues.push(range("length", "sofa.validation.range.trayLength", TRAY_LIMITS.length))
  }
  if (!inIntRange(p.cupCount, TRAY_LIMITS.cupCount)) {
    issues.push(range("cupCount", "sofa.validation.range.cupCount", TRAY_LIMITS.cupCount))
  }
  if (!inRange(p.cupDiameter, TRAY_LIMITS.cupDiameter)) {
    issues.push(range("cupDiameter", "sofa.validation.range.cupDiameter", TRAY_LIMITS.cupDiameter))
  }
  if (!inRange(p.cupDepth, TRAY_LIMITS.cupDepth)) {
    issues.push(range("cupDepth", "sofa.validation.range.cupDepth", TRAY_LIMITS.cupDepth))
  }
  if (!inRange(p.cornerRadius, TRAY_LIMITS.cornerRadius)) {
    issues.push(range("cornerRadius", "sofa.validation.range.cornerRadius", TRAY_LIMITS.cornerRadius))
  }
  if (!inRange(p.cupRimRadius, TRAY_LIMITS.cupRimRadius)) {
    issues.push(range("cupRimRadius", "sofa.validation.range.cupRimRadius", TRAY_LIMITS.cupRimRadius))
  }
  if (issues.length > 0) return issues

  // Leave a straight edge on the short side and room for the top chamfer.
  if (p.cornerRadius > Math.min(p.width, p.length) / 2 - 1 + EPS) {
    issues.push({
      field: "cornerRadius",
      message: message("sofa.validation.cornerTooLarge"),
    })
    return issues
  }
  if (p.cupCount === 0) return issues

  if (p.thickness - p.cupDepth < MIN_CUP_WEB - EPS) {
    issues.push({
      field: "cupDepth",
      message: message("sofa.validation.cupFloor", {
        thickness: formatMm(p.thickness),
        max: formatMm(p.thickness - MIN_CUP_WEB),
      }),
    })
  }
  if (p.cupRimRadius > p.cupDepth - 0.2 + EPS) {
    issues.push({
      field: "cupRimRadius",
      message: message("sofa.validation.cupRimDepth"),
    })
  }
  if (issues.length > 0) return issues

  // Only where a recess reaches down to one web above the groove's top edge does it need one web beside the groove.
  const mouthRadius = p.cupDiameter / 2 + p.cupRimRadius
  const grooveTop = p.thickness / 2 + GROOVE_MOUTH / 2 + MIN_CUP_WEB
  const wallNearGroove = p.thickness - p.cupDepth < grooveTop - EPS
  const rimNearGroove = p.thickness - p.cupRimRadius < grooveTop - EPS
  const sideGrooveClear = p.width / 2 - GROOVE_DEPTH - p.cupDiameter / 2
  const sideMouthGrooveClear = p.width / 2 - GROOVE_DEPTH - mouthRadius
  if ((wallNearGroove && sideGrooveClear < MIN_CUP_WEB - EPS) || (rimNearGroove && sideMouthGrooveClear < -EPS)) {
    issues.push({
      field: "cupDiameter",
      message: message("sofa.validation.cupWidthGrooves"),
    })
    return issues
  }

  const s = cupSpacing(p)
  if (p.cupCount >= 2 && s - 2 * p.cupRimRadius < MIN_CUP_WEB - EPS) {
    issues.push({
      field: "length",
      message: message("sofa.validation.cupsDontFit"),
    })
    return issues
  }

  // One web inside the top face. A centred rim clear of the straight edges is also clear of the rounded corners (radius ≤ half the short side).
  const inset = TRAY_TOP_CHAMFER + MIN_CUP_WEB
  if (mouthRadius > p.width / 2 - inset + EPS) {
    issues.push({
      field: "cupDiameter",
      message: message("sofa.validation.cupWidthChamfer"),
    })
  } else if (s - p.cupRimRadius < inset - EPS) {
    issues.push({
      field: "length",
      message: message("sofa.validation.cupsDontFit"),
    })
  }
  return issues
}

const CONNECTORS: readonly EndConnector[] = ["none", "rail", "groove"]
const HINGE_STYLES: readonly HingeStyle[] = ["sketch", "collar"]

/** Relief envelopes keep `MIN_HINGE_STOCK` between them and from the rounded ends. */
export function maxHingesPerLink(length: number, reliefOuterY: number): number {
  const pitch = Math.max(2 * reliefOuterY, reliefOuterY + LINK_CORNER_RADIUS) + MIN_HINGE_STOCK
  return Math.floor(length / pitch + EPS) - 1
}

export function validateChain(p: ChainParams): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const thick = thicknessIssue(p.thickness)
  if (thick) issues.push(thick)
  const L = CHAIN_LIMITS
  if (!inRange(p.length, L.length)) {
    issues.push(range("length", "sofa.validation.range.chainLength", L.length))
  }
  if (!inIntRange(p.linkCount, L.linkCount)) {
    issues.push(range("linkCount", "sofa.validation.range.linkCount", L.linkCount))
  }
  if (!inRange(p.linkWidth, L.linkWidth)) {
    issues.push(range("linkWidth", "sofa.validation.range.linkWidth", L.linkWidth))
  }
  if (!CONNECTORS.includes(p.startConnector)) {
    issues.push({ field: "startConnector", message: message("sofa.validation.startConnector") })
  }
  if (!CONNECTORS.includes(p.endConnector)) {
    issues.push({ field: "endConnector", message: message("sofa.validation.endConnector") })
  }
  if (!inRange(p.hingeClearance, L.hingeClearance)) {
    issues.push(range("hingeClearance", "sofa.validation.range.hingeClearance", L.hingeClearance))
  }
  if (!inRange(p.railClearance, L.railClearance)) {
    issues.push(range("railClearance", "sofa.validation.range.railClearance", L.railClearance))
  }
  if (!inIntRange(p.hingesPerLink, L.hingesPerLink)) {
    issues.push(range("hingesPerLink", "sofa.validation.range.hingesPerLink", L.hingesPerLink))
  }
  if (!inRange(p.maxBendDeg, L.maxBendDeg)) {
    issues.push(range("maxBendDeg", "sofa.validation.range.maxBendDeg", L.maxBendDeg))
  }
  if (!HINGE_STYLES.includes(p.hingeStyle)) {
    issues.push({ field: "hingeStyle", message: message("sofa.validation.hingeStyle") })
  }
  if (!inRange(p.barGap, L.barGap)) {
    issues.push(range("barGap", "sofa.validation.range.barGap", L.barGap))
  }
  if (issues.length > 0) return issues

  const d = chainDims(p)

  if (d.pocketBottomZ < MIN_HINGE_STOCK - EPS) {
    const min = 2 * d.radius + d.clearance + MIN_HINGE_STOCK
    issues.push({
      field: "thickness",
      message: message("sofa.validation.thicknessForHinges", { min: formatMm(min) }),
    })
    return issues
  }

  if (d.chamferLeg > p.thickness - MIN_HINGE_STOCK + EPS) {
    issues.push({ field: "maxBendDeg", message: message("sofa.validation.bendCutsBar") })
    return issues
  }

  const pocketReach = d.pocketHalfX - d.halfGap
  const sideLeg = (connector: EndConnector) => (connector === "none" ? d.chamferLeg : OUTER_CHAMFER_LEG)
  const bars: { width: number; legs: number; pockets: number; groove: boolean }[] = [
    { width: p.linkWidth, legs: 2 * d.chamferLeg, pockets: 2 * pocketReach, groove: false },
    {
      width: d.startWidth,
      legs: d.chamferLeg + sideLeg(p.startConnector),
      pockets: pocketReach,
      groove: p.startConnector === "groove",
    },
    {
      width: d.endWidth,
      legs: d.chamferLeg + sideLeg(p.endConnector),
      pockets: pocketReach,
      groove: p.endConnector === "groove",
    },
  ]
  for (const bar of bars) {
    if (bar.width - bar.pockets - (bar.groove ? GROOVE_DEPTH : 0) < MIN_HINGE_STOCK - EPS) {
      issues.push({
        field: "linkWidth",
        message: message("sofa.validation.barsTooNarrow"),
      })
      return issues
    }
    if (bar.width - bar.legs < MIN_HINGE_STOCK - EPS) {
      issues.push({
        field: "maxBendDeg",
        message: message("sofa.validation.bendChamfersBars"),
      })
      return issues
    }
  }

  // The sketch-style pin is the bar's own stock under the chamfer: keep about the section that held in the user's prints.
  if (d.hingeStyle === "sketch") {
    const pin = hingeRootArea(d, 0, d.pinRadius)
    if (pin < MIN_SKETCH_PIN_AREA - EPS) {
      issues.push({
        field: "maxBendDeg",
        message: message("sofa.validation.sketchPinThin", {
          left: formatNumber(roundDown(pin, 2), 2),
          min: formatNumber(MIN_SKETCH_PIN_AREA, 2),
        }),
      })
      return issues
    }
  }

  // Sketch style keeps the stock inside the tube's bore, so its knuckle joins over the whole disc.
  const root =
    d.hingeStyle === "collar" ? Math.min(hingeRootArea(d, 0), hingeRootArea(d, d.boreApothem)) : hingeRootArea(d, 0)
  if (root < MIN_HINGE_ROOT_AREA - EPS) {
    issues.push({
      field: "maxBendDeg",
      message: message("sofa.validation.hingeRootCut", {
        left: formatNumber(roundDown(root, 1), 1),
        min: formatNumber(MIN_HINGE_ROOT_AREA),
      }),
    })
    return issues
  }

  const most = maxHingesPerLink(p.length, d.reliefOuterY)
  if (most < CHAIN_LIMITS.hingesPerLink[0]) {
    issues.push({ field: "length", message: message("sofa.validation.chainTooShort") })
  } else if (p.hingesPerLink > most) {
    issues.push({
      field: "hingesPerLink",
      message: message("sofa.validation.hingesMax", { max: formatNumber(most) }),
    })
  }
  return issues
}

/** The flap's rail must fit the tray's closed-end side groove. */
export function validateTrayChainFit(tray: TrayParams, chain: ChainParams): Message | null {
  const hasRail = chain.startConnector === "rail" || chain.endConnector === "rail"
  if (!hasRail) return null
  const rail = railLength(chain.length, chain.railClearance)
  const groove = trayGrooveLength(tray)
  if (rail > groove + EPS) {
    return message("sofa.validation.railLongerThanGroove", { rail: formatMm(rail), groove: formatMm(groove) })
  }
  return null
}
