# Code Conventions

## Style & Formatting

- **Formatter**: Prettier via `@electron-toolkit/eslint-config-prettier`
- **Linter**: ESLint flat config (`eslint.config.mjs`) — extends `@electron-toolkit/eslint-config-ts` + `eslint-plugin-vue` flat/recommended
- **Indentation**: 2 spaces (Prettier default)
- **Quotes**: Single quotes (inferred from Prettier + no override)
- **Vue `<script>` lang**: Always `lang="ts"` — enforced by `vue/block-lang` ESLint rule
- **Disabled rules**: `no-undef` (off), `vue/require-default-prop` (off), `vue/multi-word-component-names` (off)
- **`@typescript-eslint/no-explicit-any`**: Allowed via inline `eslint-disable-next-line` comments where casts are necessary

## Naming

- **Files**: `camelCase.ts` for composables/utils/stores; `PascalCase.vue` for components; `camelCase.ts` for types
- **Components**: PascalCase filenames, referenced in templates as PascalCase (`<FileExplorer />`, `<TerminalPanel />`)
- **Stores**: `use{Name}Store` (e.g., `useAppStore`, `useTerminalStore`, `useSettingsStore`)
- **Composables**: `use{Name}` (e.g., `useFileSystem`, `useThemeSync`, `useCommandRegistry`)
- **Types**: PascalCase interfaces/types in `src/renderer/src/types/` — one domain per file (`project.ts`, `git.ts`, `terminal.ts`, etc.)
- **IPC handlers**: grouped by domain in `src/main/ipc/` — `gitHandlers.ts`, `settingsHandlers.ts`, `storeHandlers.ts`

## Patterns

### Pinia Stores (Options API style)

```ts
export const useAppStore = defineStore('app', {
  state: () => ({ ... }),
  actions: {
    async doSomething(): Promise<void> { ... }
  }
})
```

### Vue 3 Composables

```ts
export function useMyComposable(): { ... } {
  const data = ref(...)
  function doThing(): void { ... }
  return { data, doThing }
}
```

### IPC Bridge Pattern

Renderer calls `window.api.{method}()` (typed via `src/preload/index.d.ts`), never imports from main directly.

### `<script setup lang="ts">` in Vue SFCs

All components use `<script setup lang="ts">`. Props/emits defined with `defineProps<{...}>()` / `defineEmits<{...}>()`.

### Shared Types

Cross-process types (settings schema, command definitions, shortcuts, menu schema) live in `src/shared/` and are imported via `@shared/` alias.

## Error Handling

- Async IPC calls use `try/catch` in main process handlers
- Renderer calls generally use `.catch()` or `try/catch` where errors should surface to UI
- Errors from `window.api.*` are typically propagated as thrown exceptions (not structured error objects)
- No global renderer error boundary — errors in async flows may be silent unless explicitly caught

## TypeScript

- **Strict mode**: On (`@electron-toolkit/eslint-config-ts` includes TS strict rules)
- **`any` casts**: Used sparingly with `eslint-disable-next-line` comment; preferred only at type boundaries
- **Explicit return types**: Functions that are part of public composable/store API typically annotate return types
- **`type` imports**: Used for type-only imports (e.g., `import type { Project } from '../types'`)
- **Path aliases**: `@shared/` → `src/shared/`, configured in `electron-vite` + `tsconfig.json`
