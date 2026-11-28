import type {
  DiffCardFile,
  DiffOmitted,
  DiffPatchResult,
  DiffTruncation
} from '../../shared/diffCard'

/**
 * Size caps for the end-of-turn diff card (WS20-12). The card is sent over IPC,
 * kept in reactive renderer state and saved to chat.db, so one merge-sized turn
 * must not be able to store every patch in full (one card once took 77 MB).
 */
export const DIFF_CAPS = {
  /** A patch over this many characters is dropped; the file keeps its line counts. */
  perFile: 64 * 1024,
  /** The whole card, patches plus file entries, stays under this many characters. */
  total: 1024 * 1024,
  /** Only the first this-many files get a patch; the rest are listed without one. */
  patchedFiles: 200,
  /** How many `git diff` processes run at once. */
  concurrency: 8
} as const

const LOCKFILES = new Set([
  'package-lock.json',
  'npm-shrinkwrap.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lock',
  'bun.lockb',
  'Cargo.lock',
  'Gemfile.lock',
  'composer.lock',
  'poetry.lock',
  'uv.lock',
  'Pipfile.lock',
  'go.sum',
  'flake.lock',
  'Podfile.lock',
  'pubspec.lock',
  'mix.lock'
])

/** Paths that only ever get line counts on the card, never a patch. */
export function isGeneratedPath(filePath: string): boolean {
  const path = filePath.replace(/\\/g, '/')
  if (path.startsWith('.kleron/artifacts/')) return true
  const base = path.slice(path.lastIndexOf('/') + 1)
  return LOCKFILES.has(base) || /\.min\.(js|css)$/.test(base) || base.endsWith('.map')
}

export interface ChangedFile {
  filePath: string
  additions: number
  deletions: number
}

/** Characters an entry takes in the stored card (as JSON, with its comma). */
const entryCost = (entry: DiffCardFile): number => JSON.stringify(entry).length + 1

/** Room kept for the rest of the part: baselineSha, cwd, `omitted`, keys. */
const PART_OVERHEAD = 1024

async function mapPool<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const out = new Array<R>(items.length)
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i], i)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return out
}

/**
 * Build the card's file list under `DIFF_CAPS`. `diffFile` runs `git diff` for
 * one path; it is called for at most `patchedFiles` non-generated files, a few
 * at a time. Files keep the order `changed` lists them in. An empty, untruncated
 * patch (a rename path git can't diff by itself) drops the file, as before.
 */
export async function captureDiffFiles(
  changed: ChangedFile[],
  diffFile: (filePath: string) => Promise<string>,
  caps: typeof DIFF_CAPS = DIFF_CAPS
): Promise<Pick<DiffPatchResult, 'files' | 'omitted'>> {
  const wanted = changed.map((f, i) => i < caps.patchedFiles && !isGeneratedPath(f.filePath))
  const patches = await mapPool(changed, caps.concurrency, async (f, i) => {
    if (!wanted[i]) return null
    const patch = await diffFile(f.filePath)
    // Drop oversized patches as soon as they arrive, so at most
    // `patchedFiles × perFile` characters are held at once.
    return patch.length > caps.perFile ? undefined : patch
  })

  const files: DiffCardFile[] = []
  let omitted: DiffOmitted | undefined
  let budget = caps.total - PART_OVERHEAD
  changed.forEach((f, i) => {
    const patch = patches[i]
    if (patch === '') return
    const base = { filePath: f.filePath, additions: f.additions, deletions: f.deletions }
    const withoutPatch = (truncated: DiffTruncation): DiffCardFile => ({
      ...base,
      patch: '',
      truncated
    })
    let entry: DiffCardFile | null = omitted
      ? null
      : patch === null
        ? withoutPatch(isGeneratedPath(f.filePath) ? 'generated' : 'count')
        : patch === undefined
          ? withoutPatch('size')
          : { ...base, patch }
    if (entry?.patch && entryCost(entry) > budget) entry = withoutPatch('size')
    if (!entry || entryCost(entry) > budget) {
      omitted ??= { files: 0, additions: 0, deletions: 0 }
      omitted.files++
      omitted.additions += f.additions
      omitted.deletions += f.deletions
      return
    }
    budget -= entryCost(entry)
    files.push(entry)
  })
  return omitted ? { files, omitted } : { files }
}
