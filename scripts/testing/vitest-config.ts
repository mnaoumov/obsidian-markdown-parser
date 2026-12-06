import { defineConfig } from 'vitest/config';

const SHARED_EXCLUDE = ['dist', 'node_modules'];

const FULL_COVERAGE_PERCENT = 100;
const FULL_COVERAGE = {
  branches: FULL_COVERAGE_PERCENT,
  functions: FULL_COVERAGE_PERCENT,
  lines: FULL_COVERAGE_PERCENT,
  statements: FULL_COVERAGE_PERCENT
};

// The totals reached on 2026-12-04, held so the tree cannot fall back below them.
const FLOOR_BRANCHES_PERCENT = 90.9;
const FLOOR_FUNCTIONS_PERCENT = 96.8;
const FLOOR_LINES_PERCENT = 96;
const FLOOR_STATEMENTS_PERCENT = 96;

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
      // The whole tree is held at the coverage it has reached, so it cannot fall back, and every folder already at
      // 100% is held there. A folder joins the 100% list as its gap closes; once all are in, the totals become 100.
      thresholds: {
        'branches': FLOOR_BRANCHES_PERCENT,
        'functions': FLOOR_FUNCTIONS_PERCENT,
        'lines': FLOOR_LINES_PERCENT,
        'src/demo-plugin/**': FULL_COVERAGE,
        'src/editor/**': FULL_COVERAGE,
        'src/entries/**': FULL_COVERAGE,
        'src/metadata/**': FULL_COVERAGE,
        'src/oracle/*.ts': FULL_COVERAGE,
        'src/oracle/checks/**': FULL_COVERAGE,
        'src/oracle/classes/**': FULL_COVERAGE,
        'src/oracle/links/**': FULL_COVERAGE,
        'src/oracle/modes/**': FULL_COVERAGE,
        'src/oracle/obsidian-markdown/**': FULL_COVERAGE,
        'src/oracle/remark-obsidian/**': FULL_COVERAGE,
        'src/oracle/spec/**': FULL_COVERAGE,
        'src/remark/**': FULL_COVERAGE,
        'src/shared/**': FULL_COVERAGE,
        'src/syntax/**': FULL_COVERAGE,
        'statements': FLOOR_STATEMENTS_PERCENT
      }
    },
    environment: 'node',
    exclude: [...SHARED_EXCLUDE, 'scripts/**'],
    globals: false,
    include: ['src/**/*.test.ts'],
    passWithNoTests: true
  }
});
