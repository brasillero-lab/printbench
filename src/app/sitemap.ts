import type { MetadataRoute } from "next"
import { ORIGIN, publicPaths } from "./[locale]/_site/site"

export default function sitemap(): MetadataRoute.Sitemap {
  return publicPaths.map((path) => ({ url: ORIGIN + path }))
}
