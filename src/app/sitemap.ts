import type { MetadataRoute } from "next"
import { pageDate } from "./[locale]/_site/pageDates"
import { ORIGIN, publicPaths } from "./[locale]/_site/site"

export default function sitemap(): MetadataRoute.Sitemap {
  return publicPaths.map((path) => ({ url: ORIGIN + path, lastModified: pageDate(path) }))
}
