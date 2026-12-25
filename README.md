# printbench™

printbench™ is a local-first workbench for parametric 3D printing, available at [printbench.dev](https://printbench.dev). It has no accounts, and no part is ever built on a server: your browser builds every part in a Web Worker using Manifold WASM and shows a live 3D preview.

The library at `/` includes six tools:

- [Gridfinity](src/tools/gridfinity/AGENTS.md) generates bins, baseplates, lids and drawer chests at `/gridfinity/`.
  - [Porta-carregadores](src/tools/gridfinity/chargers/AGENTS.md) at `/gridfinity/porta-carregadores/` combines up to 100 charger plug holders (10 × 10) in one block. Pick a plug type and rotation per cell. The example chargers appear only in the preview. The fit is in beta pending test prints.
- [Braço de sofá](src/tools/sofa/AGENTS.md) generates a cup holder tray and print-in-place hinged flaps at `/sofa/`.
- [openGrid](src/tools/opengrid/AGENTS.md) generates wall boards, snaps, edge pegs and a fit test kit at `/opengrid/`.
- [Painel perfurado](src/tools/skadis/AGENTS.md) generates hooks, cups, shelves and fit test pieces for SKÅDIS pegboards at `/painel/`. It stays in beta until test prints confirm the fit.
- [Móveis](src/tools/furniture/AGENTS.md) generates furniture parts at `/moveis/`. Its first part is a drawer pull fixed with screws or heat-set inserts, with the hole depth taken from the chosen screw.
  - [Porta-cabos](src/tools/cables/AGENTS.md) at `/moveis/porta-cabos/` arranges cables in hollow or solid fins and mounts with tape or screws. The fit is in beta pending test prints.
- [Letras](src/tools/sign/AGENTS.md) generates parts made of text at `/letras/`. Its first part is a sign with loose or joined letters, on a plate or standing on a desk base. It is in beta pending test prints.
  - [Chaveiro](src/tools/keychain/AGENTS.md) at `/letras/chaveiro/` raises a name on a backing that follows the letters, with a hole for the ring. It is in beta pending test prints.

## Export

3MF is the default format. It stores units in millimetres and gives each printable object a name. STL is available for older slicers. Both formats use certified, watertight meshes.

## Sets

- In Gridfinity, "Conjunto" groups parts and quantities. You can export one 3MF or a ZIP with one 3MF per bed. The browser stores the set locally. You can also save and reopen it as a JSON file.
- In Braço de sofá, "Conjunto" exports a tray and two hinged flaps on one bed in a single 3MF.

## Docs

- [Documentation index](docs/README.md) lists all shared guides.
- [Principles](docs/principles.md) defines shared product, validation, export, preview, interface and geometry rules.
- [Glossary](docs/glossary.md) maps English and Portuguese (UI) terminology across every tool.
- [Interface conventions](docs/design-system.md) cover layout, interaction and accessibility.
- [Performance](docs/performance.md) explains the targets and measurements.
- [Roadmap](docs/roadmap.md) lists the backlog and features currently out of scope.
- [The agent guide](AGENTS.md) describes the module boundaries and required checks.

## Development

Development requires Node 24 and pnpm.

```sh
pnpm install
pnpm dev            # Serve the library at localhost:5173.
pnpm lint           # Run ESLint.
pnpm typecheck      # Run Next.js typegen and tsc.
pnpm test           # Run the test suite for pull requests.
pnpm build          # Write the production build to .next/.
pnpm preview        # Serve the build with next start. Use --port to change the port.
pnpm bench          # Check performance budgets in Node.
pnpm licenses:check # Verify THIRD_PARTY_LICENSES.md matches bundled packages.
```

The site runs as a Next.js server, because the language proxy picks pt-BR or English for each request and `/mcp/` answers AI agents that search the generators. For Hostinger, deploy it as a Node.js app with the build command `pnpm run build:hostinger` and the output directory `.next`. This build uses Webpack so it can run with the WebAssembly version of SWC. The default build and development server use Turbopack.

## Contributing

We have limited review capacity. Bug reports and focused bug fixes are welcome; new tool proposals and feature ideas go to [Ideas discussions](https://github.com/brasillero-lab/printbench/discussions/categories/ideas) with reference measurements and tolerances. Read [CONTRIBUTING.md](./CONTRIBUTING.md) before opening an issue or PR.

## Security

Report security vulnerabilities privately through [GitHub Security Advisories](https://github.com/brasillero-lab/printbench/security/advisories/new). See [SECURITY.md](./SECURITY.md) for the security model and scope.

## License

The source code in this repository is licensed under the [MIT License](./LICENSE).

## Trademarks and forks

The [MIT License](./LICENSE) applies **only to the source code**. It does not grant any rights to the **printbench™** name (INPI trademark application nº 946371660, class 42), icon, domain (`printbench.dev`), or branding. Any public fork, redistributed build, or derivative website must use its own branding and make it unmistakably clear that it is unofficial. See [TRADEMARK.md](./TRADEMARK.md) for the full policy.

## Third-party notices

Notices for bundled packages and fonts live in [THIRD_PARTY_LICENSES.md](./THIRD_PARTY_LICENSES.md).
