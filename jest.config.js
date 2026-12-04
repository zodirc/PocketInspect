/**
 * @file jest.config.js
 * @brief 领域层、协议解析与 Agent 回放的 Jest 配置。
 */
module.exports = {
  testEnvironment: 'node',
  roots: ['<rootDir>/__tests__'],
  testMatch: ['**/*.test.ts', '**/*.test.tsx'],
  moduleFileExtensions: ['ts', 'tsx', 'js', 'json'],
  transform: {
    '^.+\\.[jt]sx?$': ['babel-jest', { configFile: './babel.jest.js' }],
  },
  collectCoverageFrom: [
    'src/domain/**/*.ts',
    'src/utils/**/*.ts',
    '!src/domain/**/*.d.ts',
  ],
};
