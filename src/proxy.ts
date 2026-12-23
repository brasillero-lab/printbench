import { NextRequest } from "next/server"
import createMiddleware from "next-intl/middleware"
import { markdownPath, prefersMarkdown, publicPaths } from "./app/[locale]/_site/site"
import { routing } from "./i18n/routing"

const pickLocale = createMiddleware(routing)

export default function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl
  const markdown = prefersMarkdown(request.headers.get("accept")) && publicPaths.includes(pathname)
  return pickLocale(markdown ? new NextRequest(new URL(markdownPath(pathname), request.url), request) : request)
}

export const config = {
  // Pages only: no /_next assets, no MCP server and no files with an extension (images, the icon, fonts, robots.txt, llms.txt).
  matcher: "/((?!_next|mcp(?:/server-card)?/?$|.*\\..*).*)",
}
