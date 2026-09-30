import type { GitRef } from '@shared/gitGraph'

function hashCode(s: string): number {
  let h = 5381
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) + h + s.charCodeAt(i)) | 0
  }
  return Math.abs(h)
}

function refMatches(refs: GitRef[], predicate: (r: GitRef) => boolean): boolean {
  return refs.some(predicate)
}

function bareName(name: string): string {
  // Strip remote prefix (e.g. "origin/main" -> "main")
  const slash = name.indexOf('/')
  return slash === -1 ? name : name.slice(slash + 1)
}

/**
 * Resolve a CSS color string for the lane tipped by this commit. Returns a
 * CSS var reference for well-known branches and a hashed HSL for everything
 * else. The hashed HSL varies between light and dark mode so contrast stays
 * acceptable.
 */
export function laneColor(refs: GitRef[], laneTipHash: string, isDark = false): string {
  if (refMatches(refs, (r) => r.type === 'head' || r.name === 'HEAD')) {
    return 'var(--ui-primary)'
  }

  // Only remotes carry a prefix to strip — a local `release/1.2` keeps its slash.
  const named = refs
    .filter((r) => r.type !== 'head')
    .map((r) => (r.type === 'remote' ? bareName(r.name) : r.name))

  if (named.some((n) => n === 'main' || n === 'master')) {
    return 'var(--ui-success)'
  }
  if (named.some((n) => n === 'develop' || n === 'dev')) {
    return 'var(--ui-info)'
  }
  if (named.some((n) => /^(release|hotfix)\//.test(n))) {
    return 'var(--ui-warning)'
  }

  const hue = hashCode(laneTipHash) % 360
  const saturation = isDark ? 70 : 55
  const lightness = isDark ? 65 : 50
  return `hsl(${hue} ${saturation}% ${lightness}%)`
}
