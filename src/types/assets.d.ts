declare module "*.ttf?inline" {
  /** base64 data URL (Vitest built-in; the Turbopack rule in next.config.ts). */
  const dataUrl: string
  export default dataUrl
}
