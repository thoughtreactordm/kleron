// Shared map of PTYs keyed by id. Non-terminal callers (e.g. PreviewSessionManager's worktree dev
// server) register theirs here too. Anything registered is killed by the before-quit and
// window-close cleanup loops in `src/main/index.ts`.

import type { IPty } from 'node-pty'

export const ptyRegistry = new Map<string, IPty>()
