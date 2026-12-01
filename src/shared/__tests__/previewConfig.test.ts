import { describe, expect, it } from 'vitest'
import { cleanEnv, normalizePreviewConfig, SECRET_ENV_KEY } from '../previewConfig'

const ids = (): (() => string) => {
  let n = 0
  return () => `id-${++n}`
}

describe('preview build config migration (WS45-5 PV3)', () => {
  it('gives legacy configs ids and maps the active name to its id', () => {
    const legacy = {
      configs: [
        { name: 'Dev Server', command: 'npm run dev' },
        { name: 'Storybook', command: 'npm run storybook', env: { PORT: '6006' } }
      ],
      activeConfig: 'Storybook'
    }
    const out = normalizePreviewConfig(legacy, ids())
    expect(out?.migrated).toBe(true)
    expect(out?.config.configs.map((c) => c.id)).toEqual(['id-1', 'id-2'])
    expect(out?.config.activeId).toBe('id-2')
    expect(out?.config.configs[1].env).toEqual({ PORT: '6006' })
  })

  it('falls back to the first config when the active name is gone', () => {
    const out = normalizePreviewConfig(
      { configs: [{ name: 'A', command: '' }], activeConfig: 'Missing' },
      ids()
    )
    expect(out?.config.activeId).toBe('id-1')
  })

  it('leaves a current file alone, so a rename keeps it active', () => {
    const current = {
      configs: [
        { id: 'a', name: 'Renamed', command: 'x' },
        { id: 'b', name: 'Other', command: 'y' }
      ],
      activeId: 'a'
    }
    const out = normalizePreviewConfig(current, ids())
    expect(out).toEqual({ config: current, migrated: false })
  })

  it('treats a file with no configs as unsaved', () => {
    expect(normalizePreviewConfig({ configs: [] }, ids())).toBeNull()
    expect(normalizePreviewConfig(null, ids())).toBeNull()
  })
})

describe('env editor helpers (PV6)', () => {
  it('drops blank keys', () => {
    expect(
      cleanEnv([
        { key: 'PORT', value: '3000' },
        { key: '  ', value: 'lost' },
        { key: 'API_KEY', value: 's3cret' }
      ])
    ).toEqual({ PORT: '3000', API_KEY: 's3cret' })
  })

  it('masks secret-looking keys only', () => {
    expect(
      ['API_KEY', 'GH_TOKEN', 'DB_PASSWORD', 'CLIENT_SECRET'].every((k) => SECRET_ENV_KEY.test(k))
    ).toBe(true)
    expect(SECRET_ENV_KEY.test('PORT')).toBe(false)
  })
})
