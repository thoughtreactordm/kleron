/**
 * NDJSON primitives shared by every stream-json reader: the chat parsers
 * (`StreamParserService`, `CodexParserService`) and the one-shot delegate
 * runners (`services/delegate/*Runner.ts`). Electron-free.
 */

/** One NDJSON line as JSON, or undefined when it is not JSON. */
export function parseJsonLine<T>(line: string): T | undefined {
  try {
    return JSON.parse(line) as T
  } catch {
    // not a JSON line (plain CLI output, a partial write): callers skip it
    return undefined
  }
}

/**
 * Frames streamed text into complete lines. `push` returns the lines a chunk
 * completed and holds the unterminated tail until its newline arrives;
 * `flush` hands that tail over once the stream has ended.
 */
export class LineFramer {
  private pending = ''

  push(chunk: string): string[] {
    const lines = (this.pending + chunk).split('\n')
    this.pending = lines.pop() ?? ''
    return lines
  }

  /** The unterminated tail, if any, and reset. */
  flush(): string {
    const tail = this.pending
    this.pending = ''
    return tail
  }
}
