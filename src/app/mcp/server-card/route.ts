import { discoveryResponse, serverCard } from "../../[locale]/_site/mcp"

export const dynamic = "force-static"

export const GET = () => discoveryResponse(serverCard, "application/mcp-server-card+json")
