/// <reference types="vite/client" />
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="../../preload/index.d.ts" />

declare const __APP_VERSION__: string

declare module '*monaco-themes/themes/themelist.json' {
  const value: Record<string, string>
  export default value
}
