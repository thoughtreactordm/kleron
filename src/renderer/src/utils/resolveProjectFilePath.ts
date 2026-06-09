const ABSOLUTE_PATH_RE = /^(?:[a-zA-Z]:[\\/]|[\\/]{2}|\/)/

/** Resolve chat- and navigation-provided paths to a stable absolute file identity. */
export function resolveProjectFilePath(filePath: string, projectRoot?: string): string {
  if (ABSOLUTE_PATH_RE.test(filePath) || !projectRoot) return filePath

  const separator = projectRoot.includes('\\') && !projectRoot.includes('/') ? '\\' : '/'
  const root = projectRoot.replace(/[\\/]+$/, '')
  const relative = filePath.replace(/^(?:\.([\\/]))+/, '').replace(/^[\\/]+/, '')
  return `${root}${separator}${relative.replace(/[\\/]/g, separator)}`
}
