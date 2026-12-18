import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { computed, defineComponent, h, nextTick, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { openSpace, setupHarness, type ApiMock } from '@renderer/stores/__tests__/_harness'
import { SPACE_GRID, type SpaceGrid } from '../spaceGrids'
import { useWikiDeckSource } from '../useWikiDeckSource'
import type { WikiDoc } from '@shared/wiki'

// Q1 (spec-0-30-0-qol-and-fixes): a warm but hidden grid's wiki deck must not
// list the shown space's docs, and showing its grid again reloads its own.

const doc = (name: string): WikiDoc => ({ name, title: name, updated: '2026-12-01' }) as WikiDoc
const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

describe('useWikiDeckSource inside a warm grid', () => {
  let api: ApiMock['api']
  let visibleDocs: WikiDoc[]
  let wikiChanged: (tag?: unknown) => void

  beforeEach(() => {
    api = setupHarness().api
    openSpace('/projects/b')
    visibleDocs = [doc('b-doc')]
    api.wikiList = vi.fn(async () => visibleDocs)
    api.onWikiChanged = vi.fn((cb: (tag?: unknown) => void) => {
      wikiChanged = cb
      return () => {}
    })
  })

  function mountInGrid(shown: ReturnType<typeof ref<boolean>>) {
    const grid: SpaceGrid = {
      spaceId: 'space:/projects/b',
      shown: shown as SpaceGrid['shown'],
      veiled: computed(() => !shown.value),
      tearingDown: false
    }
    let docs!: ReturnType<typeof useWikiDeckSource>['docs']
    const Probe = defineComponent({
      setup() {
        docs = useWikiDeckSource(() => undefined).docs
        return () => h('div')
      }
    })
    mount(Probe, { global: { provide: { [SPACE_GRID as symbol]: grid } } })
    return () => docs.value.map((d) => d.name)
  }

  it('ignores wiki changes while its grid is hidden and reloads its own docs on show', async () => {
    const shown = ref(true)
    const names = mountInGrid(shown)
    await flush()
    expect(names()).toEqual(['b-doc'])

    // Another space (A) is shown now; its wiki changes and main lists A's docs.
    shown.value = false
    visibleDocs = [doc('a-doc')]
    wikiChanged()
    await flush()
    expect(names()).toEqual(['b-doc'])

    // Back to B: the grid shows again and lists B's docs.
    visibleDocs = [doc('b-doc'), doc('b-new')]
    shown.value = true
    await nextTick()
    await flush()
    expect(names()).toEqual(['b-doc', 'b-new'])
  })

  it('drops a listing that resolves after its grid was hidden', async () => {
    const shown = ref(true)
    let resolve!: (docs: WikiDoc[]) => void
    ;(api.wikiList as Mock).mockImplementationOnce(
      () => new Promise<WikiDoc[]>((r) => (resolve = r))
    )
    const names = mountInGrid(shown)
    shown.value = false
    resolve([doc('a-doc')])
    await flush()
    expect(names()).toEqual([])
  })
})
