// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { headlessCommandEnv } from '../AntigravityServerManager'

describe('headlessCommandEnv', () => {
  it('refuses unconfirmed npx installs and leaves CI unset', () => {
    const result = headlessCommandEnv({})
    expect(result.CI).toBeUndefined()
    expect(result.npm_config_yes).toBe('false')
    expect(result.DEBIAN_FRONTEND).toBe('noninteractive')
  })

  it('preserves existing environment keys such as PATH', () => {
    const base = {
      PATH: '/usr/bin:/bin',
      HOME: '/home/user',
      CUSTOM_VAR: 'custom_value'
    }
    const result = headlessCommandEnv(base)
    expect(result.PATH).toBe('/usr/bin:/bin')
    expect(result.HOME).toBe('/home/user')
    expect(result.CUSTOM_VAR).toBe('custom_value')
    expect(result.CI).toBeUndefined()
    expect(result.npm_config_yes).toBe('false')
    expect(result.DEBIAN_FRONTEND).toBe('noninteractive')
  })

  it('does not mutate the input environment object', () => {
    const base: NodeJS.ProcessEnv = Object.freeze({
      PATH: '/usr/local/bin',
      USER: 'testuser'
    })
    const baseCopy = { ...base }

    const result = headlessCommandEnv(base)

    expect(base).toEqual(baseCopy)
    expect(result).not.toBe(base)
    expect('CI' in base).toBe(false)
    expect('npm_config_yes' in base).toBe(false)
    expect('DEBIAN_FRONTEND' in base).toBe(false)
  })
})
