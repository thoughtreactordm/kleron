import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    root: './packages/vite-plugin-source-map',
    include: ['test/**/*.test.ts']
  }
})
