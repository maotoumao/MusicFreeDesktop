import { defineConfig } from 'eslint/config';
import js from '@eslint/js';
import globals from 'globals';
import importPlugin from 'eslint-plugin-import';
import tseslint from 'typescript-eslint';

export default defineConfig([
    js.configs.recommended,
    ...tseslint.configs.recommended,
    {
        languageOptions: {
            globals: {
                ...globals.browser,
                ...globals.node,
            },
        },
        plugins: {
            import: importPlugin,
        },
        settings: {
            'import/resolver': {
                typescript: true,
                node: true,
            },
        },
        rules: {
            ...importPlugin.configs.recommended.rules,
            ...(importPlugin.configs.electron?.rules ?? {}),
            ...(importPlugin.configs.typescript?.rules ?? {}),
            '@typescript-eslint/member-ordering': [
                'warn',
                {
                    default: [
                        'signature',
                        'public-static-field',
                        'protected-static-field',
                        'private-static-field',
                        'public-instance-field',
                        'protected-instance-field',
                        'private-instance-field',
                        'constructor',
                        'public-static-method',
                        'protected-static-method',
                        'private-static-method',
                        'public-instance-method',
                        'protected-instance-method',
                        'private-instance-method',
                    ],
                },
            ],
            '@typescript-eslint/no-unused-vars': [
                'error',
                {
                    argsIgnorePattern: '^_',
                    varsIgnorePattern: '^_',
                    caughtErrorsIgnorePattern: '^_',
                    destructuredArrayIgnorePattern: '^_',
                },
            ],
            '@typescript-eslint/no-explicit-any': 'off',
            '@typescript-eslint/ban-ts-comment': 'off',
        },
    },
    {
        // 单文件不超过 600 行（规则见 AGENTS.md「代码组织」）；测试与生成文件不计
        ignores: ['**/*.test.*', '**/*.generated.*'],
        rules: { 'max-lines': ['error', { max: 600 }] },
    },
    {
        // 本规则之前就已超长的文件：名单只减不增，改它们时净增量压到一两行调用
        files: [
            'src/infra/downloadManager/main/index.ts',
            'src/infra/localMusic/main/index.ts',
            'src/infra/playlist/main/index.ts',
            'src/infra/playlist/renderer/index.ts',
            'src/infra/pluginManager/main/index.ts',
            'src/infra/themepack/preload/main.ts',
            'src/main/core/windowManager.ts',
            'src/renderer/mainWindow/components/business/SongTable/index.tsx',
            'src/renderer/mainWindow/core/trackPlayer/index.ts',
            'src/renderer/mainWindow/pages/ComponentShowcasePage/index.tsx',
        ],
        rules: { 'max-lines': 'off' },
    },
]);
