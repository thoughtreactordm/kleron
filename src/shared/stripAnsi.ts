/**
 * Strip ANSI escape sequences from terminal output.
 * Shared between main process (StreamParserService) and renderer.
 */
/* eslint-disable no-control-regex, no-useless-escape */
const ANSI_RE =
  /\x1B\[[0-9;]*[A-Za-z]|\x1B\[\?[0-9;]*[A-Za-z]|\x1B\].*?(\x07|\x1B\\)|\x1B[()#][A-Za-z0-9]|\x1B[>=<cMNODEHF78]|\x1B\x20[A-Za-z]/g
/* eslint-enable no-control-regex, no-useless-escape */

export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, '')
}
