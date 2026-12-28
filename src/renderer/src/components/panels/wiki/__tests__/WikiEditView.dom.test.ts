import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, defineComponent, h, ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import type { VueWrapper } from '@vue/test-utils'
import WikiEditView from '@renderer/components/panels/wiki/WikiEditView.vue'
import { useAppStore } from '@renderer/stores/app'
import { useWikiStore } from '@renderer/stores/wiki'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

// Lightweight faithful substitute for CodeMirror-backed MarkdownEditor:
// preserves v-model, baseline dirty tracking, getContent(), resetBaseline(),
// and exposes an input element tests can type into.
const MarkdownEditorStub = defineComponent({
  name: 'MarkdownEditor',
  props: {
    modelValue: { type: String, required: true },
    filePath: { type: String, default: '' },
    enableWikiCompletion: { type: Boolean, default: false }
  },
  emits: ['update:modelValue', 'save', 'update:dirty'],
  setup(props, { emit, expose }) {
    const baseline = ref(props.modelValue)
    const text = ref(props.modelValue)

    function refreshDirty(): void {
      emit('update:dirty', text.value !== baseline.value)
    }

    function setValue(next: string): void {
      text.value = next
      emit('update:modelValue', next)
      refreshDirty()
    }

    expose({
      getEditor: () => null,
      getContent: () => text.value,
      resetBaseline(content?: string) {
        baseline.value = content ?? text.value
        refreshDirty()
      }
    })

    return () => {
      // Keep local text synced with parent v-model pushes (e.g. onMounted load).
      if (props.modelValue !== text.value) {
        text.value = props.modelValue
      }
      return h('textarea', {
        'data-testid': 'wiki-editor',
        'data-file-path': props.filePath,
        value: text.value,
        onInput: (e: Event) => setValue((e.target as HTMLTextAreaElement).value)
      })
    }
  }
})

// Mirrors WikiPanel.vue's keyed mount: `<WikiEditView :key="edit:${currentPath}" :tab="activeTab" />`
const KeyedEditHost = defineComponent({
  name: 'KeyedEditHost',
  setup() {
    const wikiStore = useWikiStore()
    const activeTab = computed(() => wikiStore.getTab(wikiStore.activeTabId ?? ''))
    const currentPath = computed(() =>
      activeTab.value ? wikiStore.currentPath(activeTab.value) : ''
    )
    return () =>
      activeTab.value
        ? h(WikiEditView, {
            key: `edit:${currentPath.value}`,
            tab: activeTab.value
          })
        : null
  }
})

function stubLocalStorage(): Map<string, string> {
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v)
    },
    removeItem: (k: string) => {
      store.delete(k)
    },
    clear: () => {
      store.clear()
    }
  })
  return store
}

describe('WikiEditView — first save & key transition', () => {
  let wrapper: VueWrapper

  beforeEach(() => {
    stubLocalStorage()
  })

  afterEach(() => {
    wrapper?.unmount()
    document.body.innerHTML = ''
    vi.unstubAllGlobals()
  })

  it('first-save of a lone new wiki tab assigns path/title, updates recents, and remounts cleanly', async () => {
    const savedOnDisk =
      '---\ntitle: Architecture Notes\ncreated: 2026-12-10T00:00:00.000Z\nupdated: 2026-12-10T00:00:00.000Z\n---\n\n# Architecture Notes\n\nInitial content'
    const wikiCreate = vi.fn(async () => ({
      name: 'architecture-notes',
      title: 'Architecture Notes',
      body: '# Architecture Notes\n\nInitial content',
      created: '2026-12-10T00:00:00.000Z',
      updated: '2026-12-10T00:00:00.000Z',
      extra: {}
    }))
    const fsReadFile = vi.fn(async () => savedOnDisk)
    const fsWriteFile = vi.fn(async () => undefined)
    stubWindowApi({ wikiCreate, fsReadFile, fsWriteFile })

    const pinia = createPinia()
    setActivePinia(pinia)
    const appStore = useAppStore()
    appStore.currentProject = { path: '/tmp/proj', name: 'proj' }

    const wikiStore = useWikiStore()
    const tabId = wikiStore.newDoc()
    expect(wikiStore.instances.flatMap((i) => i.tabs)).toHaveLength(1)
    expect(wikiStore.getTab(tabId)?.title).toBe('Untitled')

    ;({ wrapper } = mountInApp(KeyedEditHost, {
      pinia,
      global: { stubs: { MarkdownEditor: MarkdownEditorStub } }
    }))
    await settle()

    const textarea = document.querySelector<HTMLTextAreaElement>('[data-testid="wiki-editor"]')!
    textarea.value = '# Architecture Notes\n\nInitial content'
    textarea.dispatchEvent(new Event('input'))
    await settle()
    expect(wikiStore.getTab(tabId)?.isDirty).toBe(true)

    const ok = await wikiStore.runSave(tabId)
    await settle()

    const expectedPath = '/tmp/proj/.kleron/wiki/architecture-notes.md'
    expect(ok).toBe(true)
    expect(wikiCreate).toHaveBeenCalledWith({
      title: 'Architecture Notes',
      body: '# Architecture Notes\n\nInitial content'
    })
    expect(wikiStore.getTab(tabId)?.title).toBe('Architecture Notes')
    expect(wikiStore.currentPath(wikiStore.getTab(tabId)!)).toBe(expectedPath)
    expect(wikiStore.recents).toEqual(['architecture-notes'])
    expect(wikiStore.getTab(tabId)?.isDirty).toBe(false)

    // Key transition (`edit:` -> `edit:${expectedPath}`) mounted the persisted view
    // and loaded the file from disk.
    expect(fsReadFile).toHaveBeenCalledWith(expectedPath)
    const remounted = document.querySelector<HTMLTextAreaElement>('[data-testid="wiki-editor"]')!
    expect(remounted.dataset.filePath).toBe(expectedPath)
    expect(remounted.value).toBe(savedOnDisk)

    // Subsequent save uses fsWriteFile (not wikiCreate).
    remounted.value = `${savedOnDisk}\n\nMore details`
    remounted.dispatchEvent(new Event('input'))
    await settle()
    expect(wikiStore.getTab(tabId)?.isDirty).toBe(true)

    await wikiStore.runSave(tabId)
    await settle()
    expect(wikiCreate).toHaveBeenCalledTimes(1)
    expect(fsWriteFile).toHaveBeenCalledWith(expectedPath, `${savedOnDisk}\n\nMore details`)
    expect(wikiStore.getTab(tabId)?.isDirty).toBe(false)
  })

  it('preserves edits typed while wikiCreate is in flight across the key transition', async () => {
    let resolveCreate!: (doc: unknown) => void
    const wikiCreate = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveCreate = resolve
        })
    )
    const fsReadFile = vi.fn(async () => '---\ntitle: Notes\n---\n\n# Notes\n\nHello')
    const fsWriteFile = vi.fn(async () => undefined)
    stubWindowApi({ wikiCreate, fsReadFile, fsWriteFile })

    const pinia = createPinia()
    setActivePinia(pinia)
    const appStore = useAppStore()
    appStore.currentProject = { path: '/tmp/proj', name: 'proj' }

    const wikiStore = useWikiStore()
    const tabId = wikiStore.newDoc()

    ;({ wrapper } = mountInApp(KeyedEditHost, {
      pinia,
      global: { stubs: { MarkdownEditor: MarkdownEditorStub } }
    }))
    await settle()

    const textarea = document.querySelector<HTMLTextAreaElement>('[data-testid="wiki-editor"]')!
    textarea.value = '# Notes\n\nHello'
    textarea.dispatchEvent(new Event('input'))
    await settle()

    const savePromise = wikiStore.runSave(tabId)
    // User keeps typing before wikiCreate resolves.
    textarea.value = '# Notes\n\nHello world!'
    textarea.dispatchEvent(new Event('input'))

    resolveCreate({
      name: 'notes',
      title: 'Notes',
      body: '# Notes\n\nHello',
      created: '2026-12-10T00:00:00.000Z',
      updated: '2026-12-10T00:00:00.000Z',
      extra: {}
    })
    await savePromise
    await settle()

    const remounted = document.querySelector<HTMLTextAreaElement>('[data-testid="wiki-editor"]')!
    expect(remounted.dataset.filePath).toBe('/tmp/proj/.kleron/wiki/notes.md')
    expect(remounted.value).toBe('# Notes\n\nHello world!')
    expect(wikiStore.getTab(tabId)?.isDirty).toBe(true)

    await wikiStore.runSave(tabId)
    await settle()
    expect(fsWriteFile).toHaveBeenCalledWith(
      '/tmp/proj/.kleron/wiki/notes.md',
      '# Notes\n\nHello world!'
    )
    expect(wikiStore.getTab(tabId)?.isDirty).toBe(false)
  })
})
