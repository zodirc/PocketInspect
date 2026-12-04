/**
 * @file metro.config.js
 * @brief Metro 打包配置，沿用 React Native 0.88 默认解析规则。
 */
const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');

const config = {};

module.exports = mergeConfig(getDefaultConfig(__dirname), config);
