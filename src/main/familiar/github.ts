// familiar/github.ts — the squad's GitHub access: a squad ask's Send runs `gh`
// on your ambient auth (spec-familiar-squad §6.2). Electron-free.
// Re-exports the shared `gh` CLI wrapper from `src/main/util/ghCli.ts`.

export { runGh, type RunGhFn } from '../util/ghCli'
