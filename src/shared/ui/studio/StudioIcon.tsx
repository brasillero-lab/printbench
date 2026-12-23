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

const ICONS = {
  part: CubeIcon,
  weight: WeightIcon,
  size: RulerIcon,
  mount: MagnetIcon,
  cut: ScissorIcon,
  connect: Link01Icon,
  layers: Layers01Icon,
  grid: GridIcon,
  advanced: SlidersHorizontalIcon,
  label: Tag01Icon,
  text: TextIcon,
}

export type SectionIcon = keyof typeof ICONS

export function StudioIcon({ icon = "part" }: { icon?: SectionIcon }) {
  return (
    <HugeiconsIcon
      aria-hidden
      icon={ICONS[icon]}
      className="size-4 shrink-0 group-data-[state=closed]:text-muted-foreground text-primary"
    />
  )
}
