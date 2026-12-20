import type {
  ThemeCssUpdatedEvent,
  ThemeDeleteRequest,
  ThemeExportRequest,
  ThemeOpenCssRequest,
  ThemeSaveRequest
} from '../../shared/theme'
import { invokeIpc, onIpc } from '../ipc'

export const themesApi = {
  themesList: () => invokeIpc('themes:list'),
  themesSave: (req: ThemeSaveRequest) => invokeIpc('themes:save', req),
  themesDelete: (req: ThemeDeleteRequest) => invokeIpc('themes:delete', req),
  themesImport: () => invokeIpc('themes:import'),
  themesExport: (req: ThemeExportRequest) => invokeIpc('themes:export', req),
  themesOpenCssInEditor: (req?: ThemeOpenCssRequest) => invokeIpc('themes:open-css-in-editor', req),
  onThemesChanged: (callback: () => void): (() => void) => onIpc('themes:changed', callback),
  onThemesCssUpdated: (callback: (payload: ThemeCssUpdatedEvent) => void): (() => void) =>
    onIpc('themes:css-updated', callback)
}
