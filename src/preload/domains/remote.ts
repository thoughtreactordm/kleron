import { invokeIpc, onIpc } from '../ipc'
import type { RemoteGatewayStatus, RemoteScope } from '@shared/remote/types'

/**
 * Settings → Remote (spec-kleron-remote §5). Desktop only: none of these
 * channels is in `src/shared/remote/allowlist.ts`, so a paired device can't
 * pair another, revoke one, or read the device list.
 */
export const remoteApi = {
  remoteStatus: () => invokeIpc('remote:status'),
  remoteStartPairing: (scope: RemoteScope) => invokeIpc('remote:startPairing', scope),
  remoteCancelPairing: () => invokeIpc('remote:cancelPairing'),
  remoteRevokeDevice: (id: string) => invokeIpc('remote:revokeDevice', id),
  remoteDisconnectAll: () => invokeIpc('remote:disconnectAll'),
  onRemoteStatus: (callback: (status: RemoteGatewayStatus) => void): (() => void) =>
    onIpc('remote:status', callback)
}
