/**
 * @file src/domain/agent/policy/ToolPolicyGate.ts
 * @brief 面向 Agent 循环的工具门禁外观，规则本体在能力层。
 */

export {
  STANDARD_PORTS,
  evaluateHostPolicy,
  isLinkLocalOrMetadata,
  isLoopbackHost,
  isPrivateTarget,
  parseHttpTarget,
  strictestDecision,
} from '../../capabilities/tools/targetPolicy';
