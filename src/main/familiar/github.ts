// The squad's GitHub access: a squad ask's Send runs `gh` on your ambient auth. Electron-free.
// Re-exports the shared `gh` wrapper from src/main/util/ghCli.ts.

export { runGh, type RunGhFn } from '../util/ghCli'
