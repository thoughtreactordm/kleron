import { describe, expect, it, vi } from 'vitest'
import type { CheckRunnerDeps } from '../CheckRunner'

const h = vi.hoisted(() => ({ deps: null as unknown }))

vi.mock('electron', () => ({ app: { getPath: () => '' } }))
vi.mock('../../ChatDatabase', () => ({ getChatDatabase: () => null }))
vi.mock('../../delegate', () => ({ hostCompletion: async () => null }))
vi.mock('../../projectState', () => ({ getActiveRepoPath: () => null, getPmRoot: () => null }))
vi.mock('../../../platform/environment', () => ({
  buildAgentSpawnEnv: () => ({ PATH: '/nonexistent-bin' })
}))
vi.mock('../../../../shared/platform', () => ({ isWindows: () => false }))
vi.mock('../CheckRunner', () => ({
  CheckRunner: class {
    constructor(deps: unknown) {
      h.deps = deps
    }
  }
}))

await import('../index')
const resolveProgram = (h.deps as CheckRunnerDeps).resolveProgram!

describe('resolveProgram', () => {
  it.each([
    '. .venv/bin/activate && pytest',
    'source .venv/bin/activate && pytest',
    'if [ -f x ]; then npm test; fi',
    'for d in a b; do npm test; done',
    '! grep -r TODO src'
  ])('leaves `%s` to the shell', (command) => {
    expect(resolveProgram(command)).toBeUndefined()
  })

  it('still reports a missing program', () => {
    expect(resolveProgram('nosuchtool --run')).toBeNull()
  })
})
