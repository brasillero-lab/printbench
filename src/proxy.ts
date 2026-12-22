import createMiddleware from "next-intl/middleware"
import { routing } from "./i18n/routing"

export default createMiddleware(routing)

export const config = {
  // Pages only: no /_next assets and no files with an extension (images, the icon, fonts).
  matcher: "/((?!_next|.*\\..*).*)",
}
