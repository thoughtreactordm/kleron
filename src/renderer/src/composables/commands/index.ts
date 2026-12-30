// Every palette command and `kleron:open-*` handler the app registers at boot.
// Each domain keeps its own module here; this is the one place they are wired,
// called once from `useAppBootstrap` inside the app's context.

import { useWidgetCommands } from './useWidgetCommands'
import { usePanelCommands } from './usePanelCommands'
import { useContextCommands } from './useContextCommands'
import { usePreviewCommands } from './usePreviewCommands'
import { useAgentCommands } from './useAgentCommands'
import { useGitCommands } from './useGitCommands'
import { useWorkspaceCommands } from './useWorkspaceCommands'
import { useSpacesCommands } from './useSpacesCommands'
import { useKanbanCommands } from './useKanbanCommands'
import { useOnboardingCommands } from './useOnboardingCommands'
import { useBugReportCommands } from './useBugReportCommands'
import { useRemoteCommands } from './useRemoteCommands'
import { useWikiCommands } from './useWikiCommands'
import { useProseCommands } from './useProseCommands'
import { useArtifactCommands } from './useArtifactCommands'
import { useEditorCommands } from './useEditorCommands'
import { useScopeDeckCommands } from './useScopeDeckCommands'
import { useArtifactOpenHandlers, useProjectOpenHandler, useWikiOpenHandlers } from './openHandlers'

/** Register every palette command and open handler. Call once, in the app's context. */
export function registerAppCommands(): void {
  useWidgetCommands()
  usePanelCommands()
  useContextCommands()
  usePreviewCommands()
  useAgentCommands()
  useGitCommands()
  useWorkspaceCommands()
  useSpacesCommands()
  useKanbanCommands()
  useOnboardingCommands()
  useBugReportCommands()
  useRemoteCommands()
  useWikiCommands()
  useProseCommands()
  useWikiOpenHandlers()
  useArtifactCommands()
  useArtifactOpenHandlers()
  useProjectOpenHandler()
  useEditorCommands()
  useScopeDeckCommands()
}
