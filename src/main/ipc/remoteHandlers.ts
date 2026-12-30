/**
 * Settings → Remote's IPC (spec-kleron-remote §5). Desktop-only: these channels
 * are not in the remote allowlist, so a paired device cannot pair another
 * device, revoke one, or read the device list.
 */
import {
  cancelRemotePairing,
  disconnectAllRemoteDevices,
  remoteGatewayStatus,
  revokeRemoteDevice,
  startRemotePairing
} from '../remote'
import { handleIpc } from './typedIpc'

export function registerRemoteHandlers(): void {
  handleIpc('remote:status', () => remoteGatewayStatus())
  handleIpc('remote:startPairing', (_event, scope) => startRemotePairing(scope))
  handleIpc('remote:cancelPairing', () => cancelRemotePairing())
  handleIpc('remote:revokeDevice', (_event, id: string) => revokeRemoteDevice(id))
  handleIpc('remote:disconnectAll', () => disconnectAllRemoteDevices())
}
