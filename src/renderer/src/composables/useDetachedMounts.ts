import { getCurrentInstance, onBeforeUnmount, render, type VNode } from 'vue'

/**
 * Render Vue subtrees into DOM the component does not own: CodeMirror widgets,
 * or nodes inside `v-html` markdown.
 *
 * A vnode rendered outside a component tree has no access to provides, the
 * Nuxt UI app config or the icon collections, and a `UButton` without them
 * renders unstyled. Stamping the caller's app context on each vnode is what
 * makes them ordinary app components rather than orphans. Every host is
 * unmounted when the calling component unmounts, so nothing leaks when the
 * owner throws the DOM away wholesale.
 */
export function useDetachedMounts(): {
  /** Render `vnode` into `host` (synchronously) and track it. */
  mount: (host: HTMLElement, vnode: VNode) => void
  /** Unmount one host's subtree. */
  unmount: (host: HTMLElement) => void
  /** Unmount every tracked host. */
  unmountAll: () => void
} {
  const appContext = getCurrentInstance()?.appContext ?? null
  const hosts = new Set<HTMLElement>()

  function mount(host: HTMLElement, vnode: VNode): void {
    if (appContext) vnode.appContext = appContext
    render(vnode, host)
    hosts.add(host)
  }

  function unmount(host: HTMLElement): void {
    if (!hosts.delete(host)) return
    render(null, host)
  }

  function unmountAll(): void {
    for (const host of hosts) render(null, host)
    hosts.clear()
  }

  onBeforeUnmount(unmountAll)

  return { mount, unmount, unmountAll }
}
