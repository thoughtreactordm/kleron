/** Drop a unified patch's file headers, keeping everything from the first hunk. */
export function stripDiffHeaders(patch: string): string {
  const lines = patch.split('\n')
  const hunkStart = lines.findIndex((l) => l.startsWith('@@'))
  return hunkStart >= 0 ? lines.slice(hunkStart).join('\n') : patch
}

/**
 * Best-effort before/after from a unified patch. It holds only the changed
 * hunks, so it's for display: never write `modified` back over the real file.
 */
export function reconstructFromPatch(patch: string): { original: string; modified: string } {
  const original: string[] = []
  const modified: string[] = []
  let inHunk = false
  for (const line of patch.split('\n')) {
    if (line.startsWith('@@')) inHunk = true
    else if (line.startsWith('diff --git ')) inHunk = false
    else if (!inHunk) continue
    else if (line.startsWith('+')) modified.push(line.slice(1))
    else if (line.startsWith('-')) original.push(line.slice(1))
    else if (line.startsWith(' ')) {
      const body = line.slice(1)
      original.push(body)
      modified.push(body)
    }
  }
  return { original: original.join('\n'), modified: modified.join('\n') }
}
