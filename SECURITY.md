# Security Policy

## Reporting a vulnerability

Report security vulnerabilities privately using [GitHub Private Vulnerability Reporting](https://github.com/brasillero-lab/printbench/security/advisories/new).

Please do not open public issues, discussions, or pull requests describing an unpatched security vulnerability. Include steps to reproduce, the affected files or workflow, and the expected impact.

## Security model

printbench™ is a web application whose work happens in the browser. All 3D geometry is constructed locally in the user's browser inside a Web Worker running Manifold WASM. The server sends the pages and answers `/mcp/`, a public read-only MCP endpoint that searches the list of generators and stores nothing. There is no user account system, no remote database, and no telemetry.

## What counts as a security vulnerability

1. **Client-side code execution (XSS / script injection):** untrusted input from URLs, imported JSON sets or part snapshots, font data, or UI state executing script in the app's origin.
2. **Untrusted file import abuse:** crafted `.json` set or snapshot files bypassing schema validation, causing prototype pollution, or bypassing documented import budgets (such as entry limits) to exhaust memory or freeze the browser beyond intended validation bounds.
3. **CI and workflow supply-chain flaws:** GitHub Actions workflows with write permissions (such as `pull_request_target`) executing untrusted PR code, checking out untrusted scripts, or exposing repository tokens.
4. **Shipped dependency vulnerabilities:** exploitable flaws in runtime packages sent to the browser or run by the Next.js server.
5. **The MCP endpoint:** a request to `/mcp/` that runs code, reads anything beyond the public list of generators, or takes the site down with little effort.

## Intended behavior (not vulnerabilities)

- **Browser-local storage:** saved drafts, sets, favorites, and bed preferences live in `localStorage` and `sessionStorage` in the user's own browser profile. Access by someone who already controls that browser profile or device is not a boundary crossing.
- **Heavy user-chosen parameters:** selecting extreme dimensions or high-detail parameters in the UI can be slow in the browser; that is a performance or validation bug rather than a security vulnerability unless an untrusted imported file bypasses validation budgets.
- **Development-only configuration:** `PRINTBENCH_DEV_ORIGINS` in `.env.local` applies only to the local Next.js dev server and has no effect on the production build.
- **External links:** outbound links (such as documentation references and the optional support link) open in a new tab with `rel="noopener noreferrer"`.

## Triaging and fixing reports

- Verify reports against the current `main` branch.
- Treat attached reproduction files (`.json`, `.3mf`, `.stl`, scripts) as untrusted and inspect them in an isolated directory before running anything.
- Keep details of confirmed vulnerabilities out of public commits and PRs until a fix is ready to publish.
