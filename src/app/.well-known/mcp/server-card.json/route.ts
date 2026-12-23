import { discoveryResponse, wellKnownServerCard } from "../../../[locale]/_site/mcp"

export const dynamic = "force-static"

export const GET = () => discoveryResponse(wellKnownServerCard, "application/json")
