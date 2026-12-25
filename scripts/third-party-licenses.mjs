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
  {
    name: "Fredoka Bold",
    version: "2.001",
    license: "OFL-1.1",
    copyright: "Copyright 2016 The Fredoka Project Authors",
    source: "https://github.com/googlefonts/Fredoka-One",
    licensePath: "src/shared/text/fonts/OFL-Fredoka.txt",
  },
  {
    name: "Chewy",
    version: "1.001",
    license: "Apache-2.0",
    copyright: "Copyright (c) 2010 by Font Diner, Inc DBA Sideshow",
    source: "https://github.com/googlefonts/chewy",
    licensePath: "src/shared/text/fonts/LICENSE-Chewy.txt",
  },
  {
    name: "Lilita One",
    version: "1.002",
    license: "OFL-1.1",
    copyright: "Copyright (c) 2011 Juan Montoreano",
    source: "https://github.com/googlefonts/lilitaone",
    licensePath: "src/shared/text/fonts/OFL-LilitaOne.txt",
  },
  {
    name: "Righteous",
    version: "1.000",
    license: "OFL-1.1",
    copyright: "Copyright (c) 2011 by Brian J. Bonislawsky DBA Astigmatic (AOETI)",
    source: "https://github.com/google/fonts/tree/main/ofl/righteous",
    licensePath: "src/shared/text/fonts/OFL-Righteous.txt",
  },
  {
    name: "Bungee",
    version: "2.000",
    license: "OFL-1.1",
    copyright: "Copyright 2023 The Bungee Project Authors",
    source: "https://github.com/djrrb/Bungee",
    licensePath: "src/shared/text/fonts/OFL-Bungee.txt",
  },
  {
    name: "Alfa Slab One",
    version: "2.000",
    license: "OFL-1.1",
    copyright: "Copyright 2016 The Alfa Slab One Project Authors",
    source: "https://github.com/googlefonts/alfaslabone",
    licensePath: "src/shared/text/fonts/OFL-AlfaSlabOne.txt",
  },
  {
    name: "Anton",
    version: "2.116",
    license: "OFL-1.1",
    copyright: "Copyright 2020 The Anton Project Authors",
    source: "https://github.com/googlefonts/AntonFont",
    licensePath: "src/shared/text/fonts/OFL-Anton.txt",
  },
  {
    name: "Pacifico",
    version: "3.001",
    license: "OFL-1.1",
    copyright: "Copyright 2018 The Pacifico Project Authors",
    source: "https://github.com/googlefonts/Pacifico",
    licensePath: "src/shared/text/fonts/OFL-Pacifico.txt",
  },
  {
    name: "Oleo Script Bold",
    version: "1.002",
    license: "OFL-1.1",
    copyright: "Copyright (c) 2012, Soytutype",
    source: "https://github.com/googlefonts/oleoscript",
    licensePath: "src/shared/text/fonts/OFL-OleoScript.txt",
  },
  {
    name: "Bangers",
    version: "2.100",
    license: "OFL-1.1",
    copyright: "Copyright 2010 The Bangers Project Authors",
    source: "https://github.com/googlefonts/bangers",
    licensePath: "src/shared/text/fonts/OFL-Bangers.txt",
  },
  {
    name: "Lora Bold",
    version: "3.021",
    license: "OFL-1.1",
    copyright: "Copyright 2011 The Lora Project Authors",
    source: "https://github.com/cyrealtype/Lora-Cyrillic",
    licensePath: "src/shared/text/fonts/OFL-Lora.txt",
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
