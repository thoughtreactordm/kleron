# Phase 2 WS3 — simple-git IPC + BottomBar (P2-6, P2-7)

**Branch:** `phase2/ws3-bottombar` → `main`

## Summary

Adds the git IPC layer (simple-git) and the BottomBar / TopBar VC icon. BottomBar displays the current branch and dirty indicator at the window bottom (VSCode-style); the TopBar VC icon navigates to the Version Control screen. Unblocks WS-5 (Agent → Review Bridge) and WS-6 (Version Control Screen).

## Changes

### 1. simple-git IPC handlers (P2-6)

- `simple-git` dependency
- `src/main/git/gitService.ts` — `initGit(path)`, `clearGit()`, `getGit()` (throws if no project)
- `src/main/ipc/gitHandlers.ts` — all 11 `git:*` IPC channels:
  - `git:status` → `{ branch, isDirty }`
  - `git:getFileAtRef`, `git:diffNames`, `git:stage`, `git:unstage`
  - `git:commit`, `git:push`, `git:pull`, `git:fetch`, `git:merge`, `git:rebase`
- `initGit()` called on project open (project:setPath, dialog:openFolder, startup reopen)
- `clearGit()` on project close
- Preload: `gitStatus`, `gitGetFileAtRef`, `gitDiffNames`, `gitStage`, `gitUnstage`, `gitCommit`, `gitPush`, `gitPull`, `gitFetch`, `gitMerge`, `gitRebase`

### 2. BottomBar + TopBar VC icon (P2-7)

- `useGitStatus` composable — project-aware branch/isDirty, exposes `refresh()` for git action handlers
- `BottomBar.vue` — fixed at window bottom, full width; branch icon + name + `●` when dirty; click → `/version-control`
- TopMenu: VC icon (git-branch) between Settings and Terminal; active state on `/version-control`
- `/version-control` route and placeholder view
- App.vue: BottomBar docked at bottom; dashboard content inset when project open

## Commits

1. **feat(P2-6): simple-git IPC handlers**
2. **feat(P2-7): BottomBar.vue + TopBar VC icon**

## What's not included

- WS-6 Version Control Screen (full staged/unstaged UI, commit, push, etc.) — placeholder route only
- WS-5 Agent → Review Bridge

## Test Plan

- [ ] `npm run dev` starts without errors
- [ ] Open project → BottomBar shows branch name at window bottom
- [ ] Make uncommitted change → `●` dirty indicator appears (amber)
- [ ] Click BottomBar → navigates to `/version-control`
- [ ] TopBar: Settings → VC icon → Terminal; VC active on `/version-control`
- [ ] Close project → BottomBar hidden, no git state
- [ ] `gitStatus()` returns correct branch and isDirty
- [ ] Auth errors on push/pull surface as IPC rejections
