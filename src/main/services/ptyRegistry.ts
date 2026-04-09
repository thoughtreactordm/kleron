// =============================================================================
// PTY Registry — shared map of PTY (or PTY-like) instances keyed by id.
// =============================================================================
// Extracted from src/main/index.ts so non-terminal callers (e.g.
// PreviewSessionManager spawning a worktree's dev server) can register their
// PTYs in the same map without forking a parallel PTY tracking path.
//
// Anything registered here is killed by the global before-quit / window-close
// cleanup loops in src/main/index.ts.
// =============================================================================

import type { IPty } from 'node-pty'

export const ptyRegistry = new Map<string, IPty>()
