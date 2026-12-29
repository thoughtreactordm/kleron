import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { useProseImages } from '@renderer/composables/useProseImages'
import { useProseStore } from '@renderer/stores/prose'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'

afterEach(() => {
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

it('reads an image again after its folder changed on disk or the panel was closed', async () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
  let fsChanged!: (event: { dirs: string[] }) => void
  const fsReadFileBytes = vi.fn(async () => new Uint8Array([1]))
  stubWindowApi({
    fsReadFileBytes,
    onFsChanged: (cb: typeof fsChanged) => {
      fsChanged = cb
      return () => {}
    }
  })
  let images!: ReturnType<typeof useProseImages>
  const Host = defineComponent({
    setup: () => {
      images = useProseImages()
      return () => h('div')
    }
  })
  const render = async (): Promise<void> => {
    vi.spyOn(useProseStore(), 'getTab').mockReturnValue({ filepath: '/p/doc.md' } as never)
    const editor = new Editor({
      extensions: [StarterKit, images.imageExtension('t')],
      content: '<img src="assets/a.png">'
    })
    await settle()
    editor.destroy()
  }

  const { wrapper } = mountInApp(Host)
  await render()
  fsChanged({ dirs: ['/p/other'] })
  await render()
  expect(fsReadFileBytes).toHaveBeenCalledTimes(1)

  fsChanged({ dirs: ['\\p\\assets'] })
  await render()
  expect(fsReadFileBytes).toHaveBeenCalledTimes(2)

  wrapper.unmount()
  const next = mountInApp(Host)
  await render()
  expect(fsReadFileBytes).toHaveBeenCalledTimes(3)
  next.wrapper.unmount()
})
