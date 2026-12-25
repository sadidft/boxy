import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  define: { __BUILD_ID__: JSON.stringify('test'), __COMMIT__: JSON.stringify('test') },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    coverage: {
      provider: 'v8',
      reporter: ['text-summary', 'html', 'lcov'],
      include: ['src/**'],
      exclude: [
        'src/content/**',
        'src/styles/**',
        'src/test/**',
        'src/main.tsx',
        'src/**/*.test.{ts,tsx}',
        'src/**/*.d.ts',
      ],
      // Two kinds of gate. The logic layers (template engine, query language, search, repos, import and
      // export) are unit-tested and must stay that way: measured 90/82/93/92 (core) and 86/68/84/91
      // (data) when the gates were added. The project-wide floor only catches a suite that silently
      // stopped running; screens and dialogs are covered by Playwright, not by these numbers.
      thresholds: {
        statements: 40,
        branches: 30,
        functions: 22,
        lines: 40,
        'src/core/**': { statements: 85, branches: 70, functions: 85, lines: 88 },
        'src/data/**': { statements: 78, branches: 60, functions: 72, lines: 84 },
      },
    },
  },
});
