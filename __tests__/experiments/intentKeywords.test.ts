/**
 * @file __tests__/experiments/intentKeywords.test.ts
 * @brief 端侧分类的关键词对照。确认它不依赖模型。
 */

import { matchQuickIntent } from '../../experiments/intentKeywords';

describe('matchQuickIntent', () => {
  test('只命中四个现有文案', () => {
    expect(matchQuickIntent('请做指定域名/端口连通性深挖')).toBe('domain');
    expect(matchQuickIntent('开启 VPN/代理后网络异常排查一下')).toBe('vpn');
    expect(matchQuickIntent('网络有点慢')).toBeNull();
  });
});
