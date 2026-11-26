import path from 'node:path';
import { fileURLToPath } from 'node:url';
import js from '@eslint/js';
import vitest from '@vitest/eslint-plugin';
import { defineConfig, globalIgnores } from 'eslint/config';
import eslintConfigPrettier from 'eslint-config-prettier';
import { importX } from 'eslint-plugin-import-x';
import nodePlugin from 'eslint-plugin-n';
import globals from 'globals';
import { configs as tseslintConfigs } from 'typescript-eslint';

export default defineConfig([
  globalIgnores(['dist/**', 'node_modules/**', 'coverage/**']),
  js.configs.recommended,
  ...tseslintConfigs.recommendedTypeChecked,
  ...tseslintConfigs.stylisticTypeChecked,
  nodePlugin.configs['flat/recommended-module'],
  importX.flatConfigs.recommended,
  importX.flatConfigs.typescript,
  {
    files: ['**/*.{ts,mjs}'],
    languageOptions: {
      ecmaVersion: 'latest',
      globals: globals.node,
      parserOptions: {
        projectService: {
          allowDefaultProject: [
            'eslint.config.mjs',
            'vitest.config.ts',
            'tests/*.ts',
            'tests/helpers/*.ts',
          ],
          defaultProject: './tsconfig.test.json',
        },
        tsconfigRootDir: path.dirname(fileURLToPath(import.meta.url)),
      },
    },
    settings: {
      'import-x/resolver': {
        typescript: {
          project: './tsconfig.json',
        },
        node: true,
      },
    },
    rules: {
      'func-style': ['error', 'expression'],
      'prefer-arrow-callback': 'error',
      'n/no-missing-import': 'off',
      'n/prefer-node-protocol': 'error',
    },
  },
  {
    files: ['tests/**/*.test.ts'],
    ...vitest.configs.recommended,
  },
  {
    files: ['eslint.config.mjs'],
    ...tseslintConfigs.disableTypeChecked,
  },
  eslintConfigPrettier,
]);
