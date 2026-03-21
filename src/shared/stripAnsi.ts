/**
 * Strip ANSI escape sequences from terminal output.
 * Shared between main process (StreamParserService) and renderer.
 */
export function stripAnsi(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(
    /\x1B\[[0-9;]*[A-Za-z]|\x1B\].*?(\x07|\x1B\\)|\x1B[()][A-Z0-9]|\x1B[>=<]|\x1B\[[\?]?[0-9;]*[hl]/g,
    ''
  )
}
