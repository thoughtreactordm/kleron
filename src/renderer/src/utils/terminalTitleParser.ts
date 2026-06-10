/**
 * Strip ANSI escape sequences from terminal output.
 */
export function stripAnsi(text: string): string {
  // ANSI escape sequences are defined in terms of the ESC control char (\x1B),
  // so the control characters in this pattern are intentional.
  // prettier-ignore
  const ansiPattern = /\x1B\[[0-9;]*[A-Za-z]|\x1B\].*?(\x07|\x1B\\)|\x1B[()][A-Z0-9]|\x1B[>=<]|\x1B\[[?]?[0-9;]*[hl]/g // eslint-disable-line no-control-regex
  return text.replace(ansiPattern, '')
}

/**
 * Attempt to extract a meaningful tab title from PTY output using heuristic regex patterns.
 * Returns null if no known pattern is matched.
 */
export function parseTabTitle(output: string): string | null {
  const clean = stripAnsi(output)

  // Collapse bare \r overwrites (PTY carriage-return-without-newline).
  // Split on actual newlines, then within each line simulate \r rewind:
  // each \r resets cursor to column 0, so the last segment after \r wins.
  const collapsed = clean
    .split('\n')
    .map((line) => {
      const parts = line.split('\r')
      return parts[parts.length - 1]
    })
    .join('\n')

  // Take last ~2000 chars to focus on recent output
  const recent = collapsed.slice(-2000)

  const patterns: Array<{ regex: RegExp; format: (m: RegExpMatchArray) => string }> = [
    { regex: /npm\s+run\s+(\S+)/m, format: (m) => `npm: ${m[1]}` },
    { regex: /npx\s+(\S+)/m, format: (m) => `npx: ${m[1]}` },
    { regex: /node\s+(\S+)/m, format: (m) => `node: ${m[1]}` },
    { regex: /python[3]?\s+(\S+)/m, format: (m) => `python: ${m[1]}` },
    { regex: /pip\s+install/m, format: () => `pip install` },
    {
      regex: /git\s+(push|pull|merge|rebase|clone|checkout|commit|stash|log|diff|status)/m,
      format: (m) => `git ${m[1]}`
    },
    { regex: /docker\s+(build|run|compose|push|pull)/m, format: (m) => `docker ${m[1]}` },
    { regex: /cargo\s+(build|run|test|check)/m, format: (m) => `cargo ${m[1]}` },
    { regex: /go\s+(build|run|test|mod)/m, format: (m) => `go ${m[1]}` },
    { regex: /pnpm\s+(\S+)/m, format: (m) => `pnpm: ${m[1]}` },
    { regex: /yarn\s+(\S+)/m, format: (m) => `yarn: ${m[1]}` },
    { regex: /tsc\b/m, format: () => `tsc` },
    { regex: /eslint\b/m, format: () => `eslint` },
    { regex: /prettier\b/m, format: () => `prettier` },
    { regex: /vitest\b|jest\b/m, format: () => `tests` },
    { regex: /webpack\b|vite\b|esbuild\b/m, format: (m) => m[0] }
  ]

  for (const { regex, format } of patterns) {
    const match = recent.match(regex)
    if (match) return format(match)
  }

  return null
}
