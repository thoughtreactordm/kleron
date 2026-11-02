// Fakes for the Discord connector's tests: a gateway socket the test plays
// Discord on.

import type { GatewaySocket } from '../connectors/discord/gateway'

/** A gateway socket the test plays Discord on. */
export class FakeSocket implements GatewaySocket {
  sent: { op: number; d: unknown }[] = []
  closed: number | null = null
  onmessage: GatewaySocket['onmessage'] = null
  onclose: GatewaySocket['onclose'] = null
  onerror: GatewaySocket['onerror'] = null

  constructor(readonly url: string) {}

  send(data: string): void {
    this.sent.push(JSON.parse(data))
  }
  close(code = 1000): void {
    this.closed = code
    // Discord echoes the code; the close event lands after the call returns.
    queueMicrotask(() => this.onclose?.({ code }))
  }
  /** Discord sends a payload. */
  push(op: number, d: unknown, extra: { s?: number; t?: string } = {}): void {
    this.onmessage?.({ data: JSON.stringify({ op, d, s: extra.s ?? null, t: extra.t ?? null }) })
  }
  /** Discord (or the network) closes the socket. */
  drop(code: number): void {
    this.onclose?.({ code })
  }
  ops(): number[] {
    return this.sent.map((p) => p.op)
  }
}
