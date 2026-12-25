import { letteringDraft } from "@/shared/lettering/draft"
import { defaults, joins, measures, mounts, screwSizes, shapes, tails } from "../core/params"

export const { decode, session, isDefault } = letteringDraft("letreiro", defaults, measures, { shape: shapes, join: joins, mount: mounts, tails, screw: screwSizes })
