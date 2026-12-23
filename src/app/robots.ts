import type { MetadataRoute } from "next"
import { ORIGIN } from "./[locale]/_site/site"

export default function robots(): MetadataRoute.Robots {
  return {
    // Search and answers from the site's content are welcome; training models on it is not.
    rules: { userAgent: "*", allow: "/", other: { "Content-Signal": "search=yes, ai-input=yes, ai-train=no" } },
    sitemap: `${ORIGIN}/sitemap.xml`,
  }
}
