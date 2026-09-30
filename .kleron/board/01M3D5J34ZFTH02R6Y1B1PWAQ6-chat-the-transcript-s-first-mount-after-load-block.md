---
taskId: 01M3D5J34ZFTH02R6Y1B1PWAQ6
title: >-
  chat: the transcript's first mount after load blocks for ~800 ms (~30 ms per
  message)
status: backlog
priority: medium
labels:
  - renderer
  - performance
  - chat
workstream: WS25
workstreamId: WS25-21
order: 117
created: '2026-09-25T20:54:24.143Z'
updated: '2026-09-25T20:54:24.143Z'
---
**A few seconds after the window loads, mounting the focused conversation's transcript blocks the renderer for about 800 ms. Anything typed or clicked in that window waits.**

## Measured (dev, `perf:vue` and `perf:longtask`, 2026-09-25)

| When | `<ChatMessageList> mount` | `<ChatMessageItem>` mounts | Long task |
|---|---|---|---|
| 20:06:19 | 825 ms | 26 (820 ms total) | max 1,201 ms |
| 20:27:07 | 779 ms | 28 (822 ms total) | max 845 ms |
| 20:29:08 | ~800 ms | 28 (791 ms total) | max 820 ms |

- Each happened **4–6 s after page load** (`atMs` 4,100–6,393), with 3 conversations loaded and nothing streaming. It's the first mount of the focused thread after a reload, not a conversation switch.
- About **30 ms per `<ChatMessageItem>` mount**, which is heavy for one message.
- Vue timing measures nest: `<Chat> patch`, `<ChatMessages> patch` and `<ChatMessageList> mount` are the same ~800 ms, not added together. `byComponent` shows counts of 2 for the same reason. It's one mount.
- This is dev with `app.config.performance` on, so production is somewhat faster. Measure there before and after (`perf:longtask` and the new `perf:frame` run in production when diagnostics are on).

## Step 1: find where the 30 ms per message goes

Before changing anything, split one `<ChatMessageItem>` mount:
- Lower `SLOW_RENDER_MS` (`src/renderer/src/diagnostics/install.ts`) to 0 locally, uncommitted, or record a DevTools Performance trace of a reload.
- Likely candidates: markdown parsing and rendering, Shiki highlighting of code blocks (synchronous?), file-reference pill parsing, tool-call and round cards (`RoundCardList`), diff cards.
- Note the message mix of the test conversation (text only, code blocks, tool calls), because the cost will depend on it.

## Step 2: fix options, depending on step 1

1. **Render off-screen messages later.** Mount the newest messages first (the view starts scrolled to the bottom), then the rest in idle chunks (`requestIdleCallback`). No visible change: the older messages are above the fold and are in place before anyone scrolls up.
2. **Make the expensive part lazy.** For example, highlight code blocks after first paint, showing the plain code first, or cache parsed markdown per message id.
3. **Virtualize the transcript.** This is a larger change with scroll-anchoring risks. Only if 1 and 2 aren't enough.

Out of scope: typing lag while the transcript is mounted (WS25-18).

## Acceptance

- Reloading the window with a long conversation focused produces no long task above 200 ms from the transcript mount (`perf:longtask` / `perf:frame`).
- The transcript looks the same once loaded: same messages, formatting, highlighting and scroll position (at the bottom).
- `npm run lint && npm run typecheck` pass.
