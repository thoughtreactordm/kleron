import { useCommandRegistry } from '../useCommandRegistry'
import { useBugReportStore } from '@renderer/stores/bugReport'

// ---------------------------------------------------------------------------
// Bug reporting commands (WS56-9)
// ---------------------------------------------------------------------------
// Wires `bugReport.open` for the Command Palette, Help → Report a Bug…, and
// optional keyboard shortcut. Works in any app state (Hub or space).
// ---------------------------------------------------------------------------

export function useBugReportCommands(): void {
  const bugReport = useBugReportStore()
  const { registerAction } = useCommandRegistry()

  registerAction('bugReport.open', () => {
    bugReport.open()
  })
}
