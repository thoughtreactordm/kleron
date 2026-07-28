/**
 * rustfmt, as one of the formatters `formatCode` can pick.
 *
 * All that survives of the old Rust language module, which WS15-8 deleted: its
 * completion, hover, definition, reference, symbol and diagnostic providers are
 * now rust-analyzer answering through the one CodeMirror LSP client, like every
 * other language. Formatting never went through the language server, so it did
 * not move with them.
 */

/**
 * Format `source` with rustfmt, or return it unchanged.
 *
 * Unchanged rather than thrown, on both the no-path and the failed branch: the
 * caller applies the result to the buffer, and a machine without a Rust
 * toolchain should be a no-op rather than an error the user has to dismiss on
 * every save.
 */
export async function formatRustCode(source: string, filePath?: string): Promise<string> {
  if (!filePath) return source

  const result = await window.api.rustFormat(source, filePath)
  if (!result.ok) {
    console.warn('[rustFormatter] rustfmt failed:', result.error)
    return source
  }
  return result.code
}
