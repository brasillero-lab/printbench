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

// Matches the section title in either language: each pattern lists the pt-BR words, then the English ones.
function icon(name: string) {
  if (/peso|weight/i.test(name)) return WeightIcon
  if (/dimens|medidas|tamanho|^ajuste|bandeja|size|tray/i.test(name)) return RulerIcon
  if (/fixa|ímã|magnet|mount/i.test(name)) return MagnetIcon
  if (/divisão|recorte|split|cutout/i.test(name)) return ScissorIcon
  if (/conex|encaixe|connect|fit/i.test(name)) return Link01Icon
  if (/tipo|piso|parede|tampa|borda|type|floor|wall|lid|rim|lip/i.test(name)) return Layers01Icon
  if (/base|placa|contorno|célula|divisórias|bolsões|plate|board|outline|cell|divider|pocket/i.test(name))
    return GridIcon
  if (/avançado|perfil|detalhes|advanced|profile|detail/i.test(name)) return SlidersHorizontalIcon
  if (/etiqueta|label/i.test(name)) return Tag01Icon
  if (/texto|text/i.test(name)) return TextIcon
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
