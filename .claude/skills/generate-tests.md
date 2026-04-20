# /generate-tests

Generate tests for AllUrBase code, automatically selecting the correct test harness based on which process boundary the code lives in.

## Usage

```
/generate-tests <file-path>           # Generate tests for a specific file
/generate-tests <directory>           # Generate tests for all files in a directory
/generate-tests --setup               # Bootstrap the test framework (first-time setup)
```

## First-Time Setup (`--setup`)

If the project has no test framework configured yet, bootstrap it:

1. **Install Vitest** (ESM/TypeScript-native, compatible with electron-vite):

   ```bash
   npm install -D vitest @vitest/coverage-v8
   ```

2. **Install process-specific test utilities**:

   ```bash
   # For renderer (Vue 3) tests
   npm install -D @vue/test-utils happy-dom

   # For main process (Electron) tests
   npm install -D vitest-electron (if available) or mock electron APIs manually
   ```

3. **Create Vitest config** — Write `vitest.config.ts` at project root:

   ```typescript
   import { defineConfig } from 'vitest/config'
   import { resolve } from 'path'

   export default defineConfig({
     test: {
       include: ['src/**/*.test.ts'],
       environment: 'node' // default; overridden per-file for renderer tests
     },
     resolve: {
       alias: {
         '@shared': resolve(__dirname, 'src/shared'),
         '@renderer': resolve(__dirname, 'src/renderer/src')
       }
     }
   })
   ```

4. **Add npm script** — Edit `package.json`:

   ```json
   "test": "vitest run",
   "test:watch": "vitest"
   ```

5. **Report** — Confirm setup and suggest running `npm test` to verify.

## Test Generation Mode (file or directory)

### Steps

1. **Classify the target** — Determine which process boundary the file belongs to:

   | Path prefix                     | Process               | Test Environment           | Mocking Strategy                                                                 |
   | ------------------------------- | --------------------- | -------------------------- | -------------------------------------------------------------------------------- |
   | `src/main/`                     | Main (Node/Electron)  | `environment: 'node'`      | Mock `electron`, `ipcMain`, `BrowserWindow`, `node-pty`; real Node APIs          |
   | `src/preload/`                  | Preload (Bridge)      | `environment: 'node'`      | Mock `ipcRenderer`, `contextBridge`; verify method signatures                    |
   | `src/renderer/src/components/`  | Renderer (Vue)        | `environment: 'happy-dom'` | `@vue/test-utils` mount/shallowMount; mock `window.api`; stub Nuxt UI components |
   | `src/renderer/src/stores/`      | Renderer (Pinia)      | `environment: 'happy-dom'` | `createTestingPinia()`; mock `window.api`                                        |
   | `src/renderer/src/composables/` | Renderer (Composable) | `environment: 'happy-dom'` | Wrap in component or test directly; mock `window.api`                            |
   | `src/renderer/src/utils/`       | Renderer (Pure)       | `environment: 'node'`      | Minimal mocks — mostly pure functions                                            |
   | `src/shared/`                   | Shared (Pure)         | `environment: 'node'`      | No mocks needed — pure types and data                                            |

2. **Read the source file** — Understand:
   - Exported functions/classes/components
   - Dependencies (imports) that need mocking
   - Side effects (IPC calls, file I/O, DOM manipulation)
   - Edge cases visible from the code

3. **Generate the test file** — Place it adjacent to the source:
   - `src/main/services/SettingsService.ts` → `src/main/services/SettingsService.test.ts`
   - `src/renderer/src/components/FileExplorer.vue` → `src/renderer/src/components/FileExplorer.test.ts`

   ### Main Process Test Template

   ```typescript
   // @vitest-environment node
   import { describe, it, expect, vi, beforeEach } from 'vitest'

   // Mock Electron APIs before importing the module
   vi.mock('electron', () => ({
     ipcMain: { handle: vi.fn(), on: vi.fn() },
     BrowserWindow: vi.fn(),
     app: { getPath: vi.fn(() => '/mock/userData') }
   }))

   // Import after mocks are set up
   import { TestedModule } from './TestedModule'

   describe('TestedModule', () => {
     beforeEach(() => {
       vi.clearAllMocks()
     })
     // ... test cases
   })
   ```

   ### Vue Component Test Template

   ```typescript
   // @vitest-environment happy-dom
   import { describe, it, expect, vi } from 'vitest'
   import { mount } from '@vue/test-utils'
   import { createTestingPinia } from '@pinia/testing'
   import TestedComponent from './TestedComponent.vue'

   // Mock window.api
   const mockApi = {
     gitStatus: vi.fn().mockResolvedValue({ branch: 'main', isDirty: false })
     // ... other needed methods
   }
   Object.defineProperty(window, 'api', { value: mockApi, writable: true })

   describe('TestedComponent', () => {
     it('renders correctly', () => {
       const wrapper = mount(TestedComponent, {
         global: {
           plugins: [createTestingPinia()],
           stubs: {
             // Stub Nuxt UI components that aren't relevant to the test
             UButton: true,
             UCard: true
           }
         },
         props: {
           /* ... */
         }
       })
       expect(wrapper.exists()).toBe(true)
     })
   })
   ```

   ### Pinia Store Test Template

   ```typescript
   // @vitest-environment happy-dom
   import { describe, it, expect, vi, beforeEach } from 'vitest'
   import { setActivePinia, createPinia } from 'pinia'
   import { useTestedStore } from './testedStore'

   const mockApi = {
     /* ... */
   }
   Object.defineProperty(window, 'api', { value: mockApi, writable: true })

   describe('useTestedStore', () => {
     beforeEach(() => {
       setActivePinia(createPinia())
       vi.clearAllMocks()
     })
     // ... test cases
   })
   ```

   ### Shared/Pure Function Test Template

   ```typescript
   // @vitest-environment node
   import { describe, it, expect } from 'vitest'
   import { testedFunction } from './testedModule'

   describe('testedFunction', () => {
     it('handles base case', () => {
       expect(testedFunction(input)).toBe(expected)
     })
   })
   ```

4. **Generate meaningful test cases** — For each exported function/component:
   - **Happy path**: Normal usage with expected inputs
   - **Edge cases**: Empty inputs, boundary values, null/undefined
   - **Error paths**: What happens when dependencies fail (IPC rejects, API errors)
   - **For Vue components**: Rendering, prop reactivity, event emission, user interaction
   - **For stores**: State mutations, action side effects, getter derivations

5. **Verify** — Run `npm test -- --run <test-file-path>` to confirm tests pass.

6. **Report** — Show the test file path, number of test cases, and coverage summary.

## Notes

- This project currently has NO test infrastructure. If `/generate-tests --setup` hasn't been run, prompt the user to run it first.
- The `window.api` mock is the most critical mock for renderer tests — it replaces the entire Electron IPC surface.
- Nuxt UI components should be stubbed in unit tests (they have their own test suite). Only mount them in integration tests.
- For the `StreamParserService`, test with real Claude stream-json fixtures if available.
- Do not add `@pinia/testing` unless Pinia store tests are actually being generated.
- Prefer `shallowMount` over `mount` for component unit tests to isolate from child components.
