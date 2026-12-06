import { defineConfig } from 'vitest/config';

const SHARED_EXCLUDE = ['dist', 'node_modules'];
const FULL_COVERAGE_PERCENT = 100;

export const config = defineConfig({
  test: {
    coverage: {
      exclude: [
        'src/**/@types/**',
        'src/**/*.d.ts',
        'src/**/*.test.ts',
        'src/**/index.ts'
      ],
      include: ['src/**/*.ts'],
      provider: 'v8',
      reporter: ['text', 'lcov', 'html'],
      reportsDirectory: './coverage',
      thresholds: {
        branches: FULL_COVERAGE_PERCENT,
        functions: FULL_COVERAGE_PERCENT,
        lines: FULL_COVERAGE_PERCENT,
        statements: FULL_COVERAGE_PERCENT
      }
    },
    environment: 'node',
    exclude: [...SHARED_EXCLUDE, 'scripts/**'],
    globals: false,
    include: ['src/**/*.test.ts'],
    passWithNoTests: true
  }
});
