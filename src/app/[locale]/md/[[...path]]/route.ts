import { hasLocale } from "next-intl"
import { routing } from "@/i18n/routing"
import { pageMarkdown } from "../../_site/markdown"
import { ORIGIN, publicPaths } from "../../_site/site"

export const dynamicParams = false

export function generateStaticParams() {
  return routing.locales.flatMap((locale) => publicPaths.map((path) => ({ locale, path: path.split("/").filter(Boolean) })))
}

export async function GET(_: Request, { params }: { params: Promise<{ locale: string; path?: string[] }> }) {
  const { locale, path = [] } = await params
  const address = path.length ? `/${path.join("/")}/` : "/"
  const body = hasLocale(routing.locales, locale) ? await pageMarkdown(address, locale) : null
  if (body === null) return new Response(null, { status: 404 })
  return new Response(body, {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      Link: `<${ORIGIN}${address}>; rel="canonical"`,
      Vary: "Accept, Accept-Language, Cookie",
    },
  })
}
