import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'

const { panelsMap, addInstancePanelMock, mockDockviewApi, mediaEnabled, recentsRecordMock } =
  vi.hoisted(() => {
    const panels = new Map<
      string,
      {
        id: string
        params: Record<string, unknown>
        api: {
          setTitle: ReturnType<typeof vi.fn>
          setActive: ReturnType<typeof vi.fn>
          updateParameters: ReturnType<typeof vi.fn>
        }
      }
    >()
    return {
      panelsMap: panels,
      addInstancePanelMock: vi.fn(
        (_kind: string, opts: { title?: string; extraParams?: Record<string, unknown> }) => {
          const id = `media-${panels.size + 1}`
          panels.set(id, {
            id,
            params: { ...(opts.extraParams ?? {}) },
            api: {
              setTitle: vi.fn(),
              setActive: vi.fn(),
              updateParameters: vi.fn()
            }
          })
          return id
        }
      ),
      mockDockviewApi: {
        value: null as {
          panels: Array<{ id: string; params: Record<string, unknown> }>
          getPanel: (id: string) => unknown
        } | null
      },
      mediaEnabled: { value: true },
      recentsRecordMock: vi.fn()
    }
  })

vi.mock('@renderer/stores/layout', () => ({
  dockviewApi: mockDockviewApi,
  useLayoutStore: () => ({
    panelMru: [] as string[],
    addInstancePanel: addInstancePanelMock
  })
}))

vi.mock('@renderer/stores/app', () => ({
  useAppStore: () => ({
    currentProject: { path: '/repo' }
  })
}))

vi.mock('@renderer/stores/settings', () => ({
  useSettingsStore: () => ({
    get: (key: string) => (key === 'panels.enabled.media' ? mediaEnabled.value : undefined)
  })
}))

vi.mock('@renderer/composables/useProjectRecents', () => ({
  createProjectRecents: () => ({
    use: () => ref([]),
    record: recentsRecordMock,
    forget: vi.fn()
  })
}))

import { disposeMediaInstance, getMediaEntry, useMediaPanel } from '../useMediaPanel'

describe('useMediaPanel.openMediaDataUri', () => {
  let blobSeq = 0
  let createObjectURLSpy: ReturnType<typeof vi.spyOn>
  let revokeObjectURLSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    setActivePinia(createPinia())
    panelsMap.clear()
    addInstancePanelMock.mockClear()
    recentsRecordMock.mockClear()
    mediaEnabled.value = true
    blobSeq = 0

    mockDockviewApi.value = {
      get panels() {
        return Array.from(panelsMap.values())
      },
      getPanel: (id: string) => panelsMap.get(id)
    }

    createObjectURLSpy = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      blobSeq += 1
      return `blob:test-${blobSeq}`
    })
    createObjectURLSpy.mockClear()
    revokeObjectURLSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {
      // No-op in unit test.
    })
    revokeObjectURLSpy.mockClear()
  })

  it('spawns a transient Media tab, reuses by key, revokes old URLs, and skips recents', () => {
    const { openMediaDataUri } = useMediaPanel()
    const jpegUri = `data:image/jpeg;base64,${Buffer.from('JPEG1').toString('base64')}`

    expect(
      openMediaDataUri({
        key: 'micro-recording:rec-1:contact-sheet.jpg',
        title: 'Contact sheet (9 frames)',
        dataUri: jpegUri
      })
    ).toBe(true)

    expect(addInstancePanelMock).toHaveBeenCalledTimes(1)
    expect(addInstancePanelMock).toHaveBeenCalledWith('media', {
      title: 'Contact sheet (9 frames)',
      extraParams: {}
    })
    expect(getMediaEntry('media-1')).toMatchObject({
      path: 'micro-recording:rec-1:contact-sheet.jpg',
      name: 'Contact sheet (9 frames)',
      kind: 'image',
      url: 'blob:test-1',
      error: null
    })
    expect(recentsRecordMock).not.toHaveBeenCalled()

    // Re-opening the same key reuses the tab and revokes the previous blob URL.
    expect(
      openMediaDataUri({
        key: 'micro-recording:rec-1:contact-sheet.jpg',
        title: 'Updated sheet',
        dataUri: jpegUri
      })
    ).toBe(true)
    expect(addInstancePanelMock).toHaveBeenCalledTimes(1)
    expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:test-1')
    expect(getMediaEntry('media-1')?.url).toBe('blob:test-2')
    expect(panelsMap.get('media-1')?.api.setTitle).toHaveBeenCalledWith('Updated sheet')

    disposeMediaInstance('media-1')
    expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:test-2')
    expect(getMediaEntry('media-1')).toBeUndefined()
  })

  it('fills an existing empty Media panel without binding a persisted path param', () => {
    panelsMap.set('media-9', {
      id: 'media-9',
      params: {},
      api: {
        setTitle: vi.fn(),
        setActive: vi.fn(),
        updateParameters: vi.fn()
      }
    })

    const { openMediaDataUri } = useMediaPanel()
    const jpegUri = `data:image/jpeg;base64,${Buffer.from('JPEG2').toString('base64')}`

    expect(
      openMediaDataUri({
        key: 'micro-recording:rec-2:frame-0001.jpg',
        title: 'Close-up',
        dataUri: jpegUri
      })
    ).toBe(true)

    expect(addInstancePanelMock).not.toHaveBeenCalled()
    expect(panelsMap.get('media-9')?.api.updateParameters).not.toHaveBeenCalled()
    expect(panelsMap.get('media-9')?.api.setTitle).toHaveBeenCalledWith('Close-up')
    expect(panelsMap.get('media-9')?.api.setActive).toHaveBeenCalledTimes(1)
    expect(getMediaEntry('media-9')?.url).toBe('blob:test-1')
    disposeMediaInstance('media-9')
  })

  it('returns false when Media panel is disabled or data URI is invalid', () => {
    const { openMediaDataUri } = useMediaPanel()
    const jpegUri = `data:image/jpeg;base64,${Buffer.from('JPEG3').toString('base64')}`

    mediaEnabled.value = false
    expect(openMediaDataUri({ key: 'k1', title: 'Disabled', dataUri: jpegUri })).toBe(false)

    mediaEnabled.value = true
    expect(openMediaDataUri({ key: 'k2', title: 'Bad', dataUri: 'not-a-data-uri' })).toBe(false)
    expect(createObjectURLSpy).not.toHaveBeenCalled()
  })
})
