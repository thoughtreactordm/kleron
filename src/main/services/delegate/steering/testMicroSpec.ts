/**
 * The Kleron test-authoring micro-spec and the DOM-test mount helper path:
 * applied only in a project that has the helper (this repo), never elsewhere.
 */
import { isDomTestPath, projectRelativePath, promptPathHints } from './policy'

export const KLERON_MOUNT_TS_PATH = 'src/renderer/src/__tests__/mount.ts'

export const KLERON_TEST_MICRO_SPEC =
  'Kleron test rules: (1) tests importing Vue, Pinia or Nuxt UI are `*.dom.test.ts` with ' +
  '`// @vitest-environment happy-dom` on line 1; pure logic tests are `*.test.ts`. ' +
  '(2) `mountInApp(Comp, ...)` wraps Comp in the app host: assert via ' +
  '`wrapper.findComponent(Comp).emitted(...)`, never `wrapper.emitted(...)`; mount a fresh ' +
  'instance per prop state instead of setProps on the host wrapper; call `stubWindowApi()` ' +
  'in beforeEach and clear `document.body` in afterEach. (3) UModal/UPopover teleport to ' +
  'document.body; under fake timers, flush with `vi.runAllTimersAsync()` and nextTick after ' +
  'opening them. (4) Explicit return types on every function, no `as any`, no inline ' +
  'defineComponent wrappers. (5) Single quotes, no semicolons, 2-space indent. ' +
  '(6) Keep the file about 90–130 lines. (7) When the mount helper is preloaded above, do ' +
  'not read other files to learn its imports. (8) Declare mock spies inside `vi.hoisted` before ' +
  '`vi.mock(...)`.'

export function mountPreloadFiles(opts: {
  files?: readonly string[]
  prompt: string
  microSpec?: string
  mountExists: boolean
  projectPath?: string
}): string[] | undefined {
  if (opts.microSpec !== 'kleron-tests' || !opts.mountExists) return undefined
  if (!promptPathHints(opts.prompt, opts.projectPath).some(isDomTestPath)) return undefined
  const files = [...(opts.files ?? [])]
  if (files.some((f) => projectRelativePath(f, opts.projectPath) === KLERON_MOUNT_TS_PATH))
    return undefined
  return [...files, KLERON_MOUNT_TS_PATH]
}
