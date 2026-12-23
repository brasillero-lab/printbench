import { useTranslations } from "next-intl"
import type { WallSide } from "@/tools/gridfinity/core/cutouts"
import type { ScoopStyle } from "@/tools/gridfinity/core/scoops"
import type { TabStyle } from "@/tools/gridfinity/core/tabs"

const TABS: readonly TabStyle[] = ["none", "full", "left", "center", "right"]
const SCOOPS: readonly ScoopStyle[] = ["none", "rounded", "chamfered"]
const SIDES: readonly WallSide[] = ["front", "back", "left", "right"]

/** The label tab, scoop and wall side choices, in the current language. */
export function useCompartmentOptions() {
  const t = useTranslations("gridfinity.ui.options")
  return {
    tab: TABS.map((value) => ({ value, label: t(`tab.${value}`) })),
    scoop: SCOOPS.map((value) => ({ value, label: t(`scoop.${value}`) })),
    side: SIDES.map((value) => ({ value, label: t(`side.${value}`) })),
  }
}
