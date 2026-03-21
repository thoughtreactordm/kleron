/**
 * Strip ANSI escape sequences from terminal output.
 * Shared between main process (StreamParserService) and renderer.
 */
/* eslint-disable no-control-regex */
const ANSI_RE =
  /\x1B\[[0-9;]*[A-Za-z]|\x1B\].*?(\x07|\x1B\\)|\x1B[()][A-Z0-9]|\x1B[>=<]|\x1B\[[?]?[0-9;]*[hl]/g
/* eslint-enable no-control-regex */

export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, '')
}
