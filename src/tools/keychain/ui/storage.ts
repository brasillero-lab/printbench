import { letteringDraft } from "@/shared/lettering/draft"
import { defaults, measures, sides } from "../core/params"

export const { decode, session, isDefault } = letteringDraft("chaveiro", defaults, measures, { side: sides })
