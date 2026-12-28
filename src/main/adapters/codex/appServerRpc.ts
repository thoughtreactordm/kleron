import type { ChildProcessWithoutNullStreams } from '../../platform/process'

const limit = 4 * 1024 * 1024
// A resumed thread's whole history, pasted images included, arrives as one frame.
const inboundLimit = 64 * 1024 * 1024
type Pending = {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}

/** One ID namespace and one failure boundary per child. Never forward raw diagnostics. */
export class AppServerRpc {
  onApproval?: (id: string | number, method: string, params: unknown) => void

  answer(id: string | number, allow: boolean): void {
    try {
      this.write({ id, result: { decision: allow ? 'accept' : 'decline' } })
    } catch {
      this.close()
    }
  }

  onNotification?: (method: string, params: unknown) => void
  private sequence = 0
  private pending = new Map<number, Pending>()
  private frame = Buffer.alloc(4096)
  private length = 0
  private closed = false

  constructor(
    private child: ChildProcessWithoutNullStreams,
    private disconnected: () => void,
    private timeout = 15000
  ) {
    const lost = (): void => this.close()
    for (const stream of [child.stdin, child.stdout, child.stderr]) stream.on('error', lost)
    child.once('error', lost)
    child.once('exit', lost)
    child.once('close', lost)
    child.stderr.resume()
    child.stdout.once('end', lost)
    child.stdout.on('data', (chunk: Buffer) => {
      try {
        this.read(chunk)
      } catch {
        // Malformed wire data can contain credentials.
        this.close('Invalid Codex App Server response. Update Codex and reconnect.')
      }
    })
  }

  async initialize(): Promise<void> {
    const result = await this.request('initialize', {
      clientInfo: { name: 'kleron', version: '1' }
    })
    if (
      !result ||
      typeof result !== 'object' ||
      !('userAgent' in result) ||
      typeof result.userAgent !== 'string' ||
      !result.userAgent.trim()
    ) {
      this.close()
      throw new Error('Incompatible Codex App Server. Update Codex and reconnect.')
    }
    this.write({ method: 'initialized' })
  }

  request(method: string, params: unknown): Promise<unknown> {
    if (this.closed || this.pending.size >= 128)
      return Promise.reject(new Error('Codex connection unavailable'))
    const id = ++this.sequence
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        // Metadata reads cannot execute work. Drop late replies without killing a live turn.
        if (['model/list', 'account/read', 'account/rateLimits/read'].includes(method)) {
          this.pending.delete(id)
          reject(new Error('Codex metadata request timed out.'))
        } else this.close('Codex request timed out. Check thread history before retrying.')
      }, this.timeout)
      this.pending.set(id, { resolve, reject, timer })
      try {
        this.write({ id, method, params })
      } catch {
        // Reject all outstanding calls through the same disconnect path.
        this.close()
      }
    })
  }

  private write(message: object): void {
    const line = JSON.stringify(message) + '\n'
    const input = this.child.stdin
    if (this.closed || !input.writable || input.writableLength + Buffer.byteLength(line) > limit)
      throw new Error('Codex input unavailable')
    input.write(line)
  }

  private read(chunk: Buffer): void {
    while (chunk.length && !this.closed) {
      const newline = chunk.indexOf(10)
      const bytes = newline < 0 ? chunk.length : newline
      const size = this.length + bytes
      if (size > inboundLimit) return this.close('Codex response exceeded frame limit')
      if (size > this.frame.length) {
        const next = Buffer.alloc(Math.min(inboundLimit, size * 2))
        this.frame.copy(next)
        this.frame = next
      }
      chunk.copy(this.frame, this.length, 0, bytes)
      this.length = size
      if (newline < 0) return
      const line = this.frame.toString('utf8', 0, size).trim()
      this.length = 0
      chunk = chunk.subarray(bytes + 1)
      if (line) this.dispatch(JSON.parse(line))
    }
  }

  private dispatch(message: Record<string, unknown>): void {
    const { method, id } = message
    if (typeof method === 'string') {
      if (id === undefined) return this.onNotification?.(method, message.params)
      if (typeof id !== 'string' && typeof id !== 'number') return this.close()
      if (
        method === 'item/commandExecution/requestApproval' ||
        method === 'item/fileChange/requestApproval'
      ) {
        if (this.onApproval) this.onApproval(id, method, message.params)
        else this.answer(id, false)
      } else if (method === 'item/permissions/requestApproval') {
        this.write({ id, result: { permissions: {}, scope: 'turn' } })
      } else {
        this.write({ id, error: { code: -32601, message: 'Unsupported request' } })
      }
      return
    }
    if (typeof id !== 'number') return
    const call = this.pending.get(id)
    if (!call) return
    this.pending.delete(id)
    clearTimeout(call.timer)
    if ('error' in message || !('result' in message))
      call.reject(new Error('Codex request failed. Check CLI compatibility and authentication.'))
    else call.resolve(message.result)
  }

  close(
    reason = 'Codex disconnected. Check installation and thread history before retrying.'
  ): void {
    if (this.closed) return
    this.closed = true
    for (const call of this.pending.values()) {
      clearTimeout(call.timer)
      call.reject(new Error(reason))
    }
    this.pending.clear()
    this.child.stdin.destroy()
    if (this.child.exitCode === null && this.child.signalCode === null) {
      this.child.kill()
      const force = setTimeout(() => this.child.kill('SIGKILL'), 5000)
      force.unref()
      this.child.once('exit', () => clearTimeout(force))
    }
    this.disconnected()
  }
}
