import { letteringDraft } from "@/shared/lettering/draft"
import { plates } from "@/shared/lettering/params"
import { defaults, joins, measures, mounts, screwSizes, shapes, tails } from "../core/params"

export const { decode, session, isDefault } = letteringDraft("letreiro", defaults, measures, { shape: shapes, plate: plates, join: joins, mount: mounts, tails, screw: screwSizes })
