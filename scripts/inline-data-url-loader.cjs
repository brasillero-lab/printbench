// Gives `?inline` imports a base64 data URL default export, as Vite/Vitest do.
const MIME = { ".ttf": "font/ttf" }

module.exports = function inlineDataUrl(content) {
  const ext = this.resourcePath.slice(this.resourcePath.lastIndexOf(".")).toLowerCase()
  const mime = MIME[ext]
  if (!mime) throw new Error(`inline-data-url-loader: no MIME type for ${this.resourcePath}`)
  return `export default ${JSON.stringify(`data:${mime};base64,${content.toString("base64")}`)}\n`
}
module.exports.raw = true
