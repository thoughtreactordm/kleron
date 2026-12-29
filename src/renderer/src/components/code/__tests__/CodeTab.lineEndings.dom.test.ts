// @vitest-environment happy-dom

import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { reactive } from 'vue'
import { undo } from '@codemirror/commands'
import type { EditorView } from '@codemirror/view'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import MarkdownEditor from '@renderer/components/shared/markdown/MarkdownEditor.vue'
import { useCodeStore } from '@renderer/stores/code'
import CodeTab from '../CodeTab.vue'

const PATH = '/repo/notes.txt'
const CRLF = 'one\r\ntwo\r\nthree\r\n'

let pinia: Pinia
let wrapper: VueWrapper
let api: Record<string, unknown>

beforeEach(() => {
  pinia = createPinia()
  setActivePinia(pinia)
  api = stubWindowApi({})
})

afterEach(() => wrapper.unmount())

describe('editing a CRLF file', () => {
  async function openTab(): Promise<{ id: string; view: EditorView }> {
    const store = useCodeStore()
    const id = store.openFile(PATH, CRLF, 'plaintext')
    wrapper = mountInApp(CodeTab, { pinia, props: { tab: store.getTab(id)! } }).wrapper
    await settle()
    return { id, view: store.getActiveEditorInstance()! }
  }

  it('saves with the line endings the file had', async () => {
    const { view } = await openTab()
    view.dispatch({ changes: { from: 0, insert: 'x' } })
    await useCodeStore().saveActiveTab()

    expect(api.fsWriteFile).toHaveBeenCalledWith(PATH, `x${CRLF}`)
  })

  it('is clean again after undoing the edit', async () => {
    const { id, view } = await openTab()
    view.dispatch({ changes: { from: 0, insert: 'x' } })
    expect(useCodeStore().getTab(id)?.isDirty).toBe(true)
    undo(view)
    expect(useCodeStore().getTab(id)?.isDirty).toBe(false)
  })

  it('takes a shorter text from outside with the caret at the end', async () => {
    const { id, view } = await openTab()
    view.dispatch({ changes: { from: 0, insert: 'x' } })
    view.dispatch({ selection: { anchor: view.state.doc.length } })

    useCodeStore().applyBufferEdit(PATH, 'x\r\n1\r\n2\r\n3\r\n4\r\n5\r\n')
    expect(view.state.selection.main.head).toBe(view.state.doc.length)
    expect(useCodeStore().getTab(id)?.isDirty).toBe(true)
  })

  it('takes them from a text the markdown editor is given later', async () => {
    const updates: unknown[] = []
    const props = reactive({
      modelValue: '',
      'onUpdate:modelValue': (value: string) => updates.push(value)
    })
    wrapper = mountInApp(MarkdownEditor, { pinia, props }).wrapper
    await settle()
    props.modelValue = CRLF
    await settle()
    const editor = wrapper.findComponent(MarkdownEditor).vm as unknown as {
      getEditor: () => EditorView
    }
    editor.getEditor().dispatch({ changes: { from: 0, insert: 'x' } })
    expect(updates).toEqual([`x${CRLF}`])
  })

  it('keeps them in the markdown editor too', async () => {
    const updates: unknown[] = []
    const dirty: unknown[] = []
    wrapper = mountInApp(MarkdownEditor, {
      pinia,
      props: {
        modelValue: CRLF,
        'onUpdate:modelValue': (value: string) => updates.push(value),
        'onUpdate:dirty': (value: boolean) => dirty.push(value)
      }
    }).wrapper
    await settle()
    expect(dirty).toEqual([false])

    const editor = wrapper.findComponent(MarkdownEditor).vm as unknown as {
      getEditor: () => EditorView
    }
    editor.getEditor().dispatch({ changes: { from: 0, insert: 'x' } })
    expect(updates).toEqual([`x${CRLF}`])
  })
})
