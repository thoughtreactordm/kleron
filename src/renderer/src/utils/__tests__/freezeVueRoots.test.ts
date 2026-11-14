import { describe, expect, it } from 'vitest'
import {
  createRenderer,
  defineComponent,
  h,
  nextTick,
  ref,
  Teleport,
  watch,
  type RendererOptions
} from 'vue'
import { freezeVueRoots } from '../freezeVueRoots'

// WS35-12: a hidden warm grid's panels are frozen so they don't re-render
// against another space's store state. The node test env has no DOM, so the
// components render through a minimal in-memory renderer; it sets
// `container._vnode` exactly as runtime-dom's does.

interface FakeNode {
  tag: string
  text: string
  children: FakeNode[]
  parent: FakeNode | null
}

const node = (tag: string, text = ''): FakeNode => ({ tag, text, children: [], parent: null })

const ops: RendererOptions<FakeNode, FakeNode> = {
  createElement: (tag) => node(tag),
  createText: (text) => node('#text', text),
  createComment: (text) => node('#comment', text),
  setText: (n, text) => void (n.text = text),
  setElementText: (n, text) => {
    n.children = []
    n.text = text
  },
  insert: (child, parent, anchor) => {
    child.parent = parent
    const i = anchor ? parent.children.indexOf(anchor) : -1
    if (i === -1) parent.children.push(child)
    else parent.children.splice(i, 0, child)
  },
  remove: (child) => {
    const p = child.parent
    if (p) p.children.splice(p.children.indexOf(child), 1)
    child.parent = null
  },
  parentNode: (n) => n.parent,
  nextSibling: (n) => {
    const p = n.parent
    return p ? (p.children[p.children.indexOf(n) + 1] ?? null) : null
  },
  querySelector: () => null,
  patchProp: () => undefined
}

const { render } = createRenderer(ops)

function textOf(n: FakeNode): string {
  if (n.tag === '#comment') return ''
  return n.text + n.children.map(textOf).join('')
}

describe('freezeVueRoots', () => {
  it('holds renders and watchers while frozen, and catches up on resume', async () => {
    const source = ref('a')
    let renders = 0
    let watched = 0
    // A child component, and one teleported out like a popover.
    const Leaf = defineComponent({
      setup() {
        watch(source, () => void watched++)
        return () => {
          renders++
          return h('span', source.value)
        }
      }
    })
    const target = node('body')
    const Panel = defineComponent({
      setup: () => () => h('div', [h(Leaf), h(Teleport, { to: target }, [h(Leaf)])])
    })
    const container = node('part')
    render(h(Panel), container)
    renders = 0

    const thaw = freezeVueRoots([container as unknown as Element])
    source.value = 'b'
    await nextTick()
    expect(renders).toBe(0)
    expect(watched).toBe(0)
    expect(textOf(container)).toBe('a')

    thaw()
    await nextTick()
    expect(renders).toBe(2)
    expect(watched).toBe(2)
    expect(textOf(container)).toBe('b')
    expect(textOf(target)).toBe('b')
  })

  it('skips a watcher whose source is back where it started on resume', async () => {
    const shown = ref('space-a')
    let fired = 0
    const Panel = defineComponent({
      setup() {
        watch(shown, () => void fired++)
        return () => h('div', shown.value)
      }
    })
    const container = node('part')
    render(h(Panel), container)

    // A → B → A while the grid is hidden: nothing changed for it.
    const thaw = freezeVueRoots([container as unknown as Element])
    shown.value = 'space-b'
    await nextTick()
    shown.value = 'space-a'
    thaw()
    await nextTick()
    expect(fired).toBe(0)
  })
})
