/**
 * rustfmt, one of the formatters `formatCode` can pick. Formatting never went through the language
 * server, so it stayed here when the rest of the Rust module moved to rust-analyzer.
 */

/**
 * Returns `source` unchanged rather than throwing, on a missing path or a failed rustfmt run: the
 * caller applies the result to the buffer, and a machine without a Rust toolchain should be a
 * no-op, not an error on every save.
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
