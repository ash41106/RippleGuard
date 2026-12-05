# RippleGuard Custom UI

One Vite + React 18 package with two Forge Custom UI builds:

| Target | Source | Output (Forge resource) |
|---|---|---|
| Impact Radar issue panel | `src/issue-panel/` | `build/issue-panel` → `resource: issue-panel` |
| Global page (Portfolio, Simulator, Holds, Ledger, Settings, Sample data) | `src/global-page/` | `build/global-page` → `resource: global-page` |

Shared code is in `src/shared/`:
- `api.js`: the resolver client. It unwraps `{ ok, data }` and throws `RgError(code, message)`. It also provides `openUrl` / `navigateTo` through `router`.
- `theme.js`: dark mode.
- `mock.js`: the dev mock backend.
- `components/`: the design system and `BlastRadiusGraph`, which uses d3-force.

## Develop (mock mode)
```bash
npm install
npm run dev        # issue panel  → http://localhost:5173
npm run dev:page   # global page  → http://localhost:5174
```
Outside a Forge iframe, or with `?mock=1`, the UI uses `src/shared/mock.js` instead of `@forge/bridge`. The mock is a stateful fake backend for the EV-scooter scenario (ECO ENG-42, BC-X200 → BC-Y350) and follows the contract in `docs/ARCHITECTURE.md` §3/§5. A "MOCK DATA" pill marks the mode.

URL switches for screenshots:
- `?scenario=analyzed` (default). Other values: `no-analysis`, `not-eco`, `ready`, `tamper`, `error`, `empty`.
- `?theme=dark` or `?theme=light`. Without it, the OS preference is used.
- `?admin=0`: the Settings page becomes read-only.
- `?tab=risk` (issue panel): opens that tab. The values are `radar`, `risk`, `approvals`, `disposition`, `compliance` and `profile`.
- `#simulator` (global page): opens that page. The values are `portfolio`, `simulator`, `holds`, `ledger`, `settings` and `sample`.
- `?demo=1#simulator`: runs the example simulation.

## Build
```bash
npm run build      # = build:panel + build:page
```
Each output folder contains `index.html`, `assets/` and `icon.svg`. The icon is copied from `public/` because the manifest uses `resource:<key>;icon.svg`. Builds use `base: './'`.

## Constraints
- Zero egress: no CDNs, web fonts or network calls. Everything is bundled. Styles are in `src/shared/styles.css`, and inline styles are allowed (`unsafe-inline`).
- `@forge/bridge` is loaded lazily, because it throws on import outside Atlassian. In production it is pre-loaded at start-up by `enableTheme()`.
- Theming uses `var(--ds-*)` tokens with fallbacks. `view.theme.enable()` turns on dark mode.
- Reduced motion is respected: there are no ripple animations, and the graph layout is computed synchronously.
