import type { MarkdownlintCli2ConfigurationSchema as MarkdownlintCli2ConfigSchema } from '@mnaoumov/typescript-dev-toolkit/linters/markdownlint-types/@types/markdownlint-cli2-config-schema';

import { commandNameAsCodeRule } from '@mnaoumov/obsidian-dev-toolkit/linters/markdownlint-rules/command-name-as-code';
import { noJudgingWordsRule } from '@mnaoumov/typescript-dev-toolkit/linters/markdownlint-rules/no-judging-words';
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
    'no-judging-words': {
      // CommonMark's own term for a line that continues a paragraph without its container's marker is a lazy continuation line.
      ignore: ['lazily', 'laziness', 'lazy']
    },
    'relative-links': true
  },
  customRules: [
    commandNameAsCodeRule,
    noJudgingWordsRule,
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
