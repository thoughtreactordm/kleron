---
taskId: 01M5D7RBC7DN2QTMCRRW3AW565
title: 'Widget docs, guides and builder skills match the shipped API'
status: in-progress
priority: medium
labels:
  - widgets
  - docs
workstream: WS3
workstreamId: WS3-11
dependsOn:
  - 01M5D7R3A2RGNWQ810E6Q74N32
order: 127
created: '2026-10-20T18:04:09.989Z'
updated: '2026-10-20T19:27:22.422Z'
---
From the 2026-10-20 widgets API audit (batch 4 of 4). Do this last, so the docs describe what shipped.

## Drift
- **Every example fails discovery:** dotted ids (`com.example.x`) and missing `apiVersion: 1`, in the README, all four guides and both skills. Ids must match `^[a-z][a-z0-9-]*$` and equal the folder name.
- **`docs/widgets/guides/{vanilla,vue,react,svelte}.md`:**
  - Still use the `bridge` / `window.parent.bridge` global.
  - Wrongly say: "no module loader", "index.html is dev only", "host CSS vars are unavailable", "restart Kleron".
  - Recommend CDN scripts (blocked by `script-src 'self'`) and use a `slate` badge colour that isn't in the map.
- **`docs/widgets/skills/build-aub-{rich,thin}-widget.md`:** say Kleron is "dark mode only" and tell agents to read `window.parent.document` computed styles, which throws cross-origin. Point them at the theme vars and `kleron.onTheme` instead. They also use `bridge.*` and reverse-domain ids.
- **README remainder:**
  - Restart → Settings → Widgets → Reload.
  - "No CSP" is wrong; the permissions list is incomplete (`fs.widget`, `settings.read`, `contextCards`).
  - "Last matching rule wins" → first match.
  - The "disable suspends timers" claim must match the batch 2 behaviour.
  - Fix the `entry` vs `index.html` precedence wording, the `onFocus` claim and `disposeAll` in the lifecycle diagram.
- **Wiki `panel-widgets-api-design`:** reconcile `kleron.getData`, the settings allowlist (the doc lists `appearance.primaryColor`, the code doesn't) and "grants shown in Settings".

## Out of repo
The user's global `~/.claude/commands/build-aub-*.md` are older AllUrBase copies that write to `~/.allurbase/widgets/`. Ask before touching them.
