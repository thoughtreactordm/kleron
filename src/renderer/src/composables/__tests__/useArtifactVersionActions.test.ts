import { beforeEach, describe, expect, it, vi } from 'vitest'

const openDiff = vi.fn()
const openFile = vi.fn()

vi.mock('@renderer/composables/useEditorPanel', () => ({
  useEditorPanel: () => ({ openDiff, openFile, ensureVisible: vi.fn() })
}))

import { useArtifactVersionActions } from '../useArtifactVersionActions'

const ARTIFACT = '01abc-sales-chart'

/** Version bytes keyed by version number; anything else reads as missing. */
function stubStore(available: Record<number, string>): void {
  Object.defineProperty(globalThis, 'window', {
    value: {
      api: {
        artifactsReadVersion: vi.fn(async (_id: string, version: number) =>
          available[version] === undefined
            ? null
            : {
                id: ARTIFACT,
                version,
                type: 'html',
                mime: 'text/html',
                content: available[version]
              }
        ),
        artifactsVersionPath: vi.fn(
          async (id: string, version: number) => `/proj/.kleron/artifacts/${id}/v${version}.html`
        )
      }
    },
    configurable: true,
    writable: true
  })
}

describe('useArtifactVersionActions (WS14-8)', () => {
  beforeEach(() => {
    openDiff.mockClear()
    openFile.mockClear()
  })

  it('puts the older version on the original side however the pair is passed', async () => {
    stubStore({ 1: '<p>first</p>', 3: '<p>third</p>' })
    const { compareVersions } = useArtifactVersionActions()

    expect(await compareVersions(ARTIFACT, 3, 1)).toBeNull()

    const [path, original, modified, options] = openDiff.mock.calls[0]
    expect(original).toBe('<p>first</p>')
    expect(modified).toBe('<p>third</p>')
    expect(path).toBe(`/proj/.kleron/artifacts/${ARTIFACT}/v1..v3.html`)
    // `applyPath: null` — the path above is a label for tab reuse, not a file,
    // so the diff surface must withhold its apply action (WS15-5).
    expect(options).toEqual({ readOnly: true, applyPath: null })
  })

  it('keeps each version pair on its own diff tab', async () => {
    stubStore({ 1: 'a', 2: 'b', 3: 'c' })
    const { compareVersions } = useArtifactVersionActions()

    await compareVersions(ARTIFACT, 1, 3)
    await compareVersions(ARTIFACT, 2, 3)

    expect(openDiff.mock.calls[0][0]).not.toBe(openDiff.mock.calls[1][0])
  })

  it('reports a missing version instead of diffing against nothing', async () => {
    stubStore({ 3: '<p>third</p>' })
    const { compareVersions } = useArtifactVersionActions()

    expect(await compareVersions(ARTIFACT, 1, 3)).toBe('Version 1 is missing from the store.')
    expect(openDiff).not.toHaveBeenCalled()
  })

  it('opens a version file as a pinned editor tab', async () => {
    stubStore({ 2: '<p>second</p>' })
    const { openVersionSource } = useArtifactVersionActions()

    expect(await openVersionSource(ARTIFACT, 2)).toBeNull()
    expect(openFile).toHaveBeenCalledWith(`/proj/.kleron/artifacts/${ARTIFACT}/v2.html`, {
      pin: true
    })
  })
})
