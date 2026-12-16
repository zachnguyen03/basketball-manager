/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// vitest 2 bundles vite 5 types, so its `test` augmentation doesn't apply to vite 6's
// defineConfig; the spread skips the excess-property check (vitest still reads the block).
const test = {
  environment: 'node',
  include: ['src/**/*.test.ts'],
  passWithNoTests: true,
  testTimeout: 60000,
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  ...{ test },
})
