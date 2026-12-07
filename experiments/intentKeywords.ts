/**
 * @file experiments/intentKeywords.ts
 * @brief 四个快捷意图的关键词对照。不接入巡检、排障或原生库。
 */

const QUICK_INTENTS = [
  { id: 'domain', text: '指定域名/端口连通性深挖' },
  { id: 'vpn', text: '开启 VPN/代理后网络异常排查' },
  { id: 'history', text: '对比上次正常报告找退化原因' },
  { id: 'storage', text: '存储与运行环境健康评估' },
] as const;

/**
 * @brief 对照分类的意图标识。
 */
export type QuickIntentId = (typeof QUICK_INTENTS)[number]['id'];

/**
 * @brief 只在原文包含现有快捷文案时命中。不作为产品入口。
 * @param text 用户原句。
 * @returns 意图标识，未命中为空。
 */
export function matchQuickIntent(text: string): QuickIntentId | null {
  return QUICK_INTENTS.find(item => text.includes(item.text))?.id ?? null;
}
