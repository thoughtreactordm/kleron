# phase2/ws5-review-badge

## Summary

Closes out WS-5: the full agent-exit → diff → review loop is now reliable and polished end-to-end. Key additions:

- **Auto/Confirm execution modes** — Auto runs agents headlessly (piped stdin, PTY auto-exits), populates the Review view silently, then navigates there. Confirm keeps the existing interactive terminal flow.
- **Review bridge refactor** — Logic extracted into a standalone `reviewBridgeHandler` module called directly from the terminal store, with backup triggers in `useReviewBridge`. Deduplicates by terminal ID. Filters pre-existing untracked files from diffs using a captured baseline.
- **Stream-JSON stdout parser** — Auto-mode agents emit newline-delimited JSON; the parser buffers incomplete lines, emits `agent:tool-use` and `agent:output` timeline events with real content, and records a duration/cost summary on `result`.
- **Output buffering** — PTY data is buffered in `tab.outputBuffer` and replayed when the terminal panel is opened after an agent run, so output is never lost even when the panel is closed.
- **File tree context menu** — Right-clicking a file in the explorer shows Open in Code Editor, Open in Review Mode, and Delete File (with an optional "don't ask again" confirmation skip).
- **Settings: skip-delete-confirm** — New `useSettings` composable with module-level reactive state; Settings view adds a General section for the new toggle.
- **Timeline improvements** — `agent:complete` cards now have an "Open Review" button (lazy-triggers the bridge if needed). `agent:error` cards show a collapsible error details panel (exit code, command, truncated output). `agent:tool-use` events surface tool call names inline.
- **Running agent badge** — Terminal toggle button shows a live count of running agent tabs. REVIEW tab badge switches from the removed `chip` prop to `badge`.

## Changed files

| Area          | Files                                                                                                                     |
| ------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Types         | `types/agent.ts`, `types/terminal.ts`, `types/timeline.ts`                                                                |
| IPC / Preload | `main/index.ts`, `preload/index.ts`, `preload/index.d.ts`                                                                 |
| Review bridge | `reviewBridgeHandler.ts` _(new)_, `composables/useReviewBridge.ts`, `stores/reviewStore.ts`, `composables/useFileOpen.ts` |
| Kickoff       | `composables/useKickoff.ts`, `composables/useAgentConfig.ts`, `components/SpecToolbar.vue`                                |
| Terminal      | `stores/terminal.ts`, `components/TerminalTab.vue`                                                                        |
| Stdout parser | `utils/stdoutParser.ts`                                                                                                   |
| Timeline      | `components/Timeline.vue`, `stores/timeline.ts`                                                                           |
| Top menu      | `components/TopMenu.vue`                                                                                                  |
| File tree     | `components/FileTreeNode.vue`                                                                                             |
| Settings      | `composables/useSettings.ts` _(new)_, `views/Settings.vue`                                                                |
| App bootstrap | `App.vue`                                                                                                                 |

## Test plan

- [ ] Open a project, select a spec, choose **Auto** mode, pick an agent — terminal panel stays closed; Review view populates automatically when the agent exits
- [ ] Same flow with **Confirm** mode — terminal panel opens; "Open Review" button appears on the `agent:complete` timeline card
- [ ] Close and reopen the terminal panel mid-run; verify buffered output replays correctly
- [ ] Confirm the running-agent count badge increments/decrements on the terminal toggle button
- [ ] Agent failure (non-zero exit): confirm error toast appears and timeline card shows a collapsible details panel
- [ ] Right-click a file in the explorer: verify all three context menu items work; test delete with and without "don't ask again"
- [ ] Toggle "Skip delete confirmation" in Settings → General; verify file deletion skips the modal
- [ ] REVIEW tab badge shows unreviewed diff count; terminal button badge shows running count

🤖 Generated with [Claude Code](https://claude.com/claude-code)
