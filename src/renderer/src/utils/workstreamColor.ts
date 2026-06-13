// ---------------------------------------------------------------------------
// Workstream color tokens → static Tailwind classes (W4)
// ---------------------------------------------------------------------------
// A workstream's `color` is a free-form Nuxt UI / Tailwind palette token (e.g.
// `blue`). Tailwind v4 cannot generate classes from runtime strings, so we map
// the supported tokens to *static* utility classes here. The badge uses a tinted
// soft fill (`bg-*/15`) plus a saturated text/ring so streams read distinctly
// against the quiet board surface. Unknown/missing tokens fall back to neutral.
// ---------------------------------------------------------------------------

/** Classes applied to a workstream badge — soft tinted fill + colored text/ring. */
export interface WorkstreamColorClasses {
  badge: string
  /** Small inline dot used in selectors and depends-on chips. */
  dot: string
}

const NEUTRAL: WorkstreamColorClasses = {
  badge: 'bg-elevated text-muted ring-default',
  dot: 'bg-muted'
}

// Explicit, statically-analyzable map so Tailwind emits every utility used here.
const COLOR_MAP: Record<string, WorkstreamColorClasses> = {
  red: { badge: 'bg-red-500/15 text-red-600 dark:text-red-400 ring-red-500/30', dot: 'bg-red-500' },
  orange: {
    badge: 'bg-orange-500/15 text-orange-600 dark:text-orange-400 ring-orange-500/30',
    dot: 'bg-orange-500'
  },
  amber: {
    badge: 'bg-amber-500/15 text-amber-600 dark:text-amber-400 ring-amber-500/30',
    dot: 'bg-amber-500'
  },
  yellow: {
    badge: 'bg-yellow-500/15 text-yellow-600 dark:text-yellow-400 ring-yellow-500/30',
    dot: 'bg-yellow-500'
  },
  lime: {
    badge: 'bg-lime-500/15 text-lime-600 dark:text-lime-400 ring-lime-500/30',
    dot: 'bg-lime-500'
  },
  green: {
    badge: 'bg-green-500/15 text-green-600 dark:text-green-400 ring-green-500/30',
    dot: 'bg-green-500'
  },
  emerald: {
    badge: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 ring-emerald-500/30',
    dot: 'bg-emerald-500'
  },
  teal: {
    badge: 'bg-teal-500/15 text-teal-600 dark:text-teal-400 ring-teal-500/30',
    dot: 'bg-teal-500'
  },
  cyan: {
    badge: 'bg-cyan-500/15 text-cyan-600 dark:text-cyan-400 ring-cyan-500/30',
    dot: 'bg-cyan-500'
  },
  sky: { badge: 'bg-sky-500/15 text-sky-600 dark:text-sky-400 ring-sky-500/30', dot: 'bg-sky-500' },
  blue: {
    badge: 'bg-blue-500/15 text-blue-600 dark:text-blue-400 ring-blue-500/30',
    dot: 'bg-blue-500'
  },
  indigo: {
    badge: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 ring-indigo-500/30',
    dot: 'bg-indigo-500'
  },
  violet: {
    badge: 'bg-violet-500/15 text-violet-600 dark:text-violet-400 ring-violet-500/30',
    dot: 'bg-violet-500'
  },
  purple: {
    badge: 'bg-purple-500/15 text-purple-600 dark:text-purple-400 ring-purple-500/30',
    dot: 'bg-purple-500'
  },
  fuchsia: {
    badge: 'bg-fuchsia-500/15 text-fuchsia-600 dark:text-fuchsia-400 ring-fuchsia-500/30',
    dot: 'bg-fuchsia-500'
  },
  pink: {
    badge: 'bg-pink-500/15 text-pink-600 dark:text-pink-400 ring-pink-500/30',
    dot: 'bg-pink-500'
  },
  rose: {
    badge: 'bg-rose-500/15 text-rose-600 dark:text-rose-400 ring-rose-500/30',
    dot: 'bg-rose-500'
  }
}

/** Resolve the badge/dot classes for a workstream color token (neutral fallback). */
export function workstreamColorClasses(token: string | undefined): WorkstreamColorClasses {
  if (!token) return NEUTRAL
  return COLOR_MAP[token.toLowerCase()] ?? NEUTRAL
}

/** The supported workstream color tokens, in palette order — for color pickers. */
export const WORKSTREAM_COLORS: string[] = Object.keys(COLOR_MAP)
