// =============================================================================
// Project State — single source of truth for the currently-open project path.
// =============================================================================
// Extracted from src/main/index.ts so the filesystem, formatter, terminal, and
// project IPC modules can read/mutate the active project path without index.ts
// owning a closure variable that every handler captures.
//
// Mutation still flows through project:setPath / dialog:openFolder (see
// ipc/projectHandlers.ts); this module only holds the value.
// =============================================================================

import path from 'path'

let currentProjectPath: string | null = null

export function getCurrentProjectPath(): string | null {
  return currentProjectPath
}

export function setCurrentProjectPath(value: string | null): void {
  currentProjectPath = value
}

/**
 * Validate that a resolved path is within the current project root.
 * Throws if no project is open or the path escapes the project directory.
 */
export function assertWithinProject(filePath: string): string {
  if (!currentProjectPath) throw new Error('No project is open')
  const root = path.resolve(currentProjectPath)
  const resolved = path.isAbsolute(filePath) ? path.resolve(filePath) : path.resolve(root, filePath)
  if (!resolved.startsWith(root + path.sep) && resolved !== root) {
    throw new Error('Path is outside the project directory')
  }
  return resolved
}
