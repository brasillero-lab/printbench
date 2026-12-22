import { formatCount, formatMm, formatNumber } from "@/shared/format"
import { PLATE_SIZE_LABELS, type BaseplateParams } from "@/tools/gridfinity/core/baseplate"
import type { LidParams } from "@/tools/gridfinity/core/lid"
import type { Message } from "./diagnostics"

export const BASEPLATE_LABELS: Partial<Record<keyof BaseplateParams, string>> = {
  ...PLATE_SIZE_LABELS.grid,
  offCells: "Contorno",
  alignX: "Alinhamento em X",
  alignY: "Alinhamento em Y",
  sizing: "Dimensionar por",
  drawerClearance: "Folga por lado",
  drawerFill: "Preenchimento",
  profileStart: "Folga abaixo do perfil",
  style: "Tipo de base",
  weightedFloor: "Espessura do piso",
  magnetHoles: "Furos de ímã",
  magnetDepth: "Prof. do ímã",
  magnetStyle: "Tipo de furo do ímã",
  magnetChamfer: "Chanfro do ímã",
  magnetRibDiameter: "Ø nas pontas das nervuras",
  magnetRibCount: "Nervuras",
  thumbscrewHoles: "Furo para thumbscrew",
  thumbscrewClearance: "Folga do thumbscrew",
  screwHoles: "Furos de parafuso",
  weightPocketSize: "Lado do bolso do peso",
  weightPocketDepth: "Prof. do bolso do peso",
  weightSlotWidth: "Largura das fendas do peso",
  weightSlotLength: "Comprimento das fendas do peso",
  weightSlotDepth: "Prof. das fendas do peso",
  weightSlotOffset: "Posição das fendas do peso",
  lightweight: "Base leve",
  lightWall: "Parede da base leve",
  lightRadius: "Raio dos cantos da base leve",
  lightMinFloor: "Mínimo sob o ímã",
  splitMode: "Dividir automaticamente",
  splitPrefer: "Preferência de divisão",
  cutsX: "Cortes em X",
  cutsY: "Cortes em Y",
  joinMethod: "Método de conexão",
  joinMax: "Máx. por emenda",
  butterflyLength: "Comprimento da borboleta",
  butterflyWidth: "Largura das cabeças",
  butterflyNeck: "Pescoço da borboleta",
  butterflyThickness: "Espessura da borboleta",
  butterflyAngle: "Ângulo do ombro",
  butterflyTolerance: "Tolerância da borboleta",
  clipSize: "Lado do clipe",
  clipClearance: "Folga do clipe",
  clipAperto: "Aperto do clipe",
  pinDepth: "Profundidade do pino",
  pinHole: "Furo do pino",
  screwHole: "Furo do parafuso",
  screwsPerCell: "Parafusos por célula",
  minWall: "Parede mínima",
  mountStyle: "Furo de fixação",
  mountCells: "Furos nas células",
  mountPadding: "Fixação nas margens impressas",
}

export const LID_LABELS: Partial<Record<keyof LidParams, string>> = {
  cellsX: "Largura",
  cellsY: "Profundidade",
  footDivision: "Subdivisão do pé",
  footStyle: "Tipo de pé",
  top: "Topo da tampa",
  floorTop: "Piso do receptor",
  profileStart: "Folga abaixo do perfil",
  topTruncation: "Corte do topo",
  magnets: "Furos de ímã",
  magnetDepth: "Prof. do ímã",
}

const CHOICES: Record<string, string> = {
  round: "redondo",
  none: "nenhum",
  receiver: "receptor",
  auto: "automático",
  true: "ligado",
  false: "desligado",
  frame: "Frame",
  weighted: "Weighted",
  solid: "maciço",
}

export function formatBaseMessage(m: Message): string | undefined {
  const v = m.values ?? {}
  switch (m.key) {
    case "project.bed":
      return misfitText(
        String(v.name),
        Number(v.w),
        Number(v.d),
        Number(v.bedW),
        Number(v.bedD),
        Number(v.others ?? 0),
        v.hint ? String(v.hint) : undefined
      )
    case "base.repair.screws":
      return `Aplicar configurações compatíveis${v.detail ? ` (${String(v.detail)})` : ""}`
    case "base.repair.method":
      return `Usar ${String(v.label)}`
    case "base.repair.noJoin":
      return "Desligar a conexão entre as peças"
    case "base.repair.autoSplit":
      return "Dividir automaticamente"
    case "base.repair.choice":
      return `Usar ${String(v.label).toLowerCase()}: ${CHOICES[String(v.value)] ?? String(v.value)}`
    case "base.repair.defaults":
      return "Voltar aos valores padrão"
    case "base.repair.cells":
      return `Usar ${formatNumber(Number(v.x), 3)} × ${formatNumber(Number(v.y), 3)} células`
    case "base.repair.dropOutside":
      return "Tirar as células fora da grade"
    case "base.repair.restoreOutline":
      return "Restaurar o contorno"
    case "base.repair.joinCell":
      return `Ligar a célula [${String(v.x)}, ${String(v.y)}]`
    case "base.repair.noFit":
      return `Desligar o ajuste da ${String(v.axis)}`
    case "base.repair.drawerAuto":
      return "Usar o preenchimento automático"
    case "base.repair.drawerRefill":
      return `Recalcular a grade automática (${formatNumber(Number(v.x), 3)} × ${formatNumber(Number(v.y), 3)} células)`
    case "base.repair.drawerKeep":
      return `Manter ${formatNumber(Number(v.x), 3)} × ${formatNumber(Number(v.y), 3)} células (quantidade manual)`
    case "base.repair.noSplit":
      return "Não dividir a base"
    case "base.repair.dropCuts":
      return "Tirar os cortes inválidos"
    case "base.repair.mountPadding":
      return "Usar furos só nas margens impressas"
    case "base.repair.wholeFeet":
      return "Usar pés inteiros"
    case "base.repair.halfFeet":
      return "Usar meios pés"
    case "base.availability.frame":
      return `Inativo na Frame: ${String(v.detail)} (valores guardados; voltam na Weighted).`
    case "base.availability.lightPocket":
      return "Inativo na base leve: o vão sob cada célula substitui o bolso do peso (valor guardado)."
    case "base.availability.noSlack":
      return `Sem sobra na ${String(v.axis)}: o alinhamento não muda nada.`
    case "base.availability.lightFrame":
      return "Sem sobra, nada muda: a Frame já é vazada."
    case "base.availability.noSeam":
      return "Só vale quando a base é dividida."
    case "base.availability.lidFlat":
      return "Inativo com topo plano (a preferência fica guardada)."
    case "base.availability.lidNoWholeCell":
      return "Furos de ímã exigem pelo menos uma célula inteira."
    case "base.repair.drawerCount": {
      const axis = v.axis === "x" ? "coluna" : "linha"
      return `Usar ${formatCount(Number(v.value))} ${axis}${v.value === 1 ? "" : "s"}`
    }
    case "base.repair.value":
      return `Usar ${String(v.label).toLowerCase()} de ${v.unit === "mm" ? formatMm(Number(v.value), 3) : formatNumber(Number(v.value), 3)}`
    case "base.repair.off":
      return `Desligar ${String(v.label).toLowerCase()}`
    default:
      return undefined
  }
}

export function misfitText(name: string, w: number, d: number, bedW: number, bedD: number, others = 0, hint?: string): string {
  const cap = name.charAt(0).toUpperCase() + name.slice(1)
  const more = others > 0 ? ` ${others === 1 ? "Outra peça também não cabe." : `Outras ${formatCount(others)} peças também não cabem.`}` : ""
  const tip = hint ? ` ${hint}` : ""
  return `${cap} mede ${formatNumber(w)} × ${formatNumber(d)} mm e não cabe na mesa de ${formatNumber(bedW)} × ${formatNumber(bedD)} mm.${more}${tip}`
}
