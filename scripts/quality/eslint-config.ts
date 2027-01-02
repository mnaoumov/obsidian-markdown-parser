/**
 * @file
 *
 * The ESLint configuration: the shared one of `@mnaoumov/typescript-dev-toolkit`, plus what is specific to this repository.
 *
 * It calls the shared configuration instead of copying it, so a rule added there applies here with the next toolkit update.
 */

import type { EslintConfigContext } from '@mnaoumov/typescript-dev-toolkit/linters/eslint-config';
import type { Linter } from 'eslint';

import { defineEslintConfigs } from '@mnaoumov/typescript-dev-toolkit/linters/eslint-config';
import { noRestrictedSyntaxRuleEntries } from '@mnaoumov/typescript-dev-toolkit/linters/eslint-no-restricted-syntax';
// eslint-disable-next-line import-x/no-rename-default, import-x/no-named-as-default -- The default export name `index` is too confusing.
import jsdoc, { configs as jsdocConfigs } from 'eslint-plugin-jsdoc';
import { defineConfig } from 'eslint/config';

/**
 * The ESLint configurations.
 */
export const configs = defineEslintConfigs({
  customConfigs(context): Linter.Config[] {
    return [
      ...getJsdocConfigs(context),
      ...getLocalConfigs(context)
    ];
  }
});

function getJsdocConfigs(context: EslintConfigContext): Linter.Config[] {
  return defineConfig([
    {
      ...jsdocConfigs['flat/recommended-typescript-error'],
      files: context.sourceFiles,
      ignores: context.testFiles
    },
    {
      files: context.sourceFiles,
      ignores: context.testFiles,
      plugins: {
        jsdoc
      },
      rules: {
        'jsdoc/check-tag-names': [
          'error',
          {
            definedTags: [
              'remarks',
              'typeParam'
            ]
          }
        ],
        /*
         * Empty JSDoc blocks are never a valid substitute for real documentation, regardless of how they appear
         * (hand-written or inserted by `jsdoc/require-jsdoc`'s autofix as a placeholder). `enableFixer: false` keeps
         * the empty block in place and reports it, forcing a real description to be written instead of silently
         * deleting the placeholder and re-triggering `require-jsdoc`.
         */
        'jsdoc/no-blank-blocks': ['error', { enableFixer: false }],
        'jsdoc/require-description': 'error',
        'jsdoc/require-file-overview': 'error',
        'jsdoc/require-jsdoc': [
          'error',
          {
            contexts: [
              {
                context: 'ExportNamedDeclaration > FunctionDeclaration'
              },
              {
                context: 'ExportDefaultDeclaration > FunctionDeclaration'
              },
              {
                context: 'ExportNamedDeclaration > VariableDeclaration > VariableDeclarator > ArrowFunctionExpression'
              },
              {
                context: 'ExportDefaultDeclaration > ArrowFunctionExpression'
              },
              {
                context: 'ExportNamedDeclaration MethodDefinition:not([accessibility="private"])'
              },
              {
                context: 'ExportDefaultDeclaration MethodDefinition:not([accessibility="private"])'
              },
              {
                context: 'ExportNamedDeclaration > ClassDeclaration > ClassBody > PropertyDefinition:not([accessibility=\'private\'])'
              },
              {
                context: 'ExportDefaultDeclaration > ClassDeclaration > ClassBody > PropertyDefinition:not([accessibility=\'private\'])'
              },
              {
                context: 'ExportNamedDeclaration > ClassDeclaration > ClassBody > TSAbstractPropertyDefinition:not([accessibility=\'private\'])'
              },
              {
                context: 'ExportDefaultDeclaration > ClassDeclaration > ClassBody > TSAbstractPropertyDefinition:not([accessibility=\'private\'])'
              },
              {
                context: 'ExportNamedDeclaration > TSInterfaceDeclaration'
              },
              {
                context: 'ExportNamedDeclaration > TSTypeAliasDeclaration'
              },
              {
                context: 'ExportNamedDeclaration > TSEnumDeclaration'
              },
              {
                context: 'ExportNamedDeclaration > ClassDeclaration'
              },
              {
                context: 'ExportDefaultDeclaration > ClassDeclaration'
              }
            ],
            publicOnly: false,
            require: {
              ArrowFunctionExpression: false,
              ClassDeclaration: false,
              ClassExpression: false,
              FunctionDeclaration: false,
              MethodDefinition: false
            }
          }
        ],
        'jsdoc/require-throws-type': 'off',
        'jsdoc/tag-lines': [
          'error',
          'any',
          {
            startLines: 1
          }
        ]
      },
      settings: {
        jsdoc: {
          tagNamePreference: {
            template: 'typeParam'
          }
        }
      }
    }
  ]);
}

function getLocalConfigs(context: EslintConfigContext): Linter.Config[] {
  return defineConfig([
    {
      files: context.allFiles(),
      rules: {
        'no-restricted-syntax': [
          'error',
          ...noRestrictedSyntaxRuleEntries,
          {
            message: 'Avoid dynamic import(). Use static imports instead. Only use dynamic imports for deferred/conditional loading.',
            selector: 'ImportExpression'
          }
        ],
        // CommonMark's own term for a line that continues a paragraph without its container's marker is a lazy continuation line.
        'typescript-dev-toolkit/no-judging-words': ['error', { ignore: ['lazily', 'laziness', 'lazy'] }]
      }
    },
    {
      /*
       * These files hold markdown and note names as test data, where the escape says which character is meant more
       * exactly than a name would: most of them differ only in the order or the composition of their combining marks.
       */
      files: [
        ...context.testFiles,
        'scripts/capture/worker-oracle.ts',
        'src/oracle/**/cases.ts',
        'src/oracle/links/special-names.ts'
      ],
      rules: {
        'unicorn/no-magic-escape-sequences': 'off'
      }
    },
    {
      /*
       * These files are in neither package, because no entry point reaches them, so they may import a development dependency.
       * They are named one by one: an entry point does reach other files of `src/oracle/`, such as `classes/score.ts`.
       */
      files: [
        'src/demo-plugin/**/*.ts',
        'src/oracle/checks/engine-differential.ts',
        'src/oracle/spec/reference-html.ts'
      ],
      rules: {
        'import-x/no-extraneous-dependencies': ['error', { devDependencies: true }]
      }
    },
    {
      // Every script here is a CLI entry point, so its output is its interface.
      files: context.scriptFiles,
      rules: {
        'no-console': 'off'
      }
    }
  ]);
}
