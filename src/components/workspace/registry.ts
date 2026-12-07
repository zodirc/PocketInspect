/**
 * @file src/components/workspace/registry.ts
 * @brief 工作台块的静态注册表。Metro 可以静态分析，未知类型降级成占位卡。
 */

import { createElement, type ComponentType } from 'react';
import type { WorkspaceBlockType } from '../../domain/capabilities/workspace/planWorkspace';
import { workspaceBlockComponents, type WorkspaceBlockProps } from './WorkspaceBlocks';

/**
 * @brief 闭集组件表。不能从布局文档里注册新组件。
 */
export const registry: Record<WorkspaceBlockType, ComponentType<WorkspaceBlockProps>> = {
  baseline_action: workspaceBlockComponents.baseline_action,
  health_summary: workspaceBlockComponents.health_summary,
  http_timing: workspaceBlockComponents.http_timing,
  rule_focus: workspaceBlockComponents.rule_focus,
  probe_dns: workspaceBlockComponents.probe_dns,
  probe_tcp: workspaceBlockComponents.probe_tcp,
  resume_session: workspaceBlockComponents.resume_session,
  quick_intent: workspaceBlockComponents.quick_intent,
};

/**
 * @brief 渲染一块。注册表没有的类型显示「当前版本无法显示」。
 * @param props 块与回调。
 * @returns 块视图。
 */
export function WorkspaceBlockView(props: WorkspaceBlockProps) {
  const ViewForBlock = registry[props.block.type] ?? workspaceBlockComponents.unknown;
  return createElement(ViewForBlock, props);
}
