/**
 * @file babel.jest.js
 * @brief Jest 无头运行领域层时使用的 TypeScript 转译配置。
 */
module.exports = {
  presets: [
    ['@babel/preset-env', { targets: { node: 'current' } }],
    '@babel/preset-typescript',
    ['@babel/preset-react', { runtime: 'automatic' }],
  ],
};
