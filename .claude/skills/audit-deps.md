# /audit-deps

Scan for deprecated or breaking API usage after dependency upgrades. Reads changelogs, identifies affected code, and proposes targeted fixes.

## Usage

```
/audit-deps                          # Audit all dependencies against current code
/audit-deps <package-name>           # Audit a specific package upgrade
/audit-deps --after-upgrade          # Audit changes since last package-lock update
```

## Steps

1. **Identify what changed** — Determine which packages to audit:

   ### Full audit (no arguments)
   - Read `package.json` for all dependencies and devDependencies
   - Focus on the high-risk packages that have complex APIs:
     - `@nuxt/ui` — component props, slots, composables
     - `electron` — main process APIs, IPC changes
     - `tailwindcss` — utility class changes, config format
     - `vue` — composition API changes, compiler changes
     - `xterm` — terminal API changes
     - `monaco-editor` — editor API, theme API changes
     - `pinia` — store API changes
     - `vue-router` — routing API changes
     - `electron-vite` — build config changes

   ### Specific package (`/audit-deps @nuxt/ui`)
   - Focus on just that package

   ### After upgrade (`--after-upgrade`)
   - Run `git diff HEAD package-lock.json` to identify which packages changed versions
   - Focus audit on those packages

2. **Read changelogs and migration guides** — For each target package:
   - Search the web for `<package> changelog` or `<package> migration guide`
   - For `@nuxt/ui`, use `mcp__nuxt-ui-remote` tools:
     - `get-migration-guide` for breaking changes
     - `list-components` to check for removed/renamed components
   - Identify:
     - **Breaking changes**: API removals, renames, behavior changes
     - **Deprecations**: APIs that still work but will be removed
     - **New APIs**: Replacements for deprecated features

3. **Scan the codebase for affected patterns** — For each breaking change or deprecation:

   ### Nuxt UI specific scans
   - Grep `src/renderer/` for affected component names (renamed or removed)
   - Grep for deprecated props (e.g. if `color` prop was renamed to `variant`)
   - Grep for deprecated slot names
   - Grep for deprecated composable imports
   - Check `electron.vite.config.ts` for Nuxt UI plugin config changes

   ### Electron specific scans
   - Grep `src/main/` for deprecated Electron APIs
   - Check `ipcMain.handle` / `ipcMain.on` for changed signatures
   - Check `BrowserWindow` constructor options
   - Check `app` lifecycle events
   - Check `contextBridge` API changes

   ### Tailwind specific scans
   - Grep for removed/renamed utility classes in `.vue` and `.css` files
   - Check `tailwind.config` format changes
   - Check `@apply` directives for deprecated utilities
   - Check `main.css` for CSS custom property changes

   ### Monaco specific scans
   - Grep `src/renderer/src/monaco.ts` for deprecated API calls
   - Check theme definition format (`IStandaloneThemeData`)
   - Check editor options that may have changed
   - Check `defineTheme` / `setTheme` API stability

   ### xterm specific scans
   - Grep for deprecated `Terminal` constructor options
   - Check addon API changes (`FitAddon`, `WebLinksAddon`, etc.)
   - Check `ITheme` interface changes

4. **Classify findings** — For each affected code location:

   | Severity        | Description                               | Action                  |
   | --------------- | ----------------------------------------- | ----------------------- |
   | **Breaking**    | Code will fail at runtime or compile time | Must fix before upgrade |
   | **Deprecation** | Code works but uses deprecated API        | Should fix soon         |
   | **Style**       | New preferred pattern available           | Nice to have            |

5. **Generate fixes** — For each finding, produce:
   - File path and line number
   - Current code (the deprecated/breaking pattern)
   - Proposed replacement code
   - Confidence level (high if changelog is explicit, medium if inferred)

6. **Report** — Present findings grouped by severity:

   ```
   Dependency Audit Results
   ════════════════════════

   @nuxt/ui 4.4.0 → 4.5.1
   ────────────────────────
   BREAKING: USelect `value-key` prop renamed to `value-attribute`
     src/renderer/src/views/Settings.vue:234  value-key="value"
     src/renderer/src/components/SpecToolbar.vue:87  value-key="value"
     → Replace with value-attribute="value"

   DEPRECATION: useToast() `timeout` option renamed to `duration`
     src/renderer/src/composables/useKickoff.ts:45  timeout: 3000
     → Replace with duration: 3000

   electron 38.0.0 → 39.2.6
   ─────────────────────────
   No breaking changes affecting this codebase. ✓

   Summary: 2 breaking, 1 deprecation, 0 style
   ```

7. **Offer to apply fixes** — If the user approves:
   - Apply all breaking fixes automatically
   - Apply deprecation fixes with confirmation
   - Run `npm run typecheck` after applying
   - Run `npm run lint` to catch any formatting issues
   - Do NOT upgrade the packages themselves — this skill only fixes code after an upgrade

## Notes

- This skill audits CODE for compatibility — it does not run `npm update` or modify `package.json`
- For `@nuxt/ui`, always prefer the `mcp__nuxt-ui-remote` MCP tools over web search for API verification — they reflect the exact version installed
- The standalone Vue 3 usage of `@nuxt/ui` means some Nuxt-specific breaking changes (SSR, auto-imports, `nuxt.config`) won't apply — skip those
- `electron-vite` wraps both Electron and Vite — check both changelogs when it upgrades
- For Tailwind v4.x, class changes are rare but config format changes are significant — focus on `electron.vite.config.ts` plugin options
- When confidence is medium or low, flag the finding but don't auto-fix — present it for human review
