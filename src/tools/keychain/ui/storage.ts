import { letteringDraft } from "@/shared/lettering/draft"
import { plates } from "@/shared/lettering/params"
import { batches, defaults, measures, sides } from "../core/params"

export const { decode, session, isDefault } = letteringDraft("chaveiro", defaults, measures, { plate: plates, side: sides, batch: batches })
