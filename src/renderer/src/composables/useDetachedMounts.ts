import { getCurrentInstance, onBeforeUnmount, render, type VNode } from 'vue'

/**
 * Renders Vue subtrees into DOM the component doesn't own, such as CodeMirror widgets or nodes
 * inside `v-html` markdown. Each vnode gets the caller's app context, or a `UButton` renders
 * unstyled. Every host unmounts with the calling component, so nothing leaks.
 */
export function useDetachedMounts(): {
  /** Render `vnode` into `host` (synchronously) and track it. */
  mount: (host: HTMLElement, vnode: VNode) => void
  unmount: (host: HTMLElement) => void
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
