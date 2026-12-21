// Mirrors Avenx-JS/language-server's eslint.config.mjs, adapted to CommonJS:
// the extension is loaded by VS Code with `require`.
import js from '@eslint/js';
import jsdoc from 'eslint-plugin-jsdoc';

export default [
  js.configs.recommended,
  jsdoc.configs['flat/recommended'],

  {
    ignores: [
      '**/node_modules/',
      '.vscode-test/',
      '**/*.vsix',
      // The smoke test's Avenx project (components are markup, not JavaScript).
      'test/smoke/fixture/',
      'test/smoke/modules-fixture/',
    ],
  },

  {
    files: ['**/*.js'],

    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'commonjs',

      globals: {
        // Node / CommonJS globals
        require: 'readonly',
        module: 'writable',
        exports: 'writable',
        __dirname: 'readonly',
        __filename: 'readonly',
        process: 'readonly',
        console: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        setInterval: 'readonly',
        clearInterval: 'readonly',
        setImmediate: 'readonly',
        clearImmediate: 'readonly',
        queueMicrotask: 'readonly',
        structuredClone: 'readonly',
        performance: 'readonly',
        AbortController: 'readonly',
        AbortSignal: 'readonly',
        URL: 'readonly',
        URLSearchParams: 'readonly',
        fetch: 'readonly',
        TextEncoder: 'readonly',
        TextDecoder: 'readonly',
        globalThis: 'writable',
        Buffer: 'readonly',
      },
    },
  },

  {
    files: ['**/*.js', '**/*.mjs'],

    plugins: {
      jsdoc: jsdoc,
    },

    rules: {
      indent: ['error', 2, { SwitchCase: 1 }],
      quotes: [
        'error',
        'single',
        {
          avoidEscape: true,
          allowTemplateLiterals: true,
        },
      ],
      semi: ['error', 'always'],
      'no-var': 'error',
      'prefer-const': 'error',
      'prefer-arrow-callback': 'error',
      camelcase: ['error', { properties: 'always' }],

      'jsdoc/require-jsdoc': [
        'error',
        {
          require: {
            MethodDefinition: true,
            ClassDeclaration: true,
          },
        },
      ],

      'jsdoc/require-param': 'error',
      'jsdoc/require-returns': 'off',
      'jsdoc/require-param-description': 'off',
      'jsdoc/require-returns-description': 'off',
      'jsdoc/no-undefined-types': 'off',
      'jsdoc/reject-any-type': 'off',
      'jsdoc/reject-function-type': 'off',
      'jsdoc/check-types': 'off',
      'jsdoc/escape-inline-tags': 'off',
    },
  },

  {
    // The Atlas webview's script runs in the browser, not in Node.
    files: ['media/**/*.js'],

    languageOptions: {
      sourceType: 'script',

      globals: {
        window: 'readonly',
        document: 'readonly',
        acquireVsCodeApi: 'readonly',
        ResizeObserver: 'readonly',
        SVGGElement: 'readonly',
        SVGSVGElement: 'readonly',
        HTMLElement: 'readonly',
        HTMLInputElement: 'readonly',
        HTMLSelectElement: 'readonly',
      },
    },

    rules: {
      'jsdoc/require-jsdoc': 'off',
      // Prettier formats it.
      indent: 'off',
    },
  },

  {
    files: ['test/**/*.js', 'scripts/**/*.js', '*.config.mjs'],

    rules: {
      'jsdoc/require-jsdoc': 'off',
      'jsdoc/require-param': 'off',
      'jsdoc/check-param-names': 'off',
      'jsdoc/require-param-type': 'off',
      'jsdoc/require-returns-type': 'off',
    },
  },
];
