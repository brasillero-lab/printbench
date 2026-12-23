import { pageMarkdown } from "../[locale]/_site/markdown"

export const dynamic = "force-static"

export async function GET() {
  return new Response(await pageMarkdown("/", "en"), {
    // As Next sends robots.txt and sitemap.xml: its default here would let the CDN keep the file for a year.
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=0, must-revalidate" },
  })
}
