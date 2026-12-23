import { aiCatalog, discoveryResponse } from "../../[locale]/_site/mcp"

export const dynamic = "force-static"

export const GET = () => discoveryResponse(aiCatalog, "application/ai-catalog+json")
