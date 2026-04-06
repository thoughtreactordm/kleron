# /scaffold-component

Generate a new Vue component following AllUrBase project conventions, with Nuxt UI API verification.

## Usage

```
/scaffold-component <ComponentName>
/scaffold-component <path/ComponentName>
```

Examples:
```
/scaffold-component StatusBadge
/scaffold-component timeline/RunSummary
```

## Steps

1. **Gather requirements** — Ask the user:
   - **What does this component do?** (one-line purpose)
   - **Which Nuxt UI components will it use?** (e.g. UButton, UCard, UBadge)
   - **Props** — what data does it receive? (names + types)
   - **Emits** — what events does it fire? (names + payload types)
   - **Store dependencies** — does it need any Pinia stores? (e.g. useTerminalStore, useAppStore)
   - **IPC calls** — does it call `window.api.*` directly or through a composable?

2. **Verify Nuxt UI APIs** — For each Nuxt UI component the user mentioned, use `mcp__nuxt-ui-remote` tools to look up:
   - Available props, their types, and defaults (`get-component-metadata`)
   - Slot names and their scoped data (`get-component`)
   - Relevant examples (`get-example`)
   
   Flag any prop or slot the user assumed that doesn't exist. Suggest alternatives.

3. **Determine file path** — Resolve the target path:
   - If a path prefix was given (e.g. `timeline/RunSummary`), place under `src/renderer/src/components/timeline/RunSummary.vue`
   - If just a name, place directly under `src/renderer/src/components/<Name>.vue`
   - Verify the parent directory exists; create it if needed

4. **Generate the component** — Write a `.vue` file following these conventions:

   ```vue
   <script setup lang="ts">
   // 1. Type imports first
   import type { SomeType } from '@renderer/types/someType'

   // 2. Store/composable imports
   import { useSomeStore } from '@renderer/stores/someStore'

   // 3. Props (TypeScript generic syntax)
   defineProps<{
     propName: PropType
   }>()

   // 4. Emits (TypeScript generic syntax)
   const emit = defineEmits<{
     (e: 'eventName', payload: PayloadType): void
   }>()

   // 5. Store/composable usage
   const store = useSomeStore()

   // 6. Reactive state (refs, computed)
   // 7. Methods
   // 8. Lifecycle hooks
   </script>

   <template>
     <!-- Single root element preferred but not required (Vue 3 fragments OK) -->
     <!-- Tailwind utility classes for styling -->
     <!-- Nuxt UI components are globally registered, no import needed -->
   </template>
   ```

   Key conventions:
   - Always `<script setup lang="ts">` — never Options API
   - Nuxt UI components are **globally auto-registered** — do NOT import them
   - Global composables (`useToast`, `defineShortcuts`) are **auto-imported** — do NOT import them
   - Use `@renderer/` alias for renderer-internal imports
   - Use `@shared/` alias for shared type imports
   - Tailwind classes directly in template — no `<style>` block unless truly necessary
   - Keep components focused and single-responsibility

5. **Verify compilation** — Run `npm run typecheck:web` to ensure the new component compiles.

6. **Report** — Show the user the generated file path and a brief summary of what was created.

## Notes

- Nuxt UI components (UButton, UCard, etc.) are registered as a Vue plugin — they don't need explicit imports in each component
- Auto-imported composables include: `useToast()`, `defineShortcuts()`, `useAppConfig()`
- Path aliases: `@renderer` → `src/renderer/src`, `@shared` → `src/shared`
- This project is dark-mode only — do not add light mode styles
- The component library is `@nuxt/ui` v4.5 used standalone in Vue 3, NOT inside the Nuxt meta-framework
- Always verify Nuxt UI component APIs via `mcp__nuxt-ui-remote` before generating markup — do not assume props or slots
