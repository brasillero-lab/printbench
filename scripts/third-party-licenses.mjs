import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { fileURLToPath } from "node:url"

const BUNDLED_FONTS = [
  {
    name: "Atkinson Hyperlegible Bold",
    version: "1.006",
    license: "OFL-1.1",
    copyright: "Copyright (c) 2020 Braille Institute of America",
    source: "https://github.com/googlefonts/atkinson-hyperlegible",
    licensePath: "src/shared/text/fonts/OFL-AtkinsonHyperlegible.txt",
  },
  {
    name: "Barlow Condensed Bold",
    version: "1.4",
    license: "OFL-1.1",
    copyright: "Copyright (c) 2017 The Barlow Project Authors",
    source: "https://github.com/jpt/barlow",
    licensePath: "src/shared/text/fonts/OFL-BarlowCondensed.txt",
  },
]

export function normalizeRepoUrl(raw) {
  const value = typeof raw === "string" ? raw : raw?.url
  if (!value) return null
  if (/^https?:\/\//i.test(value)) {
    return value.replace(/\.git$/i, "")
  }
  if (/^git\+https?:\/\//i.test(value)) {
    return value.replace(/^git\+/i, "").replace(/\.git$/i, "")
  }
  if (/^git:\/\//i.test(value)) {
    return value.replace(/^git:\/\//i, "https://").replace(/\.git$/i, "")
  }
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value)) {
    return `https://github.com/${value}`
  }
  return null
}

export function extractCopyrights(licenseText) {
  const lines = []
  for (const raw of licenseText.split(/\r?\n/)) {
    const line = raw.trim()
    // Match real attribution lines ("Copyright (c) ...", "Copyright © ...", "Copyright 2024 ..."), not license prose.
    if (!/^Copyright\s+(?:\(c\)|©|\d{4}\b)/i.test(line)) continue
    // Skip boilerplate placeholder lines in Apache-2.0 appendixes.
    if (/\[yyyy\]|\[name of copyright owner\]/i.test(line)) continue
    if (!lines.includes(line)) lines.push(line)
  }
  return lines
}

function readPackageLicense(depDir) {
  if (!existsSync(depDir)) return []
  const licenseFile = readdirSync(depDir)
    .filter((file) => /^(licen[cs]e|notice|copying)/i.test(file))
    .sort()[0]
  if (!licenseFile) return []
  return extractCopyrights(readFileSync(resolve(depDir, licenseFile), "utf8"))
}

export function collectNotices(rootDir) {
  const pkg = JSON.parse(readFileSync(resolve(rootDir, "package.json"), "utf8"))
  const deps = Object.keys(pkg.dependencies ?? {}).sort((a, b) => a.localeCompare(b))
  const packages = deps.map((name) => {
    const depDir = resolve(rootDir, "node_modules", name)
    const depPkg = JSON.parse(readFileSync(resolve(depDir, "package.json"), "utf8"))
    const license =
      typeof depPkg.license === "string"
        ? depPkg.license
        : depPkg.license?.type ?? "UNKNOWN"
    const source = normalizeRepoUrl(depPkg.repository) ?? normalizeRepoUrl(depPkg.homepage)
    const copyrights = readPackageLicense(depDir)
    return {
      name,
      version: depPkg.version,
      license,
      source,
      copyrights,
    }
  })

  for (const font of BUNDLED_FONTS) {
    const fullPath = resolve(rootDir, font.licensePath)
    if (!existsSync(fullPath)) {
      throw new Error(`Missing bundled font license file: ${font.licensePath}`)
    }
  }

  return { fonts: BUNDLED_FONTS, packages }
}

export function renderThirdPartyNotices({ fonts, packages }) {
  const lines = [
    "# Third-Party Licenses",
    "",
    "This file lists the licenses and attribution notices for the fonts and runtime npm packages bundled with printbench™.",
    "Regenerate after dependency changes with `pnpm licenses:sync` and verify with `pnpm licenses:check`.",
    "",
    "## Bundled fonts",
    "",
  ]

  for (const font of fonts) {
    lines.push(`- **${font.name} ${font.version}** — \`${font.license}\``)
    lines.push(`  - ${font.copyright}`)
    lines.push(`  - Source: ${font.source}`)
    lines.push(`  - Full license text: [\`${font.licensePath}\`](./${font.licensePath})`)
  }

  lines.push("", "## Runtime packages", "")

  for (const pkg of packages) {
    const heading = pkg.source
      ? `- **[${pkg.name}](${pkg.source})** \`${pkg.version}\` — \`${pkg.license}\``
      : `- **${pkg.name}** \`${pkg.version}\` — \`${pkg.license}\``
    lines.push(heading)
    for (const notice of pkg.copyrights) {
      lines.push(`  - ${notice}`)
    }
  }

  lines.push("")
  return lines.join("\n")
}

function main() {
  const rootDir = resolve(fileURLToPath(new URL("..", import.meta.url)))
  const outFile = resolve(rootDir, "THIRD_PARTY_LICENSES.md")
  const check = process.argv.includes("--check")
  const expected = renderThirdPartyNotices(collectNotices(rootDir))

  if (check) {
    const current = existsSync(outFile) ? readFileSync(outFile, "utf8") : ""
    if (current !== expected) {
      console.error("THIRD_PARTY_LICENSES.md is out of date. Run `pnpm licenses:sync`.")
      process.exit(1)
    }
    console.log("THIRD_PARTY_LICENSES.md is up to date.")
    return
  }

  writeFileSync(outFile, expected, "utf8")
  console.log("Updated THIRD_PARTY_LICENSES.md.")
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main()
}
