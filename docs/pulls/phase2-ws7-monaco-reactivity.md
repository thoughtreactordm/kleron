# phase2/ws7-monaco-reactivity

## Summary

- Add Editor settings section (font family, font size, color theme) persisted via `electron-store`
- Wire Monaco theme and font options reactively to editor settings using a shared `useEditorSettings` composable
- Integrate 54 community themes from `monaco-themes` with lazy loading — themes are fetched on demand via `import.meta.glob` and registered once before applying
- Fix `CodeTab` to bind `:theme` reactively instead of the hardcoded `"vs-dark"` that was silently overriding `setTheme`
- Fix `themelist.json` import path to use a relative `node_modules` path (package `exports` map blocks the bare specifier)

## Changed files

| File                                                | Change                                                                                                                                                                       |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/renderer/src/composables/useEditorSettings.ts` | New composable — module-level shared refs for `fontFamily`, `fontSize`, `theme`; loads from and persists to `settings.editor` store key; debounces font-family writes        |
| `src/renderer/src/monaco.ts`                        | `applyMonacoTheme(id)` — lazy-loads + defines community themes before calling `setTheme`; exports `MONACO_THEMES` list (built-ins first, then community themes alpha-sorted) |
| `src/renderer/src/stores/code.ts`                   | `registerEditor` / `unregisterEditor` — maintain a `Map` of live editor instances outside Pinia state; `applyFontOptions` — pushes font updates to all open editors          |
| `src/renderer/src/components/code/CodeTab.vue`      | Bind `:theme` and font options from `useEditorSettings`; call `registerEditor` on mount, `unregisterEditor` on unmount                                                       |
| `src/renderer/src/views/Settings.vue`               | Editor section with `UInput` for font family/size and `USelect` for color theme                                                                                              |
| `src/renderer/src/App.vue`                          | Load editor settings and watch `theme` to call `applyMonacoTheme` globally                                                                                                   |
| `package.json` / `package-lock.json`                | Add `monaco-themes` dependency                                                                                                                                               |

## Test plan

- [ ] Open Settings → Editor; verify font family, font size, and color theme controls appear
- [ ] Change font size — editor updates immediately in all open tabs
- [ ] Change font family — editor updates after ~300 ms debounce
- [ ] Cycle through several community themes (e.g. Dracula, Monokai, Solarized Dark) — editor re-themes without page reload
- [ ] Reload the app — settings survive across sessions (electron-store persistence)
- [ ] Open multiple code tabs simultaneously — all tabs respond to a single settings change
- [ ] Confirm built-in themes (Dark, Light, High Contrast) still work correctly
