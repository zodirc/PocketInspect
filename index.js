/**
 * @file index.js
 * @brief 应用注册入口。
 */
import { AppRegistry } from 'react-native';
import { App } from './src/app/App';
import { name as appName } from './app.json';

AppRegistry.registerComponent(appName, () => App);
