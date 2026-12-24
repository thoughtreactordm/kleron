import type { EffectScope, VNode } from 'vue'

/**
 * Pauses every component effect under `roots` and returns a resume function. A hidden grid's
 * panels would otherwise re-run against another space's state. Paused, changes only mark effects
 * dirty, and resume re-runs them against the grid's own space.
 */
export function freezeVueRoots(roots: Iterable<Element>): () => void {
  const scopes: EffectScope[] = []
  for (const el of roots) collect((el as { _vnode?: VNode | null })._vnode, scopes)
  for (const scope of scopes) scope.pause()
  // A scope stopped since (its component unmounted) ignores the resume.
  return () => {
    for (const scope of scopes) scope.resume()
  }
}

function collect(vnode: VNode | null | undefined, out: EffectScope[]): void {
  if (!vnode) return
  const instance = vnode.component
  if (instance) {
    // `scope` is typed internal; every instance has one (Vue 3.5).
    out.push((instance as unknown as { scope: EffectScope }).scope)
    collect(instance.subTree, out)
    return
  }
  if (vnode.suspense) {
    collect(vnode.suspense.activeBranch, out)
    return
  }
  // Elements, fragments and teleports: a teleported popover's component lives here too.
  if (Array.isArray(vnode.children)) {
    for (const child of vnode.children) {
      if (child && typeof child === 'object' && !Array.isArray(child)) collect(child as VNode, out)
    }
  }
}
