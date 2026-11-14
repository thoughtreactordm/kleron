import type { EffectScope, VNode } from 'vue'

/**
 * Pause every component effect rendered into `roots`, and return a function
 * that resumes them (WS35-12, spec-hub H21).
 *
 * A warm grid that isn't the shown space's stays mounted, but the stores'
 * shown views now answer for another space. Left running, its panels would
 * re-render and re-run their watchers against that space's state: a terminal
 * panel picking up the other space's tabs, an editor its files. Paused, a
 * change only marks the effect dirty, and `resume` re-runs what changed, now
 * against the grid's own space again. Watchers whose source ended up where it
 * started don't fire at all.
 *
 * Roots are the elements Dockview's Vue renderer mounts into. Each holds its
 * own render root (`container._vnode`), and every component under it has a
 * detached scope, so the walk collects each one. A component mounted while
 * frozen isn't paused; nothing in a hidden grid mounts one.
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
