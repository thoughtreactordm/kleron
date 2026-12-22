/**
 * Wire types shared by the remote gateway (`src/main/remote/`) and the remote
 * client (`src/remote/`) — spec-kleron-remote §3.4, D12.
 *
 * This module stays free of `electron` and of any renderer import so both ends
 * (and the tests) can load it.
 */
import type { IpcEventChannel, IpcInvokeChannel, IpcSendChannel } from '../ipc/contract'

/** What a paired device may do. `control` is a superset of `read` (D11). */
export type RemoteScope = 'read' | 'control'

/** A paired device, as stored in `userData/remote/devices.json`. */
export interface RemoteDevice {
  id: string
  name: string
  scope: RemoteScope
  /** SHA-256 of the bearer token. The token itself is never stored (D11). */
  tokenHash: string
  createdAt: number
  lastSeenAt: number | null
  /** The `Tailscale-User-Login` seen at pairing, when Serve supplied one. */
  tailnetLogin: string | null
}

/** `RemoteDevice` without its secret, for the desktop's device list. */
/**
 * What a device list may carry: spelled out, not `Omit<RemoteDevice,
 * 'tokenHash'>`.
 *
 * `Omit` would put every field added to `RemoteDevice` later into the summary
 * automatically, which is the opposite of what `toSummary`'s field-by-field
 * pick is for. Written out, a new field has to be named in two places before it
 * can leave the desktop, and the compiler asks in both.
 */
export interface RemoteDeviceSummary {
  id: string
  name: string
  scope: RemoteScope
  createdAt: number
  lastSeenAt: number | null
  /** The device's own tailnet identity, which is no secret from the device. */
  tailnetLogin: string | null
}

/** A pending pairing code: single use, short lived (§3.2). */
export interface RemotePairingCode {
  code: string
  scope: RemoteScope
  expiresAt: number
}

/** What Settings → Remote shows when pairing opens. */
export interface RemotePairingStart {
  /** Six digits, typed on the phone when the QR isn't scanned. */
  code: string
  expiresAt: number
  /**
   * The URL the QR encodes: the client at this machine's tailnet name, code in
   * the fragment. Null when the tailnet name can't be read, and Settings shows
   * only the code.
   */
  pairUrl: string | null
}

/** `POST /pair` request body. */
export interface RemotePairRequest {
  code: string
  deviceName: string
}

/** `POST /pair` response. The token is returned once and never again (D11). */
export interface RemotePairResponse {
  token: string
  device: RemoteDeviceSummary
}

/** `POST /rpc` request body: one `invoke` or one `send` (§3.3). */
export interface RemoteRpcRequest {
  kind: 'invoke' | 'send'
  channel: IpcInvokeChannel | IpcSendChannel
  args: unknown[]
}

/**
 * `POST /rpc` response. `ok: false` carries a message fit for a toast.
 * `result` is omitted when the handler returned `undefined` so callers like
 * `runConvWrite` can still distinguish `undefined` (ok) from `null` (dropped).
 */
export type RemoteRpcResponse =
  { ok: true; result?: unknown } | { ok: false; error: string; code: RemoteRpcErrorCode }

/**
 * Why an RPC failed.
 *
 * `forbidden` covers every refusal: the channel is not on the allowlist, is
 * outside the device's scope, does not exist at all, or its arguments were
 * refused by a guard. They share one code on purpose, so the API can't be used
 * to probe which channels exist. `failed` means the handler itself threw.
 */
export type RemoteRpcErrorCode = 'forbidden' | 'failed'

/** One `GET /events` frame: a main → renderer push, forwarded (D8). */
export interface RemoteEventFrame {
  /**
   * Monotonic for as long as the desktop stays up, so a reconnect can replay
   * with `Last-Event-ID`. It restarts at 1 when the desktop does, which is what
   * {@link RemoteEventFrame.epoch} is for.
   */
  seq: number
  /**
   * This desktop run. A phone's `lastSeq` only ever goes up, so after a restart
   * it would hold an id higher than anything the new run will issue for a
   * while, and silently miss everything until the counter caught up. A frame
   * from a different epoch means "you were away for a restart": the client
   * forgets its position and the gateway replays what it still holds.
   */
  epoch: string
  channel: IpcEventChannel
  args: unknown[]
}

/** A space the phone may address (§3.8), as `GET /session` lists it. */
export interface RemoteSpaceInfo {
  id: string
  name: string
  /** True for the one the desktop is showing. The client defaults to it. */
  visible: boolean
}

/** `GET /session`: what the client needs to render its header. */
export interface RemoteSessionInfo {
  device: RemoteDeviceSummary
  desktopName: string
  appVersion: string
  /** The PM root currently open on the desktop (D13), by name only. */
  projectName: string | null
  /** False when no Kleron window is open; reads still work (§3.3). */
  windowOpen: boolean
  /**
   * The live spaces, for the client to address one with `X-Kleron-Space`.
   *
   * It comes from here rather than from `space:list` over `/rpc` because every
   * `/rpc` call must already name a space: a client with none yet has nowhere
   * to start. `/session` is the one route that names no space, so it is the one
   * route that can bootstrap the choice.
   */
  spaces: RemoteSpaceInfo[]
}

/** The gateway's own state, for Settings → Remote. */
export interface RemoteGatewayStatus {
  running: boolean
  port: number | null
  /** Set when the gateway refused to start or stopped itself (e.g. D2). */
  error: string | null
  devices: RemoteDeviceSummary[]
  connectedDeviceIds: string[]
}
