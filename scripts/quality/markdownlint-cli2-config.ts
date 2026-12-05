import type { MarkdownlintCli2ConfigurationSchema as MarkdownlintCli2ConfigSchema } from '@mnaoumov/typescript-dev-toolkit/linters/markdownlint-types/@types/markdownlint-cli2-config-schema';

import { commandNameAsCodeRule } from '@mnaoumov/obsidian-dev-toolkit/linters/markdownlint-rules/command-name-as-code';
import relativeLinksRule from 'markdownlint-rule-relative-links';

export const config: MarkdownlintCli2ConfigSchema = {
  config: {
    // The docs name Obsidian commands, which are written as one code span over the whole name.
    'command-name-as-code': true,
    'MD013': false,
    'MD024': {
      // eslint-disable-next-line camelcase -- Markdownlint config schema uses snake_case keys.
      siblings_only: true
    },
    'MD052': {
      // eslint-disable-next-line camelcase -- Markdownlint config schema uses snake_case keys.
      ignored_labels: ['!note', '!warning'],
      // eslint-disable-next-line camelcase -- Markdownlint config schema uses snake_case keys.
      shortcut_syntax: true
    },
    'relative-links': true
  },
  customRules: [
    commandNameAsCodeRule,
    relativeLinksRule
  ],
  globs: [
    '**/*.md'
  ],
  ignores: [
    'node_modules/**',
    '.git/**',
    'dist/**'
  ]
};
