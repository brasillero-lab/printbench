import { serve } from "@/shared/lettering/serve"
import { buildExport, preview } from "./build"

serve({ preview, buildExport, failure: "keychain.errors.build" })
