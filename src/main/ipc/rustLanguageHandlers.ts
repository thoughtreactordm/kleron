import type { BrowserWindow } from 'electron'
import { ipcMain } from 'electron'
import type {
  RustDocumentPositionRequest,
  RustDocumentRequest,
  RustTextDocument
} from '@shared/rustLanguage'
import { rustLanguageService } from '../services/RustLanguageService'

export function registerRustLanguageHandlers(getWindow: () => BrowserWindow | null): void {
  rustLanguageService.onDiagnostics((payload) => {
    getWindow()?.webContents.send('rust:diagnostics', payload)
  })

  ipcMain.handle('rust:format', async (_event, input: { source: string; filePath: string }) =>
    rustLanguageService.format(input)
  )

  ipcMain.handle('rust:openDocument', async (_event, document: RustTextDocument) =>
    rustLanguageService.openDocument(document)
  )

  ipcMain.handle('rust:changeDocument', async (_event, document: RustTextDocument) =>
    rustLanguageService.changeDocument(document)
  )

  ipcMain.handle('rust:closeDocument', async (_event, uri: string) =>
    rustLanguageService.closeDocument(uri)
  )

  ipcMain.handle('rust:completion', async (_event, input: RustDocumentPositionRequest) =>
    rustLanguageService.completion(input)
  )

  ipcMain.handle('rust:hover', async (_event, input: RustDocumentPositionRequest) =>
    rustLanguageService.hover(input)
  )

  ipcMain.handle('rust:definition', async (_event, input: RustDocumentPositionRequest) =>
    rustLanguageService.definition(input)
  )

  ipcMain.handle('rust:references', async (_event, input: RustDocumentPositionRequest) =>
    rustLanguageService.references(input)
  )

  ipcMain.handle('rust:documentSymbols', async (_event, input: RustDocumentRequest) =>
    rustLanguageService.documentSymbols(input)
  )
}
