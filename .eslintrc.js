/**
 * @file .eslintrc.js
 * @brief TypeScript 静态检查规则，原生工程目录不参与 JS 检查。
 */
module.exports = {
  root: true,
  parser: '@typescript-eslint/parser',
  parserOptions: {
    ecmaVersion: 2022,
    sourceType: 'module',
    ecmaFeatures: { jsx: true },
  },
  env: {
    es2022: true,
    node: true,
    jest: true,
  },
  plugins: ['@typescript-eslint'],
  extends: ['eslint:recommended', 'plugin:@typescript-eslint/recommended'],
  ignorePatterns: [
    'node_modules/',
    'android/',
    'ios/',
    'shared/',
    'coverage/',
    'lib/',
  ],
  rules: {
    '@typescript-eslint/no-explicit-any': 'off',
    '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
  },
  overrides: [
    {
      files: [
        'metro.config.js',
        'babel.config.js',
        'babel.jest.js',
        'jest.config.js',
        'react-native.config.js',
        '.eslintrc.js',
      ],
      rules: {
        '@typescript-eslint/no-require-imports': 'off',
      },
    },
  ],
};
