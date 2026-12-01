import { detectCapabilities } from '../services/CapabilityService'
import { handleIpc } from './typedIpc'

export function registerCapabilityHandlers(): void {
  // Cached probe — returns immediately after the first detection.
  handleIpc('capabilities:detect', () => detectCapabilities(false))
  // Forced re-probe — e.g. after the user installs a CLI mid-session.
  handleIpc('capabilities:refresh', () => detectCapabilities(true))
}
