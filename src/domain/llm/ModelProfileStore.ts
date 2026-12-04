/**
 * @file src/domain/llm/ModelProfileStore.ts
 * @brief 保存不含密钥的模型配置，密钥只通过传输层写入凭据库。
 */

import type { ReportStoragePort } from '../../services/native/ports';
import type { ModelProviderProfile, ModelRoutingConfig } from '../../types/llm';

const DOC_KEY = 'model_routing.json';

/**
 * @brief 模型路由的本地配置仓库。
 */
export class ModelProfileStore {
  /**
   * @brief 创建仓库。
   * @param storage 配置命名空间存储。
   */
  constructor(private readonly storage: ReportStoragePort) {}

  /**
   * @brief 读取路由。未配置时返回空。
   * @returns 路由或空。
   */
  async load(): Promise<ModelRoutingConfig | null> {
    const raw = await this.storage.readJsonDocument('config', DOC_KEY);
    return raw ? (JSON.parse(raw) as ModelRoutingConfig) : null;
  }

  /**
   * @brief 保存路由。调用方必须已经去掉明文密钥。
   * @param routing 路由配置。
   */
  async save(routing: ModelRoutingConfig): Promise<void> {
    assertNoSecret(routing.primaryProfile);
    if (routing.fastProfile) {
      assertNoSecret(routing.fastProfile);
    }
    await this.storage.writeJsonDocument('config', DOC_KEY, JSON.stringify(routing));
  }
}

/**
 * @brief 拒绝把明文密钥写进配置文档。
 * @param profile 模型配置。
 */
function assertNoSecret(profile: ModelProviderProfile): void {
  const blob = JSON.stringify(profile);
  if (/"apiKey"\s*:/.test(blob) || /sk-[a-zA-Z0-9]{12,}/.test(blob)) {
    throw new Error('模型配置不允许包含明文密钥');
  }
}
