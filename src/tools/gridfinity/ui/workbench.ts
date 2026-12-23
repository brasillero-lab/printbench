import { revealParameter } from "@/shared/ui/studio/reveal"
import { formatNumber } from "@/shared/format"
import { message, type Message } from "@/shared/message"
import { DEFAULT_BASEPLATE, baseplateEnvelope, type BaseplateParams } from "@/tools/gridfinity/core/baseplate"
import { DEFAULT_BIN, binExtent, bodyHeight, vaseFloorTop, type BinParams } from "@/tools/gridfinity/core/bin"
import { DEFAULT_LID, lidEnvelope, type LidParams } from "@/tools/gridfinity/core/lid"
import { DEFAULT_DRAWERS, drawerCount, drawersPlan, drawersPlannable, type DrawersParams } from "@/tools/gridfinity/core/drawers"
import type { PartKind } from "@/tools/gridfinity/worker/protocol"

export function isDefaultPlate(p: BaseplateParams): boolean {
  if (p.sizing === "drawer") return false
  const plate = { ...p, sizing: undefined, drawerClearance: undefined, drawerFill: undefined }
  return JSON.stringify(plate) === JSON.stringify(DEFAULT_BASEPLATE)
}

export function isDefaultPart(kind: PartKind, bin: BinParams, plate: BaseplateParams, lid: LidParams, drawers: DrawersParams = DEFAULT_DRAWERS): boolean {
  if (kind === "bin") return JSON.stringify(bin) === JSON.stringify(DEFAULT_BIN)
  if (kind === "drawers") return JSON.stringify(drawers) === JSON.stringify(DEFAULT_DRAWERS)
  if (kind === "baseplate") return isDefaultPlate(plate)
  return JSON.stringify(lid) === JSON.stringify(DEFAULT_LID)
}

export function jumpToSection(id: string, doc: Document = document): boolean {
  const el = doc.getElementById(id)
  if (!el) return false
  revealParameter(el)
  const collapsed = el.querySelector<HTMLButtonElement>('button[data-section-heading][aria-expanded="false"]')
  if (collapsed) collapsed.click()
  el.scrollIntoView?.({ behavior: "smooth", block: "start" })
  const heading = el.querySelector<HTMLElement>("[data-section-heading]") ?? el
  heading.focus({ preventScroll: true })
  return true
}

export interface PartReadout {
  dimensions: string
  secondary?: Message
  chips: Message[]
}

export function partReadout(
  kind: PartKind,
  binBuild: BinParams,
  plateParams: BaseplateParams,
  lidParams: LidParams,
  platePieces: number,
  binCompartments: number,
  drawers: DrawersParams = DEFAULT_DRAWERS
): PartReadout {
  const fmt = (v: number) => (Number.isFinite(v) ? formatNumber(v) : "—")
  if (kind === "bin") {
    const env = binExtent(binBuild)
    const floorZ = binBuild.vaseMode ? vaseFloorTop(binBuild) : binBuild.floorTop
    const h = bodyHeight(binBuild)
    const usable = !binBuild.solid && Number.isFinite(h) && Number.isFinite(floorZ) ? Math.max(0, h - floorZ) : null
    const chips: Message[] = []
    if (binBuild.vaseMode) chips.push(message("gridfinity.ui.readout.vase"))
    else if (binBuild.solid) chips.push(message("gridfinity.ui.readout.solid"))
    if (!binBuild.solid && binCompartments > 1) chips.push(message("gridfinity.ui.readout.compartments", { count: String(binCompartments) }))
    return {
      dimensions: `${fmt(env.x)} × ${fmt(env.y)} × ${fmt(env.z)} mm`,
      secondary: usable !== null ? message("gridfinity.ui.readout.usable", { height: fmt(usable) }) : undefined,
      chips,
    }
  }
  if (kind === "baseplate") {
    const env = baseplateEnvelope(plateParams)
    const chips = [message(plateParams.style === "weighted" ? "gridfinity.ui.readout.weighted" : "gridfinity.ui.readout.frame")]
    if (platePieces > 1) chips.push(message("gridfinity.ui.readout.pieces", { count: String(platePieces) }))
    return {
      dimensions: `${fmt(env.x)} × ${fmt(env.y)} × ${fmt(env.z)} mm`,
      chips,
    }
  }
  if (kind === "drawers") {
    const n = drawerCount(drawers)
    const chips = [
      message("gridfinity.ui.readout.drawers", { count: n, formatted: String(n) }),
      message(drawers.floor === "grid" ? "gridfinity.ui.readout.gridFloor" : "gridfinity.ui.readout.flatFloor"),
    ]
    if (!drawersPlannable(drawers)) return { dimensions: "—", chips }
    const plan = drawersPlan(drawers)
    return { dimensions: `${fmt(plan.chestW)} × ${fmt(plan.chestD)} × ${fmt(plan.chestH)} mm`, chips }
  }
  const env = lidEnvelope(lidParams)
  return {
    dimensions: `${fmt(env.x)} × ${fmt(env.y)} × ${fmt(env.z)} mm`,
    chips: [message(lidParams.top === "receiver" ? "gridfinity.ui.readout.receiver" : "gridfinity.ui.readout.flatTop")],
  }
}
