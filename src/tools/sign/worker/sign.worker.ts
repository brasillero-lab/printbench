import { serve } from "@/shared/lettering/serve"
import { buildExport, preview } from "./build"

serve({ preview, buildExport, failure: "sign.errors.build" })
