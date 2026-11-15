---
taskId: 01M7DXBRCP9DW8W4H5WWJVN6E4
title: 'Relaunch restores live spaces, lazily'
status: in-progress
priority: medium
labels:
  - p2
workstream: WS35
workstreamId: WS35-18
dependsOn:
  - 01M7DX9XGQD99CAX7GDXYD6V0M
  - 01M7DXACSVNAFSAXHPC31YGZ52
  - 01M7DXAN927VVV8SG9KT85Z6SD
order: 0
created: '2026-11-14T20:53:09.652Z'
updated: '2026-11-15T02:22:46.469Z'
---
Spec: [[spec-hub]] (H26; P2, card P2-j).

## Scope
- Persist which spaces were live, and which was visible, alongside today's `activeProject` boot pointer.
- On launch, every space that was live becomes live again: its context, watchers, chat DB and claim. Only the visible space mounts its grid and starts language servers. The others mount on first visit, through the cold-return path.
- Terminals and agent processes don't survive a quit. Agent sessions resume as after a restart today.
- **`startup.reopenLastProject` off:** nothing comes back live. Kleron boots to the Hub, and pinned spaces show dimmed in the strip.
- A space that can't be restored (folder gone, claimed by another instance) drops to Inactive with one notice that names why, not one per space.

## Done when
- Quitting with three live spaces and relaunching brings back three live tiles with only one grid mounted.
- With the setting off, the app boots to the Hub with nothing live.
