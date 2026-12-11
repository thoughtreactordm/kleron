export function languageFromExt(filepath: string): string {
  const ext = filepath.split('.').pop()?.toLowerCase() ?? ''
  const map: Record<string, string> = {
    ts: 'typescript',
    tsx: 'typescript',
    js: 'javascript',
    jsx: 'javascript',
    vue: 'html',
    svelte: 'html',
    astro: 'html',
    json: 'json',
    md: 'markdown',
    css: 'css',
    html: 'html',
    py: 'python',
    rs: 'rust'
  }
  return map[ext] ?? 'plaintext'
}
