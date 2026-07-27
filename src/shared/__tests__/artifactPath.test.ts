import { describe, it, expect } from 'vitest'
import { parseArtifactPath } from '../artifacts'

const ID = '01kydzr2hz6wjc36g1v1dftnw2-kleron-feature-panel-overview'
const ROOT = `/home/me/proj/.kleron/artifacts/${ID}`

describe('parseArtifactPath', () => {
  it('matches the artifact directory itself, with or without a trailing slash', () => {
    expect(parseArtifactPath(ROOT)).toEqual({ id: ID, version: null })
    expect(parseArtifactPath(`${ROOT}/`)).toEqual({ id: ID, version: null })
  })

  it('treats meta.json as the artifact at its latest version', () => {
    expect(parseArtifactPath(`${ROOT}/meta.json`)).toEqual({ id: ID, version: null })
  })

  it('pins the revision named by a version file, whatever its extension', () => {
    expect(parseArtifactPath(`${ROOT}/v1.html`)).toEqual({ id: ID, version: 1 })
    expect(parseArtifactPath(`${ROOT}/v12.mmd`)).toEqual({ id: ID, version: 12 })
    expect(parseArtifactPath(`${ROOT}/v3.md`)).toEqual({ id: ID, version: 3 })
  })

  it('accepts relative paths and windows separators', () => {
    expect(parseArtifactPath(`.kleron/artifacts/${ID}/v2.svg`)).toEqual({ id: ID, version: 2 })
    expect(parseArtifactPath(`C:\\proj\\.kleron\\artifacts\\${ID}\\v2.svg`)).toEqual({
      id: ID,
      version: 2
    })
  })

  it('leaves anything outside the artifact store alone', () => {
    expect(parseArtifactPath('/home/me/proj/src/index.ts')).toBeNull()
    expect(parseArtifactPath('/home/me/proj/.kleron/wiki/spec-artifacts.md')).toBeNull()
    expect(parseArtifactPath('/home/me/proj/.kleron/artifacts')).toBeNull()
  })

  it('rejects ids that could not have come from the store', () => {
    // Uppercase never round-trips as a `kleron-artifact://` host.
    expect(parseArtifactPath('/proj/.kleron/artifacts/01KYDZR2HZ-Upper/v1.html')).toBeNull()
    expect(parseArtifactPath('/proj/.kleron/artifacts/-leading-dash/v1.html')).toBeNull()
  })

  it('does not claim files nested below an artifact directory', () => {
    expect(parseArtifactPath(`${ROOT}/assets/logo.png`)).toBeNull()
  })

  it('leaves stray files in the artifact directory to route as plain files', () => {
    // Only `meta.json` and `vN.<ext>` are the store's own; a screenshot dropped
    // beside them is still just a PNG.
    expect(parseArtifactPath(`${ROOT}/shot.png`)).toBeNull()
    expect(parseArtifactPath(`${ROOT}/v2`)).toBeNull()
  })
})
