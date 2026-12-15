/**
 * @file react-native.config.js
 * @brief 向 Autolinking 声明 Android applicationId，供 RNGP 生成 PackageList。
 */
module.exports = {
  project: {
    android: {
      packageName: 'com.pocketinspect',
      sourceDir: './android',
    },
  },
};
