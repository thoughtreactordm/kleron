import simpleGit, { type SimpleGit } from 'simple-git'

let git: SimpleGit | null = null

export function initGit(projectPath: string): void {
  git = simpleGit(projectPath)
}

export function clearGit(): void {
  git = null
}

export function getGit(): SimpleGit {
  if (!git) throw new Error('Git not initialized — no project open')
  return git
}
