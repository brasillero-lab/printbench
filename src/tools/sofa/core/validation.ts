import { formatMm, formatNumber } from "@/shared/format"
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
  message: string
}

/** Not a printing tolerance. */
const EPS = 1e-6

const inRange = (v: number, [min, max]: readonly [number, number]) =>
  Number.isFinite(v) && v >= min - EPS && v <= max + EPS

/** Down, so a value just under a minimum never shows as equal to it. */
const roundDown = (v: number, digits: number) => Math.floor(v * 10 ** digits) / 10 ** digits

const inIntRange = (v: number, [min, max]: readonly [number, number]) =>
  Number.isInteger(v) && v >= min && v <= max

// Degrees sit on the number (150°); millimetres take a space (400 mm).
const range = ([min, max]: readonly [number, number], unit = "mm") =>
  `entre ${formatNumber(min)} e ${formatNumber(max)}${!unit ? "" : unit === "°" ? "°" : ` ${unit}`}`

/** The groove needs a lip above and below its mouth. */
function thicknessIssue(thickness: number): ValidationIssue | null {
  if (!inRange(thickness, THICKNESS_LIMITS)) {
    return { field: "thickness", message: `A espessura deve ficar ${range(THICKNESS_LIMITS)}.` }
  }
  if ((thickness - GROOVE_MOUTH) / 2 < MIN_GROOVE_LIP - EPS) {
    return { field: "thickness", message: "A espessura é pequena demais para o canal lateral do encaixe." }
  }
  return null
}

export function validateTray(p: TrayParams): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const thick = thicknessIssue(p.thickness)
  if (thick) issues.push(thick)
  if (!inRange(p.width, TRAY_LIMITS.width)) {
    issues.push({ field: "width", message: `A largura da bandeja deve ficar ${range(TRAY_LIMITS.width)}.` })
  }
  if (!inRange(p.length, TRAY_LIMITS.length)) {
    issues.push({ field: "length", message: `O comprimento da bandeja deve ficar ${range(TRAY_LIMITS.length)}.` })
  }
  if (!inIntRange(p.cupCount, TRAY_LIMITS.cupCount)) {
    issues.push({
      field: "cupCount",
      message: `A quantidade de copos deve ser um inteiro ${range(TRAY_LIMITS.cupCount, "")}.`,
    })
  }
  if (!inRange(p.cupDiameter, TRAY_LIMITS.cupDiameter)) {
    issues.push({ field: "cupDiameter", message: `O diâmetro do copo deve ficar ${range(TRAY_LIMITS.cupDiameter)}.` })
  }
  if (!inRange(p.cupDepth, TRAY_LIMITS.cupDepth)) {
    issues.push({ field: "cupDepth", message: `A profundidade do copo deve ficar ${range(TRAY_LIMITS.cupDepth)}.` })
  }
  if (!inRange(p.cornerRadius, TRAY_LIMITS.cornerRadius)) {
    issues.push({
      field: "cornerRadius",
      message: `O arredondamento dos cantos deve ficar ${range(TRAY_LIMITS.cornerRadius)}.`,
    })
  }
  if (!inRange(p.cupRimRadius, TRAY_LIMITS.cupRimRadius)) {
    issues.push({
      field: "cupRimRadius",
      message: `O arredondamento da borda do copo deve ficar ${range(TRAY_LIMITS.cupRimRadius)}.`,
    })
  }
  if (issues.length > 0) return issues

  // Leave a straight edge on the short side and room for the top chamfer.
  if (p.cornerRadius > Math.min(p.width, p.length) / 2 - 1 + EPS) {
    issues.push({
      field: "cornerRadius",
      message: "O arredondamento dos cantos é grande demais para esta bandeja.",
    })
    return issues
  }
  if (p.cupCount === 0) return issues

  if (p.thickness - p.cupDepth < MIN_CUP_WEB - EPS) {
    issues.push({
      field: "cupDepth",
      message: `A profundidade do copo deixa fundo insuficiente: com ${formatMm(p.thickness)} de espessura, o máximo é ${formatMm(p.thickness - MIN_CUP_WEB)}.`,
    })
  }
  if (p.cupRimRadius > p.cupDepth - 0.2 + EPS) {
    issues.push({
      field: "cupRimRadius",
      message: "O arredondamento da borda do copo precisa ser menor que a profundidade do copo.",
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
      message:
        "O diâmetro do copo não cabe na largura desta bandeja com folga para os canais laterais. Aumente a largura ou reduza o diâmetro.",
    })
    return issues
  }

  const s = cupSpacing(p)
  if (p.cupCount >= 2 && s - 2 * p.cupRimRadius < MIN_CUP_WEB - EPS) {
    issues.push({
      field: "length",
      message:
        "Os recortes dos copos não cabem nesta bandeja. Aumente o comprimento, reduza o diâmetro ou diminua a quantidade de copos.",
    })
    return issues
  }

  // One web inside the top face. A centred rim clear of the straight edges is also clear of the rounded corners (radius ≤ half the short side).
  const inset = TRAY_TOP_CHAMFER + MIN_CUP_WEB
  if (mouthRadius > p.width / 2 - inset + EPS) {
    issues.push({
      field: "cupDiameter",
      message:
        "O diâmetro do copo não cabe na largura desta bandeja com folga para o chanfro da borda. Aumente a largura ou reduza o diâmetro.",
    })
  } else if (s - p.cupRimRadius < inset - EPS) {
    issues.push({
      field: "length",
      message:
        "Os recortes dos copos não cabem nesta bandeja. Aumente o comprimento, reduza o diâmetro ou diminua a quantidade de copos.",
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
    issues.push({ field: "length", message: `O comprimento da aba deve ficar ${range(L.length)}.` })
  }
  if (!inIntRange(p.linkCount, L.linkCount)) {
    issues.push({ field: "linkCount", message: `O número de ripas deve ser um inteiro ${range(L.linkCount, "")}.` })
  }
  if (!inRange(p.linkWidth, L.linkWidth)) {
    issues.push({ field: "linkWidth", message: `A largura da ripa deve ficar ${range(L.linkWidth)}.` })
  }
  if (!CONNECTORS.includes(p.startConnector)) {
    issues.push({ field: "startConnector", message: "Escolha o encaixe da ponta de cima." })
  }
  if (!CONNECTORS.includes(p.endConnector)) {
    issues.push({ field: "endConnector", message: "Escolha o encaixe da ponta de baixo." })
  }
  if (!inRange(p.hingeClearance, L.hingeClearance)) {
    issues.push({ field: "hingeClearance", message: `A folga da dobradiça deve ficar ${range(L.hingeClearance)}.` })
  }
  if (!inRange(p.railClearance, L.railClearance)) {
    issues.push({ field: "railClearance", message: `A folga do encaixe deve ficar ${range(L.railClearance)}.` })
  }
  if (!inIntRange(p.hingesPerLink, L.hingesPerLink)) {
    issues.push({
      field: "hingesPerLink",
      message: `O número de dobradiças por ripa deve ser um inteiro ${range(L.hingesPerLink, "")}.`,
    })
  }
  if (!inRange(p.maxBendDeg, L.maxBendDeg)) {
    issues.push({ field: "maxBendDeg", message: `A dobra máxima deve ficar ${range(L.maxBendDeg, "°")}.` })
  }
  if (!HINGE_STYLES.includes(p.hingeStyle)) {
    issues.push({ field: "hingeStyle", message: "Escolha o modelo da dobradiça." })
  }
  if (!inRange(p.barGap, L.barGap)) {
    issues.push({ field: "barGap", message: `O vão entre ripas deve ficar ${range(L.barGap)}.` })
  }
  if (issues.length > 0) return issues

  const d = chainDims(p)

  if (d.pocketBottomZ < MIN_HINGE_STOCK - EPS) {
    const min = 2 * d.radius + d.clearance + MIN_HINGE_STOCK
    issues.push({
      field: "thickness",
      message: `A aba precisa de pelo menos ${formatMm(min)} de espessura para as dobradiças com esta folga.`,
    })
    return issues
  }

  if (d.chamferLeg > p.thickness - MIN_HINGE_STOCK + EPS) {
    issues.push({ field: "maxBendDeg", message: "Esta dobra máxima corta demais a ripa. Reduza a dobra ou aumente a espessura." })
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
        message: "As ripas são estreitas demais para as dobradiças e os encaixes. Aumente a largura da ripa.",
      })
      return issues
    }
    if (bar.width - bar.legs < MIN_HINGE_STOCK - EPS) {
      issues.push({
        field: "maxBendDeg",
        message: "Esta dobra máxima chanfra demais as ripas. Reduza a dobra ou aumente a largura da ripa.",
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
        message: `Com esta dobra máxima o chanfro afina demais o pino da dobradiça original (sobram ${formatNumber(roundDown(pin, 2), 2)} mm², mínimo ${formatNumber(MIN_SKETCH_PIN_AREA, 2)} mm²). Reduza a dobra máxima ou use a dobradiça com colares.`,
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
      message: `Com esta dobra máxima o chanfro corta a base das dobradiças (sobram ${formatNumber(roundDown(root, 1), 1)} mm², mínimo ${formatNumber(MIN_HINGE_ROOT_AREA)} mm²). Reduza a dobra máxima ou o vão entre ripas.`,
    })
    return issues
  }

  const most = maxHingesPerLink(p.length, d.reliefOuterY)
  if (most < CHAIN_LIMITS.hingesPerLink[0]) {
    issues.push({ field: "length", message: "A aba é curta demais para as dobradiças." })
  } else if (p.hingesPerLink > most) {
    issues.push({
      field: "hingesPerLink",
      message: `Neste comprimento cabem no máximo ${most} dobradiças por ripa.`,
    })
  }
  return issues
}

/** The flap's rail must fit the tray's closed-end side groove. */
export function validateTrayChainFit(tray: TrayParams, chain: ChainParams): string | null {
  const hasRail = chain.startConnector === "rail" || chain.endConnector === "rail"
  if (!hasRail) return null
  const rail = railLength(chain.length, chain.railClearance)
  const groove = trayGrooveLength(tray)
  if (rail > groove + EPS) {
    return `O trilho da aba (${formatMm(rail)}) é mais comprido que o canal da bandeja (${formatMm(groove)}). Encurte a aba ou alongue a bandeja.`
  }
  return null
}
