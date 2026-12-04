/**
 * @file src/app/navigation.ts
 * @brief 根导航参数。底部四个主域，详情走栈。
 */

/**
 * @brief 根栈参数。
 */
export type RootStackParamList = {
  Tabs: undefined;
  InspectorDetail: { section: 'device' | 'network' | 'environment' | 'rules' };
  ReportDetail: { reportId: string };
  Investigate: { ruleId?: string; title?: string } | undefined;
};

/**
 * @brief 底部标签参数。
 */
export type TabParamList = {
  Workbench: undefined;
  Investigate: { ruleId?: string; title?: string } | undefined;
  Records: undefined;
  Settings: undefined;
};
