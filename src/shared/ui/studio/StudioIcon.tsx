import {
  CubeIcon,
  GridIcon,
  Layers01Icon,
  Link01Icon,
  MagnetIcon,
  RulerIcon,
  ScissorIcon,
  SlidersHorizontalIcon,
  Tag01Icon,
  TextIcon,
  WeightIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

function icon(name: string) {
  if (/peso/i.test(name)) return WeightIcon
  if (/dimens|medidas|tamanho|^ajuste|bandeja/i.test(name)) return RulerIcon
  if (/fixa|ímã/i.test(name)) return MagnetIcon
  if (/divisão|recorte/i.test(name)) return ScissorIcon
  if (/conex|encaixe/i.test(name)) return Link01Icon
  if (/tipo|piso|parede|tampa|borda/i.test(name)) return Layers01Icon
  if (/base|placa|contorno|célula|divisórias|bolsões/i.test(name))
    return GridIcon
  if (/avançado|perfil|detalhes/i.test(name)) return SlidersHorizontalIcon
  if (/etiqueta/i.test(name)) return Tag01Icon
  if (/texto/i.test(name)) return TextIcon
  return CubeIcon
}

export function StudioIcon({ name }: { name: string }) {
  return (
    <HugeiconsIcon
      aria-hidden
      icon={icon(name)}
      className="size-4 shrink-0 group-data-[state=closed]:text-muted-foreground text-primary"
    />
  )
}
