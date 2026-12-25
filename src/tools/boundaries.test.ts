import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, posix, relative, resolve } from "node:path"
import ts from "typescript"
import { describe, expect, it } from "vitest"

interface ExtractedSpecifier {
  specifier: string
  line: number
}

interface Violation {
  file: string
  line: number
  specifier: string
  target: string
  reason: string
}

const SHARED_OR_SHELL_PREFIXES = ["src/shared/", "src/components/", "src/hooks/", "src/lib/", "src/types/"]
const VI_MOCK_METHODS = new Set(["mock", "doMock", "importActual", "importMock"])

function stringValue(node: ts.Node | undefined): string | null {
  if (!node) return null
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text
  return null
}

function isImportMetaUrl(node: ts.Node | undefined): boolean {
  if (!node || !ts.isPropertyAccessExpression(node)) return false
  if (node.name.text !== "url") return false
  return ts.isMetaProperty(node.expression) && node.expression.keywordToken === ts.SyntaxKind.ImportKeyword && node.expression.name.text === "meta"
}

function extractSpecifiers(filePath: string, sourceText: string): ExtractedSpecifier[] {
  // ScriptKind is inferred from the extension.
  const sf = ts.createSourceFile(filePath, sourceText, ts.ScriptTarget.Latest, false)
  const found: ExtractedSpecifier[] = []

  const record = (node: ts.Node, specifier: string) => {
    const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf))
    found.push({ specifier, line: line + 1 })
  }

  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const spec = stringValue(node.moduleSpecifier)
      if (spec !== null) record(node.moduleSpecifier!, spec)
    } else if (ts.isImportTypeNode(node)) {
      if (ts.isLiteralTypeNode(node.argument)) {
        const spec = stringValue(node.argument.literal)
        if (spec !== null) record(node.argument.literal, spec)
      }
    } else if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === "require")) {
        const spec = stringValue(node.arguments[0])
        if (spec !== null) record(node.arguments[0], spec)
      } else if (
        ts.isPropertyAccessExpression(node.expression) &&
        ts.isIdentifier(node.expression.expression) &&
        node.expression.expression.text === "vi" &&
        VI_MOCK_METHODS.has(node.expression.name.text)
      ) {
        const spec = stringValue(node.arguments[0])
        if (spec !== null) record(node.arguments[0], spec)
      }
    } else if (ts.isNewExpression(node)) {
      if (ts.isIdentifier(node.expression) && node.expression.text === "URL" && node.arguments && node.arguments.length >= 2) {
        const spec = stringValue(node.arguments[0])
        if (spec !== null && isImportMetaUrl(node.arguments[1])) record(node.arguments[0], spec)
      }
    }
    ts.forEachChild(node, visit)
  }

  visit(sf)
  return found
}

function resolveSpecifier(importer: string, rawSpecifier: string): string | null {
  const clean = rawSpecifier.split(/[?#]/, 1)[0]
  if (clean.startsWith("@/")) return posix.normalize(`src/${clean.slice(2)}`)
  if (clean.startsWith("./") || clean.startsWith("../")) return posix.normalize(posix.join(posix.dirname(importer), clean))
  return null
}

function toolName(path: string): string | null {
  // Also matches the tool root (`@/tools/x` resolves to its index).
  const match = /^src\/tools\/([^/]+)(?:\/|$)/.exec(path)
  return match ? match[1] : null
}

function isUnder(path: string, dir: string): boolean {
  return path === dir || path.startsWith(`${dir}/`)
}

function isSharedOrShell(path: string): boolean {
  return SHARED_OR_SHELL_PREFIXES.some((prefix) => path.startsWith(prefix))
}

function boundaryReason(importer: string, target: string): string | null {
  const importerTool = toolName(importer)
  if (importerTool) {
    const targetTool = toolName(target)
    if (targetTool && targetTool !== importerTool) return `tool "${importerTool}" cannot import tool "${targetTool}"`
    if (isUnder(target, "src/app")) return `tool "${importerTool}" cannot import from src/app/`
    return null
  }
  if (isSharedOrShell(importer)) {
    if (isUnder(target, "src/tools")) return "shared/shell code cannot import from src/tools/"
    if (isUnder(target, "src/app")) return "shared/shell code cannot import from src/app/"
  }
  return null
}

function findViolationsInSource(file: string, sourceText: string): Violation[] {
  const violations: Violation[] = []
  for (const { specifier, line } of extractSpecifiers(file, sourceText)) {
    const target = resolveSpecifier(file, specifier)
    if (!target) continue
    const reason = boundaryReason(file, target)
    if (reason) violations.push({ file, line, specifier, target, reason })
  }
  return violations
}

function collectSourceFiles(rootDir: string, dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) collectSourceFiles(rootDir, full, out)
    else if (/\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/.test(name)) out.push(relative(rootDir, full).split("\\").join("/"))
  }
  return out
}

describe("module boundaries", () => {
  it("cores and workers build Messages and never translate them", () => {
    const root = resolve(import.meta.dirname, "../..")
    const files = [
      ...collectSourceFiles(root, join(root, "src/tools")).filter((f) => /\/(core|worker)\//.test(f)),
      // The core and the worker that the parts made of text share. The rest of the folder is their editor.
      ...collectSourceFiles(root, join(root, "src/shared/lettering")).filter((f) => /\.ts$/.test(f) && !/\/use[A-Z]/.test(f)),
    ].filter((f) => !/\.test\.|\/(testText|textTesting)\.ts$/.test(f))
    expect(files.length).toBeGreaterThan(50)
    expect(files).toContain("src/shared/lettering/params.ts")
    const translating = files.flatMap((file) =>
      extractSpecifiers(file, readFileSync(join(root, file), "utf8"))
        .filter(({ specifier }) => /^(next-intl|use-intl)(\/|$)|(^|\/)messages\/|^@\/i18n\//.test(specifier))
        .map(({ specifier, line }) => `${file}:${line} ${specifier}`)
    )
    expect(translating).toEqual([])
  })

  it("enforces isolation between tools, shared/shell, and Next routes", () => {
    const repoRoot = resolve(import.meta.dirname, "../..")
    const files = collectSourceFiles(repoRoot, join(repoRoot, "src")).sort()
    expect(files.length).toBeGreaterThan(0)

    const violations: Violation[] = []
    for (const file of files) {
      const source = readFileSync(join(repoRoot, file), "utf8")
      violations.push(...findViolationsInSource(file, source))
    }

    const formatted = violations.map((v) => `${v.file}:${v.line} imports "${v.specifier}" -> ${v.target} (${v.reason})`).join("\n")
    expect(violations, formatted).toEqual([])
  })

  it("self-check: flags synthetic cross-tool, tool->app, and shared->tool imports", () => {
    const crossTool = findViolationsInSource(
      "src/tools/sofa/core/arm.ts",
      [
        `import { DEFAULT_BIN } from "@/tools/gridfinity/core/bin"`,
        `import type { PartSet } from "../../gridfinity/core/project/set"`,
        `export { buildBin } from "@/tools/gridfinity/core/bin"`,
        `const lazy = () => import("@/tools/gridfinity/worker/build")`,
        `vi.mock("@/tools/gridfinity/core/vase")`,
        `const u = new URL("../../gridfinity/worker/geometry.worker.ts", import.meta.url)`,
        `import layout from "@/app/layout"`,
        `const wasm = new URL("manifold-3d/manifold.wasm", import.meta.url)`,
        `import { formatNumber } from "@/shared/format"`,
        `export * from "@/tools/gridfinity"`,
        `type App = typeof import("@/app")`,
      ].join("\n")
    )
    expect(crossTool.map((v) => v.specifier)).toEqual([
      "@/tools/gridfinity/core/bin",
      "../../gridfinity/core/project/set",
      "@/tools/gridfinity/core/bin",
      "@/tools/gridfinity/worker/build",
      "@/tools/gridfinity/core/vase",
      "../../gridfinity/worker/geometry.worker.ts",
      "@/app/layout",
      "@/tools/gridfinity",
      "@/app",
    ])

    const scriptShell = findViolationsInSource(
      "src/lib/legacy.cjs",
      `const { buildBin } = require("../tools/gridfinity/core/bin")\nconst tools = require("@/tools")`
    )
    expect(scriptShell.map((v) => v.specifier)).toEqual(["../tools/gridfinity/core/bin", "@/tools"])

    const moduleShell = findViolationsInSource("src/hooks/x.mts", `export * from "../tools/gridfinity/ui/App"`)
    expect(moduleShell.map((v) => v.specifier)).toEqual(["../tools/gridfinity/ui/App"])

    const sharedToTool = findViolationsInSource(
      "src/shared/test/memoryStorage.ts",
      `import type { SetStorage } from "@/tools/gridfinity/core/project/set"\nimport { x } from "../format"`
    )
    expect(sharedToTool.map((v) => v.specifier)).toEqual(["@/tools/gridfinity/core/project/set"])

    const shellToTool = findViolationsInSource("src/components/Brand.tsx", `import { App } from "@/tools/gridfinity/ui/App"`)
    expect(shellToTool.map((v) => v.specifier)).toEqual(["@/tools/gridfinity/ui/App"])

    const routeToTool = findViolationsInSource("src/app/_library/Editor.tsx", `const App = () => import("@/tools/gridfinity/ui/App")`)
    expect(routeToTool).toEqual([])
  })
})
