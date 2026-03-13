/// <reference types="vite/client" />

// electron-vite asset imports (e.g. import icon from './icon.png?asset')
declare module '*?asset' {
  const path: string
  export default path
}
