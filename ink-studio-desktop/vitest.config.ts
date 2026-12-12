import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: [
      'src/**/__tests__/**/*.test.{ts,tsx}',
      'src/**/*.test.{ts,tsx}',
      'electron/**/__tests__/**/*.test.ts',
    ],
    environmentMatchGlobs: [
      ['**/*.test.tsx', 'jsdom'],
      ['**/__tests__/**/*.test.tsx', 'jsdom'],
      // DOM APIs (Image / URL.createObjectURL) — media element registry
      ['**/mediaElements.test.ts', 'jsdom'],
    ],
  },
});
