---
title: Experience Modes
created: '2026-09-29T17:24:16.764Z'
updated: '2026-09-29T17:24:16.764Z'
---
# Experience Modes

Kleron has three **experience modes**: Lite, Nimble and Advanced. A mode decides which panels and features are on by default. You pick one the first time you open Kleron, and you can switch at any time.

A mode never locks anything away. Any feature a mode leaves off can be turned back on in Settings.

## The three modes

| | Lite | Nimble | Advanced |
|---|---|---|---|
| Chat, Explorer, Markdown, Wiki, Kanban, Artifacts, Media, Wellbeing, Settings | ✓ | ✓ | ✓ |
| Editor, Terminal, Git (and History), Preview, Agents, Insights | – | ✓ | ✓ |
| Editor Mode | – | ✓ | ✓ |
| Several chats open at once | – | ✓ | ✓ |
| Effort picker | – (capped at medium) | ✓ | ✓ |
| Auto permission mode | – (Default and Plan only) | ✓ | ✓ |
| FAFO (run in the project folder instead of a worktree) | – | ✓ | ✓ |
| Multi-folder workspaces | – | – | ✓ |
| Ouro loops | – | – | ✓ |
| Panel widgets | – | – | ✓ |
| Agents driving the Preview | – | – | ✓ |

- **Lite** is chat-first. You get one open conversation, and agents work in an isolated worktree. You review their changes and Apply them when you are ready. It suits procedural and discovery work, and people who don't write code every day.
- **Nimble** adds the full development workspace: editor, terminal, git, preview, and the controls for effort and permissions.
- **Advanced** is everything Kleron has, including the orchestration extras.

Features that are off by default, such as speech, the delegator, workstreams and wellbeing timers, stay off in every mode until you turn them on.

## Switching modes

- **Settings → General → Experience mode**, or
- the command palette: **Switch experience mode…**

Before the switch applies, a summary shows exactly what will change.

## Overriding a mode

A mode only sets defaults. If you change a setting yourself, your value wins and survives mode switches. Settings you have changed show a **Customized** badge, and you can reset each one back to the mode's default.

For example, in Lite you can turn on just the Git panel under **Settings → Layout** and keep everything else Lite.

## Agents and modes

Agents are told which mode is active and which features are off, so they won't suggest what you've hidden. Before a mode is picked, the agent in the welcome chat can help you choose one and apply it.

Design and per-setting decisions: [[spec-experience-modes]].
