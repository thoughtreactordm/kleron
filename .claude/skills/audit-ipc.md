# /audit-ipc

Audit IPC contract consistency across the three Electron process boundaries: main handlers, preload bridge, and renderer type declarations.

## When to Use

- After adding or modifying an IPC channel
- Before committing IPC-related changes
- As a periodic health check on the IPC surface

## Steps

1. **Scan main process handlers** — Read all IPC handler registrations across:
   - `src/main/index.ts` — look for `ipcMain.handle()` and `ipcMain.on()` calls
   - `src/main/ipc/*.ts` — all handler modules (gitHandlers, settingsHandlers, storeHandlers, worktreeHandlers, ollamaHandlers)

   For each channel, extract:
   - Channel name (e.g. `'git:status'`)
   - Pattern: `handle` (request/response) vs `on` (fire-and-forget)
   - Parameter types (from the handler signature)
   - Return type (from the handler body or explicit typing)

2. **Scan preload bridge** — Read `src/preload/index.ts` and extract every method exposed via `contextBridge.exposeInMainWorld('api', ...)`:
   - Method name (e.g. `gitStatus`)
   - Which IPC channel it maps to (the `ipcRenderer.invoke()` or `.on()` argument)
   - Parameter forwarding (are all main handler params passed through?)
   - Return type assertion (the `as Promise<T>` cast)

3. **Scan renderer type declarations** — Read `src/preload/index.d.ts` and extract every property on the `window.api` interface:
   - Method name
   - Parameter types
   - Return type

4. **Cross-reference all three layers** — For each IPC channel found in step 1, verify:

   | Check                       | What to verify                                                                                         |
   | --------------------------- | ------------------------------------------------------------------------------------------------------ |
   | **Bridge exists**           | A corresponding method exists in `src/preload/index.ts`                                                |
   | **Type declaration exists** | A corresponding property exists in `src/preload/index.d.ts`                                            |
   | **Channel name matches**    | The preload method invokes the exact same channel string as the main handler                           |
   | **Parameters forwarded**    | All parameters from the main handler are accepted and forwarded by the preload method                  |
   | **Return type consistent**  | The `index.d.ts` return type matches what the main handler actually returns                            |
   | **Push events wired**       | For `mainWindow.webContents.send()` calls, verify a matching `onXxx` listener method exists in preload |

   Also check the reverse direction:
   - Methods in preload that reference channels with no main handler (dead code)
   - Type declarations in `index.d.ts` with no matching preload implementation

5. **Check renderer consumption** — For any new or modified channels, search `src/renderer/src/` for usage:
   - Grep for `window.api.<methodName>` calls
   - Verify the call-site types are compatible with the declared types
   - Flag any channels that are declared but never consumed (potential dead code)

6. **Report findings** — Present results as a table:

   ```
   Channel              Main  Preload  Types  Consumed  Issues
   ─────────────────────────────────────────────────────────────
   git:status           ✓     ✓        ✓      ✓         —
   terminal:spawn       ✓     ✓        ✓      ✓         —
   foo:newChannel       ✓     ✗        ✗      ✗         Missing preload + types
   ```

   For each issue found, provide:
   - The specific file and line that needs updating
   - A code snippet showing what should be added/changed
   - Whether it's a missing bridge method, missing type, parameter mismatch, or dead code

7. **Offer to fix** — If issues are found, ask the user whether to apply fixes automatically. If approved:
   - Add missing preload bridge methods following the established pattern (arrow function wrapping `ipcRenderer.invoke`/`.on`)
   - Add missing type declarations to `index.d.ts`
   - Fix parameter mismatches
   - Do NOT delete dead code without explicit user approval

## Notes

- Push events (main→renderer) use `mainWindow.webContents.send()` in main and `ipcRenderer.on()` in preload. These return unsubscribe functions following the pattern: `(callback) => { const handler = ...; ipcRenderer.on(channel, handler); return () => ipcRenderer.removeListener(channel, handler) }`
- The preload bridge **cannot expose nested objects with functions** — all methods must be top-level properties on the `api` object
- Naming convention: main channels use `domain:action` (e.g. `git:status`), preload methods use camelCase (e.g. `gitStatus`)
- All request/response methods use `ipcRenderer.invoke()` and return `Promise<T>`
- The only synchronous method is `storeSetSync` using `ipcRenderer.sendSync()`
